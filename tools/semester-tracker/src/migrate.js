// Schema migrations and sanitising of loaded / imported data.
import { DEFAULT_SETTINGS, DEFAULT_START, DEFAULT_WEEKS, PALETTE, SCHEMA_VERSION, uid } from './model.js';
import { isGrade } from './grades.js';

/**
 * Migration steps: MIGRATIONS[n] turns version n into n + 1.
 * Add a step here whenever the stored shape changes; never edit old steps.
 */
const MIGRATIONS = {
  // v0: unversioned data, possibly a bare semester or a list of semesters.
  0: (raw) => {
    if (Array.isArray(raw)) return { semesters: raw };
    if (raw && Array.isArray(raw.modules)) return { semesters: [raw] };
    return { ...raw };
  },
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v.replace(',', '.')) ? +v.replace(',', '.') : null);
const str = (v, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v));

function cleanRule(rule, rowIds) {
  const kind = rule?.kind;
  const has = (id) => rowIds.has(id);
  switch (kind) {
    case 'manual': return { kind, value: isGrade(num(rule.value)) ? num(rule.value) : null };
    case 'average': return has(rule.rowId) ? { kind, rowId: rule.rowId } : { kind: 'none' };
    case 'bonus': return has(rule.rowId) ? { kind, rowId: rule.rowId, bonus: num(rule.bonus) ?? 6, divisor: num(rule.divisor) || 2 } : { kind: 'none' };
    case 'weighted': {
      const parts = (Array.isArray(rule.parts) ? rule.parts : []).filter((p) => has(p?.rowId)).map((p) => ({ rowId: p.rowId, weight: num(p.weight) ?? 1 }));
      return parts.length ? { kind, parts } : { kind: 'none' };
    }
    default: return { kind: 'none' };
  }
}

function cleanRow(r) {
  const type = r?.type === 'grade' ? 'grade' : 'check';
  const cells = {};
  for (const [k, v] of Object.entries(r?.cells || {})) {
    const w = parseInt(k, 10);
    if (!(w >= 1 && w <= 52)) continue;
    if (type === 'check' && (v === 'done' || v === 'missed')) cells[w] = v;
    if (type === 'grade' && isGrade(num(v))) cells[w] = num(v);
  }
  const row = { id: str(r?.id) || uid(), label: str(r?.label, 'Zeile').trim() || 'Zeile', type, cells };
  const aw = Array.isArray(r?.activeWeeks) ? [...new Set(r.activeWeeks.map(Number).filter((w) => Number.isInteger(w) && w >= 1))].sort((a, b) => a - b) : [];
  if (aw.length) row.activeWeeks = aw;
  return row;
}

function cleanModule(m, i) {
  const rows = (Array.isArray(m?.rows) ? m.rows : []).map(cleanRow);
  const seen = new Set();
  for (const r of rows) { if (seen.has(r.id)) r.id = uid(); seen.add(r.id); }
  const w = num(m?.pruefung?.gewichtVornote);
  const ects = num(m?.ects);
  return {
    id: str(m?.id) || uid(),
    kuerzel: str(m?.kuerzel, 'MOD').trim() || 'MOD',
    name: str(m?.name),
    ects: ects != null && ects > 0 ? ects : null,
    color: /^#[0-9a-f]{6}$/i.test(m?.color) ? m.color : PALETTE[i % PALETTE.length],
    rows,
    vornote: cleanRule(m?.vornote, seen),
    pruefung: { gewichtVornote: w != null && w >= 0 && w <= 1 ? w : null, note: isGrade(num(m?.pruefung?.note)) ? num(m.pruefung.note) : null },
    archived: !!m?.archived,
    collapsed: !!m?.collapsed,
  };
}

function cleanSemester(s) {
  const weeks = Math.round(num(s?.weeks) ?? DEFAULT_WEEKS);
  return {
    id: str(s?.id) || uid(),
    name: str(s?.name, 'Semester').trim() || 'Semester',
    startDate: /^\d{4}-\d{2}-\d{2}$/.test(s?.startDate) ? s.startDate : DEFAULT_START,
    weeks: weeks >= 1 && weeks <= 30 ? weeks : DEFAULT_WEEKS,
    archived: !!s?.archived,
    modules: (Array.isArray(s?.modules) ? s.modules : []).map(cleanModule),
  };
}

function cleanTemplate(t) {
  return {
    id: str(t?.id) || uid(),
    name: str(t?.name, 'Vorlage'),
    rows: (Array.isArray(t?.rows) ? t.rows : []).map((r) => {
      const c = cleanRow(r);
      return { label: c.label, type: c.type, ...(c.activeWeeks ? { activeWeeks: c.activeWeeks } : {}) };
    }),
    vornote: t?.vornote && typeof t.vornote === 'object' ? t.vornote : { kind: 'none' },
    gewichtVornote: num(t?.gewichtVornote),
  };
}

export function sanitize(state) {
  const s = state?.settings || {};
  const semesters = (Array.isArray(state?.semesters) ? state.semesters : []).map(cleanSemester);
  return {
    schemaVersion: SCHEMA_VERSION,
    activeSemesterId: semesters.some((x) => x.id === state?.activeSemesterId) ? state.activeSemesterId : semesters[0]?.id ?? null,
    settings: {
      rounding: ['none', '0.1', '0.5'].includes(s.rounding) ? s.rounding : DEFAULT_SETTINGS.rounding,
      theme: ['system', 'light', 'dark'].includes(s.theme) ? s.theme : DEFAULT_SETTINGS.theme,
      thresholds: {
        good: num(s.thresholds?.good) ?? DEFAULT_SETTINGS.thresholds.good,
        ok: num(s.thresholds?.ok) ?? DEFAULT_SETTINGS.thresholds.ok,
      },
    },
    semesters,
    templates: (Array.isArray(state?.templates) ? state.templates : []).map(cleanTemplate),
  };
}

/** Bring any stored / imported object up to the current schema. Throws on data from a newer app version. */
export function migrate(raw) {
  if (raw == null || typeof raw !== 'object') throw new Error('Keine gültigen Daten');
  let version = Number.isInteger(raw.schemaVersion) ? raw.schemaVersion : 0;
  if (version > SCHEMA_VERSION) throw new Error(`Daten stammen aus einer neueren Version (Schema ${version})`);
  let data = raw;
  while (version < SCHEMA_VERSION) {
    data = MIGRATIONS[version](data);
    version++;
  }
  return sanitize(data);
}
