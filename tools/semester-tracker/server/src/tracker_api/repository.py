"""Read and write the tracker state. All SQL is parameterized; nothing user-supplied is ever formatted into SQL.

A save replaces the whole state in one transaction (the state is small: a few hundred cells). The version
check uses SELECT ... FOR UPDATE on the singleton app_state row, so concurrent saves serialize and the
second one sees the new version and gets a conflict instead of silently overwriting.
"""

import logging
from datetime import date
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from .models import Module, Row, RuleAverage, RuleBonus, RuleManual, RuleWeighted, SaveRequest, TrackerState

log = logging.getLogger(__name__)

type JsonDict = dict[str, Any]


class VersionConflictError(Exception):
    """The client's base version is not the current one (another device saved in between)."""

    def __init__(self, current: int) -> None:
        super().__init__(f"current version is {current}")
        self.current = current


# ---------- load ----------


def load_state(conn: psycopg.Connection) -> tuple[int, JsonDict | None]:
    """(version, state in client shape). state is None while nothing has been saved."""
    head = conn.execute(
        """SELECT version, schema_version, active_semester_id, rounding, theme, threshold_good, threshold_ok
           FROM app_state"""
    ).fetchone()
    if head is None:
        raise RuntimeError("app_state row missing: run the migrations")
    version, schema_version, active_id, rounding, theme, good, ok = head
    if version == 0:
        return 0, None

    semesters = conn.execute(
        "SELECT pk, id, name, start_date, weeks, archived FROM semesters ORDER BY position"
    ).fetchall()
    modules = conn.execute(
        """SELECT pk, semester_pk, id, kuerzel, name, ects, color, vornote_kind, vornote_value, vornote_row_id,
                  vornote_bonus, vornote_divisor, gewicht_vornote, pruefung_note, archived, collapsed
           FROM modules ORDER BY semester_pk, position"""
    ).fetchall()
    parts = conn.execute("SELECT module_pk, row_id, weight FROM vornote_parts ORDER BY module_pk, position").fetchall()
    rows = conn.execute(
        "SELECT pk, module_pk, id, label, type, active_weeks FROM module_rows ORDER BY module_pk, position"
    ).fetchall()
    cells = conn.execute("SELECT row_pk, week, check_value, grade FROM cells ORDER BY row_pk, week").fetchall()
    templates = conn.execute(
        "SELECT pk, id, name, vornote, gewicht_vornote FROM templates ORDER BY position"
    ).fetchall()
    template_rows = conn.execute(
        "SELECT template_pk, label, type, active_weeks FROM template_rows ORDER BY template_pk, position"
    ).fetchall()

    cells_by_row: dict[int, JsonDict] = {}
    for row_pk, week, check_value, grade in cells:
        cells_by_row.setdefault(row_pk, {})[str(week)] = check_value if check_value is not None else grade

    rows_by_module: dict[int, list[JsonDict]] = {}
    for pk, module_pk, rid, label, rtype, active in rows:
        row: JsonDict = {"id": rid, "label": label, "type": rtype, "cells": cells_by_row.get(pk, {})}
        if active is not None:
            row["activeWeeks"] = list(active)
        rows_by_module.setdefault(module_pk, []).append(row)

    parts_by_module: dict[int, list[JsonDict]] = {}
    for module_pk, row_id, weight in parts:
        parts_by_module.setdefault(module_pk, []).append({"rowId": row_id, "weight": weight})

    modules_by_semester: dict[int, list[JsonDict]] = {}
    for (
        pk,
        semester_pk,
        mid,
        kuerzel,
        name,
        ects,
        color,
        kind,
        value,
        row_id,
        bonus,
        divisor,
        weight,
        note,
        archived,
        collapsed,
    ) in modules:
        rule: JsonDict = {"kind": kind}
        if kind == "manual":
            rule["value"] = value
        elif kind == "average":
            rule["rowId"] = row_id
        elif kind == "bonus":
            rule.update(rowId=row_id, bonus=bonus, divisor=divisor)
        elif kind == "weighted":
            rule["parts"] = parts_by_module.get(pk, [])
        modules_by_semester.setdefault(semester_pk, []).append(
            {
                "id": mid,
                "kuerzel": kuerzel,
                "name": name,
                "ects": ects,
                "color": color,
                "rows": rows_by_module.get(pk, []),
                "vornote": rule,
                "pruefung": {"gewichtVornote": weight, "note": note},
                "archived": archived,
                "collapsed": collapsed,
            }
        )

    trows_by_template: dict[int, list[JsonDict]] = {}
    for template_pk, label, rtype, active in template_rows:
        trow: JsonDict = {"label": label, "type": rtype}
        if active is not None:
            trow["activeWeeks"] = list(active)
        trows_by_template.setdefault(template_pk, []).append(trow)

    state: JsonDict = {
        "schemaVersion": schema_version,
        "activeSemesterId": active_id,
        "settings": {"rounding": rounding, "theme": theme, "thresholds": {"good": good, "ok": ok}},
        "semesters": [
            {
                "id": sid,
                "name": name,
                "startDate": start.isoformat(),
                "weeks": weeks,
                "archived": archived,
                "modules": modules_by_semester.get(pk, []),
            }
            for pk, sid, name, start, weeks, archived in semesters
        ],
        "templates": [
            {
                "id": tid,
                "name": name,
                "rows": trows_by_template.get(pk, []),
                "vornote": vornote,
                "gewichtVornote": weight,
            }
            for pk, tid, name, vornote, weight in templates
        ],
    }
    return version, state


