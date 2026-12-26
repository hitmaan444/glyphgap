// Decides which characters need a glyph and whether a font set can draw them.

const SKIP = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zs}\p{Zl}\p{Zp}\p{Variation_Selector}]/u;
const EMOJI = /\p{Emoji_Presentation}|\p{Regional_Indicator}|\p{Emoji_Modifier}/u;
const EMOJI_CLUSTER = /\p{Emoji}\uFE0F|\p{Emoji_Presentation}/u;
const segmenter = new Intl.Segmenter('und', { granularity: 'grapheme' });

/** Code points of `text` that a font has to draw, as clusters so that accents can be matched either way. */
export function* clusters(text, { emoji = false } = {}) {
  for (const { segment } of segmenter.segment(text)) {
    if (!emoji && EMOJI_CLUSTER.test(segment)) continue;
    const points = [...segment.normalize('NFC')].filter((c) => !SKIP.test(c) && (emoji || !EMOJI.test(c)));
    if (points.length) yield points;
  }
}

/**
 * Whether one of the faces can draw a character. A browser picks the face by unicode-range first, and then
 * that one file has to hold either the letter itself or its base letter and accents.
 * @param {{cover: Set<number>, range?: number[][] | null}[]} faces
 */
export function canDraw(char, faces, { ignoreRange = false } = {}) {
  const code = char.codePointAt(0);
  const parts = [...char.normalize('NFD')].map((p) => p.codePointAt(0));
  return faces.some(({ cover, range }) => (ignoreRange || !range || inRange(range, code))
    && (cover.has(code) || (parts.length > 1 && parts.every((p) => cover.has(p)))));
}

export const inRange = (ranges, code) => ranges.some(([a, b]) => code >= a && code <= b);

export const codeName = (char) => `U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;

const SCRIPTS = ['Latin', 'Greek', 'Cyrillic', 'Georgian', 'Armenian', 'Hebrew', 'Arabic', 'Devanagari', 'Bengali', 'Gurmukhi',
  'Gujarati', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Thai', 'Lao', 'Khmer', 'Myanmar', 'Tibetan', 'Ethiopic',
  'Mongolian', 'Hangul', 'Hiragana', 'Katakana', 'Han'].map((name) => [name, new RegExp(`\\p{Script=${name}}`, 'u')]);

export function scriptOf(char) {
  if (/[\u1C90-\u1CBF]/.test(char)) return 'Georgian capitals';
  const hit = SCRIPTS.find(([, re]) => re.test(char));
  if (hit) return hit[0];
  if (/\p{Sc}/u.test(char)) return 'Currency signs';
  return 'Punctuation and symbols';
}

const scriptTest = new Map();
/** True for letters a language does not use itself, such as "ქარ" in an English language menu. */
export function isForeignLetter(char, locale) {
  if (!/[\p{L}\p{M}]/u.test(char) || /[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(char)) return false;
  if (!scriptTest.has(locale)) {
    const { script } = new Intl.Locale(locale).maximize();
    const own = { Jpan: 'Hira}\\p{Script=Kana}\\p{Script=Hani', Kore: 'Hang}\\p{Script=Hani', Hans: 'Hani', Hant: 'Hani' }[script] ?? script;
    let re = null;
    try { re = new RegExp(`[\\p{Script=${own}}]`, 'u'); } catch { /* unknown script: treat every letter as its own */ }
    scriptTest.set(locale, re);
  }
  const own = scriptTest.get(locale);
  return own ? !own.test(char) : false;
}

/** Arrows, check marks and other pictures, which often come from a system font on purpose. */
export const isSymbol = (char) => /[\p{So}\p{Sm}\p{Sk}]/u.test(char);
