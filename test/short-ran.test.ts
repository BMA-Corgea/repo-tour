/**
 * T-115: a recorded run as a phone clip, the "ran" picture of `repo-tour short`.
 *
 *   - Each stop brings its own file, and a line of it that differs from the commit refuses the plan.
 *   - What ran is never the plan's word: the lines, the calls and the commit come from the facts.
 *   - On the clip's own page, a line that isn't in the recording is drawn dim to the end of its stop.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser } from 'playwright-core';
import { prepareShort, shortPage, type ShortPlan } from '../src/short.js';

let dir = '', commit = '', browser: Browser | null = null;
const DOOR = ['def door(name):', '    return hall(name)'], HALL = ['def hall(name):', '    if not name:', '        raise ValueError(name)', '    return name.upper()'];
const MIT = `The MIT License (MIT)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software.
The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
`;
const APACHE = `                                 Apache License
                           Version 2.0, January 2004

   3. Grant of Patent License. Subject to the terms and conditions of this License, each Contributor hereby grants to You
`;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-short-ran-'));
  const repo = path.join(dir, 'repo'), git = (...a: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' }).trim();
  fs.mkdirSync(repo); git('init', '-q');
  fs.writeFileSync(path.join(repo, 'door.py'), DOOR.join('\n') + '\n'); fs.writeFileSync(path.join(repo, 'hall.py'), HALL.join('\n') + '\n');
  fs.writeFileSync(path.join(repo, 'LICENSE'), MIT); fs.writeFileSync(path.join(repo, 'APACHE'), APACHE);
  git('add', '.'); git('commit', '-q', '-m', 'one'); git('tag', 'v1.0.0'); commit = git('rev-parse', 'HEAD');
});
afterAll(async () => { await browser?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const FACTS = {
  commit: '', command: 'python door.py', way: [0, 1], network: null as unknown, calls: [{ name: 'door', depth: 1 }, { name: 'hall', depth: 2 }],
  door: { ran: [2], path: ['door'], from: { file: 'main.py', line: 9 } }, hall: { ran: [2, 4], path: ['door', 'hall'], from: { file: 'door.py', line: 2 } },
};
const told = (k: string): Record<string, string> => ({ ran: `@${k}.ran`, path: `@${k}.path`, from: `@${k}.from` });
function plan(change: (p: ShortPlan, act: any, facts: typeof FACTS) => void = () => {}): string {
  const at = fs.mkdtempSync(path.join(dir, 'plan-')), facts = structuredClone({ ...FACTS, commit });
  const act = {
    kind: 'ran', beats: [1, 7] as [number, number], commit: '@commit', command: '@command', calls: '@calls', way: '@way', network: '@network',
    stops: [
      { beat: 3, code: { file: 'door.py', ranges: [{ from: 1, to: 2, expect: [...DOOR] }] }, ...told('door') },
      { beat: 4, code: { file: 'hall.py', ranges: [{ from: 1, to: 4, expect: [...HALL] }] }, ...told('hall') },
    ],
  };
  const p: ShortPlan = {
    format: 'repo-tour-short@1',
    repo: { name: 'doors', path: '../repo', commit, tag: 'v1.0.0', version: '1.0.0', license: { name: 'MIT', file: 'LICENSE', expect: 'The MIT License' } },
    code: { file: 'door.py', ranges: [{ from: 2, to: 2, expect: [DOOR[1]!] }] }, facts: 'facts.json',
    beats: ['One line makes two calls.', 'Instead it was run.', 'First the door.', 'Then the hall.', 'And on.', 'And on.', 'That is the way down.', 'The end.'].map((say) => ({ say })),
    acts: [act, { kind: 'end', beats: [8, 8] }],
  };
  change(p, act, facts);
  fs.writeFileSync(path.join(at, 'facts.json'), JSON.stringify(facts)); fs.writeFileSync(path.join(at, 'plan.json'), JSON.stringify(p));
  return path.join(at, 'plan.json');
}
const says = (change: Parameters<typeof plan>[0]): string => { try { prepareShort(plan(change)); return 'accepted'; } catch (e) { return (e as Error).message; } };

describe('short: a recorded run', () => {
  it('refuses a plan whose line in a second file differs from the commit, naming that file', () => {
    expect(says(() => {})).toBe('accepted');
    const no = says((_, act) => { act.stops[1].code.ranges[0].expect[3] = '    return name.lower()'; });
    expect(no).toContain('hall.py line 4');
    expect(no).toContain('return name.upper()');
  });

  it('shows the Apache license under either way of writing its name, and only for that license', () => {
    const named = (name: string, file: string, expect: string): string => says((p) => { p.repo.license = { name, file, expect }; });
    expect(named('Apache 2.0', 'APACHE', 'Apache License')).toBe('accepted');
    expect(named('Apache-2.0', 'APACHE', 'Apache License')).toBe('accepted');
    expect(named('Apache 2.0', 'LICENSE', 'The MIT License')).toContain('reads as MIT');
  });

  it('takes what ran from the facts only, and from the commit the plan pins', () => {
    expect(says((_, act) => { act.stops[1].ran = [2, 3, 4]; })).toContain('"ran" must come from the recording');
    expect(says((_, act) => { act.calls = [{ name: 'made_up', depth: 1 }]; })).toContain('"calls" must come from the recording');
    expect(says((_, __, facts) => { facts.commit = 'f'.repeat(40); })).toContain('recorded at fffffff');
    expect(says((_, __, facts) => { (facts.hall as { ran: unknown }).ran = 'all'; })).toContain('hall.py: the facts must list the lines that ran');
  });

  it('draws a line that did not run dim, all through its stop, and the lines that ran lit by its end', async () => {
    const page = path.join(dir, 'clip.html'), LEN = 1.8;
    const beats = Array.from({ length: 8 }, (_, i) => ({ start: i * LEN + 0.1, end: (i + 1) * LEN - 0.1, words: [] }));
    fs.writeFileSync(page, shortPage(prepareShort(plan()), { duration: 8 * LEN, beats }));
    browser = await chromium.launch({ headless: true });
    const p = await browser.newPage({ viewport: { width: 540, height: 960 } }), errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript(() => {
      const w = window as any, real = CanvasRenderingContext2D.prototype.fillText; w.__drawn = [];
      CanvasRenderingContext2D.prototype.fillText = function (s: string, x: number, y: number) { w.__drawn.push([s, String(this.fillStyle), this.font]); return real.call(this, s, x, y); };
    });
    await p.goto(pathToFileURL(page).href);
    const ink = (t: number): Promise<string[][]> => p.evaluate(async (at) => { const w = window as any; await w.MotionKit.players.short.seek(at); w.__drawn = []; await w.MotionKit.players.short.seek(at); return w.__drawn; }, t);
    const of = (drawn: string[][], s: string): string | undefined => drawn.find((d) => d[0] === s)?.[1];
    const DIM = '#66718f', from = 3 * LEN + 0.1, late = await ink(from + LEN - 0.55);
    expect(errors).toEqual([]);
    expect(of(late, '    return name.upper()')).toBeDefined();
    expect(of(late, '    return name.upper()')).not.toBe(DIM);
    for (const t of [0.2, 0.6, 1, LEN - 0.55]) expect(of(await ink(from + t), '        raise ValueError(name)'), `${t} s into the stop`).toBe(DIM);
    // the credit names the file on screen now, not the plan's first one
    expect(late.map((d) => d[0]).join('\n')).toContain('hall.py:1-4 @ ');
  });
});
