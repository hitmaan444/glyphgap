// Reads which characters a font file can draw. Supports TTF, OTF, TTC, WOFF and WOFF2.
import { brotliDecompressSync, inflateSync } from 'node:zlib';

const WOFF2_TAGS = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca',
  'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE',
  'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar',
  'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx',
  'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill'];

const MAX_UNPACKED = 256 * 1024 * 1024;

/**
 * @param {Uint8Array} bytes contents of a font file
 * @returns {Set<number>} code points the font maps to a real glyph
 */
export function readCoverage(bytes) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.length < 12) throw new Error('not a font file');
  const magic = buf.toString('latin1', 0, 4);
  let cmap;
  if (magic === 'wOF2') cmap = cmapFromWoff2(buf);
  else if (magic === 'wOFF') cmap = cmapFromWoff(buf);
  else if (magic === 'ttcf') cmap = cmapFromSfnt(buf, buf.readUInt32BE(12));
  else if (magic === 'OTTO' || magic === 'true' || buf.readUInt32BE(0) === 0x00010000) cmap = cmapFromSfnt(buf, 0);
  else throw new Error('not a TTF, OTF, WOFF or WOFF2 file');
  if (!cmap) throw new Error('font has no character map (cmap table)');
  return parseCmap(cmap);
}

function cmapFromSfnt(buf, start) {
  const count = buf.readUInt16BE(start + 4);
  for (let i = 0; i < count; i++) {
    const at = start + 12 + i * 16;
    if (buf.toString('latin1', at, at + 4) !== 'cmap') continue;
    const offset = buf.readUInt32BE(at + 8);
    return buf.subarray(offset, offset + buf.readUInt32BE(at + 12));
  }
}

function cmapFromWoff(buf) {
  const count = buf.readUInt16BE(12);
  for (let i = 0; i < count; i++) {
    const at = 44 + i * 20;
    if (buf.toString('latin1', at, at + 4) !== 'cmap') continue;
    const offset = buf.readUInt32BE(at + 4);
    const packed = buf.readUInt32BE(at + 8);
    const size = buf.readUInt32BE(at + 12);
    const data = buf.subarray(offset, offset + packed);
    return packed < size ? inflateSync(data, { maxOutputLength: MAX_UNPACKED }) : data;
  }
}

function cmapFromWoff2(buf) {
  const flavor = buf.toString('latin1', 4, 8);
  const count = buf.readUInt16BE(12);
  const packedSize = buf.readUInt32BE(20);
  let at = 48;
  const base128 = () => {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = buf.readUInt8(at++);
      value = value * 128 + (byte & 0x7f);
      if (!(byte & 0x80)) return value;
    }
    throw new Error('damaged WOFF2 table directory');
  };
  let offset = 0;
  let found;
  for (let i = 0; i < count; i++) {
    const flags = buf.readUInt8(at++);
    const index = flags & 0x3f;
    let tag = WOFF2_TAGS[index];
    if (index === 63) { tag = buf.toString('latin1', at, at + 4); at += 4; }
    const version = flags >> 6;
    let size = base128();
    // glyf and loca use version 3 for "not transformed"; every other table uses 0.
    if (tag === 'glyf' || tag === 'loca' ? version !== 3 : version !== 0) size = base128();
    if (tag === 'cmap' && !found) found = [offset, offset + size];
    offset += size;
  }
  if (!found) return;
  if (flavor === 'ttcf') at = skipCollectionDirectory(buf, at);
  const data = brotliDecompressSync(buf.subarray(at, at + packedSize), { maxOutputLength: MAX_UNPACKED });
  return data.subarray(found[0], found[1]);
}

function skipCollectionDirectory(buf, at) {
  const short = () => {
    const code = buf.readUInt8(at++);
    if (code === 253) { at += 2; return buf.readUInt16BE(at - 2); }
    if (code === 255) return buf.readUInt8(at++) + 253;
    if (code === 254) return buf.readUInt8(at++) + 506;
    return code;
  };
  at += 4;
  const fonts = short();
  for (let i = 0; i < fonts; i++) {
    const tables = short();
    at += 4;
    for (let t = 0; t < tables; t++) short();
  }
  return at;
}

function parseCmap(cmap) {
  const count = cmap.readUInt16BE(2);
  let best;
  for (let i = 0; i < count; i++) {
    const platform = cmap.readUInt16BE(4 + i * 8);
    const encoding = cmap.readUInt16BE(6 + i * 8);
    const offset = cmap.readUInt32BE(8 + i * 8);
    const rank = rankSubtable(platform, encoding);
    if (rank && (!best || rank > best.rank)) best = { rank, offset };
  }
  const covered = new Set();
  if (best) readSubtable(cmap.subarray(best.offset), covered);
  return covered;
}

function rankSubtable(platform, encoding) {
  if (platform === 3 && encoding === 10) return 5;
  if (platform === 0 && (encoding === 4 || encoding === 6)) return 4;
  if (platform === 3 && encoding === 1) return 3;
  if (platform === 0 && encoding !== 5) return 2;
  if (platform === 3 && encoding === 0) return 1;
  return 0;
}

function readSubtable(t, covered) {
  const format = t.readUInt16BE(0);
  if (format === 0) {
    for (let c = 0; c < 256; c++) if (t[6 + c]) covered.add(c);
  } else if (format === 4) {
    const segments = t.readUInt16BE(6) / 2;
    const ends = 14, starts = ends + segments * 2 + 2, deltas = starts + segments * 2, ranges = deltas + segments * 2;
    for (let s = 0; s < segments; s++) {
      const end = t.readUInt16BE(ends + s * 2);
      const start = t.readUInt16BE(starts + s * 2);
      const delta = t.readUInt16BE(deltas + s * 2);
      const rangeAt = ranges + s * 2;
      const range = t.readUInt16BE(rangeAt);
      for (let c = start; c <= end && c < 0xffff; c++) {
        let glyph;
        if (range === 0) glyph = (c + delta) & 0xffff;
        else {
          const at = rangeAt + range + (c - start) * 2;
          glyph = at + 2 <= t.length ? t.readUInt16BE(at) : 0;
          if (glyph) glyph = (glyph + delta) & 0xffff;
        }
        if (glyph) covered.add(c);
      }
    }
  } else if (format === 6) {
    const first = t.readUInt16BE(6), n = t.readUInt16BE(8);
    for (let i = 0; i < n; i++) if (t.readUInt16BE(10 + i * 2)) covered.add(first + i);
  } else if (format === 10) {
    const first = t.readUInt32BE(12), n = t.readUInt32BE(16);
    for (let i = 0; i < n; i++) if (t.readUInt16BE(20 + i * 2)) covered.add(first + i);
  } else if (format === 12 || format === 13) {
    const groups = t.readUInt32BE(12);
    for (let g = 0; g < groups; g++) {
      const start = t.readUInt32BE(16 + g * 12);
      const end = Math.min(t.readUInt32BE(20 + g * 12), 0x10ffff);
      const glyph = t.readUInt32BE(24 + g * 12);
      for (let c = start; c <= end; c++) if (format === 13 ? glyph : glyph + c - start) covered.add(c);
    }
  } else {
    throw new Error(`character map format ${format} is not supported`);
  }
}
