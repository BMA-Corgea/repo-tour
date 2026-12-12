/**
 * T-107: a small repository with a known change, for the PR plan's tests, and a JSON Schema check small enough to
 * read (no schema library is a dependency here).
 *
 * The change between the tags `base` and `head`:
 *   src/price.ts    modified: `price` takes a rate, `taxOf` is new, `Cart` gains a field (commit message names the file)
 *   src/format.ts   modified: a comment line (commit message names nothing)
 *   README.md       modified: one line
 *   src/util.ts  -> src/numbers.ts   renamed, unchanged
 *   src/old.ts      deleted
 *   src/checkout.ts untouched; it imports price.ts, so it is in the ripple
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'pair', GIT_AUTHOR_EMAIL: 'pair@test.local',
  GIT_COMMITTER_NAME: 'pair', GIT_COMMITTER_EMAIL: 'pair@test.local',
  GIT_CONFIG_NOSYSTEM: '1',
};

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...GIT_ENV },
  });
}

function put(root: string, rel: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
}

export const PRICE_WHY = "price.ts: charge tax on every item, at the cart's rate";

/** Makes the pair in `root` (which must not exist yet, or be empty). */
export function makePair(root: string): void {
  fs.mkdirSync(root, { recursive: true });
  git(root, 'init', '-q');
  put(root, 'src/price.ts', [
    'export function price(items: number[]): number {',
    '  return items.reduce((a, b) => a + b, 0);',
    '}',
    '',
    'export class Cart {',
    '  items: number[] = [];',
    '  total(): number {',
    '    return price(this.items);',
    '  }',
    '}',
    '',
  ].join('\n'));
  put(root, 'src/format.ts', 'export function format(n: number): string {\n  return n.toFixed(2);\n}\n');
  put(root, 'src/checkout.ts', [
    "import { price } from './price';",
    "import { format } from './format';",
    '',
    'export function receipt(items: number[]): string {',
    '  return format(price(items));',
    '}',
    '',
  ].join('\n'));
  put(root, 'src/util.ts', 'export function clamp(n: number, lo: number, hi: number): number {\n  return Math.min(hi, Math.max(lo, n));\n}\n');
  put(root, 'src/old.ts', 'export function legacy(): number {\n  return 1;\n}\n');
  put(root, 'README.md', 'A small shop.\n\nRun it with node.\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'start');
  git(root, 'tag', 'base');

  put(root, 'src/price.ts', [
    'export function price(items: number[], rate: number): number {',
    '  return items.reduce((a, b) => a + b * (1 + rate), 0);',
    '}',
    '',
    'export function taxOf(amount: number, rate: number): number {',
    '  return amount * rate;',
    '}',
    '',
    'export class Cart {',
    '  items: number[] = [];',
    '  rate = 0.2;',
    '  total(): number {',
    '    return price(this.items, this.rate);',
    '  }',
    '}',
    '',
  ].join('\n'));
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', PRICE_WHY);

  put(root, 'src/format.ts', 'export function format(n: number): string {\n  // two places, always\n  return n.toFixed(2);\n}\n');
  put(root, 'README.md', 'A small shop.\n\nRun it with node 22.\n');
  git(root, 'mv', 'src/util.ts', 'src/numbers.ts');
  git(root, 'rm', '-q', 'src/old.ts');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'tidy up spacing');
  git(root, 'tag', 'head');
}

/**
 * The head side's changed lines per file, read straight from `git diff -U0` here, not through repo-tour's own
 * `hunks()`: each `@@ -a,b +c,d @@` header gives start c and count d (a missing count is 1). A count of 0 is a pure
 * deletion, which git places after line c; the plan marks it as the one line c (at least 1), with `added: 0`.
 */
export function headRanges(root: string, file: string, from?: string | null): Array<{ start: number; end: number }> {
  // A rename is named by both paths, or git reads the new one alone as a new file.
  const out = git(root, 'diff', '-U0', '--no-color', '-M', 'base', 'head', '--', file, ...(from ? [from] : []));
  const ranges: Array<{ start: number; end: number }> = [];
  for (const m of out.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const c = Number(m[1]);
    const d = m[2] === undefined ? 1 : Number(m[2]);
    ranges.push(d === 0 ? { start: Math.max(1, c), end: Math.max(1, c) } : { start: c, end: c + d - 1 });
  }
  return ranges;
}

type Schema = Record<string, unknown>;

/**
 * Checks `value` against the subset of JSON Schema that schema/pr-plan.schema.json uses: $ref (to #/$defs), const,
 * enum, oneOf, type (one or a list), required, properties, additionalProperties: false, items, minItems, minimum.
 * Returns one line per problem, with its JSON path; empty when the value fits.
 */
export function validate(schema: Schema, value: unknown, root: Schema = schema, at = '$'): string[] {
  if (typeof schema.$ref === 'string') {
    const name = schema.$ref.replace('#/$defs/', '');
    const target = (root.$defs as Record<string, Schema>)[name];
    if (!target) return [`${at}: unknown $ref ${schema.$ref}`];
    return validate(target, value, root, at);
  }
  const errs: string[] = [];
  if ('const' in schema && value !== schema.const) errs.push(`${at}: expected ${JSON.stringify(schema.const)}`);
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) errs.push(`${at}: ${JSON.stringify(value)} not in enum`);
  if (Array.isArray(schema.oneOf)) {
    const fits = (schema.oneOf as Schema[]).filter((s) => validate(s, value, root, at).length === 0).length;
    if (fits !== 1) errs.push(`${at}: fits ${fits} of oneOf, not 1`);
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type as string[] : [schema.type as string];
    const typeOf = (v: unknown): string[] => {
      if (v === null) return ['null'];
      if (Array.isArray(v)) return ['array'];
      if (typeof v === 'number') return Number.isInteger(v) ? ['integer', 'number'] : ['number'];
      return [typeof v];
    };
    if (!typeOf(value).some((t) => types.includes(t))) errs.push(`${at}: type ${typeOf(value)[0]}, wanted ${types.join('|')}`);
  }
  if (typeof schema.minimum === 'number' && typeof value === 'number' && value < schema.minimum) {
    errs.push(`${at}: ${value} below ${schema.minimum}`);
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) errs.push(`${at}: fewer than ${schema.minItems} items`);
    if (schema.items) value.forEach((v, i) => errs.push(...validate(schema.items as Schema, v, root, `${at}[${i}]`)));
  } else if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const k of (schema.required as string[] | undefined) ?? []) if (!(k in obj)) errs.push(`${at}: missing ${k}`);
    const props = (schema.properties as Record<string, Schema> | undefined) ?? {};
    for (const [k, v] of Object.entries(obj)) {
      if (props[k]) errs.push(...validate(props[k]!, v, root, `${at}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${at}: unexpected ${k}`);
    }
  }
  return errs;
}
