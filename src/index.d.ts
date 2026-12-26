export interface CheckOptions {
  /** Project folder. Default: the current folder. */
  root?: string;
  /** Download Google Fonts that the project links to. Default: false. */
  online?: boolean;
  /** Also check the text in capitals. "auto" does so when the project uses text-transform: uppercase. */
  uppercase?: boolean | 'auto';
  /** Check emoji too. Default: false, because browsers use the system's emoji font. */
  emoji?: boolean;
  /** Check monospace stacks too. Default: false. */
  mono?: boolean;
  /** Let symbols and letters of other languages fail the check too. Default: false. */
  strict?: boolean;
  /** Accept fonts that have none of a language's letters, so that whole words use the next font. Default: false. */
  allowFallback?: boolean;
  /** Only these languages, such as ["ka", "pl"]. */
  locales?: string[];
  /** Combinations that are fine as they are: "Family", "@locale" or "Family@locale". */
  ignore?: string[];
  /** Replacement for the built-in fetch, used with `online`. */
  fetch?: typeof globalThis.fetch;
}

export interface MissingCharacter {
  char: string;
  /** Such as "U+10D0". */
  code: string;
  script: string;
  /** Warnings are symbols such as arrows, and letters the language does not use itself. */
  severity: 'error' | 'warning';
  count: number;
  /** Only needed when the text is shown in capitals. */
  uppercaseOnly: boolean;
  /** The font file has it, but the unicode-range in CSS leaves it out. */
  hiddenByRange: boolean;
  examples: { file: string; key: string }[];
}

export interface StackResult {
  stack: string[];
  locale: string;
  /** A :lang() or [lang] rule sets another font for this language, so gaps here do not fail the check. */
  overridden: boolean;
  /** Number of different characters checked. */
  checked: number;
  /** The font has none of the language's own letters: whole words, not single letters, use another font. */
  fallback: boolean;
  missing: MissingCharacter[];
  files: string[];
}

export interface Report {
  ok: boolean;
  locales: string[];
  results: StackResult[];
  skipped: { stack: string; reason: string }[];
  /** Google Fonts that were not checked because `online` was off. */
  googleFonts: string[];
  notes: string[];
}

export function check(options?: CheckOptions): Promise<Report>;

export function checkFonts(options: {
  /** Paths or contents of font files. */
  fonts: (string | Uint8Array)[];
  text?: string;
  /** Language code from data/languages.json. */
  language?: string;
  emoji?: boolean;
}): Promise<{ ok: boolean; checked: number; missing: Pick<MissingCharacter, 'char' | 'code' | 'script'>[] }>;

/** Code points a TTF, OTF, WOFF or WOFF2 file can draw. */
export function readCoverage(bytes: Uint8Array): Set<number>;
