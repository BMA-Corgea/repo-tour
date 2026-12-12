/**
 * T-107: `repo-tour pr [path] --base REF --head REF --json` prints the page's plan, or writes it to `--out FILE`, and
 * writes no page. Every outside program a model call would start is a stand-in that logs being started, so a run that
 * reaches one shows.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { digest } from '../src/digest.js';
import { prPlan, type PrPlan } from '../src/prplan.js';
import { makePair, validate } from './prplan-pair.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX = pathToFileURL(path.join(ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
const CLI = path.join(ROOT, 'src', 'cli.ts');
const SCHEMA = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'pr-plan.schema.json'), 'utf8')) as Record<string, unknown>;

let scratch = '';
let repo = '';
let bare = '';
let calls = '';
let env: NodeJS.ProcessEnv = {};

beforeAll(async () => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-prplan-cli-'));
  repo = path.join(scratch, 'repo');
  bare = path.join(scratch, 'no-digest');
  calls = path.join(scratch, 'calls.log');
  makePair(repo);
  makePair(bare);
  await digest(repo);
  const stand = path.join(scratch, 'stand-in');
  fs.writeFileSync(stand, `#!/usr/bin/env node
require('fs').appendFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(1)) + '\\n');
process.exit(1);
`);
  fs.chmodSync(stand, 0o755);
  fs.mkdirSync(path.join(scratch, 'home'));
  env = {
    ...process.env,
    HOME: path.join(scratch, 'home'),
    REPO_TOUR_CLAUDE_BIN: stand,
    REPO_TOUR_CODEX_BIN: stand,
    REPO_TOUR_OLLAMA_URL: 'http://127.0.0.1:9',
  };
}, 60_000);

afterAll(() => {
  if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
});

/** Every entry under a folder, with what would show a write. */
function listing(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      const st = fs.lstatSync(p);
      out.push(`${path.relative(dir, p)} ${st.isDirectory() ? 'dir' : `${st.size} ${st.mtimeMs}`}`);
      if (st.isDirectory() && name !== '.git') walk(p);
    }
  };
  walk(dir);
  return out;
}

function cli(...args: string[]): { code: number | null; out: string; err: string } {
  const r = spawnSync(process.execPath, ['--import', TSX, CLI, ...args], {
    cwd: scratch, env, encoding: 'utf8', timeout: 90_000,
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const files = (p: PrPlan): string[] => p.chapters.flatMap((c) => c.stops).map((s) => (s.kind === 'file' ? s.file : `(${s.kind})`));

describe('T-107: repo-tour pr --json', () => {
  it('prints the plan alone on stdout, the same plan prPlan returns, and writes no page', async () => {
    const before = listing(repo);
    const r = cli('pr', repo, '--base', 'base', '--head', 'head', '--json', '--no-interpret');
    expect(r.code, r.err).toBe(0);
    const plan = JSON.parse(r.out) as PrPlan;
    expect(validate(SCHEMA, plan)).toEqual([]);
    expect(plan.checkpoint.where).toBe('root');
    expect(plan.interpreted).toBe(false);
    expect(listing(repo), 'the run wrote into the repository').toEqual(before);
    expect(r.out).not.toMatch(/<html|<div/);
    expect(r.err).toMatch(/head [0-9a-f]{8}/);

    const lib = await prPlan(repo, { base: 'base', head: 'head', cacheDir: path.join(scratch, 'cache') });
    expect({ ...plan, checkpoint: null }).toEqual(JSON.parse(JSON.stringify({ ...lib, checkpoint: null })));
    expect(files(plan)).toContain('src/price.ts');
    expect(fs.existsSync(calls), `a model program was started: ${fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : ''}`).toBe(false);
  }, 120_000);

  it('--out FILE writes the same bytes stdout gets, prints nothing on stdout, and names the file on stderr', () => {
    const out = path.join(scratch, 'plans', 'pair.json');
    const r = cli('pr', repo, '--base', 'base', '--head', 'head', '--json', '--no-interpret', '--out', out);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toBe('');
    expect(r.err).toContain(out);
    const plan = JSON.parse(fs.readFileSync(out, 'utf8')) as PrPlan;
    expect(validate(SCHEMA, plan)).toEqual([]);
    const printed = cli('pr', repo, '--base', 'base', '--head', 'head', '--json', '--no-interpret');
    expect(fs.readFileSync(out, 'utf8'), '--out and stdout differ').toBe(printed.out);
  }, 120_000);

  it('--json with --view is refused, exit 1, before anything runs', () => {
    const view = path.join(scratch, 'page.html');
    const r = cli('pr', repo, '--base', 'base', '--head', 'head', '--json', '--no-interpret', '--view', view);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/--json writes the plan, not a page/);
    expect(r.out).toBe('');
    expect(fs.existsSync(view)).toBe(false);
    // a bare --view, last on the line, is refused the same way
    const bare = cli('pr', repo, '--base', 'base', '--head', 'head', '--json', '--no-interpret', '--view');
    expect(bare.code, 'a bare --view was not refused').toBe(1);
    expect(bare.err).toMatch(/--json writes the plan, not a page/);
    expect(bare.out).toBe('');
  }, 120_000);

  it('a ref that is not there exits 2; a repository with no digest exits 3, as pr does', () => {
    const bad = cli('pr', repo, '--base', 'base', '--head', 'no-such-ref', '--json', '--no-interpret');
    expect(bad.code, bad.err).toBe(2);
    expect(bad.out).toBe('');
    const none = cli('pr', bare, '--base', 'base', '--head', 'head', '--json', '--no-interpret');
    expect(none.code, none.err).toBe(3);
    expect(none.out).toBe('');
    expect(fs.existsSync(path.join(bare, '.repo-tour')), 'the CLI digested on its own').toBe(false);
  }, 120_000);
});
