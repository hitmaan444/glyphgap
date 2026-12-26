import { readFile } from 'node:fs/promises';
import { canDraw, clusters, codeName, isForeignLetter, isSymbol, scriptOf } from './chars.js';
import { readCoverage } from './font.js';
import { Project } from './scan.js';
import { visibleText } from './text.js';

export { readCoverage } from './font.js';

const ICON_FONT = /icon|symbol|awesome|glyphicon|fontello/i;

/**
 * Checks every font stack of a project against its text in every language.
 * @param {import('./index.d.ts').CheckOptions} options
 */
export async function check({ root = '.', online = false, uppercase = 'auto', emoji = false, mono = false, strict = false, allowFallback = false, locales = [], ignore = [], fetch } = {}) {
  const project = new Project(root, { online, fetch });
  const scopes = await project.scan();
  const results = new Map();
  const skipped = new Map();
  const skip = (name, reason) => { if (!skipped.has(name)) skipped.set(name, { stack: name, reason }); };
  const rules = ignore.map(parseIgnore);
  const seenLocales = new Set();

  for (const scope of scopes) {
    const byLocale = Map.groupBy(scope.texts, (t) => t.locale);
    const stacks = scope.allStacks();
    const needs = new Map();
    for (const [locale, texts] of byLocale) {
      if (locales.length && !locales.some((l) => sameLanguage(locale, l))) continue;
      seenLocales.add(locale);
      needs.set(locale, collect(texts, locale, { emoji, uppercase: uppercase === 'auto' ? scope.uppercase : uppercase }));
    }
    const everyCode = [...new Set([...needs.values()].flatMap((n) => [...n.keys()]))].map((c) => c.codePointAt(0));

    for (const stack of stacks) {
      const label = stack.families.join(', ');
      if (stack.mono && !mono) { skip(label, 'monospace, add --mono to include it'); continue; }
      const families = stack.web.map((f) => scope.families.get(f.toLowerCase())).filter(Boolean);
      const broken = families.find((f) => f.errors.size && !f.faces.length);
      if (broken) { skip(label, `${broken.name}: ${[...broken.errors][0]}`); continue; }
      try { if (needs.size) for (const f of families) await project.loadRemote(f.faces, everyCode); }
      catch (e) { skip(label, `${families.map((f) => f.name).join(', ')}: ${e.message}`); continue; }
      const faces = families.flatMap((f) => f.faces).filter((f) => f.cover);
      if (families.every((f) => ICON_FONT.test(f.name) || isIconFont(f))) { skip(label, 'icon font'); continue; }

      for (const [locale, need] of needs) {
        if (stack.languages.length && !stack.languages.some((l) => sameLanguage(locale, l))) continue;
        if (rules.some((r) => r(stack.families, locale))) continue;
        const overridden = !stack.languages.length && stacks.some((s) => s.languages.some((l) => sameLanguage(locale, l)));
        const key = `${label.toLowerCase()}@${locale}`;
        const entry = results.get(key) ?? { stack: stack.families, locale, overridden, characters: new Set(), missing: new Map(), files: new Set() };
        entry.overridden &&= overridden;
        for (const [char, info] of need) {
          entry.characters.add(char);
          if (canDraw(char, faces)) continue;
          const hit = entry.missing.get(char) ?? { char, code: codeName(char), script: scriptOf(char), severity: !strict && (isSymbol(char) || isForeignLetter(char, locale)) ? 'warning' : 'error', count: 0, uppercaseOnly: true, hiddenByRange: canDraw(char, faces, { ignoreRange: true }), examples: [] };
          hit.count += info.count;
          hit.uppercaseOnly &&= info.uppercaseOnly;
          if (hit.examples.length < 3) hit.examples.push(...info.examples.slice(0, 3 - hit.examples.length));
          entry.missing.set(char, hit);
          for (const e of info.examples) entry.files.add(e.file);
        }
        results.set(key, entry);
      }
    }
  }

  const list = [...results.values()].map((r) => {
    const missing = [...r.missing.values()].sort((a, b) => b.count - a.count || a.char.codePointAt(0) - b.char.codePointAt(0));
    const fallback = isWholeFallback(r.characters, missing);
    if (fallback && allowFallback) for (const m of missing) if (!strict) m.severity = 'warning';
    return { stack: r.stack, locale: r.locale, overridden: r.overridden, checked: r.characters.size, fallback, missing, files: [...r.files] };
  });
  return {
    ok: !list.some((r) => !r.overridden && r.missing.some((m) => m.severity === 'error')),
    locales: [...seenLocales].sort(),
    results: list.sort((a, b) => a.locale.localeCompare(b.locale) || b.missing.length - a.missing.length),
    skipped: [...skipped.values()],
    googleFonts: [...project.offlineGoogle],
    notes: [...project.notes],
  };
}

