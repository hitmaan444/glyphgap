import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check } from '../src/index.js';
import { GEORGIAN, LATIN, makeFont, project, shop } from './helpers.js';

const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/glyphgap.js', import.meta.url)), ...args], { encoding: 'utf8' });
const chars = (r) => r.missing.map((m) => m.char).sort().join('');
const face = (family, file, extra = '') => `@font-face{font-family:"${family}";src:url(${file});${extra}}`;
const latin = makeFont(LATIN), georgian = makeFont(GEORGIAN);

test('finds the gaps in the example shop', async () => {
  const report = await check({ root: shop });
  const find = (locale, family) => report.results.find((r) => r.locale === locale && r.stack[0] === family);
  assert.equal(report.ok, false);
  assert.deepEqual(report.locales, ['en', 'ka', 'pl']);
  assert.equal(chars(find('ka', 'Inter')), '₾');
  assert.ok(find('ka', 'Permanent Marker').missing.length > 10);
  assert.equal(chars(find('en', 'Permanent Marker')), '');
});

test('counts every font of a stack', async () => {
  const root = await project({
    'a.css': `${face('L', 'l.ttf')}${face('G', 'g.ttf')} body{font-family:L,G,sans-serif} h1{font-family:L}`,
    'l.ttf': latin, 'g.ttf': georgian, 'locales/ka.json': { a: 'Hi გამარჯობა' },
  });
  const report = await check({ root });
  assert.deepEqual(report.results.map((r) => [r.stack.join(), r.missing.length > 0]), [['L', true], ['L,G,sans-serif', false]]);
  assert.equal((await check({ root, ignore: ['L@ka'] })).ok, true);
  assert.equal((await check({ root, ignore: ['@ka'] })).results.length, 0);
});

test('checks capitals only when the CSS makes them', async () => {
  const files = { 'a.css': `${face('G', 'g.ttf')} p{font-family:G}`, 'g.ttf': georgian, 'locales/ka.json': { a: 'კი' } };
  assert.equal((await check({ root: await project(files) })).ok, true);
  files['a.css'] += ' .b{text-transform:uppercase}';
  const root = await project(files);
  const report = await check({ root });
  assert.equal(chars(report.results[0]), 'ᲘᲙ');
  assert.ok(report.results[0].missing.every((m) => m.uppercaseOnly && m.script === 'Georgian capitals'));
  assert.equal((await check({ root, uppercase: false })).ok, true);
});

test('says when unicode-range hides a letter the file has', async () => {
  const root = await project({ 'a.css': face('F', 'f.ttf', 'unicode-range:U+0-7F'), 'f.ttf': makeFont(LATIN + 'ł'), 'locales/pl.json': { a: 'miło' } });
  const [r] = (await check({ root })).results;
  assert.equal(chars(r), 'ł');
  assert.equal(r.missing[0].hiddenByRange, true);
});

test('respects a font set for one language', async () => {
  const root = await project({
    'a.css': `${face('L', 'l.ttf')}${face('G', 'g.ttf')} :root{--font-title:L} :lang(ka){--font-title:G} h1{font-family:var(--font-title)}`,
    'l.ttf': latin, 'g.ttf': georgian, 'locales/ka.json': { a: 'კი' }, 'locales/en.json': { a: 'yes' },
  });
  const report = await check({ root });
  assert.equal(report.ok, true);
  assert.deepEqual(report.results.map((r) => [r.locale, r.stack[0], r.overridden]).sort(), [['en', 'L', false], ['ka', 'G', false], ['ka', 'L', true]]);
});

test('treats symbols and foreign letters as warnings unless strict', async () => {
  const root = await project({ 'a.css': face('L', 'l.ttf'), 'l.ttf': latin, 'locales/en.json': { a: 'Next →', b: 'ქართული' } });
  const report = await check({ root });
  assert.equal(report.ok, true);
  assert.ok(report.results[0].missing.every((m) => m.severity === 'warning'));
  assert.equal((await check({ root, strict: true })).ok, false);
});

test('checks each HTML page with its own fonts', async () => {
  const page = (lang, family, text) => `<html lang="${lang}"><head><style>${face(family, `${family}.ttf`)} body{font-family:${family}}</style></head><body>${text}</body></html>`;
  const root = await project({ 'index.html': page('en', 'L', 'Hello'), 'ka/index.html': page('ka', 'G', 'კი').replace('url(G', 'url(../G'), 'L.ttf': latin, 'G.ttf': georgian });
  const report = await check({ root });
  assert.deepEqual(report.results.map((r) => [r.locale, r.stack[0], r.missing.length]), [['en', 'L', 0], ['ka', 'G', 0]]);
});

test('reads @fontsource imports', async () => {
  const root = await project({
    'src/main.ts': `import '@fontsource/demo';\nimport "@fontsource/absent/400.css";`,
    'node_modules/@fontsource/demo/index.css': face('Demo', './files/d.ttf'), 'node_modules/@fontsource/demo/files/d.ttf': latin,
    'src/a.css': 'body{font-family:Demo}', 'src/locales/pl.json': { a: 'ż' },
  });
  const report = await check({ root });
  assert.equal(chars(report.results[0]), 'ż');
  assert.match(report.notes.join(), /absent.*not installed/);
});

