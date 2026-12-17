// Renders the PNG app icons without dependencies (run once: node scripts/make-icons.mjs).
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

type RGB = number[];
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const BG = hex('#FAF7F2');
const SAGE = hex('#7F9172');
const SAND = hex('#D9C4A3');
const WHITE = [255, 253, 249];

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf: Buffer): number => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer): Buffer => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};

// distance from point to segment
const seg = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
  const dx = bx - ax; const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};
const mix = (a: RGB, b: RGB, t: number): RGB => a.map((v, i) => Math.round(v + (b[i] - v) * t));

function render(size: number): Buffer {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size; const v = (y + 0.5) / size;
      // full-bleed background (maskable safe), soft rounded tile in the middle
      const r = 0.12;
      const qx = Math.max(Math.abs(u - 0.5) - (0.31 - r), 0); const qy = Math.max(Math.abs(v - 0.5) - (0.31 - r), 0);
      const tile = Math.hypot(qx, qy) - r;
      let col = BG;
      const aa = 1.2 / size;
      if (tile < aa) col = mix(mix(SAGE, SAND, (u + v) / 2 - 0.25), BG, Math.max(0, Math.min(1, (tile + aa) / (2 * aa))));
      const c = Math.min(seg(u, v, 0.36, 0.52, 0.46, 0.62), seg(u, v, 0.46, 0.62, 0.65, 0.4)) - 0.035;
      if (c < aa && tile < 0) col = mix(WHITE, col, Math.max(0, Math.min(1, (c + aa) / (2 * aa))));
      raw.set(col, y * (size * 3 + 1) + 1 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const out = new URL('../icons/', import.meta.url);
for (const s of [192, 512]) writeFileSync(new URL(`icon-${s}.png`, out), render(s));
console.log('icons/icon-192.png, icons/icon-512.png geschrieben');
