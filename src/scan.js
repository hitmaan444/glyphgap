// Walks a project and collects its fonts, font stacks and translated text.
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { inRange } from './chars.js';
import { isGeneric, parseFontFace, parseRules, selectorLanguages, stacksOf } from './css.js';
import { readCoverage } from './font.js';
import { decodeEntities, inLocaleDir, localeFromPath, textsFromHtml, textsFromJson, textsFromPo } from './text.js';

const SKIP_DIRS = new Set(['node_modules', 'bower_components', 'dist', 'build', 'out', 'coverage', 'vendor', 'target', '__tests__', '__snapshots__']);
const STYLE = new Set(['.css', '.scss', '.less', '.pcss']);
const SOURCE = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.vue', '.svelte', '.astro', '.mdx']);
const PUBLIC_DIRS = ['', 'public', 'static', 'src', 'app', 'assets', 'www'];
const MAX_FILE = 5 * 1024 * 1024;
const GOOGLE_CSS = /https:\/\/fonts\.googleapis\.com\/css2?\?[^"'\s)<>\\]+/g;
// Google sends the small per-script WOFF2 files only to browsers it knows.
const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function* walk(dir) {
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) yield* walk(path);
    } else if (entry.isFile()) yield path;
  }
}

const exists = (path) => stat(path).then((s) => s.isFile(), () => false);

export class Project {
  constructor(root, { online = false, fetch = globalThis.fetch } = {}) {
    this.root = resolve(root);
    this.online = online;
    this.fetch = fetch;
    this.files = new Map(); // coverage by file or address
    this.sheets = new Map(); // parsed stylesheet by file or address
    this.notes = new Set();
    this.offlineGoogle = new Set();
  }

  show(path) { return relative(this.root, path).split(sep).join('/') || path; }

  /** @returns scopes: the whole app for translation files, and one per HTML page that names its language */
  async scan() {
    const app = newScope('translations');
    const scopes = [app];
    for await (const path of walk(this.root)) {
      const ext = extname(path).toLowerCase();
      if (!STYLE.has(ext) && !SOURCE.has(ext) && !['.json', '.arb', '.po', '.html', '.htm'].includes(ext)) continue;
      if ((await stat(path)).size > MAX_FILE) { this.notes.add(`${this.show(path)} is over 5 MB and was left out`); continue; }
      if (ext === '.json' || ext === '.arb') {
        const rel = this.show(path);
        if (!localeFromPath(rel) && !inLocaleDir(rel)) continue;
        try { for (const t of textsFromJson(rel, await readFile(path, 'utf8'))) app.texts.push({ ...t, file: rel }); }
        catch { this.notes.add(`${rel} is not valid JSON and was left out`); }
      } else if (ext === '.po') {
        const rel = this.show(path);
        for (const t of textsFromPo(rel, await readFile(path, 'utf8'))) app.texts.push({ ...t, file: rel });
      } else if (STYLE.has(ext)) {
        await this.addSheet(app, path);
      } else {
        const source = await readFile(path, 'utf8');
        if (SOURCE.has(ext)) await this.addSource(app, path, source);
        else await this.addPage(scopes, app, path, source);
      }
    }
    return scopes.filter((s) => s.texts.length || s === app);
  }

