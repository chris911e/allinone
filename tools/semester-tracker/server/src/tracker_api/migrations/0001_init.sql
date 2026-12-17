-- Initial schema: the tracker state (schemaVersion 1 of the client) in normalized tables.
-- Runs as tracker_owner inside schema "tracker" (search_path). Privileges for the API role come from
-- ALTER DEFAULT PRIVILEGES in db/init (the API role can read and write rows, never change the schema).
--
-- Client ids (semester / module / row / template "id") are kept as text next to surrogate keys,
-- because the client generates and references them. Order is kept in "position" columns.

-- Singleton row: settings + optimistic-concurrency version. version 0 = nothing saved yet.
CREATE TABLE app_state (
  id                 boolean PRIMARY KEY DEFAULT true CHECK (id),
  version            bigint NOT NULL CHECK (version >= 0),
  schema_version     integer NOT NULL CHECK (schema_version >= 1),
  active_semester_id text CHECK (char_length(active_semester_id) BETWEEN 1 AND 64),
  rounding           text NOT NULL CHECK (rounding IN ('none', '0.1', '0.5')),
  theme              text NOT NULL CHECK (theme IN ('system', 'light', 'dark')),
  threshold_good     double precision NOT NULL CHECK (threshold_good BETWEEN 1 AND 6),
  threshold_ok       double precision NOT NULL CHECK (threshold_ok BETWEEN 1 AND 6),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
INSERT INTO app_state (version, schema_version, rounding, theme, threshold_good, threshold_ok)
VALUES (0, 1, 'none', 'system', 5, 4);

CREATE TABLE semesters (
  pk         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id         text NOT NULL UNIQUE CHECK (char_length(id) BETWEEN 1 AND 64),
  position   integer NOT NULL UNIQUE CHECK (position >= 0),
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  start_date date NOT NULL,
  weeks      smallint NOT NULL CHECK (weeks BETWEEN 1 AND 30),
  archived   boolean NOT NULL
);

CREATE TABLE modules (
  pk              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  semester_pk     bigint NOT NULL REFERENCES semesters (pk) ON DELETE CASCADE,
  id              text NOT NULL CHECK (char_length(id) BETWEEN 1 AND 64),
  position        integer NOT NULL CHECK (position >= 0),
  kuerzel         text NOT NULL CHECK (char_length(kuerzel) BETWEEN 1 AND 100),
  name            text NOT NULL CHECK (char_length(name) <= 200),
  ects            double precision CHECK (ects > 0 AND ects <= 1000),
  color           text NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  -- Vornote rule, flattened. Weighted parts live in vornote_parts.
  vornote_kind    text NOT NULL CHECK (vornote_kind IN ('none', 'manual', 'average', 'bonus', 'weighted')),
  vornote_value   double precision CHECK (vornote_value BETWEEN 1 AND 6),
  vornote_row_id  text,
  vornote_bonus   double precision,
  vornote_divisor double precision CHECK (vornote_divisor <> 0),
  gewicht_vornote double precision CHECK (gewicht_vornote BETWEEN 0 AND 1),
  pruefung_note   double precision CHECK (pruefung_note BETWEEN 1 AND 6),
  archived        boolean NOT NULL,
  collapsed       boolean NOT NULL,
  UNIQUE (semester_pk, id),
  UNIQUE (semester_pk, position),
  CHECK (vornote_kind = 'manual' OR vornote_value IS NULL),
  CHECK ((vornote_kind IN ('average', 'bonus')) = (vornote_row_id IS NOT NULL)),
  CHECK ((vornote_kind = 'bonus') = (vornote_bonus IS NOT NULL)),
  CHECK ((vornote_kind = 'bonus') = (vornote_divisor IS NOT NULL))
);

CREATE TABLE module_rows (
  pk           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  module_pk    bigint NOT NULL REFERENCES modules (pk) ON DELETE CASCADE,
  id           text NOT NULL CHECK (char_length(id) BETWEEN 1 AND 64),
  position     integer NOT NULL CHECK (position >= 0),
  label        text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 200),
  type         text NOT NULL CHECK (type IN ('check', 'grade')),
  -- NULL = every week counts.
  active_weeks smallint[] CHECK (
    active_weeks IS NULL
    OR (cardinality(active_weeks) BETWEEN 1 AND 52 AND 1 <= ALL (active_weeks) AND 52 >= ALL (active_weeks))
  ),
  UNIQUE (module_pk, id),
  UNIQUE (module_pk, position),
  UNIQUE (pk, type) -- target of the cells FK, so a cell always matches its row's type
);

