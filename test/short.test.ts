/**
 * T-114: `repo-tour short`, a phone clip from a plan.
 *
 *   - The code on screen is git's, at the commit the plan pins. The command is run on a real repository: a plan whose
 *     lines, tag, version or license differ from that commit is refused before anything is voiced, and a later edit to
 *     the working tree changes nothing. Neither does a replace ref or a config planted in the repository.
 *   - A license is shown by name only when the whole file is that license; any other file is credited by its path. A
 *     file that a partial clone hasn't downloaded is said to be that, and nothing is fetched.
 *   - The page's own script, run on a canvas that writes down what it is told, draws a gap mark where lines are left
 *     out and nowhere else.
 *   - The command writes in a new folder, an empty one or its own, never over somebody's files.
 *   - A picture's number is looked up in the measured facts, and a missing one is refused.
 *   - Captions start on the word they start with in the voice.
 *   - A finished clip whose picture stands still for over 1.5 s before the end card fails, however much the progress
 *     bar and the captions move.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { captionsOf, fillFacts, prepareShort, shortPage, versionsOf, type ShortPlan } from '../src/short.js';
import { licenseOf } from '../src/licenses.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = "// the order spells words\n\nexport let letters =\n  'zq10pxhimself'\n";
const MIT = `The MIT License (MIT)

Copyright (c) 2017 Ann Lee <ann@example.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
const ISC = `Copyright (c) 1996 - 2026, Ann Lee, <ann@example.com>

Permission to use, copy, modify, and distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright
notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
`;
const DISCLAIMER = `THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
`;
/** `third` and `more` are what follows the two conditions: BSD-3's own third one, or terms somebody added */
const BSD = (third = '', more = ''): string => `Copyright (c) 2006-2020, Ann Lee
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

    * Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
    * Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
${third}
${more}
${DISCLAIMER}`;
const NEITHER = '    * Neither the name of Letters nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.';
const AGPL = fs.readFileSync(path.join(ROOT, 'LICENSE.txt'), 'utf8');
/** Real files' added or changed words, each in the license its project's file starts from, and the name it isn't. */
const CHANGED: Record<string, [name: string, text: string]> = {
  'kimi-k2': ['MIT', `${MIT.replace('The MIT License (MIT)', 'Modified MIT License')}\nOur only modification part is that, if the Software is used for any of your commercial products or services that have\nmore than 100 million monthly active users, you shall prominently display "Kimi K2" on the user interface.\n`],
  'minimax-m2': ['MIT', `${MIT}\nOur only modification is that, if the Software is used for any of your commercial products, you shall prominently display “MiniMax M2”.\n`],
  'open-webui': ['BSD-3', BSD(NEITHER, '4. Notwithstanding any other provision of this License, licensees are strictly prohibited from altering, removing, obscuring, or replacing any "Open WebUI" branding.')],
  edk2: ['BSD-2', BSD('', 'Subject to the terms and conditions of this license, each copyright holder and contributor hereby grants to those receiving rights under this license a patent license.')],
  curl: ['ISC', `COPYRIGHT AND PERMISSION NOTICE\n\n${ISC}\nExcept as contained in this notice, the name of a copyright holder shall not be used in advertising.\n`],
  'fsl-1.1-mit': ['MIT', `# Functional Source License, Version 1.1, MIT Future License\n\nA Permitted Purpose is any purpose other than a Competing Use.\n\n${MIT}`],
  'on-its-copyright-line': ['MIT', MIT.replace('<ann@example.com>', '<ann@example.com>, for use by schools only')],
  'in-the-holder\'s-place': ['BSD-3', BSD(NEITHER.replace('Letters', 'Letters, which may not be sold,'))],
  'after-the-holder': ['MIT', MIT.replace('<ann@example.com>', 'Not For Sale.').replace('Lee Not', 'Lee. Not')],
  'in-capitals': ['MIT', `${MIT}\nCOPYRIGHT HOLDERS FORBID ITS SALE.\n`],
  'one-word': ['MIT', MIT.replace('and/or sell', 'but not sell')],
};
let dir = '', repo = '', commit = '';
const git = (...a: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' }).trim();

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-short-'));
  repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  git('init', '-q');
  fs.writeFileSync(path.join(repo, 'letters.js'), FILE);
  fs.writeFileSync(path.join(repo, 'LICENSE'), MIT);
  fs.writeFileSync(path.join(repo, 'COPYING'), AGPL);
  fs.writeFileSync(path.join(repo, 'BOTH'), `${AGPL}\n${MIT}`);
  for (const [name, text] of [...Object.entries(CHANGED).map(([n, [, t]]) => [n, t]), ['isc', ISC],
    ['mit-broken-elsewhere', MIT.replace('OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY', 'OR\nCOPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY')], ['bsd-2', BSD()], ['bsd-3', BSD(NEITHER)], ['apache', fs.readFileSync(path.join(ROOT, 'node_modules/typescript/LICENSE.txt'), 'utf8')]] as const) {
    fs.mkdirSync(path.join(repo, 'terms', name), { recursive: true }); fs.writeFileSync(path.join(repo, 'terms', name, 'LICENSE'), text);
  }
  fs.writeFileSync(path.join(repo, 'turned.js'), `let safe = 1 // ${String.fromCharCode(0x202e)}2 = efas\n`);
  fs.symlinkSync('letters.js', path.join(repo, 'linked.js'));
  fs.symlinkSync('LICENSE', path.join(repo, 'The MIT License'));
  git('add', '.'); git('commit', '-q', '-m', 'one'); git('tag', 'v1.0.0');
  commit = git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(repo, 'letters.js'), FILE.replace('himself', 'herself'));
  git('commit', '-q', '-am', 'two'); git('tag', 'v2.0.0');
  fs.writeFileSync(path.join(dir, 'facts.json'), JSON.stringify({ sizes: { real: 117 }, words: ['10px'] }));
});
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function plan(change: (p: ShortPlan) => void = () => {}): string {
  const p: ShortPlan = {
    format: 'repo-tour-short@1',
    repo: { name: 'letters', path: 'repo', commit, tag: 'v1.0.0', version: '1.0.0', license: { name: 'MIT', file: 'LICENSE', expect: 'The MIT License' } },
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
/** what a plan is refused with, or 'accepted' */
const says = (change: (p: ShortPlan) => void): string => { try { prepareShort(plan(change)); return 'accepted'; } catch (e) { return (e as Error).message; } };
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
    expect(says((p) => { p.code.ranges = [{ from: 9, to: 9, expect: [''] }]; })).toContain('no such line');
    expect(says((p) => { p.repo.tag = 'v2.0.0'; })).toContain('tag v2.0.0 is commit');
    expect(says((p) => { p.repo.tag = 'v9'; })).toContain('tag v9 is not in');
    expect(says((p) => { p.repo.commit = '0'.repeat(40); delete p.repo.tag; delete p.repo.version; })).toContain('has no commit 0000000');
    expect(says((p) => { p.repo.commit = commit.slice(0, 8); })).toContain('full commit id');
    expect(says((p) => { p.repo.license.expect = 'Apache License'; })).toContain('LICENSE at ' + commit.slice(0, 7) + ' doesn\'t say "Apache License"');
  });

  it('shows only the version its tag names, and none without a tag', () => {
    expect(says((p) => { p.repo.version = '9.9.9'; })).toContain('version 9.9.9 is not what tag v1.0.0 says');
    expect(says((p) => { p.repo.version = '0.0'; })).toContain('is not what tag');
    expect(says((p) => { delete p.repo.tag; p.repo.version = 'v2.0.0'; })).toContain('names no tag');
    expect(says((p) => { p.repo.tag = 'v2.0.0~1'; p.repo.version = 'v2.0.0~1'; })).toContain('is not a tag\'s name');
    expect(prepareShort(plan()).version).toBe('1.0.0');
    expect(prepareShort(plan((p) => { delete p.repo.tag; delete p.repo.version; })).version).toBe('');
    expect(versionsOf('letters@1.2.3')).toContain('1.2.3');
    expect(versionsOf('@scope/d3-letters@1.2.3')).toContain('1.2.3');
    expect(versionsOf('release-1.2.3')).toContain('1.2.3');
    for (const [tag, not] of [['v1.0.0-2', '2'], ['v1.0@3', '3'], ['go1.21', '21'], ['v1.10', '1.1']] as const) expect(versionsOf(tag)).not.toContain(not);
  });

  it('shows a license by its name only when the whole file is that license, and offers a credit that is true instead', () => {
    const named = (name: string, file: string, expect = 'opyright') => (p: ShortPlan): void => { p.repo.license = { name, file, expect }; };
    const at = commit.slice(0, 7), offer = (file: string): string => `leave "repo.license.name" out, and the clip says "license: see ${file}"`;
    for (const [name, file] of [['MIT', 'LICENSE'], ['MIT', 'terms/mit-broken-elsewhere/LICENSE'], ['ISC', 'terms/isc/LICENSE'], ['BSD-2', 'terms/bsd-2/LICENSE'], ['BSD-3', 'terms/bsd-3/LICENSE'], ['BSD-3-Clause', 'terms/bsd-3/LICENSE'], ['Apache-2.0', 'terms/apache/LICENSE'], ['Apache 2.0', 'terms/apache/LICENSE'], ['AGPL-3.0', 'COPYING']] as const) {
      expect([file, says(named(name, file))]).toEqual([file, 'accepted']);
    }
    for (const [of, [name]] of Object.entries(CHANGED)) {
      const file = `terms/${of}/LICENSE`, said = says(named(name, file));
      expect(said).toContain(`${file} at ${at} is not the ${name} license word for word and nothing else`);
      expect(said).toContain(offer(file));
      expect(says((p) => { p.repo.license = { file, expect: 'opyright' }; })).toBe('accepted');
    }
    expect(says(named('AGPL-3.0', 'LICENSE'))).toContain(`LICENSE at ${at} is the MIT license, so the license can't be shown as AGPL-3.0; ${offer('LICENSE')}`);
    expect(says(named('MIT', 'COPYING'))).toContain('is the AGPL-3.0 license');
    for (const name of ['MIT', 'AGPL-3.0']) expect(says(named(name, 'BOTH'))).toContain(`BOTH at ${at} is not the ${name} license`);
    expect(says(named('Free', 'LICENSE'))).toContain('not one that can be checked');
    expect(says(named('Free', 'LICENSE'))).toContain(offer('LICENSE'));
    expect(says((p) => { p.repo.license = { file: 'letters.js', expect: 'words' }; })).toContain('not named as a license file');
    expect(licenseOf(`${AGPL}\nThe software may not be sold.\n`)).toBe(null);
  });

  /** a copy of the repository, so what is planted in it stays there */
  function copied(name: string): (...a: string[]) => string {
    const to = path.join(dir, name);
    fs.cpSync(repo, to, { recursive: true, verbatimSymlinks: true });
    return (...a) => execFileSync('git', ['-C', to, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  }

  it('reads the pinned commit\'s own lines past a replace ref', () => {
    const g = copied('replaced');
    fs.writeFileSync(path.join(dir, 'other.js'), 'let a = 999\n');
    g('replace', g('rev-parse', `${commit}:letters.js`), g('hash-object', '-w', path.join(dir, 'other.js')));
    expect(g('show', `${commit}:letters.js`)).toBe('let a = 999');           // the trap is set: plain git answers with it
    const at = (p: ShortPlan): void => { p.repo.path = 'replaced'; };
    expect(says(at)).toBe('accepted');
    expect(says((p) => { at(p); p.code.ranges = [{ from: 1, to: 1, expect: ['let a = 999'] }]; })).toContain('letters.js line 1');
  });

  it('refuses the id of a tag, which is not the commit the screen would call it', () => {
    git('tag', '-f', '-a', '-m', 'x', 'noted', commit);
    const id = git('rev-parse', 'refs/tags/noted');
    expect(says((p) => { p.repo.commit = id; delete p.repo.tag; delete p.repo.version; })).toContain(`${id.slice(0, 7)} is a tag, not a commit`);
  });

  it('runs no command that the repository\'s own config names', () => {
    const g = copied('planted'), ran = path.join(dir, 'planted-ran'), cmd = path.join(dir, 'planted.sh');
    fs.writeFileSync(cmd, `#!/bin/sh\ntouch '${ran}'\nexit 1\n`, { mode: 0o755 });
    for (const [k, v] of [['core.repositoryformatversion', '1'], ['extensions.partialClone', 'origin'], ['remote.origin.url', repo], ['remote.origin.promisor', 'true'], ['remote.origin.uploadpack', cmd]] as const) g('config', k, v);
    const missing = '1'.repeat(40);
    try { g('cat-file', '-t', missing); } catch { /* not there, as it should be */ }
    expect(fs.existsSync(ran)).toBe(true);                                  // the trap is set: plain git runs it
    fs.rmSync(ran);
    expect(says((p) => { p.repo.path = 'planted'; p.repo.commit = missing; delete p.repo.tag; delete p.repo.version; })).toContain('has no commit 1111111');
    expect(fs.existsSync(ran)).toBe(false);
  });

  it('says a file that a partial clone lacks is not downloaded, fetches nothing, and gives the command that gets it', () => {
    git('config', 'uploadpack.allowFilter', 'true'); git('config', 'uploadpack.allowAnySHA1InWant', 'true');
    for (const filter of ['blob:none', 'tree:0']) {
      const name = `ann's ${filter.slice(0, 4)}`, to = path.join(dir, name);
      execFileSync('git', ['clone', '-q', '--no-checkout', `--filter=${filter}`, `file://${repo}`, to]);
      const has = (file: string): boolean => spawnSync('git', ['-C', to, 'cat-file', '-e', `${commit}:${file}`], { env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } }).status === 0;
      const at = (p: ShortPlan): void => { p.repo.path = name; };
      for (const file of ['LICENSE', 'letters.js']) {
        const said = says(at);
        expect(said).toContain(`${file} at commit ${commit.slice(0, 7)} isn't downloaded in `);
        expect(has(file)).toBe(false);
        execFileSync('sh', ['-c', said.split('\n')[1]!]);                      // the command it gives, as a person would paste it
        expect(has(file)).toBe(true);
      }
      expect(says(at)).toBe('accepted');
      if (filter === 'blob:none') expect(says((p) => { at(p); p.repo.license.file = 'LICENCE'; })).toContain('LICENCE is not a file at commit');
    }
  });

  it('refuses a linked file or license, and code that would read in another order on screen', () => {
    expect(says((p) => { p.code = { file: 'linked.js', ranges: [{ from: 1, to: 1, expect: ['letters.js'] }] }; })).toContain('linked.js is a link');
    expect(says((p) => { p.repo.license.file = 'The MIT License'; })).toContain('The MIT License is a link');
    expect(says((p) => { p.code = { file: 'turned.js', ranges: [{ from: 1, to: 1, expect: [`let safe = 1 // ${String.fromCharCode(0x202e)}2 = efas`] }] }; })).toContain('turned.js line 1');
    expect(says((p) => { p.repo.name = `let${String.fromCharCode(0x202e)}ters`; })).toContain('changes the order');
  });

  it('puts git\'s own text in the page, as data', () => {
    const s = prepareShort(plan());
    const html = shortPage(s, { duration: 3, beats: [{ start: 0.3, end: 1, words: [] }, { start: 1.5, end: 2.4, words: [] }] });
    expect(html).toContain("'zq10pxhimself'");
    expect(html).toContain(commit);
    expect(html).not.toContain(dir);                                        // where the repository is stays off the page
  });
});