/** Checks font files against a text, or against the alphabet of a language. */
export async function checkFonts({ fonts, text = '', language, emoji = false }) {
  const faces = [];
  for (const f of fonts) faces.push({ cover: readCoverage(typeof f === 'string' ? await readFile(f) : f) });
  const languages = language ? JSON.parse(await readFile(new URL('../data/languages.json', import.meta.url), 'utf8')) : {};
  if (language && !languages[language]) throw new Error(`no alphabet for "${language}" yet. Available: ${Object.keys(languages).join(', ')}`);
  const sample = [text, ...(language ? [languages[language].letters, languages[language].signs] : [])].join(' ');
  const need = collect([{ text: sample, key: '', file: '' }], language ?? 'und', { emoji, uppercase: false, raw: true });
  const missing = [...need.keys()].filter((c) => !canDraw(c, faces));
  return { ok: !missing.length, checked: need.size, missing: missing.map((char) => ({ char, code: codeName(char), script: scriptOf(char) })) };
}

function collect(texts, locale, { emoji, uppercase, raw = false }) {
  const need = new Map();
  const add = (string, t, upper) => {
    for (const points of clusters(string, { emoji })) for (const char of points) {
      let info = need.get(char);
      if (!info) need.set(char, info = { count: 0, uppercaseOnly: upper, examples: [] });
      if (upper && !info.uppercaseOnly) continue;
      if (!upper) info.uppercaseOnly = false;
      info.count++;
      if (info.examples.length < 3 && !info.examples.some((e) => e.key === t.key && e.file === t.file)) info.examples.push({ file: t.file, key: t.key });
    }
  };
  const cleaned = texts.map((t) => [raw ? t.text : visibleText(t.text), t]);
  for (const [string, t] of cleaned) add(string, t, false);
  if (uppercase) for (const [string, t] of cleaned) add(string.toLocaleUpperCase(locale), t, true);
  return need;
}

/**
 * True when the font has almost none of the language's own letters, so whole words are drawn by the next font.
 * When it has some of them, words come out in two fonts, which is what people notice.
 */
function isWholeFallback(characters, missing) {
  const gone = new Set(missing.map((m) => m.char));
  const main = missing.find((m) => m.severity === 'error' && /\p{L}/u.test(m.char));
  if (!main || main.script === 'Latin') return false;
  const same = [...characters].filter((c) => /\p{L}/u.test(c) && scriptOf(c) === main.script);
  return same.filter((c) => gone.has(c)).length >= same.length * 0.8; // Latin fonts often hold a few signs such as π
}

function isIconFont(family) {
  const covered = family.faces.filter((f) => f.cover);
  return covered.length > 0 && !covered.some((f) => { let n = 0; for (const c of f.cover) if (/\p{L}/u.test(String.fromCodePoint(c)) && ++n >= 10) return true; return false; });
}

function sameLanguage(locale, wanted) {
  const a = locale.toLowerCase(), b = wanted.toLowerCase().replace(/_/g, '-');
  return a === b || a.startsWith(`${b}-`);
}

/** "Permanent Marker", "@ka" or "Permanent Marker@ka" */
function parseIgnore(text) {
  const at = text.lastIndexOf('@');
  const family = (at < 0 ? text : text.slice(0, at)).trim().toLowerCase();
  const locale = at < 0 ? '' : text.slice(at + 1).trim();
  return (families, l) => (!family || families[0].toLowerCase() === family) && (!locale || sameLanguage(l, locale));
}