-- The rule's row must exist in the same module. Deferred: rows are inserted after their module.
ALTER TABLE modules ADD CONSTRAINT modules_vornote_row_fk
  FOREIGN KEY (pk, vornote_row_id) REFERENCES module_rows (module_pk, id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE vornote_parts (
  module_pk bigint NOT NULL REFERENCES modules (pk) ON DELETE CASCADE,
  position  integer NOT NULL CHECK (position >= 0),
  row_id    text NOT NULL,
  weight    double precision NOT NULL,
  PRIMARY KEY (module_pk, position),
  FOREIGN KEY (module_pk, row_id) REFERENCES module_rows (module_pk, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);

-- One filled cell. Empty cells have no row. Check rows hold done/missed, grade rows a grade 1–6.
CREATE TABLE cells (
  row_pk      bigint NOT NULL,
  row_type    text NOT NULL,
  week        smallint NOT NULL CHECK (week BETWEEN 1 AND 52),
  check_value text CHECK (check_value IN ('done', 'missed')),
  grade       double precision CHECK (grade BETWEEN 1 AND 6),
  PRIMARY KEY (row_pk, week),
  FOREIGN KEY (row_pk, row_type) REFERENCES module_rows (pk, type) ON DELETE CASCADE ON UPDATE CASCADE,
  CHECK (
    (row_type = 'check' AND check_value IS NOT NULL AND grade IS NULL)
    OR (row_type = 'grade' AND grade IS NOT NULL AND check_value IS NULL)
  )
);

-- Templates keep their rule loosely (row indices instead of ids, never validated by the client).
CREATE TABLE templates (
  pk              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id              text NOT NULL UNIQUE CHECK (char_length(id) BETWEEN 1 AND 64),
  position        integer NOT NULL UNIQUE CHECK (position >= 0),
  name            text NOT NULL CHECK (char_length(name) <= 200),
  vornote         jsonb NOT NULL CHECK (jsonb_typeof(vornote) = 'object' AND octet_length(vornote::text) <= 4096),
  gewicht_vornote double precision
);

CREATE TABLE template_rows (
  template_pk  bigint NOT NULL REFERENCES templates (pk) ON DELETE CASCADE,
  position     integer NOT NULL CHECK (position >= 0),
  label        text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 200),
  type         text NOT NULL CHECK (type IN ('check', 'grade')),
  active_weeks smallint[] CHECK (
    active_weeks IS NULL
    OR (cardinality(active_weeks) BETWEEN 1 AND 52 AND 1 <= ALL (active_weeks) AND 52 >= ALL (active_weeks))
  ),
  PRIMARY KEY (template_pk, position)
);

-- Safety net: the last N saved states as JSON, so a bad client or a wrong conflict choice can be undone
-- by hand (see server/README.md). Pruned on every save.
CREATE TABLE state_history (
  version  bigint PRIMARY KEY,
  saved_at timestamptz NOT NULL DEFAULT now(),
  state    jsonb NOT NULL
);

CREATE INDEX modules_semester_idx ON modules (semester_pk);
CREATE INDEX module_rows_module_idx ON module_rows (module_pk);
CREATE INDEX template_rows_template_idx ON template_rows (template_pk);
