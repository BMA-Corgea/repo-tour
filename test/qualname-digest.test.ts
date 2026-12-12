/**
 * T-106 (RT-2) — every digest symbol carries the name state-map gives it (throughline D-1), and
 * `nameDefinitions` names every definition at any depth.
 *
 * The shared fixture (qualname-fixture.test.ts) holds the contract's main cases. These are the rule cases it
 * does not hold, each written as small source a repository could contain, and the digest's schema move to v2.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { digest, SCHEMA_VERSION } from '../src/digest.js';
import { nameDefinitions } from '../src/extract.js';
import { runPrFlow } from '../src/prflow.js';
import type { Definition, SymbolRecord } from '../src/types.js';

let scratch: string;
beforeAll(() => { scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-tour-t106-')); });
afterAll(() => { fs.rmSync(scratch, { recursive: true, force: true }); });

function write(root: string, rel: string, body: string): void {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), body);
}

/** A folder holding `files`, digested in memory: every symbol, by file. */
async function symbolsOf(files: Record<string, string>): Promise<Map<string, SymbolRecord[]>> {
  const root = fs.mkdtempSync(path.join(scratch, 'tree-'));
  for (const [rel, body] of Object.entries(files)) write(root, rel, body);
  const result = await digest(root, { write: false });
  return new Map(result.extracts.map((e) => [e.path, e.symbols] as const));
}

const ids = (defs: Definition[], ...kinds: Definition['kind'][]): string[] =>
  defs.filter((d) => kinds.length === 0 || kinds.includes(d.kind)).map((d) => d.id).sort();

/** 1-based column of the first `needle` on `line` (1-based) of `text`. */
const col = (text: string, line: number, needle: string, from = 0): number =>
  (text.split('\n')[line - 1] ?? '').indexOf(needle, from) + 1;

describe('T-106: digest symbols carry qualname and id', () => {
  it('every symbol has both, after the six fields it always had and in their order', async () => {
    const byFile = await symbolsOf({
      'shop/orders.py': 'class Order:\n    def total(self):\n        return 1\n\nMAX = 3\n\ndef place():\n    pass\n',
      'src/cart.ts': 'export interface Cart { n: number }\nexport type Id = string;\nexport enum Mode { A }\n' +
        'export const LIMIT = 3;\nexport function add() {}\nexport class Cart2 { put() {} }\nexport const run = () => 1;\n',
    });
    const all = [...byFile.values()].flat();
    expect(all.length).toBe(4 + 8);
    for (const s of all) {
      expect(Object.keys(s), `${s.name}: the record's keys`).toEqual(
        ['name', 'kind', 'line', 'endLine', 'exported', 'doc', 'qualname', 'id']);
    }
    expect(byFile.get('shop/orders.py')!.map((s) => s.id)).toEqual([
      'shop/orders.py::Order', 'shop/orders.py::Order.total', 'shop/orders.py::MAX', 'shop/orders.py::place',
    ]);
    expect(byFile.get('src/cart.ts')!.map((s) => s.id)).toEqual([
      'src/cart.ts::Cart', 'src/cart.ts::Id', 'src/cart.ts::Mode', 'src/cart.ts::LIMIT', 'src/cart.ts::add',
      'src/cart.ts::Cart2', 'src/cart.ts::Cart2.put', 'src/cart.ts::run',
    ]);
  });

  it('the @line rule runs within three groups: a type or a class that shares a name never moves a function\'s id', async () => {
    const src = 'export interface Thing { a: number }\n' + // 1
      'export function make() {}\n' + // 2
      'export const Thing = 3;\n' + // 3
      'export class make {}\n' + // 4
      'export function size() {}\n' + // 5
      'export function size() {}\n'; // 6
    const symbols = (await symbolsOf({ 'src/a.ts': src })).get('src/a.ts')!;
    expect(symbols.map((s) => `${s.kind} ${s.id}`)).toEqual([
      'interface src/a.ts::Thing@1',
      'function src/a.ts::make',
      'variable src/a.ts::Thing@3',
      'class src/a.ts::make',
      'function src/a.ts::size@5',
      'function src/a.ts::size@6',
    ]);
    const defs = await nameDefinitions('src/a.ts', src);
    expect(ids(defs, 'function')).toEqual(['src/a.ts::make', 'src/a.ts::size@5', 'src/a.ts::size@6']);
    expect(ids(defs, 'class')).toEqual(['src/a.ts::make']);
  });
});

