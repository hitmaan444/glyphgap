# glyphgap

**Find the letters your website's font is missing, in every language you translate to.**

Your English pages look right. Then someone opens the Polish ones and sees `Łódź` with two letters in another font, or the Georgian ones, where the price has no `₾`. Browsers hide this: they quietly borrow a letter from a system font, or draw an empty box.

glyphgap reads your CSS, your font files and your translations, and tells you which letters are missing, before your visitors do.

```
$ npx github:hitmaan444/glyphgap

gap  ka  Inter, Noto Sans Georgian, sans-serif
     1 of 34 characters not in the web font
     Currency signs: ₾
     First seen in locales/ka.json, "cart.total"

gap  pl  Inter, Noto Sans Georgian, sans-serif
     6 of 38 characters not in the web font
     Latin: Ż ż Ą ą Ł ł
     First seen in locales/pl.json, "title"

gap  ka  Permanent Marker, cursive
     Has none, or almost none, of the letters of this language, so whole words use another font.
```

No dependencies, no browser, nothing sent anywhere. Needs Node.js 22 or newer.

The commands below run it straight from this repository. It is not on npm yet.

## Use it

```sh
npx github:hitmaan444/glyphgap            # check the project in this folder
npx github:hitmaan444/glyphgap --online   # also check Google Fonts, by downloading them
```

In CI, it exits with 1 when it finds a gap:

```yaml
- run: npx --yes github:hitmaan444/glyphgap --online
```

Check a font before you choose it, against a language or your own text:

```sh
npx github:hitmaan444/glyphgap MyFont.woff2 --lang ka
npx github:hitmaan444/glyphgap MyFont.woff2 --text "Zażółć gęślą jaźń"
```

Clone this repository to try it on the example: `node bin/glyphgap.js examples/shop`

## What it reads

| | |
|---|---|
| **Fonts** | `@font-face` in CSS, SCSS, Less, Vue, Svelte and Astro files, `@fontsource` packages, `next/font/local`, and with `--online` Google Fonts and `next/font/google` |
| **Font files** | WOFF2, WOFF, TTF, OTF, including `data:` addresses |
| **Text** | JSON and ARB files in folders such as `locales/`, `messages/` or `i18n/`, `.po` files, and HTML pages with a `lang` attribute |

It works out the details that make this hard to check by eye:

- **The whole stack counts.** With `font-family: Inter, "Noto Sans Georgian"`, a letter is only missing when neither font has it. CSS variables are followed.
- **`unicode-range` counts.** If the file has the letter but the CSS leaves it out, glyphgap says so.
- **Capitals count.** If your CSS uses `text-transform: uppercase`, the capitals are checked too. In Georgian those are separate characters that many fonts lack.
- **`:lang(ka)` counts.** A font set for one language replaces the general one for it.
- **Accents count.** `é` may be drawn from one glyph or from `e` and an accent in the same file, as browsers do.

Arrows, check marks and letters from another language's name in a menu are shown as notes and do not fail the check. Use `--strict` if they should.

## Options

| | |
|---|---|
| `--online` | Download and check Google Fonts |
| `--locale <code>` | Only this language, can be repeated |
| `--ignore <rule>` | Accept a gap: `"Family"`, `"@locale"` or `"Family@locale"`, where the family is the first in the stack |
| `--allow-fallback` | Accept fonts that have none of a language's letters, when whole words use the next font on purpose |
| `--uppercase`, `--no-uppercase` | Always or never check capitals |
| `--strict` | Let symbols and foreign letters fail too |
| `--mono`, `--emoji` | Include monospace stacks, or emoji |
| `--json` | The full report for other tools |

Exit codes: `0` no gaps, `1` gaps found, `2` nothing could be checked. It never passes in silence because it found nothing to read.

## From code

```sh
npm install --save-dev github:hitmaan444/glyphgap
```

```js
import { check, checkFonts, readCoverage } from 'glyphgap';

const report = await check({ root: '.', online: true });
if (!report.ok) console.log(report.results);
```

## What it cannot tell you

- It does not know which element shows which text, so every font stack is checked against all the text of a language. If a heading font is only ever used for English, add `--ignore "Heading Font@ka"`.
- It sees which characters a font has, not whether letters join correctly in scripts such as Arabic or Devanagari.
- Bold and italic files of one family are counted together.
- Text that comes from a database or a CMS is not in your files, so it is not checked.

## Help wanted

The most useful thing you can add is your own language. `data/languages.json` lists the letters, quotes and currency sign a font needs for each one, and only someone who reads the language can say whether a list is right. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT, © 2026 BRANTSY. The fonts in `examples/` keep their own licenses, next to the files, and are not part of the npm package.
