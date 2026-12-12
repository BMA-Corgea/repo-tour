/**
 * T-107 (Throughline RT-1): the PR page's plan as data.
 *
 * One small repository (test/prplan-pair.ts) with a known change; the plan for it is checked against facts read here
 * on their own: the line ranges from `git diff -U0` parsed in this file, the stops against the page drawn from the
 * same change, the shape against schema/pr-plan.schema.json. No model is asked: interpretation stays off.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { prPlan, planFromFlow, NoCheckpointError, PrResolutionError, type PrPlan, type PrPlanFileStop } from '../src/prplan.js';
import { runPrFlow } from '../src/prflow.js';
import { makePair, headRanges, validate, PRICE_WHY } from './prplan-pair.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'pr-plan.schema.json'), 'utf8')) as Record<string, unknown>;

let scratch = '';
let repo = '';
let plan: PrPlan;

const fileStops = (p: PrPlan): PrPlanFileStop[] =>
  p.chapters.flatMap((c) => c.stops).filter((s): s is PrPlanFileStop => s.kind === 'file');
const stopFor = (p: PrPlan, file: string): PrPlanFileStop => {
  const s = fileStops(p).find((x) => x.file === file);
  if (!s) throw new Error(`no stop for ${file}: ${fileStops(p).map((x) => x.file).join(', ')}`);
  return s;
};

beforeAll(async () => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-prplan-'));
  repo = path.join(scratch, 'repo');
  makePair(repo);
  plan = await prPlan(repo, { base: 'base', head: 'head', cacheDir: path.join(scratch, 'cache') });
}, 60_000);

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

describe('T-107: the plan for a known change', () => {
  it('fits schema/pr-plan.schema.json', () => {
    expect(validate(SCHEMA, plan)).toEqual([]);
    expect(plan.schema).toBe('repo-tour/pr-plan');
    expect(plan.interpreted).toBe(false);
    expect(plan.empty).toBe(false);
    expect(plan.checkpoint.where, 'the pair has no digest of its own, so one is made in the cache folder').toBe('cacheDir');
  });

  it('the schema check fails on a plan that does not fit it', () => {
    // The validator is this test's own; a check that cannot fail proves nothing about the plan.
    const bad = JSON.parse(JSON.stringify(plan)) as PrPlan & { extra?: number };
    const stop = fileStops(bad)[0]! as unknown as Record<string, unknown>;
    delete stop.ranges;
    stop.band = 'huge';
    bad.extra = 1;
    const errs = validate(SCHEMA, bad);
    expect(errs.some((e) => /unexpected extra/.test(e)), errs.join('\n')).toBe(true);
    expect(errs.some((e) => /fits 0 of oneOf/.test(e)), errs.join('\n')).toBe(true);
  });

  it('every changed file is a stop, once, and the chapters run what moved, what stayed, then the ripple', () => {
    const files = fileStops(plan).map((s) => s.file).sort();
    expect(files).toEqual(['README.md', 'src/format.ts', 'src/numbers.ts', 'src/old.ts', 'src/price.ts']);
    const keys = plan.chapters.map((c) => c.key);
    expect(keys[keys.length - 1]).toBe('pr-ripple');
    expect(new Set(keys).size, `a chapter key repeats: ${keys.join(', ')}`).toBe(keys.length);
    const order = ['pr-what', 'pr-moved', 'pr-quiet', 'pr-unread', 'pr-ripple'];
    expect([...keys].sort((a, b) => order.indexOf(a) - order.indexOf(b))).toEqual(keys);
  });

  it('stops run by how far the meaning moved, largest first, and ranks count from 1 in that order', () => {
    const scored = fileStops(plan).filter((s) => s.meaningDelta !== null);
    expect(scored.length).toBeGreaterThan(1);
    for (let i = 1; i < scored.length; i++) {
      expect(scored[i - 1]!.meaningDelta!, `${scored[i - 1]!.file} before ${scored[i]!.file}`)
        .toBeGreaterThanOrEqual(scored[i]!.meaningDelta!);
    }
    expect(scored.map((s) => s.rank)).toEqual(scored.map((_, i) => i + 1));
    expect(stopFor(plan, 'src/price.ts').band).toBe('moved');
    expect(stopFor(plan, 'src/format.ts').band).toBe('shifted');
  });

  // The page and the plan share orderByMeaning, so their agreeing cannot show the order is right. This checks the plan
  // against the rule as written, from each stop's own numbers: unscored last; meaning, largest first; lines changed,
  // most first; then path. The pair has three files tied on meaning, so the tie-break is in play.
  it('files with the same meaning go most changed lines first, then by path', () => {
    const files = fileStops(plan);
    const key = (s: PrPlanFileStop): number[] => [s.rank === null ? 1 : 0, -(s.meaningDelta ?? 0), -s.linesChanged];
    const ties = files.filter((s) => files.some((t) => t !== s && t.meaningDelta === s.meaningDelta && t.linesChanged !== s.linesChanged));
    expect(ties.length, 'the pair has no tie on meaning with different line counts').toBeGreaterThanOrEqual(2);
    for (let i = 1; i < files.length; i++) {
      const a = key(files[i - 1]!); const b = key(files[i]!);
      const order = a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]! || files[i - 1]!.file.localeCompare(files[i]!.file);
      expect(order, `${files[i - 1]!.file} (${files[i - 1]!.meaningDelta}, ${files[i - 1]!.linesChanged} lines) before `
        + `${files[i]!.file} (${files[i]!.meaningDelta}, ${files[i]!.linesChanged} lines)`).toBeLessThanOrEqual(0);
    }
  });

  it("each stop's line ranges are the head side's changed lines, as git diff -U0 gives them", () => {
    for (const s of fileStops(plan)) {
      if (s.status === 'D') {
        expect(s.ranges, `${s.file} is deleted: no head-side lines`).toEqual([]);
        continue;
      }
      expect(s.ranges.map((r) => ({ start: r.start, end: r.end })), s.file).toEqual(headRanges(repo, s.file, s.from));
    }
    expect(stopFor(plan, 'src/price.ts').ranges.length).toBeGreaterThan(0);
    expect(stopFor(plan, 'src/numbers.ts').ranges, 'a rename with no edit changes no lines').toEqual([]);
  });

  it('each symbol carries its D-1 id, <file>::<qualname>, and says whether a changed line falls in it', () => {
    const price = stopFor(plan, 'src/price.ts');
    expect(price.symbols.map((s) => s.id)).toEqual([
      'src/price.ts::price', 'src/price.ts::taxOf', 'src/price.ts::Cart', 'src/price.ts::Cart.total',
    ]);
    for (const s of fileStops(plan).flatMap((x) => x.symbols.map((y) => ({ file: x.file, y })))) {
      expect(s.y.id).toBe(`${s.file}::${s.y.qualname}`);
    }
    expect(price.symbols.every((s) => s.touched)).toBe(true);
    const renamed = stopFor(plan, 'src/numbers.ts');
    expect(renamed.from).toBe('src/util.ts');
    expect(renamed.symbols.map((s) => [s.id, s.touched])).toEqual([['src/numbers.ts::clamp', false]]);
    expect(stopFor(plan, 'src/old.ts').symbols, 'a deleted file has no head side to read').toEqual([]);
  });

  it('the cited why when the history names the file, and the fact that none was recorded when it does not', () => {
    const price = stopFor(plan, 'src/price.ts');
    expect(price.why?.text).toBe(PRICE_WHY);
    expect(price.why?.source).toMatch(/^commit [0-9a-f]{8}$/);
    expect(price.whyLine).toContain(PRICE_WHY);
    const format = stopFor(plan, 'src/format.ts');
    expect(format.why).toBeNull();
    expect(format.whyLine).toMatch(/^No reason is recorded for this change\./);
  });

  it('the ripple chapter names the untouched file that imports a changed one', () => {
    const ripple = plan.chapters.find((c) => c.key === 'pr-ripple')!;
    expect(ripple.stops).toHaveLength(1);
    const stop = ripple.stops[0]!;
    expect(stop.kind).toBe('ripple');
    if (stop.kind !== 'ripple') return;
    expect([...stop.reinterpret, ...stop.structuralOnly]).toContain('src/checkout.ts');
    expect(stop.reachable).toBeGreaterThan(0);
  });

  it("the stops are the page's: same files, same order, same band words, read from the page's HTML", async () => {
    const flow = await runPrFlow(repo, {
      base: 'base', head: 'head', interpret: false,
      checkpointDir: path.join(scratch, 'cache', 'digest'), tmpDir: path.join(scratch, 'cache', 'tmp'),
    });
    const pane = /<div class="pane on" id="pane-stops"><div class="stops">([\s\S]*?)<\/div><\/div>\s*<div class="pane/.exec(flow.html);
    expect(pane, 'the page has no stops pane').not.toBeNull();
    const pageFiles = [...pane![1]!.matchAll(/<div class="stop" data-file="([^"]*)">/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));
    expect(pageFiles).toEqual(fileStops(plan).map((s) => s.file));
    const chips = [...pane![1]!.matchAll(/<div class="stop" data-file="[^"]*">\s*<span class="chip">([^<]*)<\/span>/g)].map((m) => m[1]);
    expect(chips).toEqual(fileStops(plan).map((s) => s.band ?? 'not read'));
  }, 60_000);
});

describe('T-107: the description stop', () => {
  it("opens the plan when the change has a description: its first six lines, each cut at 300 characters", async () => {
    const flow = await runPrFlow(repo, {
      base: 'base', head: 'head', interpret: false, render: false,
      checkpointDir: path.join(scratch, 'cache', 'digest'), tmpDir: path.join(scratch, 'cache', 'tmp'),
    });
    flow.refs.prose.body = ['one', 'x'.repeat(320), 'three', 'four', 'five', 'six', 'seven'].join('\n');
    const p = planFromFlow(flow, { where: 'cacheDir', interpreted: false });
    expect(validate(SCHEMA, p)).toEqual([]);
    expect(p.chapters[0]!.key).toBe('pr-what');
    const first = p.chapters[0]!.stops[0]!;
    expect(first.kind).toBe('description');
    if (first.kind !== 'description') return;
    expect(first.lines).toEqual(['one', `${'x'.repeat(300)}…`, 'three', 'four', 'five', 'six']);
  }, 60_000);
});

describe('T-107: what prPlan refuses', () => {
  it('a call with no cacheDir throws before it reads anything', async () => {
    await expect(prPlan(repo, { base: 'base', head: 'head' } as never)).rejects.toThrow(TypeError);
    await expect(prPlan(repo, { base: 'base', head: 'head', cacheDir: '  ' })).rejects.toThrow(/cacheDir/);
  });

  it("digest: 'never' with no digest in the repository throws NoCheckpointError, and writes no digest", async () => {
    const cache = path.join(scratch, 'cache-never');
    await expect(prPlan(repo, { base: 'base', head: 'head', cacheDir: cache, digest: 'never' }))
      .rejects.toBeInstanceOf(NoCheckpointError);
    expect(fs.existsSync(path.join(cache, 'digest'))).toBe(false);
    expect(fs.existsSync(path.join(repo, '.repo-tour'))).toBe(false);
  });

  it('a ref that is not there throws PrResolutionError before anything is digested or written', async () => {
    const cache = path.join(scratch, 'cache-badref');
    await expect(prPlan(repo, { base: 'base', head: 'no-such-ref', cacheDir: cache }))
      .rejects.toBeInstanceOf(PrResolutionError);
    expect(fs.existsSync(cache), 'the cache folder was made for a call that could not start').toBe(false);
  }, 60_000);
});