describe('short: the page, drawn', () => {
  const RUN = { start: 5, factor: 10, hits: 9, fullAt: 9, steps: [[1, 6]], rolls: [[1, 5, 0.9], [2, 6, 0.01], [3, 6, 0.5]], lines: { roll: 1, up: 3, chance: 4 }, climb: [[6, 11]] };
  /** the page's own script, on a canvas that writes down each word and box: the frame in the middle of the code's beat */
  async function drawn(change: (p: ShortPlan) => void): Promise<{ words: { s: string; y: number }[]; dashes: number[] }> {
    const s = prepareShort(plan((p) => {
      p.beats = [...Array.from({ length: 6 }, () => ({ say: 'one' })), { say: 'The end.', show: '' }];
      p.acts = [{ kind: 'lucky-counter', beats: [1, 6], ...RUN }, { kind: 'end', beats: [7, 7] }];
      change(p);
    }));
    const html = shortPage(s, { duration: 21, beats: s.script.beats.map((_, i) => ({ start: i * 3, end: i * 3 + 2.5, words: [] })) });
    let words: { s: string; y: number }[] = [], dashes: number[] = [];
    const g: Record<string, unknown> = new Proxy({
      measureText: (t: string) => ({ width: t.length * 8 }), createRadialGradient: () => ({ addColorStop() {} }),
      fillText: (t: string, _x: number, y: number) => { words.push({ s: t, y }); },
      roundRect: (_x: number, y: number, w: number, h: number) => { if (w === 6 && h === 2) dashes.push(y); },
    } as Record<string, unknown>, { get: (t, k: string) => t[k] ?? (() => {}), set: () => true });
    const cap = { style: {}, textContent: '', getBoundingClientRect: () => ({ height: 39 }) };
    const host = { querySelector: (q: string) => (q === 'canvas' ? { getContext: () => g } : cap) };
    const window: { MotionKit?: { players: { short: { seek(t: number): Promise<void> } } } } = {};
    const page = vm.createContext({ window, document: { getElementById: () => host, fonts: { load: async () => [1] } } });
    for (const [, js] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) vm.runInContext(js!, page);
    await window.MotionKit!.players.short.seek(0);
    words = []; dashes = [];
    await window.MotionKit!.players.short.seek(7.5);
    return { words, dashes };
  }
  const yOf = (d: { words: { s: string; y: number }[] }, s: string): number => d.words.find((w) => w.s === s)!.y;

  it('marks the gap where lines are left out, between the lines on each side of it', async () => {
    const d = await drawn(() => {});
    expect(d.dashes.length).toBeGreaterThan(20);
    for (const y of d.dashes) { expect(y).toBeGreaterThan(yOf(d, '// the order spells words')); expect(y).toBeLessThan(yOf(d, 'export let letters =') - 15); }
    expect(d.words.some((w) => w.s.startsWith('letters.js:1, 3-4 @ '))).toBe(true);
  });

  it('marks none between ranges that touch: nothing is left out there', async () => {
    const d = await drawn((p) => { p.code.ranges = [{ from: 1, to: 1, expect: ['// the order spells words'] }, { from: 2, to: 3, expect: ['', 'export let letters ='] }]; });
    expect(d.dashes).toEqual([]);
    expect(yOf(d, 'export let letters =')).toBeGreaterThan(yOf(d, '// the order spells words'));
    expect(d.words.some((w) => w.s.startsWith('letters.js:1-3 @ '))).toBe(true);
  });

  it('shows the project with its version, and by its name alone without a tag', async () => {
    expect((await drawn(() => {})).words.map((w) => w.s)).toContain('letters 1.0.0');
    const d = await drawn((p) => { delete p.repo.tag; delete p.repo.version; });
    expect(d.words.map((w) => w.s)).toContain('letters');
    expect(d.words.some((w) => w.s.endsWith(`@ ${commit.slice(0, 7)}`))).toBe(true);
  });

  it('shows the license by name, or says which file it is in, its first folders cut when the line is full', async () => {
    const words = async (change: (p: ShortPlan) => void): Promise<string[]> => (await drawn(change)).words.map((w) => w.s);
    expect(await words(() => {})).toContain('MIT license');
    expect(await words((p) => { p.repo.license = { file: 'LICENSE', expect: 'MIT' }; })).toContain('license: see LICENSE');
    const said = await words((p) => { p.repo.name = 'letters that spell words'; p.repo.license = { file: 'terms/kimi-k2/LICENSE', expect: 'Kimi' }; });
    expect(said).toContain('license: see …/kimi-k2/LICENSE');
    expect(said.some((w) => w.endsWith(' license'))).toBe(false);
  });
});

