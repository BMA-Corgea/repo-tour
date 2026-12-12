/**
 * T-107, point 4: a call writes nothing outside the root it is given and the cache folder the caller names. That
 * includes the repository's own git folder and repo-tour's own package folder.
 *
 * The call runs in a child process, from a built copy of the package, with its own HOME, TMPDIR and working folder,
 * on a git worktree (so the repository's git folder is a separate place it could write). Every folder in play is
 * listed before and after (each entry's kind, size and modified time, folders included, so a folder made and removed
 * again still shows on its parent); only the cache folder may differ. Run once with interpretation off, and once on,
 * with a stub runner in place of a model.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { makePair, git } from './prplan-pair.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

let scratch = '';
let pkg = '';
let origin = '';
let worktree = '';
let home = '';
let tmp = '';
let cwd = '';
let driver = '';
/** the caller's cache folders live here; this folder is the one place not listed */
let caches = '';

const DRIVER = `
const [pkgDir, root, cacheDir, mode] = process.argv.slice(2);
const { prPlan } = await import(new URL('dist/prplan.js', 'file://' + pkgDir + '/').href);
let asked = 0;
const runner = async () => {
  asked++;
  // one reply both readers take: interpretation reads the array, a verdict the one object in it
  return { text: JSON.stringify([{ n: 1, what: 'stub', why: 'stub', kind: 'behaviour', magnitude: 0.6, headline: 'stub', narrative: 'a stub answer' }]),
    inputTokens: 0, outputTokens: 0, usd: 0, metered: false };
};
const plan = await prPlan(root, mode === 'on'
  ? { base: 'base', head: 'head', cacheDir, interpret: true, runner }
  : { base: 'base', head: 'head', cacheDir });
const stops = plan.chapters.flatMap((c) => c.stops).length;
process.stdout.write(JSON.stringify({ stops, asked, interpreted: plan.interpreted, where: plan.checkpoint.where }));
`;

/** Every entry under `dir` (the folder itself too), with kind, size and modified time; `skip` folders are left out. */
function listing(dir: string, skip: string[] = []): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    const st = fs.lstatSync(d);
    out.push(`${path.relative(scratch, d) || '.'} ${st.isDirectory() ? 'dir' : st.isSymbolicLink() ? 'link' : st.size} ${st.mtimeMs}`);
    if (!st.isDirectory()) return;
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      if (skip.includes(p)) continue;
      walk(p);
    }
  };
  walk(dir);
  return out;
}

beforeAll(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-prplan-writes-'));
  pkg = path.join(scratch, 'pkg');
  origin = path.join(scratch, 'origin');
  worktree = path.join(scratch, 'worktree');
  home = path.join(scratch, 'home');
  tmp = path.join(scratch, 'tmp');
  cwd = path.join(scratch, 'cwd');
  caches = path.join(scratch, 'caches');
  for (const d of [home, tmp, cwd, caches]) fs.mkdirSync(d);

  // The package as it ships, built from this checkout's source into the copy (never into this checkout's dist/).
  for (const entry of ['package.json', 'tsconfig.json', 'src', 'assets', 'schema']) {
    fs.cpSync(path.join(ROOT, entry), path.join(pkg, entry), { recursive: true });
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(pkg, 'node_modules'), 'dir');
  execFileSync(process.execPath, [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', path.join(pkg, 'tsconfig.json')], { stdio: 'pipe' });

  makePair(origin);
  git(origin, 'worktree', 'add', '-q', '--detach', worktree, 'head');

  driver = path.join(scratch, 'driver', 'run.mjs');
  fs.mkdirSync(path.dirname(driver));
  fs.writeFileSync(driver, DRIVER);
}, 120_000);

afterAll(() => {
  if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
});

function runIn(cache: string, mode: 'off' | 'on'): { changed: string[]; report: Record<string, unknown>; cacheFiles: number } {
  const watched = (): string[] => listing(scratch, [caches, path.join(pkg, 'node_modules')]);
  const before = watched();
  const r = spawnSync(process.execPath, [driver, pkg, worktree, cache, mode], {
    cwd, encoding: 'utf8', timeout: 90_000,
    env: {
      PATH: process.env.PATH, HOME: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp,
      // a model program, were one started, would be this one: it fails
      REPO_TOUR_CLAUDE_BIN: '/bin/false', REPO_TOUR_CODEX_BIN: '/bin/false', REPO_TOUR_OLLAMA_URL: 'http://127.0.0.1:9',
    },
  });
  expect(r.status, r.stderr).toBe(0);
  const after = watched();
  const gone = before.filter((l) => !after.includes(l)).map((l) => `- ${l}`);
  const added = after.filter((l) => !before.includes(l)).map((l) => `+ ${l}`);
  const cacheFiles = listing(cache).length;
  return { changed: [...gone, ...added], report: JSON.parse(r.stdout) as Record<string, unknown>, cacheFiles };
}

describe('T-107: a call writes only under the root and the cache folder', () => {
  it('interpretation off: nothing outside the cache folder changes (root, its git folder, the package, HOME, TMPDIR, cwd)', () => {
    const cache = path.join(caches, 'off');
    const { changed, report, cacheFiles } = runIn(cache, 'off');
    expect(changed, `written outside the cache folder:\n${changed.join('\n')}`).toEqual([]);
    expect(report.stops).toBeGreaterThan(0);
    expect(report.where, 'the worktree has no digest, so one is made under the cache folder').toBe('cacheDir');
    expect(cacheFiles).toBeGreaterThan(1);
  }, 120_000);

  it('interpretation on, with a stub runner: the answers are kept under the cache folder too', () => {
    const cache = path.join(caches, 'on');
    const { changed, report } = runIn(cache, 'on');
    expect(changed, `written outside the cache folder:\n${changed.join('\n')}`).toEqual([]);
    expect(report.asked).toBeGreaterThan(0);
    expect(report.interpreted).toBe(true);
    expect(fs.readdirSync(path.join(cache, 'interpret')).length, 'no interpretation kept under the cache folder').toBeGreaterThan(0);
    expect(fs.readdirSync(path.join(cache, 'adjudicate')).length, 'no verdict kept under the cache folder').toBeGreaterThan(0);
  }, 120_000);

  it('a second call on the same cache folder, with its answers already kept, writes nowhere else either', () => {
    const cache = path.join(caches, 'on');
    const { changed } = runIn(cache, 'on');
    expect(changed, `written outside the cache folder:\n${changed.join('\n')}`).toEqual([]);
  }, 120_000);
});

