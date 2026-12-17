// Minimal types for the parts of SheetJS that io.ts uses (lazy-loaded from the CDN, never installed).
// The module name must match the URL in readXlsx() exactly; bump both together.
declare module 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs' {
  interface WorkBook { SheetNames: string[]; Sheets: Record<string, unknown> }
  export function read(data: ArrayBuffer, opts: { type: 'array' }): WorkBook;
  export const utils: {
    sheet_to_json(sheet: unknown, opts: { header: 1; raw: boolean; defval: null }): unknown[][];
  };
}
