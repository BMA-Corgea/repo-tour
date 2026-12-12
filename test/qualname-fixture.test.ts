/**
 * T-106 (RT-2) — the shared fixture of throughline's D-1, byte for byte.
 *
 * `test/fixtures/qualname/` is a copy of `throughline/fixtures/qualname/`. state-map passes the same
 * fixture, so the two tools give one function one name. The copy is checked against D-1's sha256 table
 * first: a fixture edited here, and not in throughline and state-map with it, fails before anything else.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { digest } from '../src/digest.js';
import { nameDefinitions } from '../src/extract.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'qualname');

/** throughline kb/decisions.md D-1, "The shared fixture". */
const D1_SHA256: Record<string, string> = {
  'py/shop/orders.py': 'e2561ed60718cce66e64535c708294aedd40f645bbb85c59104075ecd60db822',
  'ts/src/orders.ts': '0049e376b1ad3912eb6f51cbf034c8514600335f2d0aa521f54fc5159794c2ff',
  'ts/src/anon-default.ts': '63417d5bb85f54d0a47530579a79f26baf76b23a21b9beb7a1712c580b23f381',
  'ts/src/named-default.ts': 'c1f7920e38c399da0549ef9625fedf109ee87ffcd376bcc851cbfad31c56c8a5',
  'expected.json': 'e9664f75d5b67e8d772691d3b63b88e664327398cdeb957299b8369f87ac1826',
};

interface Side { functions: string[]; classes: string[]; unnamed: string[] }
const expected = JSON.parse(fs.readFileSync(path.join(FIXTURE, 'expected.json'), 'utf8')) as { py: Side; ts: Side };

/** Every file under `dir`, as a path relative to it. */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const todo = [''];
  while (todo.length) {
    const rel = todo.pop()!;
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) todo.push(r);
      else out.push(r);
    }
  }
  return out.sort();
}

async function definitionsOf(side: 'py' | 'ts') {
  const dir = path.join(FIXTURE, side);
  const all = [];
  for (const rel of filesUnder(dir)) all.push(...await nameDefinitions(rel, fs.readFileSync(path.join(dir, rel), 'utf8')));
  return all;
}

const sorted = (xs: Iterable<string>): string[] => [...new Set(xs)].sort();

describe('T-106: the fixture is D-1\'s, byte for byte', () => {
  for (const [rel, sha] of Object.entries(D1_SHA256)) {
    it(`${rel} has D-1's sha256`, () => {
      const got = crypto.createHash('sha256').update(fs.readFileSync(path.join(FIXTURE, rel))).digest('hex');
      expect(got, `${rel} differs from throughline's fixture: change it there (and in state-map), not here`).toBe(sha);
    });
  }
});

for (const side of ['py', 'ts'] as const) {
  describe(`T-106: nameDefinitions over the fixture's ${side}/`, () => {
    it('names exactly expected.json\'s functions', async () => {
      const defs = await definitionsOf(side);
      const got = sorted(defs.filter((d) => d.kind === 'function' || d.kind === 'method').map((d) => d.id));
      expect(got, 'function and method ids differ from D-1\'s expected.json').toEqual(sorted(expected[side].functions));
    });

    it('names exactly expected.json\'s classes', async () => {
      const defs = await definitionsOf(side);
      const got = sorted(defs.filter((d) => d.kind === 'class').map((d) => d.id));
      expect(got, 'class ids differ from D-1\'s expected.json').toEqual(sorted(expected[side].classes));
    });

    it('gives each definition its own lines, and an id that is its path and its qualname', async () => {
      const defs = await definitionsOf(side);
      expect(defs.length).toBeGreaterThan(0);
      for (const d of defs) {
        expect(d.id.endsWith(`::${d.qualname}`), d.id).toBe(true);
        expect(d.line, d.id).toBeGreaterThan(0);
        expect(d.endLine, d.id).toBeGreaterThanOrEqual(d.line);
      }
    });

    it('the digest gives every symbol an id, and each function, method and class id is one of expected.json\'s', async () => {
      const result = await digest(path.join(FIXTURE, side), { write: false });
      const named = new Set([...expected[side].functions, ...expected[side].classes]);
      const symbols = result.extracts.flatMap((e) => e.symbols);
      expect(symbols.length).toBeGreaterThan(0);
      for (const s of symbols) {
        const at = `${s.name} (${s.kind}, line ${s.line})`;
        expect(typeof s.qualname, `${at} has no qualname`).toBe('string');
        expect(typeof s.id, `${at} has no id`).toBe('string');
        if (s.kind === 'function' || s.kind === 'method' || s.kind === 'class') {
          expect(named.has(s.id), `${at}: ${s.id} is not in expected.json`).toBe(true);
        }
      }
    });
  });
}

describe('T-106: what D-1 leaves unnamed gets no id', () => {
  // expected.json's "unnamed": the generator at py line 21, the lambda held in `double` (line 48, at module
  // level), the filter callback at ts line 7, and the reduce callback at ts line 21. No definition starts on
  // its line; the three inside a function lie inside a named one.
  const cases: Array<[string, string, number, string, boolean]> = [
    ['py', 'shop/orders.py', 21, 'the generator in Order.total', true],
    ['py', 'shop/orders.py', 48, 'the lambda held in double', false],
    ['ts', 'src/orders.ts', 7, 'the filter callback in placeOrder', true],
    ['ts', 'src/orders.ts', 21, 'the reduce callback in Order.total', true],
  ];
  for (const [side, rel, line, what, inside] of cases) {
    it(`${what} (${side}/${rel}:${line}) is not a definition`, async () => {
      const defs = (await definitionsOf(side as 'py' | 'ts')).filter((d) => d.id.startsWith(`${rel}::`));
      expect(defs.filter((d) => d.line === line).map((d) => d.id), `${what} was named`).toEqual([]);
      const around = defs.some((d) => d.kind !== 'class' && d.line < line && d.endLine >= line);
      expect(around, inside ? `${what} lies in no named function` : `${what} lies in a function`).toBe(inside);
      const result = await digest(path.join(FIXTURE, side), { write: false });
      const symbols = result.extracts.filter((e) => e.path === rel).flatMap((e) => e.symbols);
      expect(symbols.filter((s) => s.line === line).map((s) => s.id), `the digest named ${what}`).toEqual([]);
    });
  }
});
