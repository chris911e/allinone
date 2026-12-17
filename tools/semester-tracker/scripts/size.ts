// Prints raw and gzip size of everything the app ships (excluding tests, scripts and TypeScript sources). Run `npm run build` first.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const ship = ['index.html', 'manifest.webmanifest', 'sw.js', 'styles', 'dist'];
const files: string[] = [];
const walk: (p: string) => void = (p) => (statSync(p).isDirectory() ? readdirSync(p).forEach((f) => walk(join(p, f))) : files.push(p));
ship.forEach((p) => walk(join(root, p)));
let raw = 0;
let gz = 0;
for (const f of files) {
  const b = readFileSync(f);
  raw += b.length;
  gz += gzipSync(b).length;
}
console.log(`${files.length} Dateien (ohne Icons): ${(raw / 1024).toFixed(1)} KB roh, ${(gz / 1024).toFixed(1)} KB gzip`);
