// Writes server/tests/fixtures/state.json: a real client state (test sample data run through migrate()), extended so
// it covers every Vornote rule kind and a template. Re-run after changing the stored shape.
import { writeFileSync } from 'node:fs';
import { sampleState } from '../test/fixtures/sample.ts';
import { migrate } from '../src/migrate.ts';
import { saveTemplate } from '../src/ops.ts';

const s = migrate(sampleState());
const mods = s.semesters[0].modules;
const byCode = (k: string) => mods.find((m) => m.kuerzel === k)!;

s.templates.push(saveTemplate(byCode('GED'), 'GED-Vorlage'));
byCode('DB').pruefung = { gewichtVornote: 0.3, note: 5.5 };
const hm1 = byCode('HM1');
hm1.vornote = { kind: 'weighted', parts: [{ rowId: hm1.rows.find((r) => r.type === 'grade')!.id, weight: 2 }] };
hm1.ects = 4;
s.settings.rounding = '0.5';

const out = migrate(JSON.parse(JSON.stringify(s)));
const path = new URL('../server/tests/fixtures/state.json', import.meta.url);
writeFileSync(path, `${JSON.stringify(out, null, 2)}\n`);
console.log(`wrote ${path.pathname}: rule kinds ${[...new Set(out.semesters[0].modules.map((m) => m.vornote.kind))].join(', ')}`);
