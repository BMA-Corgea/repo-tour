/**
 * T-114: `repo-tour short`, a phone clip from a plan.
 *
 *   - The code on screen is git's, at the commit the plan pins. The command is run on a real repository: a plan whose
 *     lines, tag or license differ from that commit is refused before anything is voiced, and a later edit to the
 *     working tree changes nothing.
 *   - A picture's number is looked up in the measured facts, and a missing one is refused.
 *   - Captions start on the word they start with in the voice.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { captionsOf, fillFacts, prepareShort, shortPage, type ShortPlan } from '../src/short.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = "// the order spells words\n\nexport let letters =\n  'zq10pxhimself'\n";
let dir = '', repo = '', commit = '';
const git = (...a: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' }).trim();

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-short-'));
  repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  git('init', '-q');
  fs.writeFileSync(path.join(repo, 'letters.js'), FILE);
  fs.writeFileSync(path.join(repo, 'LICENSE'), 'The MIT License (MIT)\n');
  git('add', '.'); git('commit', '-q', '-m', 'one'); git('tag', 'v1');
  commit = git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(repo, 'letters.js'), FILE.replace('himself', 'herself'));
  git('commit', '-q', '-am', 'two'); git('tag', 'v2');
  fs.writeFileSync(path.join(dir, 'facts.json'), JSON.stringify({ sizes: { real: 117 }, words: ['10px'] }));
});
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function plan(change: (p: ShortPlan) => void = () => {}): string {
  const p: ShortPlan = {
    format: 'repo-tour-short@1',
    repo: { name: 'letters', path: 'repo', commit, tag: 'v1', version: '1.0.0', license: { name: 'MIT', file: 'LICENSE', expect: 'The MIT License' } },
    code: { file: 'letters.js', ranges: [{ from: 1, to: 1, expect: ['// the order spells words'] }, { from: 3, to: 4, expect: ['export let letters =', "  'zq10pxhimself'"] }] },
    facts: 'facts.json',
    beats: [{ say: 'There are words | hidden in here.' }, { say: 'Made with repo tour.', show: '' }],
    acts: [{ kind: 'end', beats: [1, 2], size: '@sizes.real' }],
  };
  change(p);
  const f = path.join(dir, `plan-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(f, JSON.stringify(p));
  return f;
}
/** the command as a person runs it, with a voice and a recorder that would say so if they were reached */
function short(planFile: string): { code: number | null; err: string; reached: boolean } {
  const reached = path.join(dir, `reached-${path.basename(planFile)}`), fake = `${reached}.sh`;
  fs.writeFileSync(fake, `#!/bin/sh\ntouch '${reached}'\nexit 2\n`, { mode: 0o755 });
  const out = path.join(os.homedir(), `rt-short-test-${process.pid}`);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/tsx/dist/cli.mjs'), path.join(ROOT, 'src/cli.ts'), 'short', planFile, '--out', out],
    { encoding: 'utf8', env: { ...process.env, REPO_TOUR_NARRATE: fake, REPO_TOUR_CLIP: fake } });
  fs.rmSync(path.join(os.homedir(), `rt-short-test-${process.pid}`), { recursive: true, force: true });
  return { code: r.status, err: r.stderr, reached: fs.existsSync(reached) };
}

describe('short: the code on screen is the commit\'s', () => {
  it('reads the lines from git at the pinned commit, not from the working tree or a later commit', () => {
    const s = prepareShort(plan());
    expect(s.code).toEqual([[{ n: 1, text: '// the order spells words' }], [{ n: 3, text: 'export let letters =' }, { n: 4, text: "  'zq10pxhimself'" }]]);
  });

  it('refuses a plan whose line differs from the commit, naming the line, before the voice is made', () => {
    const r = short(plan((p) => { p.code.ranges[1]!.expect[1] = "  'zq10pxherself'"; }));
    expect(r.code).toBe(2);
    expect(r.err).toContain('letters.js line 4');
    expect(r.err).toContain("the file:   'zq10pxhimself'");
    expect(r.reached).toBe(false);
  });

  it('goes on to the voice when every line matches (the refusal above is not for something else)', () => {
    const r = short(plan());
    expect(r.reached).toBe(true);
    expect(r.err).toContain('the voice was not made');
  });

  it('asks for a plan when none is named, though a command\'s target is otherwise the current folder', () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/tsx/dist/cli.mjs'), path.join(ROOT, 'src/cli.ts'), 'short', '--out', path.join(os.homedir(), 'x')], { encoding: 'utf8' });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('name a plan');
  });

  it('refuses a line past the end of the file, a tag that is another commit, a missing commit and another license', () => {
    const says = (change: (p: ShortPlan) => void): string => { try { prepareShort(plan(change)); return 'accepted'; } catch (e) { return (e as Error).message; } };
    expect(says((p) => { p.code.ranges = [{ from: 9, to: 9, expect: [''] }]; })).toContain('no such line');
    expect(says((p) => { p.repo.tag = 'v2'; })).toContain('tag v2 is commit');
    expect(says((p) => { p.repo.tag = 'v9'; })).toContain('tag v9 is not in');
    expect(says((p) => { p.repo.commit = '0'.repeat(40); delete p.repo.tag; })).toContain('has no commit 0000000');
    expect(says((p) => { p.repo.commit = commit.slice(0, 8); })).toContain('full commit id');
    expect(says((p) => { p.repo.license.expect = 'Apache License'; })).toContain('the license can\'t be shown as MIT');
  });

  it('puts git\'s own text in the page, as data', () => {
    const s = prepareShort(plan());
    const html = shortPage(s, { duration: 3, beats: [{ start: 0.3, end: 1, words: [] }, { start: 1.5, end: 2.4, words: [] }] });
    expect(html).toContain("'zq10pxhimself'");
    expect(html).toContain(commit);
  });
});

describe('short: numbers and captions', () => {
  it('looks a picture\'s number up in the facts, and refuses one that was never measured', () => {
    expect(prepareShort(plan()).acts[0]!.size).toBe(117);
    expect(fillFacts({ a: ['@words.0', 'as is'] }, { words: ['10px'] })).toEqual({ a: ['10px', 'as is'] });
    expect(() => prepareShort(plan((p) => { p.acts[0]!.size = '@sizes.guess'; }))).toThrow('no "sizes.guess"');
    expect(() => fillFacts('@constructor', {})).toThrow('no "constructor"');
  });

  it('starts each caption at the word it starts with in the voice, though it reads differently', () => {
    expect(captionsOf([{ say: 'We tried a thousand orders, | and the best was ten.', show: 'We tried 1,000 orders, | and the best was 10.' }, { say: 'The end.', show: '' }])).toEqual([
      { beat: 0, word: 0, text: 'We tried 1,000 orders,' }, { beat: 0, word: 5, text: 'and the best was 10.' }, { beat: 1, word: 0, text: '' },
    ]);
    expect(() => captionsOf([{ say: 'one | two', show: 'one' }])).toThrow('beat 1');
    expect(prepareShort(plan()).script.beats[0]).toBe('There are words hidden in here.');
  });

  it('refuses acts that leave a beat without a picture', () => {
    expect(() => prepareShort(plan((p) => { p.acts[0]!.beats = [1, 1]; }))).toThrow('the acts cover beats 1 to 1, and the plan has 2');
  });
});
