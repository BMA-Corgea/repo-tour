/**
 * T-115: a recorded run as a phone clip, the "ran" picture of `repo-tour short`.
 *
 *   - Each stop brings its own file, and a line of it that differs from the commit refuses the plan.
 *   - What ran is never the plan's word: the lines, the calls and the commit come from the facts.
 *   - A stop names one recorded stop, and its file, lines, path and caller can't come from two.
 *   - A stop shows no line of another function, which it could only call "didn't run".
 *   - The network box shows at the file and line that made the connection, and at no other line of that number.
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
const ROOMS = ['def room(name):', '    return desk(name)', '', 'def desk(name):', '    def lamp():', '        return name', '    return lamp()'];
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-short-ran-'));
  const repo = path.join(dir, 'repo'), git = (...a: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' }).trim();
  fs.mkdirSync(repo); git('init', '-q');
  fs.writeFileSync(path.join(repo, 'door.py'), DOOR.join('\n') + '\n'); fs.writeFileSync(path.join(repo, 'hall.py'), HALL.join('\n') + '\n');
  fs.writeFileSync(path.join(repo, 'rooms.py'), ROOMS.join('\n') + '\n');
  fs.writeFileSync(path.join(repo, 'LICENSE'), 'The MIT License (MIT)\n');
  git('add', '.'); git('commit', '-q', '-m', 'one'); git('tag', 'v1.0.0'); commit = git('rev-parse', 'HEAD');
});
afterAll(async () => { await browser?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const FACTS = {
  commit: '', command: 'python door.py', way: [0, 1], network: null as unknown, calls: [{ name: 'door', depth: 1 }, { name: 'hall', depth: 2 }],
  door: { func: 0, file: 'door.py', lit: [2], path: ['door'], from: { file: 'main.py', line: 9 } }, hall: { func: 1, file: 'hall.py', lit: [2, 4], path: ['door', 'hall'], from: { file: 'door.py', line: 2 } },
  room: { func: 2, file: 'rooms.py', lit: [2], path: ['room'], from: { file: 'main.py', line: 9 } }, desk: { func: 3, file: 'rooms.py', lit: [5, 7], path: ['room', 'desk'], from: { file: 'rooms.py', line: 2 } },
  funcs: [{ name: 'door', file: 'door.py', lines: [2] }, { name: 'hall', file: 'hall.py', lines: [2, 3, 4] }, { name: 'room', file: 'rooms.py', lines: [2] }, { name: 'desk', file: 'rooms.py', lines: [5, 7] }, { name: 'lamp', file: 'rooms.py', lines: [6] }],
};
function plan(change: (p: ShortPlan, act: any, facts: typeof FACTS) => void = () => {}): string {
  const at = fs.mkdtempSync(path.join(dir, 'plan-')), facts = structuredClone({ ...FACTS, commit });
  const act = {
    kind: 'ran', beats: [1, 7] as [number, number], commit: '@commit', command: '@command', calls: '@calls', way: '@way', network: '@network', first: '@door', funcs: '@funcs',
    stops: [
      { beat: 3, code: { file: 'door.py', ranges: [{ from: 1, to: 2, expect: [...DOOR] }] }, stop: '@door' },
      { beat: 4, code: { file: 'hall.py', ranges: [{ from: 1, to: 4, expect: [...HALL] }] }, stop: '@hall' },
    ],
  };
  const p: ShortPlan = {
    format: 'repo-tour-short@1',
    repo: { name: 'doors', path: '../repo', commit, tag: 'v1.0.0', version: '1.0.0', license: { file: 'LICENSE', expect: 'The MIT License' } },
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

  it('takes what ran from the facts only, and from the commit the plan pins', () => {
    expect(says((_, act) => { act.stops[1].stop = { file: 'hall.py', lit: [2, 3, 4] }; })).toContain('"stop" must come from the recording');
    for (const k of ['ran', 'path', 'from', 'file']) expect(says((_, act) => { act.stops[1][k] = `@door.${k}`; })).toContain(`"${k}" comes from the recorded stop it names`);
    expect(says((_, act) => { act.calls = [{ name: 'made_up', depth: 1 }]; })).toContain('"calls" must come from the recording');
    expect(says((_, __, facts) => { facts.commit = 'f'.repeat(40); })).toContain('recorded at fffffff');
    expect(says((_, __, facts) => { (facts.hall as { lit: unknown }).lit = 'all'; })).toContain('hall.py: the facts must list the lines that ran');
  });

  it('refuses a stop whose recorded stop is of another file or other lines, by its name', () => {
    expect(says((_, act) => { act.stops[1].stop = '@door'; })).toBe('"@door" was recorded in door.py, and the plan shows hall.py for it');
    // the same file is not enough: a call that ran none of the lines shown is another function's
    expect(says((_, __, facts) => { facts.hall.lit = [9, 10]; })).toBe('"@hall" ran none of the lines the plan shows for it in hall.py');
  });

  it('refuses a stop that shows a line of another function, or of one inside it, naming the line and whose it is', () => {
    const show = (stop: string, ...lines: [number, number][]) => says((_, act) => { act.stops[1] = { beat: 4, stop, code: { file: 'rooms.py', ranges: lines.map(([from, to]) => ({ from, to, expect: ROOMS.slice(from - 1, to) })) } }; });
    // the blank line, the function's own `def` and a line of its own that didn't run are nobody else's
    expect(show('@room', [1, 3])).toBe('accepted');
    expect(show('@desk', [4, 5], [7, 7])).toBe('accepted');
    expect(show('@room', [1, 2], [7, 7])).toContain('"@room" is shown with rooms.py line 7, which is code of desk, not of room');
    expect(show('@desk', [4, 7])).toContain('"@desk" is shown with rooms.py line 6, which is code of lamp, not of desk');
    // facts that can't tell are refused, not taken as "nobody's"
    expect(says((_, __, facts) => { delete (facts.hall as { func?: number }).func; })).toContain('"@hall" must say which of the facts\' "funcs" is its own');
  });

  it('holds the first card to the recording: its lines ran, in the call the count starts from', () => {
    const show = (from: number, first: string) => says((p, act) => { p.code = { file: 'hall.py', ranges: [{ from, to: 4, expect: HALL.slice(from - 1) }] }; act.first = first; });
    expect(show(3, '@door')).toBe('"@door" was recorded in door.py, and the plan shows hall.py for it');
    expect(show(3, '@hall')).toBe('the first card shows hall.py line 3, which didn\'t run in "@hall"');
    expect(show(4, '@hall')).toBe('the calls are counted from door, and the first card shows "@hall"');
  });

  /** the clip's own page: `ink(t)` is every word it draws at that moment, with its colour */
  const LEN = 1.8;
  async function open(planFile: string): Promise<{ ink: (t: number) => Promise<string[][]>; errors: string[] }> {
    const page = path.join(path.dirname(planFile), 'clip.html');
    const beats = Array.from({ length: 8 }, (_, i) => ({ start: i * LEN + 0.1, end: (i + 1) * LEN - 0.1, words: [] }));
    fs.writeFileSync(page, shortPage(prepareShort(planFile), { duration: 8 * LEN, beats }));
    browser ??= await chromium.launch({ headless: true });
    const p = await browser.newPage({ viewport: { width: 540, height: 960 } }), errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript(() => {
      const w = window as any, real = CanvasRenderingContext2D.prototype.fillText; w.__drawn = [];
      CanvasRenderingContext2D.prototype.fillText = function (s: string, x: number, y: number) { w.__drawn.push([s, String(this.fillStyle), this.font]); return real.call(this, s, x, y); };
    });
    await p.goto(pathToFileURL(page).href);
    return { errors, ink: (t) => p.evaluate(async (at) => { const w = window as any; await w.MotionKit.players.short.seek(at); w.__drawn = []; await w.MotionKit.players.short.seek(at); return w.__drawn; }, t) };
  }

  it('draws a line that did not run dim, all through its stop, and the lines that ran lit by its end', async () => {
    const { ink, errors } = await open(plan());
    const of = (drawn: string[][], s: string): string | undefined => drawn.find((d) => d[0] === s)?.[1];
    const DIM = '#66718f', from = 3 * LEN + 0.1, late = await ink(from + LEN - 0.55);
    expect(errors).toEqual([]);
    expect(of(late, '    return name.upper()')).toBeDefined();
    expect(of(late, '    return name.upper()')).not.toBe(DIM);
    for (const t of [0.2, 0.6, 1, LEN - 0.55]) expect(of(await ink(from + t), '        raise ValueError(name)'), `${t} s into the stop`).toBe(DIM);
    // the credit names the file on screen now, not the plan's first one
    expect(late.map((d) => d[0]).join('\n')).toContain('hall.py:1-4 @ ');
  });

  it('shows the network at the file and line that made the connection, not at that line number in another file', async () => {
    const { ink, errors } = await open(plan((_, __, facts) => { facts.network = { file: 'hall.py', line: 2, what: 'example.com:443' }; }));
    const words = async (beat: number): Promise<string[]> => (await ink((beat - 1) * LEN + 0.1 + LEN - 0.55)).map((d) => d[0]!);
    const door = await words(3), hall = await words(4);
    expect(errors).toEqual([]);
    expect(door).toContain(DOOR[1]);
    expect(door).not.toContain('example.com:443');
    expect(hall).toContain('example.com:443');
    // facts that don't say which file are refused, not guessed at
    expect(says((_, __, facts) => { facts.network = { line: 2, what: 'example.com:443' }; })).toContain('network needs the "file"');
  });
});
