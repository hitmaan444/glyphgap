// Finds the text a site shows in each language.
import { basename, dirname } from 'node:path';

const LOCALE_DIRS = /^(_?locales?|i18n|langs?|languages?|translations?|messages|l10n|intl)$/i;
const names = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });

export function asLocale(text) {
  if (!/^[a-z]{2,3}([-_][a-z0-9]{2,8}){0,2}$/i.test(text)) return null;
  try {
    const locale = new Intl.Locale(text.replace(/_/g, '-'));
    return names.of(locale.language) ? locale.toString() : null;
  } catch { return null; }
}

/** Works out the language of a translation file from its path, or null when it is not one. */
export function localeFromPath(path) {
  const parts = path.split(/[\\/]/);
  const file = parts.pop();
  const stem = file.replace(/\.(json|arb|po|ya?ml|properties)$/i, '');
  const dirAt = parts.findLastIndex((p) => LOCALE_DIRS.test(p));
  if (dirAt < 0 && !/\.(arb|po)$/i.test(file)) return null;
  const own = asLocale(stem) ?? asLocale(stem.split('.').pop()) ?? asLocale(stem.split('.')[0]);
  if (own) return own;
  const tail = /^.+?[_-]([a-z]{2}(?:[-_][a-z]{2,4})?)$/i.exec(stem);
  if (tail && asLocale(tail[1])) return asLocale(tail[1]);
  for (const dir of parts.slice(dirAt + 1).reverse()) if (asLocale(dir)) return asLocale(dir);
  return null;
}

export const inLocaleDir = (path) => dirname(path).split(/[\\/]/).some((p) => LOCALE_DIRS.test(p));

/** @returns {{locale: string|null, key: string, text: string}[]} */
export function textsFromJson(path, source) {
  const data = JSON.parse(source.replace(/^\uFEFF/, ''));
  const locale = localeFromPath(path);
  const out = [];
  const walk = (node, keys, lang) => {
    if (typeof node === 'string') out.push({ locale: lang, key: keys.join('.'), text: node });
    else if (Array.isArray(node)) node.forEach((v, i) => walk(v, [...keys, i], lang));
    else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (k.startsWith('@')) continue; // ARB metadata
        if (/_locales[\\/]/.test(path) && k !== 'message' && keys.length === 1) continue; // browser extensions
        walk(v, [...keys, k], lang);
      }
    }
  };
  if (locale) walk(data, [], locale);
  else if (inLocaleDir(path) && data && typeof data === 'object' && !Array.isArray(data)) {
    // One file with every language in it: { "en": {...}, "ka": {...} }
    const top = Object.keys(data);
    if (top.length && top.every(asLocale)) for (const k of top) walk(data[k], [], asLocale(k));
  }
  return out;
}

export function textsFromPo(path, source) {
  const header = /"Language:\s*([\w-]+)/.exec(source);
  const locale = (header && asLocale(header[1])) ?? localeFromPath(path);
  if (!locale) return [];
  const out = [];
  for (const block of source.split(/\r?\n\s*\r?\n/)) {
    if (/^#~/m.test(block)) continue;
    const read = (name) => [...block.matchAll(new RegExp(`^${name}(?:\\[\\d+\\])?\\s+((?:"(?:\\\\.|[^"\\\\])*"\\s*)+)`, 'gm'))]
      .map((m) => [...m[1].matchAll(/"((?:\\.|[^"\\])*)"/g)].map((s) => s[1].replace(/\\n/g, '\n').replace(/\\(.)/g, '$1')).join(''));
    const id = read('msgid')[0];
    if (id) for (const text of read('msgstr')) if (text) out.push({ locale, key: id.slice(0, 60), text });
  }
  return out;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»', euro: '€', middot: '·', bull: '•', rarr: '→', larr: '←', times: '×', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bdquo: '„', deg: '°', pound: '£' };
export const decodeEntities = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (m, hex, dec, name) => {
  if (name) return ENTITIES[name] ?? ' ';
  const code = parseInt(hex ?? dec, hex ? 16 : 10);
  return code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
});

export function textsFromHtml(source) {
  const lang = /<html\b[^>]*\slang\s*=\s*["']?([\w-]+)/i.exec(source);
  const locale = lang && asLocale(lang[1]);
  if (!locale) return [];
  const body = source.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|template|noscript|svg|head)\b[\s\S]*?<\/\1>/gi, ' ');
  return decodeEntities(body.replace(/<[^>]*>/g, '\n')).split('\n').map((t) => t.trim()).filter(Boolean)
    .map((text) => ({ locale, key: text.length > 40 ? `${text.slice(0, 40)}…` : text, text }));
}

/** Drops placeholders and tags, which visitors never see: {name}, {{name}}, %{name}, %s, <b>. */
export const visibleText = (text) => decodeEntities(text.replace(/<\/?[a-z][^<>]*>/gi, ' ')
  .replace(/%\{[^{}]*\}|%\([^()]*\)[sd]|\{\{[^{}]*\}\}|\{\s*[\w.$-]+\s*(?:,\s*(?:number|date|time)\b[^{}]*)?\}/g, ' '));