describe('short: the folder it writes in', () => {
  let home = '';
  beforeAll(() => { home = fs.mkdtempSync(path.join(os.homedir(), 'rt-short-out-')); });
  afterAll(() => { fs.rmSync(home, { recursive: true, force: true }); });
  /** the command, with a voice that writes its times and a recorder that makes nothing */
  function run(out: string, planFile = plan(), launcher = false): { code: number | null; out: string; err: string } {
    const narrate = path.join(home, 'narrate.sh'), rec = path.join(home, 'clip.mjs');
    fs.writeFileSync(narrate, `#!/bin/sh\nprintf '%s' '${JSON.stringify({ duration: 7, beats: [{ start: 0.3, end: 3.5, words: [] }, { start: 4, end: 6, words: [] }] })}' > "$2/timings.json"\n`, { mode: 0o755 });
    fs.writeFileSync(rec, 'process.exit(2);\n');
    const [bin, first] = launcher ? ['bash', [path.join(ROOT, 'repo-tour')]] : [process.execPath, [path.join(ROOT, 'node_modules/tsx/dist/cli.mjs'), path.join(ROOT, 'src/cli.ts')]];
    const r = spawnSync(bin, [...first, 'short', planFile, '--out', out],
      { encoding: 'utf8', cwd: launcher ? home : undefined, env: { ...process.env, REPO_TOUR_NARRATE: narrate, REPO_TOUR_CLIP: rec } });
    return { code: r.status, out: r.stdout, err: r.stderr };
  }

  it('./repo-tour short reads the plan and --out from the folder it was typed in', () => {
    const r = run('typed/clip', path.relative(fs.realpathSync(home), fs.realpathSync(plan())), true);
    expect(r.out, r.err).toContain('read from git, as the plan expects');
    expect(r.err).toContain('no clip was made'); // the stand-in recorder makes none
    expect(r.code).toBe(2);
    expect(fs.existsSync(path.join(home, 'typed', 'clip', 'short.html'))).toBe(true);
  }, 30_000);

  it('leaves somebody\'s own files alone, though they have the names it writes', () => {
    const out = path.join(home, 'theirs');
    fs.mkdirSync(out);
    for (const n of ['script.json', 'short.html']) fs.writeFileSync(path.join(out, n), 'mine');
    const r = run(out);
    expect(r.code).toBe(2);
    expect(r.err).toContain('already holds other files (script.json, short.html)');
    expect(fs.readdirSync(out).map((n) => fs.readFileSync(path.join(out, n), 'utf8'))).toEqual(['mine', 'mine']);
  }, 30_000);

  it('writes over its own earlier output, and never through a link in it', () => {
    const out = path.join(home, 'own'), away = path.join(home, 'away');
    expect(run(out).err).toContain('no clip was made');                     // as far as the recorder
    const again = run(out);
    expect(again.out).toContain('from the last run');
    expect(again.err).toContain('no clip was made');
    fs.renameSync(path.join(out, 'voice'), away);
    fs.symlinkSync(away, path.join(out, 'voice'));
    fs.rmSync(path.join(away, 'made-from.json'));
    expect(run(out).err).toContain('holds voice as a link');
    expect(fs.existsSync(path.join(away, 'made-from.json'))).toBe(false);
    fs.unlinkSync(path.join(out, 'voice'));
    fs.mkdirSync(path.join(out, 'voice'));
    fs.symlinkSync(path.join(home, 'elsewhere.json'), path.join(out, 'voice', 'timings.json'));
    expect(run(out).err).toContain('holds timings.json as a link');
    expect(fs.existsSync(path.join(home, 'elsewhere.json'))).toBe(false);
  }, 60_000);

  it('refuses a folder inside the repository on screen', () => {
    const inHome = path.join(home, 'repo');
    fs.cpSync(repo, inHome, { recursive: true, verbatimSymlinks: true });
    const r = run(path.join(inHome, 'clip'), plan((p) => { p.repo.path = inHome; }));
    expect(r.code).toBe(2);
    expect(r.err).toContain('inside the toured repository');
    expect(fs.existsSync(path.join(inHome, 'clip'))).toBe(false);
  }, 30_000);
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

  it('refuses a plan without the end card, which says the voice is synthetic', () => {
    expect(says((p) => { p.acts = [{ kind: 'time-slices', beats: [1, 2] }]; })).toContain('the last act must be "end"');
  });
});