describe('T-106: Python rules the fixture does not hold', () => {
  it('a def in each arm of an if/else: each gets @<line>', async () => {
    const src = 'import sys\nif sys.version_info >= (3, 11):\n    def now():\n        return 1\nelse:\n    def now():\n        return 2\n';
    expect(ids(await nameDefinitions('clock.py', src))).toEqual(['clock.py::now@3', 'clock.py::now@6']);
  });

  it('@overload stubs get no function id, the def keeps its plain name, and the digest names the stubs <qualname>@<line>', async () => {
    const src = 'import typing\nfrom typing import overload\n\nclass Box:\n' +
      '    @overload\n    def get(self, i: int) -> int: ...\n' + // 5, 6
      '    @typing.overload\n    def get(self, i: str) -> str: ...\n' + // 7, 8
      '    def get(self, i):\n        def inner():\n            return i\n        return inner()\n'; // 9..12
    const defs = await nameDefinitions('box.py', src);
    expect(ids(defs)).toEqual(['box.py::Box', 'box.py::Box.get', 'box.py::Box.get.<locals>.inner']);
    expect(defs.find((d) => d.qualname === 'Box.get')!.line, 'the def\'s own line').toBe(9);
    const symbols = (await symbolsOf({ 'box.py': src })).get('box.py')!;
    expect(symbols.map((s) => s.id)).toEqual(['box.py::Box', 'box.py::Box.get@5', 'box.py::Box.get@7', 'box.py::Box.get']);
  });

  it('a test file\'s repeated test_x keeps its name; a repeated helper there is split', async () => {
    const src = 'def test_x():\n    assert True\n\ndef test_x():\n    assert True\n\n' +
      'def helper():\n    pass\n\ndef helper():\n    pass\n';
    const defs = await nameDefinitions('tests/test_shop.py', src);
    expect(ids(defs)).toEqual([
      'tests/test_shop.py::helper@10', 'tests/test_shop.py::helper@7',
      'tests/test_shop.py::test_x', 'tests/test_shop.py::test_x',
    ]);
    expect(defs.filter((d) => d.name === 'test_x').map((d) => d.kind)).toEqual(['test', 'test']);
    // the same source outside a test file: every repeat is split
    expect(ids(await nameDefinitions('shop/checks.py', src))).toEqual([
      'shop/checks.py::helper@10', 'shop/checks.py::helper@7', 'shop/checks.py::test_x@1', 'shop/checks.py::test_x@4',
    ]);
  });

  it('a decorated def is split by its first decorator\'s line, and its lines are the def\'s own', async () => {
    const src = 'import functools\n\n@functools.cache\n@staticmethod\ndef area():\n    return 1\n\ndef area():\n    return 2\n';
    const defs = await nameDefinitions('geo.py', src);
    expect(defs.map((d) => [d.id, d.line, d.endLine])).toEqual([['geo.py::area@3', 5, 6], ['geo.py::area@8', 8, 9]]);
  });
});

