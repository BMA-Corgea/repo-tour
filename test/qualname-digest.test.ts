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
import { loadCheckpoint } from '../src/checkpoint.js';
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

/** 1-based column, in UTF-8 bytes as state-map counts it, of the first `needle` from `from` on `line` (1-based) of `text`. */
function col(text: string, line: number, needle: string, from = 0): number {
  const l = text.split('\n')[line - 1] ?? '';
  return Buffer.byteLength(l.slice(0, l.indexOf(needle, from)), 'utf8') + 1;
}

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
      'tests/test_shop.py::test_x', // (once: state-map keeps one box per id, the first)
    ]);
    expect(defs.filter((d) => d.name === 'test_x').map((d) => `${d.kind} ${d.line}`), 'the first test_x, once').toEqual(['test 1']);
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
    const second = col(src, 1, 'function go', src.indexOf('function go') + 1);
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

/**
 * Review 1, finding 1: state-map gives a box to each T-58 shape this namer leaves unnamed, and counts it when it
 * splits a repeated name. So a named function that shares its name with one is split too. Each expected list is
 * what `state-map map` gave for the same source (review/p1, p11, p13): the ids repo-tour names, all of them in
 * state-map's map, the hidden boxes' own ids aside.
 */
describe('T-106: a hidden box counts when a name is used twice, as in state-map', () => {
  const cases: Array<{ why: string; file: string; src: string; named: string[]; symbols?: string[] }> = [
    { why: 'a static method, and the same name assigned to the class', file: 'src/a.ts',
      src: 'export class Order { static of() { return 1 } }\nOrder.of = function () { return 2 }\n',
      named: ['src/a.ts::Order', 'src/a.ts::Order.of@1'], symbols: ['src/a.ts::Order', 'src/a.ts::Order.of@1'] },
    { why: 'a method, and this.<name> assigned in the constructor', file: 'src/b.ts',
      src: 'export class Shop {\n  constructor() { this.open = () => 1 }\n  open() { return 2 }\n}\n',
      named: ['src/b.ts::Shop', 'src/b.ts::Shop.constructor', 'src/b.ts::Shop.open@3'],
      symbols: ['src/b.ts::Shop', 'src/b.ts::Shop.constructor', 'src/b.ts::Shop.open@3'] },
    { why: 'a function, and a callback of its name handed over at module level', file: 'src/c.ts',
      src: 'export function handler() { return 1 }\napp.get(\'/\', function handler() { return 2 })\n',
      named: ['src/c.ts::handler@1'], symbols: ['src/c.ts::handler@1'] },
    { why: 'an object\'s method, and the same name assigned to the object', file: 'src/d.ts',
      src: 'export const api = { get() { return 1 } }\napi.get = function () { return 2 }\n',
      named: ['src/d.ts::api.get@1'] },
    { why: 'a static method, and a callback passed to it at module level (named by where it goes)', file: 'src/bus.ts',
      src: 'export class Bus {\n  static on(fn: () => void) { fn() }\n}\nBus.on(() => { console.log(\'ready\') })\n',
      named: ['src/bus.ts::Bus', 'src/bus.ts::Bus.on@2'], symbols: ['src/bus.ts::Bus', 'src/bus.ts::Bus.on@2'] },
    { why: 'an exported function, and a named callback of its name', file: 'src/server.js',
      src: 'export function listen() { return 1 }\nserver.on(\'listening\', function listen() { return 2 })\n',
      named: ['src/server.js::listen@1'], symbols: ['src/server.js::listen@1'] },
    { why: 'this.<name> in a prototype method is the class\'s, as is <class>.<name>', file: 'src/tour.js',
      src: 'function Tour() {}\nTour.prototype.start = function () { this.stop = function () { return 1 } }\n' +
        'Tour.stop = function () { return 2 }\nexport class Tour2 { stop() { return 3 } }\n',
      named: ['src/tour.js::Tour', 'src/tour.js::Tour2', 'src/tour.js::Tour2.stop'] },
    { why: 'an object assigned over a nested one', file: 'src/assign.js',
      src: 'export const app = {\n  routes: { list() { return 1 } },\n}\napp.routes = { list() { return 2 } }\n',
      named: ['src/assign.js::app.routes.list@2'] },
    { why: 'an object a method returns', file: 'src/ret.js',
      src: 'export const a = {\n  b() { return { c() { return 1 } } },\n  b: { c() { return 2 } },\n}\n',
      named: ['src/ret.js::a.b', 'src/ret.js::a.b.c@3'] },
    { why: 'an object an arrow gives back, () => ({…})', file: 'src/arrow.js',
      src: 'export const k = {\n  m: () => ({ n() { return 1 } }),\n  m: { n() { return 2 } },\n}\n',
      named: ['src/arrow.js::k.m', 'src/arrow.js::k.m.n@3'] },
    { why: 'an object kept in a local', file: 'src/local.js',
      src: 'export function f() {\n  { class o { g() { return 1 } } }\n  const o = { g() { return 2 } }\n  return o\n}\n',
      named: ['src/local.js::f', 'src/local.js::f.<locals>.o', 'src/local.js::f.<locals>.o.g@2'] },
  ];
  for (const c of cases) {
    it(c.why, async () => {
      expect(ids(await nameDefinitions(c.file, c.src)), 'nameDefinitions').toEqual(c.named);
      if (c.symbols) {
        const symbols = (await symbolsOf({ [c.file]: c.src })).get(c.file)!;
        expect(symbols.map((s) => s.id).sort(), 'the digest\'s symbols').toEqual(c.symbols);
      }
    });
  }

  it('in a test file nothing is split, so no hidden box is counted there', async () => {
    const src = 'export function handler() { return 1 }\napp.get(\'/\', function handler() { return 2 })\n';
    expect(ids(await nameDefinitions('src/c.test.ts', src))).toEqual(['src/c.test.ts::handler']);
  });
});

