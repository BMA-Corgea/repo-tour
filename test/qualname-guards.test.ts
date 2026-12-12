/**
 * T-106 review 1, findings 2 and 3 — naming never costs a file, and never leaves a broken parser behind.
 *
 * `nameDefinitions` parses on the same runtime `extract()` does, so it keeps T-31's guards: a trap lets go of
 * the runtime and marks the content fatal, a plain error resets the parser, and the caller gets an error that
 * says why. And in `extract()`, a namer that fails costs the file its qualified names, never the file itself:
 * main read every such file, and T-106 must not drop one.
 *
 * A trap is simulated, as test/iterative-walks.test.ts does it: a real one needs a 2 GiB parse.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../src/qualname.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/qualname.js')>();
  return {
    ...real,
    // a namer that fails on one file, the way an unforeseen input would make it
    jsNames: (root: Parameters<typeof real.jsNames>[0], rel: string, text: string) => {
      if (rel.includes('namer-fails')) throw new RangeError('injected by test/qualname-guards.test.ts');
      return real.jsNames(root, rel, text);
    },
  };
});

const { digest } = await import('../src/digest.js');
const { nameDefinitions } = await import('../src/extract.js');

const MARKER = 'T-106: this source makes the parser fail';
const requireHere = createRequire(import.meta.url);

let scratch: string;
beforeAll(() => { scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-tour-t106-guards-')); });
afterAll(() => { fs.rmSync(scratch, { recursive: true, force: true }); });
afterEach(() => { vi.restoreAllMocks(); });

type ParserClass = { prototype: { parse(...args: unknown[]): unknown; reset(): void } };

/** Make the live runtime's `parse` fail on MARKER: with a wasm trap, or with a plain error. Gives the spies. */
function failParses(how: 'trap' | 'throw') {
  const Parser = requireHere('web-tree-sitter').Parser as ParserClass;
  const real = Parser.prototype.parse;
  const parse = vi.spyOn(Parser.prototype, 'parse').mockImplementation(function (this: unknown, ...args: unknown[]) {
    if (typeof args[0] === 'string' && args[0].includes(MARKER)) {
      if (how === 'throw') throw new TypeError('injected by test/qualname-guards.test.ts');
      const trap = new Error('Aborted(). Build with -sASSERTIONS for more info.');
      trap.name = 'RuntimeError';
      throw trap;
    }
    return real.apply(this, args);
  });
  const reset = vi.spyOn(Parser.prototype, 'reset');
  return { parse, reset };
}

describe('T-106: nameDefinitions parses under T-31\'s guards', () => {
  it('a trap: the runtime is let go of, the content is never parsed again, and the error says why', async () => {
    expect((await nameDefinitions('src/ok.ts', 'export function ok() {}')).map((d) => d.id)).toEqual(['src/ok.ts::ok']);
    const before = requireHere('web-tree-sitter');
    const { parse } = failParses('trap');
    const src = `// ${MARKER}\nexport function f() {}\n`;

    await expect(nameDefinitions('src/big.ts', src)).rejects.toThrow(
      'nameDefinitions: src/big.ts: the parser ran out of memory on it (its limit is 2 GiB)');
    const calls = parse.mock.calls.length;
    // the next call loads a fresh runtime, and names as before
    expect((await nameDefinitions('src/ok.ts', 'export function ok() {}')).map((d) => d.id)).toEqual(['src/ok.ts::ok']);
    expect(requireHere('web-tree-sitter'), 'the runtime that trapped was kept').not.toBe(before);
    // the same content again: refused without a parse, for the same reason
    await expect(nameDefinitions('src/big.ts', src)).rejects.toThrow(
      'nameDefinitions: src/big.ts: the parser ran out of memory on it (its limit is 2 GiB)');
    expect(parse.mock.calls.length, 'the content that trapped was parsed again').toBe(calls);
    // and a digest in the same process reads its files
    const root = fs.mkdtempSync(path.join(scratch, 'after-trap-'));
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src/a.ts'), 'export function a() {}\n');
    const result = await digest(root, { write: false });
    expect(result.manifest.unparsed).toEqual([]);
    expect(result.extracts.map((e) => e.symbols.map((s) => s.id))).toEqual([['src/a.ts::a']]);
  });

  it('a plain error: the parser is reset, so the next parse does not start inside this one, and the error says why', async () => {
    await nameDefinitions('src/ok.ts', 'export function ok() {}');
    const { reset } = failParses('throw');
    await expect(nameDefinitions('src/bad.ts', `// ${MARKER}\n`)).rejects.toThrow(
      'nameDefinitions: src/bad.ts: TypeError: injected by test/qualname-guards.test.ts');
    expect(reset, 'the parser was not reset').toHaveBeenCalled();
    expect((await nameDefinitions('src/ok.ts', 'export function ok() {}')).map((d) => d.id)).toEqual(['src/ok.ts::ok']);
  });
});

describe('T-106: a namer that fails costs the file its qualified names, never the file', () => {
  it('the digest reads the file; its symbols keep their plain names, a method under its class (review2/q18)', async () => {
    const root = fs.mkdtempSync(path.join(scratch, 'namer-'));
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src/namer-fails.ts'), 'export function put() {}\nexport class Cart { put() {} }\n');
    fs.writeFileSync(path.join(root, 'src/fine.ts'), 'export class Shop { open() {} }\n');
    const result = await digest(root, { write: false });
    expect(result.manifest.unparsed, 'the file was dropped').toEqual([]);
    const ids = new Map(result.extracts.map((e) => [e.path, e.symbols.map((s) => s.id)] as const));
    // state-map's ids here are `put` (the function) and `Cart.put`: the method never takes the function's id
    expect(ids.get('src/namer-fails.ts')).toEqual(
      ['src/namer-fails.ts::put', 'src/namer-fails.ts::Cart', 'src/namer-fails.ts::Cart.put']);
    expect(ids.get('src/fine.ts')).toEqual(['src/fine.ts::Shop', 'src/fine.ts::Shop.open']);
  });

  it('nameDefinitions says why instead of answering with a guess', async () => {
    await expect(nameDefinitions('src/namer-fails.ts', 'export function add() {}')).rejects.toThrow(
      'nameDefinitions: src/namer-fails.ts: RangeError: injected by test/qualname-guards.test.ts');
  });
});
