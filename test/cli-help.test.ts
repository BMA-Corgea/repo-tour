/**
 * T-81: `--help` and `-h` print a command's usage and do nothing else.
 *
 * Before this, `parseArgs` dropped any flag it did not know, so `repo-tour tour --help` was `repo-tour tour .`: a
 * model-written tour of the folder, a `.repo-tour/` cache written into it. `serve --help` listened and `clip --help`
 * looked for a tour to record.
 *
 * Every run here is in a scratch git repository with HOME pointed at a scratch folder, and every outside program the
 * CLI could start (the claude and codex CLIs, the narrator, the clip recorder) is a stand-in that writes one line to a
 * log when it is started. A help run must leave that log missing and the repository, HOME and the working folder
 * exactly as they were, hidden entries included.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX = pathToFileURL(path.join(ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
const CLI = path.join(ROOT, 'src', 'cli.ts');
/** the foreman's port for this seat; `serve --help` is given it and must not take it */
const PORT = '7791';

let scratch = '';
let repo = '';
let home = '';
let calls = '';
let env: NodeJS.ProcessEnv = {};

beforeAll(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-help-'));
  repo = path.join(scratch, 'repo');
  home = path.join(scratch, 'home');
  calls = path.join(scratch, 'calls.log');
  fs.mkdirSync(repo);
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(repo, 'add.ts'), 'export function add(a: number, b: number): number {\n  return a + b;\n}\n');
  fs.writeFileSync(path.join(repo, 'main.ts'), "import { add } from './add.js';\nconsole.log(add(1, 2));\n");
  const git = (...a: string[]): void => {
    execFileSync('git', ['-C', repo, ...a], {
      stdio: 'ignore',
      env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
    });
  };
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'one');

  // One stand-in for every outside program: it logs that it was started, then answers like a model that had
  // nothing to say, so a run that does reach it finishes instead of hanging.
  const stand = path.join(scratch, 'stand-in');
  fs.writeFileSync(stand, `#!/usr/bin/env node
require('fs').appendFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(1)) + '\\n');
process.stdout.write(JSON.stringify({ result: 'nothing', usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0 }));
process.exit(0);
`);
  fs.chmodSync(stand, 0o755);
  env = {
    ...process.env,
    HOME: home,
    REPO_TOUR_CLAUDE_BIN: stand,
    REPO_TOUR_CODEX_BIN: stand,
    REPO_TOUR_NARRATE: stand,
    REPO_TOUR_CLIP: stand,
  };
});

afterAll(() => {
  if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
});

/** Every entry under a folder, hidden ones included, with what would show a write: kind, size, modified time. */
function listing(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      const st = fs.lstatSync(p);
      out.push(`${path.relative(dir, p)} ${st.isDirectory() ? 'dir' : st.isSymbolicLink() ? 'link' : `${st.size}`} ${st.isDirectory() ? '' : st.mtimeMs}`);
      if (st.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out;
}

interface Run { code: number | null; out: string; err: string; timedOut: boolean; before: string[]; after: string[]; called: string }

/** Run the CLI in the scratch repository and say what it printed, whether it ended, and what it touched. */
function run(args: string[], timeout = 30_000): Run {
  const before = [...listing(repo), '--', ...listing(home)];
  const r = spawnSync(process.execPath, ['--import', TSX, CLI, ...args], { cwd: repo, env, encoding: 'utf8', timeout });
  const after = [...listing(repo), '--', ...listing(home)];
  const called = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '';
  if (called) fs.rmSync(calls);
  return {
    code: r.status, out: r.stdout ?? '', err: r.stderr ?? '',
    timedOut: (r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT', before, after, called,
  };
}

/** The command each help run is for, and the first line its usage must start with. */
const COMMANDS: Array<[string[], string]> = [
  [['digest'], 'usage: repo-tour digest'],
  [['tour'], 'usage: repo-tour tour'],
  [['plan'], 'usage: repo-tour plan'],
  [['inspect'], 'usage: repo-tour inspect'],
  [['serve', '--port', PORT], 'usage: repo-tour serve'],
  [['app', '--port', PORT], 'usage: repo-tour serve'],
  [['providers'], 'usage: repo-tour providers'],
  [['list'], 'usage: repo-tour list'],
  [['open'], 'usage: repo-tour open'],
  [['clip'], 'usage: repo-tour clip'],
  [['library'], 'usage: repo-tour library'],
  [['pr'], 'usage: repo-tour pr'],
];

/** The full usage names every command; a command's own usage names only its own. */
const OTHERS = ['digest', 'tour', 'plan', 'inspect', 'serve', 'providers', 'list', 'open', 'clip', 'library', 'pr'];

describe('a command with --help or -h prints its usage and does nothing else', () => {
  for (const [cmd, first] of COMMANDS) {
    for (const flag of ['--help', '-h']) {
      it(`${cmd.join(' ')} ${flag}`, () => {
        const r = run([...cmd, flag]);
        expect(r.timedOut, `it did not end: ${r.out}`).toBe(false);
        expect(r.code, r.err).toBe(0);
        expect(r.out.startsWith(first), r.out).toBe(true);
        const own = first.split(' ')[2]!;
        for (const other of OTHERS.filter((o) => o !== own)) expect(r.out).not.toContain(`repo-tour ${other} `);
        expect(r.called, 'an outside program was started').toBe('');
        expect(r.after).toEqual(r.before);
        if (cmd[0] === 'serve' || cmd[0] === 'app') expect(r.out).not.toMatch(/is running at/);
      }, 40_000);
    }
  }

  it('is help wherever it stands among the arguments: tour <path> --view FILE -h', () => {
    const r = run(['tour', repo, '--view', path.join(scratch, 'v.html'), '-h']);
    expect(r.code, r.err).toBe(0);
    expect(r.out.startsWith('usage: repo-tour tour')).toBe(true);
    expect(r.called).toBe('');
    expect(r.after).toEqual(r.before);
    expect(fs.existsSync(path.join(scratch, 'v.html'))).toBe(false);
  }, 40_000);
});

describe('the full usage', () => {
  for (const args of [[], ['help'], ['--help'], ['-h']]) {
    it(`repo-tour ${args.join(' ') || '(nothing)'} prints every command and exits 0`, () => {
      const r = run(args);
      expect(r.code, r.err).toBe(0);
      for (const c of OTHERS) expect(r.out).toContain(`repo-tour ${c} `);
      expect(r.called).toBe('');
      expect(r.after).toEqual(r.before);
    }, 40_000);
  }

  it('help <command> prints that command’s usage and exits 0', () => {
    const r = run(['help', 'tour']);
    expect(r.code, r.err).toBe(0);
    expect(r.out.startsWith('usage: repo-tour tour')).toBe(true);
    expect(r.out).not.toContain('repo-tour serve ');
  }, 40_000);

  it('an unknown command still prints the full usage and exits 1, with or without --help', () => {
    for (const args of [['bogus-command'], ['bogus-command', '--help']]) {
      const r = run(args);
      expect(r.code).toBe(1);
      expect(r.out).toContain('repo-tour tour ');
      expect(r.after).toEqual(r.before);
    }
  }, 40_000);
});

describe('-- ends the options', () => {
  it('open -- --help looks for a tour named --help instead of printing help', () => {
    const r = run(['open', '--', '--help']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('no tour matching "--help"');
    expect(r.out).not.toContain('usage:');
  }, 40_000);
});

describe('GONS’s shape', () => {
  it('pr with no arguments still refuses with exit 2', () => {
    const r = run(['pr']);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/^\s*repo-tour pr: /);
    expect(r.called).toBe('');
  }, 40_000);
});
