import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { checkFonts, readCoverage } from '../src/index.js';
import { font, makeFont } from './helpers.js';

const has = (set, char) => set.has(char.codePointAt(0));

for (const format of [4, 6, 12]) {
  test(`reads character map format ${format}`, () => {
    const covered = readCoverage(makeFont('აბდ', format));
    assert.deepEqual([...covered].sort(), ['ა', 'ბ', 'დ'].map((c) => c.codePointAt(0)));
  });
}

test('reads WOFF, packed and unpacked', () => {
  const sfnt = makeFont('abcdefghij', 12);
  const table = sfnt.subarray(28);
  for (const data of [table, deflateSync(table)]) {
    const head = Buffer.alloc(64);
    head.write('wOFF', 0, 'latin1'); head.writeUInt16BE(1, 12); head.write('cmap', 44, 'latin1');
    head.writeUInt32BE(64, 48); head.writeUInt32BE(data.length, 52); head.writeUInt32BE(table.length, 56);
    assert.equal(readCoverage(Buffer.concat([head, data])).size, 10);
  }
});

test('reads WOFF2', async () => {
  const georgian = readCoverage(await readFile(font('noto-sans-georgian')));
  assert.ok(has(georgian, 'ქ') && has(georgian, 'Ქ') && !has(georgian, '₾') && !has(georgian, 'ж'));
  const latinExt = readCoverage(await readFile(font('inter-latin-ext')));
  assert.ok(has(latinExt, '₾') && has(latinExt, 'ł'));
});

test('refuses files that are not fonts', () => {
  assert.throws(() => readCoverage(Buffer.from('<!doctype html><p>404</p>')), /not a TTF/);
  assert.throws(() => readCoverage(Buffer.alloc(3)), /not a font/);
});

test('checks font files against an alphabet or a text', async () => {
  const one = await checkFonts({ fonts: [font('noto-sans-georgian')], language: 'ka' });
  assert.deepEqual(one.missing.map((m) => m.char).filter((c) => !'„“'.includes(c)), ['₾']);
  assert.equal((await checkFonts({ fonts: [font('noto-sans-georgian'), font('inter-latin'), font('inter-latin-ext')], language: 'ka' })).ok, true);
  // ź is not in the file, but z and the accent are, and browsers put them together.
  assert.equal((await checkFonts({ fonts: [font('inter-latin')], text: 'Łódź' })).missing.map((m) => m.char).join(''), 'Ł');
  await assert.rejects(checkFonts({ fonts: [], language: 'xx' }), /no alphabet/);
});

test('every alphabet pairs small letters with capitals', async () => {
  const languages = JSON.parse(await readFile(new URL('../data/languages.json', import.meta.url), 'utf8'));
  for (const [code, { name, letters, signs }] of Object.entries(languages)) {
    assert.ok(name && signs, code);
    const all = new Set(letters);
    for (const c of letters) {
      const upper = c.toLocaleUpperCase(code);
      if ([...upper].length === 1) assert.ok(all.has(upper), `${code}: ${c} has no ${upper}`);
    }
  }
});