/** snap's ffmpeg sees only plain folders under $HOME, so this one works there */
const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
describe.skipIf(!ffmpeg)('short: the picture keeps moving', () => {
  let home = '';
  beforeAll(() => { home = fs.mkdtempSync(path.join(os.homedir(), 'rt-short-still-')); });
  afterAll(() => { fs.rmSync(home, { recursive: true, force: true }); });

  /** the command itself, with a voice of two beats (the end card from 4 s) and a recorder that films `boxes` */
  function made(name: string, boxes: string): { code: number | null; out: string; err: string } {
    const out = path.join(home, name), narrate = path.join(home, `${name}-narrate.sh`), rec = path.join(home, `${name}-clip.mjs`);
    fs.writeFileSync(narrate, `#!/bin/sh\nprintf '%s' '${JSON.stringify({ duration: 7, beats: [{ start: 0.3, end: 3.5, words: [] }, { start: 4, end: 6, words: [] }] })}' > "$2/timings.json"\n`, { mode: 0o755 });
    fs.writeFileSync(rec, `import { execFileSync } from 'node:child_process'; import fs from 'node:fs';
const out = process.argv[3];
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x0a0f1e:s=1080x1920:r=30:d=7', '-vf', ${JSON.stringify(boxes)}, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', out + '/clip.mp4']);
fs.writeFileSync(out + '/clip.json', JSON.stringify({ clip: 'clip.mp4', frames: 210, size: '1080x1920', decode: 'clean' }));
`);
    const r = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/tsx/dist/cli.mjs'), path.join(ROOT, 'src/cli.ts'), 'short', plan(), '--out', out],
      { encoding: 'utf8', env: { ...process.env, REPO_TOUR_NARRATE: narrate, REPO_TOUR_CLIP: rec } });
    return { code: r.status, out: r.stdout, err: r.stderr };
  }
  // drawbox takes no time in its place, so what moves is a box drawn afresh for each tenth of a second
  const sweep = (y: number, from: number, to: number): string => Array.from({ length: (to - from) * 10 }, (_, i) =>
    `drawbox=x=${(i * 90) % 900}:y=${y}:w=160:h=90:color=white:t=fill:enable='between(t,${(from + i / 10).toFixed(2)},${(from + i / 10 + 0.09).toFixed(2)})'`).join(',');

  it('fails a clip whose picture stands still, naming when, though its bar and captions move', () => {
    const r = made('still', [sweep(700, 0, 1), sweep(100, 0, 7), sweep(1300, 0, 7)].join(','));
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/its picture stands still for over 1\.5 s: (0\.9|1\.0) to 4\.0 s/);
  }, 60_000);

  it('passes one that moves up to the end card, which may rest', () => {
    const r = made('moving', sweep(700, 0, 4));
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain('never still for over 1.5 s before the end card');
  }, 60_000);
});
