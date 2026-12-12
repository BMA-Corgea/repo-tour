/**
 * T-107, point 5: with interpretation off, nothing is sent to any model. Shown with providers that fail loudly when
 * called, not by trusting a flag.
 *
 * Three traps, each recording what reached it:
 *   - every registered provider's `run`, `runStream` and `available` is replaced by one that records the call and
 *     throws "a model was called";
 *   - the claude and codex programs are stand-ins that record being started (for a path that spawns one directly);
 *   - the Ollama address is a listener on this seat's port 47811 that records any request.
 * A positive control (interpretation on, no runner) shows the traps catch a real call; a stub runner shows the "on"
 * path is reachable without a model.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { makePair, validate } from './prplan-pair.js';
import type { LlmReply } from '../src/llm.js';

const OLLAMA_PORT = 47811;

let scratch = '';
let repo = '';
let markers = '';
let server: http.Server | null = null;
const providerCalls: string[] = [];
const ollamaRequests: string[] = [];

/** Everything that reached a trap, one line each; empty when no model was asked. */
function reached(): string[] {
  const started = fs.existsSync(markers) ? fs.readFileSync(markers, 'utf8').trim().split('\n').filter(Boolean) : [];
  return [...providerCalls, ...started.map((l) => `program ${l}`), ...ollamaRequests.map((r) => `ollama ${r}`)];
}

function clearTraps(): void {
  providerCalls.length = 0;
  ollamaRequests.length = 0;
  fs.rmSync(markers, { force: true });
}

let llm: typeof import('../src/llm.js');
let prplan: typeof import('../src/prplan.js');

beforeAll(async () => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-prplan-nomodel-'));
  repo = path.join(scratch, 'repo');
  markers = path.join(scratch, 'started.log');
  makePair(repo);

  const stand = path.join(scratch, 'model-program');
  fs.writeFileSync(stand, `#!/usr/bin/env node
require('fs').appendFileSync(${JSON.stringify(markers)}, JSON.stringify(process.argv.slice(1)) + '\\n');
process.stderr.write('a model was called\\n');
process.exit(1);
`);
  fs.chmodSync(stand, 0o755);
  process.env.REPO_TOUR_CLAUDE_BIN = stand;
  process.env.REPO_TOUR_CODEX_BIN = stand;
  process.env.REPO_TOUR_OLLAMA_URL = `http://127.0.0.1:${OLLAMA_PORT}`;

  server = http.createServer((req, res) => {
    ollamaRequests.push(`${req.method} ${req.url}`);
    res.statusCode = 500;
    res.end('a model was called');
  });
  await new Promise<void>((resolve, reject) => {
    server!.once('error', reject);
    server!.listen(OLLAMA_PORT, '127.0.0.1', () => resolve());
  });

  llm = await import('../src/llm.js');
  for (const p of llm.PROVIDERS) {
    const trap = (what: string) => async (): Promise<never> => {
      providerCalls.push(`${p.id}.${what}`);
      throw new Error(`a model was called: ${p.id}.${what}`);
    };
    const m = p as unknown as Record<string, unknown>;
    m.run = trap('run');
    m.runStream = trap('runStream');
    m.available = trap('available');
  }
  prplan = await import('../src/prplan.js');
}, 60_000);

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  for (const k of ['REPO_TOUR_CLAUDE_BIN', 'REPO_TOUR_CODEX_BIN', 'REPO_TOUR_OLLAMA_URL']) delete process.env[k];
  if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
});

describe('T-107: interpretation off sends nothing to any model', () => {
  it('prPlan with interpretation left at its default reaches no provider, no model program and no Ollama', async () => {
    clearTraps();
    const plan = await prplan.prPlan(repo, { base: 'base', head: 'head', cacheDir: path.join(scratch, 'cache-off') });
    expect(reached(), 'a model was called with interpretation off').toEqual([]);
    expect(plan.interpreted).toBe(false);
    expect(plan.chapters.length).toBeGreaterThan(0);
  }, 60_000);

  it('the same with interpret: false said outright, and on the CLI\'s path (the root\'s own digest, its own folders)', async () => {
    clearTraps();
    await prplan.prPlan(repo, { base: 'base', head: 'head', interpret: false, cacheDir: path.join(scratch, 'cache-off2') });
    const { digest } = await import('../src/digest.js');
    const copy = path.join(scratch, 'with-digest');
    makePair(copy);
    await digest(copy);
    const viaCli = await prplan.buildPrPlan(copy, { base: 'base', head: 'head', interpret: false, digest: 'never' });
    expect(viaCli.checkpoint.where).toBe('root');
    expect(reached(), 'a model was called with interpretation off').toEqual([]);
  }, 60_000);

  it('control: the traps catch a real call (interpretation on, no runner given)', async () => {
    clearTraps();
    try {
      await prplan.prPlan(repo, { base: 'base', head: 'head', interpret: true, cacheDir: path.join(scratch, 'cache-on-real') });
    } catch {
      // a failed model call may end the run or be recorded per file; either way the trap has already recorded it
    }
    expect(reached().length, 'interpretation on reached no trap: the traps are not wired to the real path').toBeGreaterThan(0);
    expect(reached().some((r) => r.startsWith('program ') || r.startsWith('ollama '))).toBe(false);
  }, 60_000);

  it('interpretation on with a stub runner: the runner is asked, no provider is, and the plan says it was interpreted', async () => {
    clearTraps();
    const prompts: string[] = [];
    const runner = async (prompt: string): Promise<LlmReply> => {
      prompts.push(prompt);
      return {
        // one reply both readers take: interpretation reads the array, a verdict the one object in it
        text: JSON.stringify([{ n: 1, what: 'stub', why: 'stub', kind: 'behaviour', magnitude: 0.6, headline: 'stub', narrative: 'a stub answer' }]),
        inputTokens: 0, outputTokens: 0, usd: 0, metered: false,
      };
    };
    const plan = await prplan.prPlan(repo, {
      base: 'base', head: 'head', interpret: true, runner, cacheDir: path.join(scratch, 'cache-on-stub'),
    });
    expect(prompts.length).toBeGreaterThan(0);
    expect(reached()).toEqual([]);
    expect(plan.interpreted).toBe(true);
    const schema = JSON.parse(fs.readFileSync(new URL('../schema/pr-plan.schema.json', import.meta.url), 'utf8')) as Record<string, unknown>;
    expect(validate(schema, plan)).toEqual([]);
  }, 60_000);
});
