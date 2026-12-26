import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canDraw, clusters, isForeignLetter } from '../src/chars.js';
import { localeFromPath, textsFromHtml, textsFromJson, textsFromPo, visibleText } from '../src/text.js';

test('finds the language of a translation file', () => {
  const cases = {
    'locales/ka.json': 'ka', 'src/i18n/pt-BR.json': 'pt-BR', 'public/locales/de/common.json': 'de', 'lang/app_zh_CN.arb': 'zh-CN',
    'messages/messages.fr.json': 'fr', '_locales/pt_BR/messages.json': 'pt-BR', 'po/uk.po': 'uk',
    'package.json': null, 'src/data/is.json': null, 'locales/common.json': null, 'i18n/config.json': null,
  };
  for (const [path, locale] of Object.entries(cases)) assert.equal(localeFromPath(path), locale, path);
});

test('reads nested JSON, one file per language or all in one', () => {
  assert.deepEqual(textsFromJson('locales/ka.json', '{"a":{"b":["x","y"]},"@a":{"description":"no"}}').map((t) => [t.key, t.text]), [['a.b.0', 'x'], ['a.b.1', 'y']]);
  assert.deepEqual(textsFromJson('i18n/all.json', '{"en":{"a":"x"},"ka":{"a":"ა"}}').map((t) => [t.locale, t.key]), [['en', 'a'], ['ka', 'a']]);
  assert.deepEqual(textsFromJson('_locales/ka/messages.json', '{"t":{"message":"ა","description":"ж"}}').map((t) => t.text), ['ა']);
});

test('reads PO files', () => {
  const po = 'msgid ""\nmsgstr ""\n"Language: uk\\n"\n\nmsgid "Hi"\nmsgstr ""\n"При"\n"віт"\n\nmsgid "%d day"\nmsgid_plural "%d days"\nmsgstr[0] "день"\nmsgstr[1] "дні"\n\n#~ msgid "Old"\n#~ msgstr "Ж"\n';
  assert.deepEqual(textsFromPo('x.po', po).map((t) => [t.locale, t.text]), [['uk', 'Привіт'], ['uk', 'день'], ['uk', 'дні']]);
});

test('reads HTML pages', () => {
  const texts = textsFromHtml('<html lang="ka"><head><title>T</title></head><body><p>გამა&shy;რჯობა &#8382;</p><script>"ж"</script><style>ж</style></body></html>');
  assert.equal(texts.map((t) => t.text).join('|'), 'გამა რჯობა ₾');
  assert.equal(texts[0].locale, 'ka');
  assert.deepEqual(textsFromHtml('<p>no language</p>'), []);
});

test('leaves out what visitors never see', () => {
  assert.equal(visibleText('<b>ა</b> {name} {{x.y}} %{z} {n, number}').trim(), 'ა');
  assert.match(visibleText('{n, plural, one {დღე} other {დღეები}}'), /დღე.*დღეები/);
});

test('matches accents either way and leaves emoji to the system', () => {
  const face = (s, range = null) => [{ cover: new Set([...s].map((c) => c.codePointAt(0))), range }];
  assert.ok(canDraw('é', face('e\u0301')) && canDraw('é', face('é')) && !canDraw('é', face('e')));
  assert.ok(!canDraw('é', [...face('e'), ...face('\u0301')]), 'both parts have to be in one file');
  assert.ok(!canDraw('ź', face('z\u0301', [[0, 0xff], [0x300, 0x301]])), 'the letter itself decides which file is used');
  assert.deepEqual([...clusters('a\u200d\u00a0👍🏽❤️🇬🇪')], [['a']]);
  assert.deepEqual([...clusters('e\u0301')], [['é']]);
});

test('knows which letters belong to a language', () => {
  assert.equal(isForeignLetter('ქ', 'en'), true);
  assert.equal(isForeignLetter('ქ', 'ka'), false);
  assert.equal(isForeignLetter('a', 'ka'), false);
  for (const c of 'かカ漢ー') assert.equal(isForeignLetter(c, 'ja'), false, c);
  assert.equal(isForeignLetter('한', 'ko'), false);
  assert.equal(isForeignLetter('漢', 'zh-TW'), false);
  assert.equal(isForeignLetter('ж', 'sr-Latn'), true);
});