test('reads local fonts of Next.js and data addresses', async () => {
  const root = await project({
    'app/fonts.ts': `import localFont from 'next/font/local';\nexport const brand = localFont({ src: [{ path: './l.ttf', weight: '400' }], variable: '--font-brand' });`,
    'app/l.ttf': latin, 'app/a.css': `${face('Inline', `data:font/ttf;base64,${georgian.toString('base64')}`)}p{font-family:Inline}`,
    'app/b.css': 'h1{font-family:var(--font-brand),Inline}', 'messages/ka.json': { a: 'კი' },
  });
  const report = await check({ root });
  assert.deepEqual(report.results.map((r) => [r.stack.join(), r.missing.length]).sort(), [['Inline', 0], ['brand,Inline', 0]]);
});

test('reads next/font/google', async () => {
  const root = await project({
    'app/layout.tsx': `import { Noto_Sans as Noto } from 'next/font/google';\nconst noto = Noto({ subsets: ['latin'], weight: ['500'], variable: '--font-noto' });`,
    'app/a.css': 'body{font-family:var(--font-noto),sans-serif}', 'messages/ka.json': { a: 'კი' },
  });
  assert.deepEqual((await check({ root })).googleFonts, ['Noto Sans']);
  let asked;
  const fetch = async (url) => (url.includes('googleapis') ? (asked = new URL(url).searchParams.get('family'), new Response(face('Noto Sans', 'https://fonts.gstatic.com/x.ttf'))) : new Response(latin));
  const report = await check({ root, online: true, fetch });
  assert.equal(asked, 'Noto Sans:wght@500');
  assert.deepEqual(report.results.map((r) => [r.stack.join(), r.missing.length, r.fallback]), [['Noto Sans,sans-serif', 2, true]]);
});

test('tells single missing letters from a whole missing alphabet', async () => {
  const root = await project({ 'a.css': face('L', 'l.ttf'), 'l.ttf': latin, 'locales/ka.json': { a: 'კი' }, 'locales/pl.json': { a: 'Łódź' } });
  const report = await check({ root });
  assert.deepEqual(report.results.map((r) => [r.locale, r.fallback]), [['ka', true], ['pl', false]]);
  const lenient = await check({ root, allowFallback: true });
  assert.equal(lenient.ok, false);
  assert.equal((await check({ root, allowFallback: true, locales: ['ka'] })).ok, true);
});

test('never passes in silence when it could not check', async () => {
  const google = await project({ 'index.html': '<html lang="ka"><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter&amp;display=swap"></head><body style="font-family:Inter">კი</body></html>' });
  const offline = cli(google);
  assert.equal(offline.status, 2);
  assert.match(offline.stdout, /Google Fonts: Inter.*--online/);

  const broken = await check({ root: await project({ 'a.css': `${face('Gone', 'gone.woff2')}${face('Bad', 'bad.woff2')}`, 'bad.woff2': '<html>404</html>', 'locales/ka.json': { a: 'კი' } }) });
  assert.equal(broken.results.length, 0);
  assert.deepEqual(broken.skipped.map((s) => s.stack).sort(), ['Bad', 'Gone']);
});

test('downloads only the Google font files it needs', async () => {
  const root = await project({ 'index.html': '<html lang="ka"><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Two"></head><body>კი</body></html>' });
  const calls = [];
  const fetch = async (url) => {
    calls.push(String(url));
    if (url.includes('googleapis')) return new Response(`${face('Two', 'https://fonts.gstatic.com/l.ttf', 'unicode-range:U+0-FF')}${face('Two', 'https://fonts.gstatic.com/g.ttf', 'unicode-range:U+10A0-10FF')}${face('Two', 'https://evil.example/x.ttf')}`);
    return new Response(georgian);
  };
  const report = await check({ root, online: true, fetch });
  assert.equal(report.ok, true);
  assert.deepEqual(calls.slice(1), ['https://fonts.gstatic.com/g.ttf']);
});

test('skips icon and monospace fonts, and says so', async () => {
  const root = await project({ 'a.css': `${face('Pics', 'p.ttf')}${face('Code', 'l.ttf')} i{font-family:Pics} code{font-family:Code,monospace}`, 'p.ttf': makeFont('\ue001\ue002'), 'l.ttf': latin, 'locales/ka.json': { a: 'კი' } });
  const report = await check({ root });
  assert.deepEqual(report.skipped.map((s) => s.reason.split(',')[0]).sort(), ['icon font', 'monospace']);
});

test('command line: exit codes and JSON', () => {
  const found = cli(shop);
  assert.equal(found.status, 1);
  assert.match(found.stdout, /₾/);
  assert.equal(cli(shop, '--locale', 'en').status, 0);
  assert.equal(JSON.parse(cli(shop, '--json').stdout).ok, false);
  assert.equal(cli('no-such-folder').status, 2);
  assert.equal(cli('--nope').status, 2);
  assert.equal(cli('--help').status, 0);
});
