#!/usr/bin/env node
import { readFile, stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { check, checkFonts } from '../src/index.js';

const HELP = `glyphgap: find the letters your website's font is missing

  glyphgap [folder]                      check a project's fonts against its translations
  glyphgap <font files> --lang ka        check font files against a language's alphabet
  glyphgap <font files> --text "Привет"  check font files against a text

Options
  --online            also check Google Fonts, by downloading them
  --locale <code>     only this language, can be repeated
  --ignore <rule>     accept a gap: "Family", "@locale" or "Family@locale", can be repeated
  --uppercase         always check capitals (default: when the CSS uses them)
  --no-uppercase      never check capitals
  --allow-fallback    accept fonts that have none of a language's letters
  --strict            let symbols and letters of other languages fail too
  --mono              include monospace stacks
  --emoji             include emoji
  --json              print the full report as JSON
  --help, --version

Exit codes: 0 no gaps, 1 gaps found, 2 nothing could be checked or wrong usage`;

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const red = paint(31), green = paint(32), yellow = paint(33), dim = paint(2), bold = paint(1);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function main() {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      online: { type: 'boolean' }, locale: { type: 'string', multiple: true }, ignore: { type: 'string', multiple: true },
      uppercase: { type: 'boolean' }, 'no-uppercase': { type: 'boolean' }, mono: { type: 'boolean' }, emoji: { type: 'boolean' }, strict: { type: 'boolean' }, 'allow-fallback': { type: 'boolean' },
      json: { type: 'boolean' }, lang: { type: 'string' }, text: { type: 'string' },
      help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
    },
  });
  if (o.help) return console.log(HELP), 0;
  if (o.version) return console.log(JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version), 0;

  if (o.lang || o.text !== undefined) {
    if (!positionals.length) throw new Error('name at least one font file');
    const r = await checkFonts({ fonts: positionals, text: o.text, language: o.lang, emoji: o.emoji });
    if (o.json) console.log(JSON.stringify(r, null, 2));
    else if (r.ok) console.log(green(`No gaps: all ${plural(r.checked, 'character')} can be drawn.`));
    else { console.log(red(`${r.missing.length} of ${plural(r.checked, 'character')} missing`)); printMissing(r.missing); }
    return r.ok ? 0 : 1;
  }

  if (positionals.length > 1) throw new Error('give one folder, or add --lang or --text to check font files');
  const root = positionals[0] ?? '.';
  const info = await stat(root).catch(() => null);
  if (!info) throw new Error(`${root} does not exist`);
  if (!info.isDirectory()) throw new Error('to check a font file, add --lang <code> or --text "..."');

  const report = await check({
    root, online: o.online, mono: o.mono, strict: o.strict, allowFallback: o['allow-fallback'], emoji: o.emoji, locales: o.locale, ignore: o.ignore,
    uppercase: o['no-uppercase'] ? false : o.uppercase ? true : 'auto',
  });
  if (o.json) console.log(JSON.stringify(report, null, 2));
  else print(report);
  return report.results.length ? (report.ok ? 0 : 1) : 2;
}

