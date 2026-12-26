# Contributing

Thanks for helping. Small, focused pull requests are the easiest to review.

## Add or correct a language

1. Open `data/languages.json` and add your language under its [language code](https://www.iana.org/assignments/language-subtag-registry), in alphabetical order.
2. `letters` holds every small letter, a space, then every capital, with accents people really write.
3. `signs` holds the currency sign and the quotation marks used in ordinary text.
4. Run `npm test`. It checks that every small letter has its capital.

Say in the pull request how you know the language.

## Report a wrong result

Open an issue with the command you ran, the output, and the smallest CSS and translation file that show it. If you can, name the font and where it comes from.

## Change the code

- Node.js 22 or newer. There is nothing to install and nothing to build: `npm test` runs everything.
- The tool has no runtime dependencies, and that should stay so.
- A fix comes with a test that fails without it.

By contributing you agree that your work is published under the MIT license.
