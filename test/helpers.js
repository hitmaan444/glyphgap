import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const shop = fileURLToPath(new URL('../examples/shop/', import.meta.url));
export const font = (name) => join(shop, 'fonts', `${name}.woff2`);

/** Writes files into a new temporary project and returns its folder. */
export async function project(files) {
  const root = await mkdtemp(join(tmpdir(), 'glyphgap-'));
  for (const [name, content] of Object.entries(files)) {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, typeof content === 'object' && !Buffer.isBuffer(content) ? JSON.stringify(content) : content);
  }
  return root;
}

/** A minimal TrueType file whose cmap covers the given characters, in the given table format. */
export function makeFont(chars, format = 12) {
  const codes = [...new Set([...chars].map((c) => c.codePointAt(0)))].sort((a, b) => a - b);
  let table;
  if (format === 12) {
    table = Buffer.alloc(16 + codes.length * 12);
    table.writeUInt16BE(12, 0); table.writeUInt32BE(table.length, 4); table.writeUInt32BE(codes.length, 12);
    codes.forEach((c, i) => { table.writeUInt32BE(c, 16 + i * 12); table.writeUInt32BE(c, 20 + i * 12); table.writeUInt32BE(i + 1, 24 + i * 12); });
  } else if (format === 4) {
    const n = codes.length + 1;
    table = Buffer.alloc(16 + n * 8);
    table.writeUInt16BE(4, 0); table.writeUInt16BE(table.length, 2); table.writeUInt16BE(n * 2, 6);
    [...codes, 0xffff].forEach((c, i) => {
      table.writeUInt16BE(c, 14 + i * 2);
      table.writeUInt16BE(c, 16 + n * 2 + i * 2);
      table.writeUInt16BE(c === 0xffff ? 1 : (i + 1 - c) & 0xffff, 16 + n * 4 + i * 2);
    });
  } else if (format === 6) {
    const first = codes[0], count = codes.at(-1) - first + 1;
    table = Buffer.alloc(10 + count * 2);
    table.writeUInt16BE(6, 0); table.writeUInt16BE(table.length, 2); table.writeUInt16BE(first, 6); table.writeUInt16BE(count, 8);
    codes.forEach((c, i) => table.writeUInt16BE(i + 1, 10 + (c - first) * 2));
  }
  const cmap = Buffer.alloc(12);
  cmap.writeUInt16BE(1, 2); cmap.writeUInt16BE(3, 4); cmap.writeUInt16BE(format === 12 ? 10 : 1, 6); cmap.writeUInt32BE(12, 8);
  const head = Buffer.alloc(28);
  head.writeUInt32BE(0x00010000, 0); head.writeUInt16BE(1, 4); head.write('cmap', 12, 'latin1');
  head.writeUInt32BE(28, 20); head.writeUInt32BE(12 + table.length, 24);
  return Buffer.concat([head, cmap, table]);
}

export const LATIN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .,:;!?-\'"()';
export const GEORGIAN = 'აბგდევზთიკლმნოპჟრსტუფქღყშჩცძწჭხჯჰ';