function print(report) {
  const whole = report.results.filter((r) => r.fallback && !r.overridden);
  const noted = report.results.filter((r) => r.missing.length && !r.fallback && !r.overridden && !r.missing.some((m) => m.severity === 'error'));
  const groups = Map.groupBy(report.results.filter((r) => r.missing.length && !whole.includes(r) && !noted.includes(r)),
    (r) => `${r.locale}|${r.overridden}|${r.missing.map((m) => m.char).sort().join('')}`);
  const fails = (r) => !r.overridden && r.missing.some((m) => m.severity === 'error');
  const sorted = [...groups.values()].sort((a, b) => fails(b[0]) - fails(a[0]));
  for (const group of sorted) {
    const r = group[0];
    console.log(`\n${fails(r) ? red('gap ') : yellow('note')} ${bold(r.locale)}  ${group.map((g) => g.stack.join(', ')).join(`\n${' '.repeat(7 + r.locale.length)}`)}`);
    const errors = r.missing.filter((m) => m.severity === 'error');
    const warnings = r.missing.filter((m) => m.severity === 'warning');
    if (errors.length) { console.log(`     ${r.missing.length} of ${plural(r.checked, 'character')} not in the web font`); printMissing(errors, '     '); }
    if (warnings.length) printMissing(warnings, dim(errors.length ? '     also ' : '     '));
    if (errors.length && errors.every((m) => m.uppercaseOnly)) console.log(dim('     Only when the text is shown in capitals (text-transform: uppercase).'));
    if (r.missing.some((m) => m.hiddenByRange)) console.log(dim('     The font file has some of these, but the unicode-range in the CSS leaves them out.'));
    if (r.overridden) console.log(dim('     Your CSS sets another font for this language, so this does not fail the check.'));
    const e = (errors[0] ?? warnings[0]).examples[0];
    if (e) console.log(dim(`     First seen in ${e.file}${e.key ? `, "${e.key}"` : ''}`));
  }
  for (const group of Map.groupBy(whole, (r) => r.stack.join(', ').toLowerCase()).values()) {
    const list = [...new Set(group.map((r) => r.locale))];
    console.log(`\n${group.some(fails) ? red('gap ') : yellow('note')} ${bold(list.join(', '))}  ${group[0].stack.join(', ')}`);
    console.log(`     Has none, or almost none, of the letters of ${list.length === 1 ? 'this language' : 'these languages'}, so whole words use another font.`);
  }
  for (const group of Map.groupBy(noted, (r) => r.stack.join(', ').toLowerCase()).values()) {
    const list = [...new Set(group.map((r) => r.locale))];
    const chars = [...new Set(group.flatMap((r) => r.missing.map((m) => m.char)))];
    console.log(`\n${yellow('note')} ${group[0].stack.join(', ')}`);
    console.log(`     Symbols or foreign letters not in the font: ${chars.slice(0, 30).join(' ')}  ${dim(`(${list.length > 6 ? plural(list.length, 'language') : list.join(', ')})`)}`);
  }
  const waiting = new Set(report.googleFonts);
  const others = report.skipped.filter((s) => !/needs --online$/.test(s.reason));
  if (others.length || waiting.size) console.log(`\n${yellow('Not checked')}`);
  for (const s of others) console.log(`  ${s.stack}  ${dim(`(${s.reason})`)}`);
  if (waiting.size) console.log(`  Google Fonts: ${[...waiting].join(', ')}  ${dim('(add --online)')}`);
  for (const n of report.notes) console.log(dim(`  ${n}`));
  if (!report.results.length) {
    console.log('\nNothing to check: glyphgap needs both a web font and text in a known language.');
    if (!waiting.size) console.log(`Languages found: ${report.locales.join(', ') || 'none'}. It reads locales/, messages/, i18n/ and similar folders, .po files, and HTML pages with a lang attribute.`);
    return;
  }
  const failing = report.results.filter(fails);
  console.log(failing.length
    ? `\n${red(plural(failing.length, 'gap'))} in ${plural(report.results.length, 'font and language pair')}. Those letters use a system font, or show as empty boxes.`
    : `\n${green('No gaps')} in ${plural(report.results.length, 'font and language pair')} (${report.locales.join(', ')}).`);
}

function printMissing(missing, pad = '  ') {
  for (const [script, list] of Map.groupBy(missing, (m) => m.script)) {
    const shown = list.slice(0, 40).map((m) => m.char).join(' ');
    console.log(`${pad}${script}: ${shown}${list.length > 40 ? ` and ${list.length - 40} more` : ''}`);
  }
}

main().then((code) => { process.exitCode = code; }, (e) => {
  console.error(`glyphgap: ${e.message}`);
  process.exitCode = 2;
});
