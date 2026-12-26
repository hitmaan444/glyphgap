// A small CSS reader: just enough to find @font-face blocks, font stacks and uppercase text.

const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif',
  'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong', 'inherit', 'initial', 'unset', 'revert', 'revert-layer', '-apple-system', 'blinkmacsystemfont']);

export const isGeneric = (family) => GENERIC.has(family.toLowerCase());

/** Splits CSS into flat rules: { selector, declarations: [[property, value]] }. Handles nesting and at-rules. */
export function parseRules(css, { scss = false } = {}) {
  css = css.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|url\(\s*[^"')][^)]*\))|\/\*[\s\S]*?(?:\*\/|$)/g, (m, keep) => keep ?? ' ');
  if (scss) css = css.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|url\([^)]*\))|\/\/[^\n]*/g, (m, keep) => keep ?? ' ');
  const rules = [];
  const stack = [{ selector: '', declarations: [] }];
  let text = '';
  const flush = () => {
    const at = text.indexOf(':');
    const top = stack[stack.length - 1];
    if (at > 0 && !/^\s*@/.test(text)) top.declarations.push([text.slice(0, at).trim(), text.slice(at + 1).trim()]);
    else if (/^\s*@import\b/i.test(text)) rules.push({ selector: '@import', declarations: [['src', text.trim().slice(7).trim()]] });
    text = '';
  };
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== c) j += css[j] === '\\' ? 2 : 1;
      text += css.slice(i, j + 1);
      i = j;
    } else if (c === '(') {
      let depth = 1, j = i + 1;
      for (; j < css.length && depth; j++) {
        if (css[j] === '"' || css[j] === "'") {
          const q = css[j++];
          while (j < css.length && css[j] !== q) j += css[j] === '\\' ? 2 : 1;
        } else if (css[j] === '(') depth++;
        else if (css[j] === ')') depth--;
      }
      text += css.slice(i, j);
      i = j - 1;
    } else if (c === '{') {
      const own = text.trim();
      const parent = stack[stack.length - 1].selector;
      const selector = own.startsWith('@') && !/^@font-face/i.test(own) ? parent : parent && !/^@font-face/i.test(own) ? `${parent} ${own}` : own;
      stack.push({ selector, declarations: [] });
      text = '';
    } else if (c === '}') {
      flush();
      if (stack.length > 1) rules.push(stack.pop());
    } else if (c === ';') flush();
    else text += c;
  }
  flush();
  while (stack.length) rules.push(stack.pop());
  return rules.filter((r) => r.declarations.length);
}

/** Splits on commas that are not inside quotes or brackets. */
export function splitList(value) {
  const parts = [];
  let depth = 0, quote = '', text = '';
  for (const c of value) {
    if (quote) { if (c === quote) quote = ''; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && !depth) { parts.push(text.trim()); text = ''; continue; }
    text += c;
  }
  if (text.trim()) parts.push(text.trim());
  return parts;
}

export const unquote = (s) => s.trim().replace(/^(["'])([\s\S]*)\1$/, '$2').replace(/\s+/g, ' ');

/** "U+0-FF, U+4??" to [[0, 255], [0x400, 0x4ff]] */
export function parseUnicodeRange(value) {
  const ranges = [];
  for (const part of value.split(',')) {
    const m = /^\s*u\+([0-9a-f?]+)(?:-([0-9a-f]+))?\s*$/i.exec(part);
    if (!m) continue;
    ranges.push(m[2] ? [parseInt(m[1], 16), parseInt(m[2], 16)]
      : [parseInt(m[1].replace(/\?/g, '0'), 16), parseInt(m[1].replace(/\?/g, 'f'), 16)]);
  }
  return ranges.length ? ranges : null;
}

export function parseFontFace(rule) {
  const d = Object.fromEntries(rule.declarations.map(([k, v]) => [k.toLowerCase(), v]));
  if (!d['font-family'] || !d.src) return null;
  // Every src declaration counts: old stylesheets list the .eot first in one of its own.
  const urls = rule.declarations.filter(([k]) => k.toLowerCase() === 'src')
    .flatMap(([, v]) => [...v.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi)].map((m) => m[1] ?? m[2] ?? m[3]));
  return { family: unquote(d['font-family']), urls, range: d['unicode-range'] ? parseUnicodeRange(d['unicode-range']) : null };
}

const LANG = /:lang\(\s*["']?([a-z]{2,3}(?:-[a-z0-9]+)*)["']?|\[(?:xml\\?:)?lang[|~^]?=["']?([a-z]{2,3}(?:-[a-z0-9]+)*)["']?\]/gi;

export function selectorLanguages(selector) {
  return [...selector.replace(/:not\([^)]*\)/g, '').matchAll(LANG)].map((m) => (m[1] ?? m[2]).toLowerCase());
}

const FONT_SHORTHAND = /(?:^|\s)(?:[\d.]+(?:[a-z]+|%)|(?:xx?-|xxx-)?(?:small|large)|medium|smaller|larger|(?:calc|clamp|min|max|var)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))(?:\s*\/\s*(?:[\w.%-]+(?:\([^)]*\))?))?\s+(.+)$/i;

/** Font stacks named by a rule, with var() resolved from `vars`. */
export function stacksOf(rule, vars) {
  const out = [];
  for (const [prop, raw] of rule.declarations) {
    const p = prop.toLowerCase();
    const value = raw.replace(/\s*!important\s*$/i, '');
    if (p === 'font-family') out.push(value);
    else if (p === 'font') { const m = FONT_SHORTHAND.exec(value); if (m) out.push(m[1]); }
    else if (p.startsWith('--') && /font|typeface|family/.test(p) && !/size|weight|style|feature|variation|display$|stretch|--.*(line|letter)/.test(p.replace(/^--font-display$/, '--font'))) out.push(value);
  }
  return out.map((v) => resolveStack(v, vars)).filter((s) => s.length);
}

export function resolveStack(value, vars, depth = 0) {
  if (depth > 8) return [];
  return splitList(value).flatMap((part) => {
    const m = /^var\(\s*(--[\w-]+)\s*(?:,([\s\S]*))?\)$/.exec(part);
    if (!m) return !/^["']/.test(part) && /[()#$@{}]|^[\d.]/.test(part) ? [] : [unquote(part)];
    const next = vars.get(m[1]) ?? m[2];
    return next ? resolveStack(next, vars, depth + 1) : [];
  }).filter(Boolean);
}