describe('T-106: TypeScript and JavaScript rules the fixture does not hold', () => {
  it('two of one name on one line get :<column>, and one on its own line only @<line>', async () => {
    const src = 'if (flag) { function go() {} } else { function go() {} }\nfunction go() {}\n';
    const first = col(src, 1, 'function go');
    const second = col(src, 1, 'function go', first);
    expect(ids(await nameDefinitions('src/go.ts', src))).toEqual(
      [`src/go.ts::go@1:${first}`, `src/go.ts::go@1:${second}`, 'src/go.ts::go@2'].sort());
  });

  it('a module-level object, `as const` or plain: its function members and nested objects', async () => {
    const src = 'export const ROUTES = {\n  home: () => \'h\',\n  nested: { deep() { return 1; } },\n} as const;\n' +
      'export const PLAIN = { run: function () { const inner = () => 1; return inner(); } };\n';
    expect(ids(await nameDefinitions('src/routes.ts', src))).toEqual([
      'src/routes.ts::PLAIN.run', 'src/routes.ts::PLAIN.run.<locals>.inner',
      'src/routes.ts::ROUTES.home', 'src/routes.ts::ROUTES.nested.deep',
    ]);
  });

  it('export default class: anonymous is <anonymous>, named keeps its name', async () => {
    expect(ids(await nameDefinitions('src/anon.ts', 'export default class {\n  run() {}\n}\n'))).toEqual(
      ['src/anon.ts::<anonymous>', 'src/anon.ts::<anonymous>.run']);
    expect(ids(await nameDefinitions('src/shop.ts', 'export default class Shop {\n  open() {}\n}\n'))).toEqual(
      ['src/shop.ts::Shop', 'src/shop.ts::Shop.open']);
  });

  it('a class expression in a const is named by its own name, else by the const', async () => {
    const src = 'export const Widget = class {\n  draw() {}\n};\nconst W = class Inner {\n  draw() {}\n};\n';
    const defs = await nameDefinitions('src/w.ts', src);
    expect(ids(defs, 'class')).toEqual(['src/w.ts::Inner', 'src/w.ts::Widget']);
    expect(ids(defs, 'method')).toEqual(['src/w.ts::Inner.draw', 'src/w.ts::Widget.draw']);
    const symbols = (await symbolsOf({ 'src/w.ts': src })).get('src/w.ts')!;
    expect(symbols.map((s) => `${s.kind} ${s.id}`)).toEqual(['variable src/w.ts::Widget', 'variable src/w.ts::W']);
  });

  it('in a test file: tests and hooks by their describe path, and a helper inside a test', async () => {
    const src = "import { describe, it, beforeEach, expect } from 'vitest';\n" +
      "describe('cart', () => {\n" +
      '  beforeEach(() => {});\n' +
      "  it('adds', () => {\n" +
      '    const helper = () => 1;\n' +
      '    expect(helper()).toBe(1);\n' +
      '  });\n' +
      "  it.each([1, 2])('takes %i', (n) => {});\n" +
      "  describe.skip('empty', () => { test.only(`is ${'\\u0041'}\\n`, () => {}); });\n" +
      '});\n';
    const defs = await nameDefinitions('src/cart.test.ts', src);
    expect(defs.map((d) => `${d.kind} ${d.id}`).sort()).toEqual([
      'function src/cart.test.ts::cart > adds.<locals>.helper',
      'hook src/cart.test.ts::cart > beforeEach',
      'test src/cart.test.ts::cart > adds',
      // state-map's `_string` reads the literal's whole text, a substitution's text included
      "test src/cart.test.ts::cart > empty > is ${'A'}\n",
      'test src/cart.test.ts::cart > takes %i',
    ].sort());
  });

  it('a bare \\u or \\x in a test\'s name is read as the letter, never thrown on', async () => {
    const defs = await nameDefinitions('src/odd.test.ts', "it('a\\u b', () => {});\nit(\"c\\x\", () => {});\n");
    expect(ids(defs)).toEqual(['src/odd.test.ts::au b', 'src/odd.test.ts::cx']);
  });

  it('a .js class field holding a function is a method; a plain field is nothing', async () => {
    const src = 'export class W {\n  onClick = () => 1;\n  static make = function () {};\n  plain = 3;\n}\n';
    const defs = await nameDefinitions('src/w.js', src);
    expect(defs.map((d) => `${d.kind} ${d.id}`)).toEqual(['class src/w.js::W', 'method src/w.js::W.onClick', 'method src/w.js::W.make']);
  });

  it('an IIFE is transparent: a function in its body is named as if at the top', async () => {
    const src = '(function () {\n  function boot() {}\n  boot();\n})();\n(() => {\n  const start = () => 1;\n})();\n';
    expect(ids(await nameDefinitions('src/main.js', src))).toEqual(['src/main.js::boot', 'src/main.js::start']);
    const symbols = (await symbolsOf({ 'src/main.js': src })).get('src/main.js')!;
    expect(symbols.map((s) => s.id)).toContain('src/main.js::boot');
  });

  it('a file of a language with no grammar here names nothing; the language can be given', async () => {
    expect(await nameDefinitions('notes.md', '# hi\n')).toEqual([]);
    expect(ids(await nameDefinitions('script', 'def go():\n    pass\n', 'python'))).toEqual(['script::go']);
  });
});