# ---------- save ----------


def save_state(conn: psycopg.Connection, req: SaveRequest, *, history_keep: int) -> int:
    """Replace the stored state if req.version is current. Returns the new version."""
    state = req.state
    with conn.transaction():
        row = conn.execute("SELECT version FROM app_state FOR UPDATE").fetchone()
        if row is None:
            raise RuntimeError("app_state row missing: run the migrations")
        current: int = row[0]
        if req.version != current:
            raise VersionConflictError(current)
        new_version = current + 1

        conn.execute("DELETE FROM semesters")  # cascades to modules, rows, cells, parts
        conn.execute("DELETE FROM templates")  # cascades to template_rows
        conn.execute(
            """UPDATE app_state SET version = %s, schema_version = %s, active_semester_id = %s, rounding = %s,
                      theme = %s, threshold_good = %s, threshold_ok = %s, updated_at = now()""",
            (
                new_version,
                state.schema_version,
                state.active_semester_id,
                state.settings.rounding,
                state.settings.theme,
                state.settings.thresholds.good,
                state.settings.thresholds.ok,
            ),
        )
        _insert_semesters(conn, state)
        _insert_templates(conn, state)

        if history_keep > 0:
            conn.execute(
                "INSERT INTO state_history (version, state) VALUES (%s, %s)",
                (new_version, Jsonb(state.model_dump(mode="json", by_alias=True, exclude_unset=True))),
            )
            conn.execute("DELETE FROM state_history WHERE version <= %s", (new_version - history_keep,))
    return new_version


def _insert_semesters(conn: psycopg.Connection, state: TrackerState) -> None:
    with conn.cursor() as cur:
        for s_pos, sem in enumerate(state.semesters):
            cur.execute(
                """INSERT INTO semesters (id, position, name, start_date, weeks, archived)
                   VALUES (%s, %s, %s, %s, %s, %s) RETURNING pk""",
                (sem.id, s_pos, sem.name, date.fromisoformat(sem.start_date), sem.weeks, sem.archived),
            )
            semester_pk = _returned_pk(cur)
            for m_pos, module in enumerate(sem.modules):
                _insert_module(cur, semester_pk, m_pos, module)


def _insert_module(cur: psycopg.Cursor, semester_pk: int, position: int, m: Module) -> None:
    rule = m.vornote
    value = rule.value if isinstance(rule, RuleManual) else None
    row_id = rule.row_id if isinstance(rule, RuleAverage | RuleBonus) else None
    bonus, divisor = (rule.bonus, rule.divisor) if isinstance(rule, RuleBonus) else (None, None)
    cur.execute(
        """INSERT INTO modules (semester_pk, id, position, kuerzel, name, ects, color, vornote_kind, vornote_value,
                                vornote_row_id, vornote_bonus, vornote_divisor, gewicht_vornote, pruefung_note,
                                archived, collapsed)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING pk""",
        (
            semester_pk,
            m.id,
            position,
            m.kuerzel,
            m.name,
            m.ects,
            m.color,
            rule.kind,
            value,
            row_id,
            bonus,
            divisor,
            m.pruefung.gewicht_vornote,
            m.pruefung.note,
            m.archived,
            m.collapsed,
        ),
    )
    module_pk = _returned_pk(cur)
    for r_pos, row in enumerate(m.rows):
        _insert_row(cur, module_pk, r_pos, row)
    if isinstance(rule, RuleWeighted):
        cur.executemany(
            "INSERT INTO vornote_parts (module_pk, position, row_id, weight) VALUES (%s, %s, %s, %s)",
            [(module_pk, i, p.row_id, p.weight) for i, p in enumerate(rule.parts)],
        )


def _insert_row(cur: psycopg.Cursor, module_pk: int, position: int, row: Row) -> None:
    cur.execute(
        """INSERT INTO module_rows (module_pk, id, position, label, type, active_weeks)
           VALUES (%s, %s, %s, %s, %s, %s) RETURNING pk""",
        (module_pk, row.id, position, row.label, row.type, row.active_weeks),
    )
    row_pk = _returned_pk(cur)
    if row.cells:
        cur.executemany(
            "INSERT INTO cells (row_pk, row_type, week, check_value, grade) VALUES (%s, %s, %s, %s, %s)",
            [
                (
                    row_pk,
                    row.type,
                    int(week),
                    value if isinstance(value, str) else None,
                    None if isinstance(value, str) else value,
                )
                for week, value in row.cells.items()
            ],
        )


def _insert_templates(conn: psycopg.Connection, state: TrackerState) -> None:
    with conn.cursor() as cur:
        for t_pos, tpl in enumerate(state.templates):
            cur.execute(
                """INSERT INTO templates (id, position, name, vornote, gewicht_vornote)
                   VALUES (%s, %s, %s, %s, %s) RETURNING pk""",
                (tpl.id, t_pos, tpl.name, Jsonb(tpl.vornote), tpl.gewicht_vornote),
            )
            template_pk = _returned_pk(cur)
            if tpl.rows:
                cur.executemany(
                    """INSERT INTO template_rows (template_pk, position, label, type, active_weeks)
                       VALUES (%s, %s, %s, %s, %s)""",
                    [(template_pk, i, r.label, r.type, r.active_weeks) for i, r in enumerate(tpl.rows)],
                )


def _returned_pk(cur: psycopg.Cursor) -> int:
    row = cur.fetchone()
    if row is None:  # pragma: no cover - INSERT ... RETURNING always returns a row
        raise RuntimeError("INSERT did not return a key")
    return int(row[0])