describe('T-106 review 1: names state-map reads the same way', () => {
  it(':<column> counts UTF-8 bytes, as py-tree-sitter does (review/p1/src/e.ts)', async () => {
    const src = 'const X = { /* é */ get v() { return 1 }, set v(x) {} };\nconst Y = { get w() { return 1 }, set w(x) {} };\n';
    expect(ids(await nameDefinitions('src/e.ts', src))).toEqual(
      ['src/e.ts::X.v@1:22', 'src/e.ts::X.v@1:44', 'src/e.ts::Y.w@2:13', 'src/e.ts::Y.w@2:35']);
    expect([col(src, 1, 'get v'), col(src, 1, 'set v')], 'the oracle counts bytes too').toEqual([22, 44]);
  });

  it('an escape past U+10FFFF in a key is kept as written; the file is still read and named (review/p5)', async () => {
    const src = "export function keep() { return 1 }\nexport const T = { '\\u{110000}': () => 1 }\nexport function alsoKept() { return 2 }\n";
    expect(ids(await nameDefinitions('src/prod.ts', src))).toEqual(
      ['src/prod.ts::T.\\u{110000}', 'src/prod.ts::alsoKept', 'src/prod.ts::keep']);
    const root = fs.mkdtempSync(path.join(scratch, 'escape-'));
    write(root, 'src/prod.ts', src);
    const result = await digest(root, { write: false });
    expect(result.manifest.unparsed, 'the file was dropped').toEqual([]);
    expect(result.extracts[0]!.symbols.map((s) => s.id)).toEqual(['src/prod.ts::keep', 'src/prod.ts::T', 'src/prod.ts::alsoKept']);
  });

  it('a generator held in a declarator has the id state-map gives it, in the digest too (review/p12)', async () => {
    const files = {
      'src/gen.js': 'export var g = function* () { yield 1 }\nexport function g2() {}\nvar g = 2\n',
      'src/gen2.js': 'export const h = function* () { yield 1 }\nfunction h() {}\n',
    };
    expect(ids(await nameDefinitions('src/gen.js', files['src/gen.js']))).toEqual(['src/gen.js::g', 'src/gen.js::g2']);
    expect(ids(await nameDefinitions('src/gen2.js', files['src/gen2.js']))).toEqual(['src/gen2.js::h@1', 'src/gen2.js::h@2']);
    const byFile = await symbolsOf(files);
    expect(byFile.get('src/gen.js')!.map((s) => `${s.kind} ${s.id}`), 'the kind stays as it was').toEqual(
      ['variable src/gen.js::g', 'function src/gen.js::g2', 'variable src/gen.js::g']);
    expect(byFile.get('src/gen2.js')!.map((s) => `${s.kind} ${s.id}`)).toEqual(
      ['variable src/gen2.js::h@1', 'function src/gen2.js::h@2']);
  });

  it('a language given that has no grammar here is an error, not an empty list', async () => {
    await expect(nameDefinitions('a.ts', 'export function f() {}', 'ts' as never)).rejects.toThrow(
      'nameDefinitions: no grammar for the language "ts"');
    expect(ids(await nameDefinitions('a.ts', 'export function f() {}', 'typescript'))).toEqual(['a.ts::f']);
  });

  it('an id is listed once, at its first definition, as state-map keeps one box (review/p6)', async () => {
    const py = 'import pytest\n\ndef test_a(): pass\ndef test_a(): pass\n';
    expect((await nameDefinitions('tests/test_things.py', py)).map((d) => `${d.id} ${d.line}`)).toEqual(
      ['tests/test_things.py::test_a 3']);
    const js = "it('top', () => {})\ntest('top', () => {})\n";
    expect((await nameDefinitions('src/t.test.ts', js)).map((d) => `${d.id} ${d.line}`)).toEqual(['src/t.test.ts::top 1']);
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

  it('a write cut short leaves the old manifest, so a v1 cache is still refused, never read as v2 (review/p10)', async () => {
    if (process.getuid?.() === 0) return; // (root writes through a read-only folder)
    const root = fs.mkdtempSync(path.join(scratch, 'v1cut-'));
    write(root, 'src/cart.ts', 'export function add() {}\n');
    await digest(root, { write: true });
    const dir = path.join(root, '.repo-tour');
    makeV1(dir);
    write(root, 'src/cart.ts', 'export function add() {}\nexport function remove() {}\n'); // a new blob to write
    fs.chmodSync(path.join(dir, 'files'), 0o555);
    try {
      await digest(root, { write: true }).catch(() => undefined);
    } finally {
      fs.chmodSync(path.join(dir, 'files'), 0o755);
    }
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'digest.json'), 'utf8')).schemaVersion,
      'the manifest says v2 over blobs with no ids').toBe(1);
    expect(() => loadCheckpoint(root)).toThrow(/the digest on disk is schema v1; this build reads v2/);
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

describe('T-106 review 2: the column counts from the start of the file', () => {
  // Each expected id is state-map's own, from `state-map map` on these bytes (review2/q1, review2/q2).
  const files: Record<string, string> = {
    'src/lead.ts': '\n\n\nééé; export const o = { get a() { return 1 }, set a(v) { } };\n',
    'src/bom.ts': '﻿export const o = { get a() { return 1 }, set a(v) { } };\n',
    'src/crlf.ts': '\r\n\r\n  ééé; export const o = { get a() { return 1 }, set a(v) { } };\r\n',
    'src/meth.ts': '\nclass C { é() { return 1 } é() { return 2 } }\n',
  };
  const want: Record<string, string[]> = {
    'src/lead.ts': ['o.a@4:28', 'o.a@4:50'],
    'src/bom.ts': ['o.a@1:23', 'o.a@1:45'],
    'src/crlf.ts': ['o.a@3:30', 'o.a@3:52'],
    'src/meth.ts': ['C.é@2:11', 'C.é@2:29'],
  };

  it('after leading blank lines, a BOM or CRLF lines, a split by :<column> matches state-map', async () => {
    for (const [rel, text] of Object.entries(files)) {
      expect(ids(await nameDefinitions(rel, text)).filter((id) => id.includes('@')), rel).toEqual(
        want[rel]!.map((q) => `${rel}::${q}`));
    }
  });

  it('the digest gives the methods the same ids', async () => {
    const byFile = await symbolsOf({ 'src/meth.ts': files['src/meth.ts']! });
    expect(byFile.get('src/meth.ts')!.filter((s) => s.kind === 'method').map((s) => s.id)).toEqual(
      ['src/meth.ts::C.é@2:11', 'src/meth.ts::C.é@2:29']);
  });
});
