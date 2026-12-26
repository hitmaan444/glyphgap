import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseFontFace, parseRules, parseUnicodeRange, selectorLanguages, stacksOf } from '../src/css.js';

const stacks = (css, vars = {}) => parseRules(css).flatMap((r) => stacksOf(r, new Map(Object.entries(vars))));

test('reads font-family and the font shorthand', () => {
  assert.deepEqual(stacks('a{font-family:"My Font", Arial , sans-serif !important}'), [['My Font', 'Arial', 'sans-serif']]);
  assert.deepEqual(stacks('a{font:italic 700 clamp(1rem, 2vw, 3rem)/1.2 "A B",serif}'), [['A B', 'serif']]);
  assert.deepEqual(stacks('a{font: 16px/1.5 Inter}'), [['Inter']]);
  assert.deepEqual(stacks('a{font:inherit}'), []);
});

test('follows variables, fallbacks and loops', () => {
  assert.deepEqual(stacks('a{font-family:var(--b), serif}', { '--b': '"X", var(--c, Y)' }), [['X', 'Y', 'serif']]);
  assert.deepEqual(stacks('a{font-family:var(--b)}', { '--b': 'var(--b)' }), []);
  assert.deepEqual(stacks('@theme{--font-display:"Satoshi","sans-serif";--font-size-lg:2rem;--font-weight-bold:700}'), [['Satoshi', 'sans-serif']]);
});

test('survives comments, strings, nesting and at-rules', () => {
  const css = `/* a{font-family:No} */ @media (min-width:1px){ .a{ color:red; &:hover{font-family:"One;{}"} } } .b::before{content:"}";font-family:Two}`;
  assert.deepEqual(stacks(css), [['One;{}'], ['Two']]);
  assert.deepEqual(parseRules('// .x{font-family:No}\n.y{font-family:Yes}', { scss: true }).flatMap((r) => stacksOf(r, new Map())), [['Yes']]);
});

test('reads @font-face', () => {
  const [rule] = parseRules(`@font-face{font-family:'Old';src:url(a.eot);src:url("a.eot?#iefix") format("x"),url(a.woff2) format("woff2");unicode-range:U+0-FF,U+4??,U+20BE}`);
  assert.deepEqual(parseFontFace(rule), { family: 'Old', urls: ['a.eot', 'a.eot?#iefix', 'a.woff2'], range: [[0, 255], [0x400, 0x4ff], [0x20be, 0x20be]] });
  assert.equal(parseUnicodeRange('nonsense'), null);
});

test('reads languages from selectors', () => {
  assert.deepEqual(selectorLanguages(':root:lang(ka) h1'), ['ka']);
  assert.deepEqual(selectorLanguages('html[lang="zh-TW"] body, [lang|=ja]'), ['zh-tw', 'ja']);
  assert.deepEqual(selectorLanguages('h1:not(:lang(ka))'), []);
});