  async addPage(scopes, app, path, source) {
    const texts = textsFromHtml(source);
    const page = newScope(this.show(path));
    page.texts = texts.map((t) => ({ ...t, file: this.show(path) }));
    if (texts.length) scopes.push(page);
    // Pages also style the app when translations are loaded into them by script.
    for (const scope of texts.length ? [page, app] : [app]) {
      for (const m of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) await this.addRules(scope, parseRules(m[1]), path);
      for (const m of source.matchAll(/<link\b[^>]*>/gi)) {
        const href = decodeEntities(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[0])?.slice(1).find(Boolean) ?? '');
        if (!/stylesheet/i.test(m[0])) continue;
        if (/^https:\/\/fonts\.googleapis\.com\//.test(href)) await this.addGoogle(scope, href);
        else if (!/^(https?:)?\/\//.test(href)) {
          const file = await this.resolveUrl(href, path);
          if (file && scope !== app) await this.addSheet(scope, file);
        }
      }
      for (const m of source.matchAll(/\sstyle\s*=\s*"([^"]*font[^"]*)"/gi)) await this.addRules(scope, parseRules(`x{${decodeEntities(m[1])}}`), path);
      if (/\bclass\s*=\s*["'][^"']*\buppercase\b/.test(source)) scope.uppercase = true;
    }
  }

  async addSource(scope, path, source) {
    for (const m of source.matchAll(/["'](@fontsource(?:-variable)?\/[\w./-]+)["']/g)) {
      const file = await this.resolvePackage(m[1], dirname(path));
      if (file) await this.addSheet(scope, file);
      else this.notes.add(`${m[1]} is imported but not installed, so it was not checked`);
    }
    for (const m of source.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi)) await this.addRules(scope, parseRules(m[2], { scss: /scss|less/.test(m[1]) }), path);
    for (const m of source.matchAll(GOOGLE_CSS)) await this.addGoogle(scope, m[0]);
    if (/next\/font\/google/.test(source)) await this.addNextGoogle(scope, source);
    if (/next\/font\/local/.test(source)) await this.addNextLocal(scope, path, source);
    if (/\bclass(?:Name)?\s*=\s*\{?["'`][^"'`]*\buppercase\b/.test(source)) scope.uppercase = true;
  }

  async addNextLocal(scope, path, source) {
    for (const m of source.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*localFont\(\s*\{([\s\S]*?)\}\s*\)/g)) {
      const urls = [...m[2].matchAll(/["']([^"']+\.(?:woff2?|ttf|otf))["']/g)].map((u) => u[1]);
      setVariable(scope, m[2], m[1]);
      await this.addFace(scope, { family: m[1], urls, range: null }, path, { all: true });
    }
  }

  /** Next.js: import { Noto_Sans } from 'next/font/google'. It serves every script, whatever `subsets` says. */
  async addNextGoogle(scope, source) {
    for (const m of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']next\/font\/google["']/g)) {
      for (const item of m[1].split(',').map((i) => i.trim()).filter(Boolean)) {
        const [name, alias = name] = item.split(/\s+as\s+/);
        const family = name.replace(/_/g, ' ');
        const options = new RegExp(`\\b${alias}\\(\\s*\\{([\\s\\S]*?)\\}\\s*\\)`).exec(source)?.[1] ?? '';
        const weight = /weight\s*:\s*\[?\s*["'](\d+)/.exec(options)?.[1];
        setVariable(scope, options, family);
        const url = new URL('https://fonts.googleapis.com/css2');
        url.searchParams.set('family', weight ? `${family}:wght@${weight}` : family);
        await this.addGoogle(scope, url.href);
      }
    }
  }

  async addSheet(scope, path) {
    if (scope.seen.has(path)) return;
    scope.seen.add(path);
    if (!this.sheets.has(path)) this.sheets.set(path, parseRules(await readFile(path, 'utf8'), { scss: extname(path) !== '.css' }));
    await this.addRules(scope, this.sheets.get(path), path);
  }

  async addRules(scope, rules, path) {
    for (const rule of rules) {
      if (rule.selector === '@import') {
        const target = /^(?:url\(\s*)?["']?([^"')\s]+)/.exec(rule.declarations[0][1])?.[1];
        if (!target) continue;
        if (/^https:\/\/fonts\.googleapis\.com\//.test(target)) await this.addGoogle(scope, target);
        else if (!/^(https?:)?\/\//.test(target)) {
          const file = await this.resolveUrl(target, path) ?? await this.resolvePackage(target.replace(/^~/, ''), dirname(path));
          if (file && STYLE.has(extname(file))) await this.addSheet(scope, file);
        }
      } else if (/^@font-face/i.test(rule.selector)) {
        const face = parseFontFace(rule);
        if (face) await this.addFace(scope, face, path);
      } else {
        const languages = selectorLanguages(rule.selector);
        for (const [prop, value] of rule.declarations) {
          if (prop.startsWith('--') && !(languages.length && scope.vars.has(prop))) scope.vars.set(prop, value);
          if (/^text-transform$/i.test(prop) && /uppercase|capitalize/i.test(value)) scope.uppercase = true;
        }
        scope.rules.push({ rule, languages, from: this.show(path) });
      }
    }
  }

  async addFace(scope, face, path, { all = false } = {}) {
    const family = scope.family(face.family);
    const usable = face.urls.filter((u) => /^data:|\.(woff2?|ttf|otf|ttc)([?#]|$)/i.test(u));
    let error = face.urls.length ? 'no TTF, OTF, WOFF or WOFF2 file listed' : 'only local() sources';
    for (const url of usable) {
      try {
        const loaded = await this.load(url, path);
        if (loaded) {
          family.faces.push({ cover: loaded, range: face.range });
          error = null;
          if (!all) return;
        } else error = `${url.slice(0, 80)} was not found`;
      } catch (e) { error = `${url.slice(0, 80)}: ${e.message}`; }
    }
    if (error) family.errors.add(error);
  }

  async load(url, from) {
    if (url.startsWith('data:')) {
      const comma = url.indexOf(',');
      const body = url.slice(comma + 1);
      return readCoverage(/;base64/i.test(url.slice(0, comma)) ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body), 'latin1'));
    }
    if (/^(https?:)?\/\//.test(url)) return null;
    const file = await this.resolveUrl(url, from);
    if (!file) return null;
    if (!this.files.has(file)) this.files.set(file, readCoverage(await readFile(file)));
    return this.files.get(file);
  }

  async resolveUrl(url, from) {
    let clean = url.replace(/[?#].*$/, '');
    try { clean = decodeURIComponent(clean); } catch { /* keep as written */ }
    if (!clean) return null;
    const tries = clean.startsWith('/') ? PUBLIC_DIRS.map((d) => join(this.root, d, clean))
      : clean.startsWith('~') ? [] : [resolve(dirname(from), clean), ...PUBLIC_DIRS.map((d) => join(this.root, d, clean))];
    if (/^[@~]\//.test(clean)) tries.push(join(this.root, 'src', clean.slice(2)), join(this.root, clean.slice(2)));
    for (const t of tries) if (await exists(t)) return t;
    return clean.startsWith('~') ? this.resolvePackage(clean.slice(1), dirname(from)) : null;
  }

  async resolvePackage(spec, dir) {
    const parts = spec.split('/');
    const bare = parts.length === (spec.startsWith('@') ? 2 : 1);
    for (let d = dir; ; d = dirname(d)) {
      const base = join(d, 'node_modules', spec);
      for (const t of bare ? [join(base, 'index.css')] : [base, `${base}.css`]) if (await exists(t)) return t;
      if (d === dirname(d)) return null;
    }
  }

  async addGoogle(scope, href) {
    if (scope.seen.has(href)) return;
    scope.seen.add(href);
    const families = [...new URL(href).searchParams.getAll('family')].flatMap((f) => f.split('|')).map((f) => f.split(':')[0]);
    if (!this.online) {
      for (const f of families) { this.offlineGoogle.add(f); scope.family(f).errors.add('Google Fonts, needs --online'); }
      return;
    }
    if (!this.sheets.has(href)) {
      const res = await this.fetch(href, { headers: { 'user-agent': BROWSER } });
      if (!res.ok) {
        this.notes.add(`Google Fonts answered ${res.status} for ${families.join(', ')}`);
        for (const f of families) scope.family(f).errors.add(`Google Fonts answered ${res.status}`);
        return;
      }
      this.sheets.set(href, parseRules(await res.text()));
    }
    for (const rule of this.sheets.get(href)) {
      const face = parseFontFace(rule);
      const url = face?.urls.find((u) => /^https:\/\/fonts\.gstatic\.com\//.test(u));
      if (url) scope.family(face.family).faces.push({ url, range: face.range });
    }
  }

  /** Downloads a Google font file only when some of its characters are needed, as a browser would. */
  async loadRemote(faces, needed) {
    const wanted = faces.filter((f) => f.url && !f.cover && (!f.range || needed.some((c) => inRange(f.range, c))));
    for (const face of wanted) {
      if (!this.files.has(face.url)) {
        const res = await this.fetch(face.url);
        if (!res.ok) throw new Error(`Google Fonts answered ${res.status}`);
        this.files.set(face.url, readCoverage(new Uint8Array(await res.arrayBuffer())));
      }
      face.cover = this.files.get(face.url);
    }
  }
}

/** Remembers which CSS variable next/font puts a font in. */
function setVariable(scope, options, family) {
  const variable = /variable\s*:\s*["'](--[\w-]+)["']/.exec(options)?.[1];
  if (variable) scope.vars.set(variable, `"${family}"`);
}

function newScope(name) {
  return {
    name, texts: [], rules: [], vars: new Map(), families: new Map(), seen: new Set(), uppercase: false,
    family(name) {
      const key = name.toLowerCase();
      if (!this.families.has(key)) this.families.set(key, { name, faces: [], errors: new Set() });
      return this.families.get(key);
    },
    /** Font stacks that include at least one web font. */
    allStacks() {
      const found = new Map();
      const add = (list, languages, from) => {
        const families = [...new Set(list)];
        if (!families.some((f) => this.families.has(f.toLowerCase()))) return;
        const key = `${families.join('|').toLowerCase()}#${languages}`;
        if (!found.has(key)) found.set(key, { families, languages, from });
      };
      for (const { rule, languages, from } of this.rules) for (const s of stacksOf(rule, this.vars)) add(s, languages, from);
      const used = new Set([...found.values()].flatMap((s) => s.families.map((f) => f.toLowerCase())));
      for (const [key, f] of this.families) if (!used.has(key)) add([f.name], [], null);
      const isMono = (f) => /monospace|\bmono\b|code$|consolas|menlo|courier/i.test(f);
      return [...found.values()].map((s) => ({ ...s, mono: s.families.some(isMono), web: s.families.filter((f) => !isGeneric(f)) }));
    },
  };
}