describe('T-106: the digest moves to schema v2', () => {
  function git(cwd: string, ...args: string[]): string {
    return execFileSync('git', ['-C', cwd, '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  /** Make the cache in `dir` look as a v1 build left it: schema 1, and no qualname or id on any symbol. */
  function makeV1(dir: string): void {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'digest.json'), 'utf8'));
    manifest.schemaVersion = 1;
    fs.writeFileSync(path.join(dir, 'digest.json'), JSON.stringify(manifest, null, 2));
    for (const f of fs.readdirSync(path.join(dir, 'files'))) {
      const file = path.join(dir, 'files', f);
      const blob = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const s of blob.extract?.symbols ?? []) { delete s.qualname; delete s.id; }
      fs.writeFileSync(file, JSON.stringify(blob, null, 2));
    }
  }

  function blobs(dir: string): Array<{ extract: { symbols: SymbolRecord[] } | null }> {
    return fs.readdirSync(path.join(dir, 'files')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, 'files', f), 'utf8')));
  }

  it('the schema is 2', () => {
    expect(SCHEMA_VERSION).toBe(2);
  });

  it('a digest run over an old v1 cache writes v2, and every blob\'s symbols carry ids', async () => {
    const root = fs.mkdtempSync(path.join(scratch, 'v1cache-'));
    write(root, 'shop/orders.py', 'class Order:\n    def total(self):\n        return 1\n');
    write(root, 'src/cart.ts', 'export function add() {}\nexport class Cart { put() {} }\n');
    await digest(root, { write: true });
    const dir = path.join(root, '.repo-tour');
    makeV1(dir);
    expect(blobs(dir).flatMap((b) => b.extract?.symbols ?? []).every((s) => s.id === undefined), 'the v1 cache was made').toBe(true);

    const again = await digest(root, { write: true });
    expect(again.plan, 'the second run saw the old cache').not.toBeNull();
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'digest.json'), 'utf8')).schemaVersion).toBe(2);
    const symbols = blobs(dir).flatMap((b) => b.extract?.symbols ?? []);
    expect(symbols.map((s) => s.id).sort(), 'a blob kept from the v1 cache has no ids').toEqual([
      'shop/orders.py::Order', 'shop/orders.py::Order.total', 'src/cart.ts::Cart', 'src/cart.ts::Cart.put', 'src/cart.ts::add',
    ]);
  });

  it('pr on a v1 digest gives the existing refusal', async () => {
    const root = fs.mkdtempSync(path.join(scratch, 'v1pr-'));
    git(root, 'init', '-q');
    git(root, 'checkout', '-q', '-b', 'main');
    git(root, 'config', 'user.email', 'test@example.com');
    git(root, 'config', 'user.name', 'repo-tour test');
    write(root, '.gitignore', '.repo-tour/\n');
    write(root, 'src/cart.ts', 'export function add() {}\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'base');
    const base = git(root, 'rev-parse', 'HEAD');
    git(root, 'checkout', '-q', '-b', 'feature');
    write(root, 'src/cart.ts', 'export function add() {}\nexport function remove() {}\n');
    git(root, 'commit', '-q', '-am', 'the change');
    const head = git(root, 'rev-parse', 'HEAD');
    git(root, 'checkout', '-q', 'main');
    await digest(root, { write: true });
    makeV1(path.join(root, '.repo-tour'));

    await expect(runPrFlow(root, { base, head, interpret: false }), 'pr read a v1 digest').rejects.toThrow(
      /the digest on disk is schema v1; this build reads v2\.[^]*Run: {2}repo-tour digest \./);
  });
});
