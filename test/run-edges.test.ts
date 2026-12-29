/**
 * T-115: programs that a recorder can easily disturb, or record wrongly.
 *
 * Each is run twice, plain and through the real `repo-tour run`, on every Python here. The two runs must print the same
 * and end the same, and the page must say what happened. The Pythons run side by side: they share nothing but the repo.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordRun } from '../src/runrecord.js';
import { runTour, type RunTour } from '../src/runcmd.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const PYTHONS = new Map<string, string>();
for (const name of ['python3', 'python3.9', 'python3.10', 'python3.11', 'python3.12', 'python3.13', 'python3.14']) {
  const r = spawnSync(name, ['-c', 'import sys; print("%d.%d" % sys.version_info[:2]); print(sys.executable)'], { encoding: 'utf8' });
  const [v, exe] = (r.stdout ?? '').trim().split('\n');
  if (r.status === 0 && v && exe && Number(v.split('.')[1]) >= 9 && !PYTHONS.has(v)) PYTHONS.set(v, exe);
}
const PY = [...PYTHONS.values()][0] ?? 'python3';
/** 3.12 and later are watched through sys.monitoring, the ones before through a trace function. */
const watched = (v: string): boolean => Number(v.split('.')[1]) >= 12;
const TRACED = [...PYTHONS].filter(([v]) => !watched(v));
const WATCHED = [...PYTHONS].filter(([v]) => watched(v));
const ENV: NodeJS.ProcessEnv = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };
delete ENV['PYTHONPATH'];

interface Stop { title: string; lit: number[]; from: number; times: number; text: string; values: [string, string][]; from_: string; endName: string; end: string; path: string[]; file: string }
type Toured = RunTour & { html: string; stops: Stop[]; by: (title: string) => Stop };
let dir = '';
let pages = 0;
beforeAll(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't115e-')));
  fs.cpSync(path.join(HERE, 'fixtures', 'run', 'edge'), path.join(dir, 'edge'), { recursive: true, filter: (p) => !p.includes('__pycache__') });
});
afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

async function tour(py: string, script: string, args: string[] = [], maxCalls?: number, env = ENV, values = true): Promise<Toured> {
  const repo = path.join(dir, 'edge');
  const view = path.join(dir, `p${pages++}.html`);
  const r = await runTour({ repo, cwd: repo, ask: null, view, values, env, stdio: 'pipe', command: [py, script, ...args], ...(maxCalls ? { maxCalls } : {}) });
  const html = r.page ? fs.readFileSync(r.page, 'utf8') : '';
  const stops = html ? (JSON.parse(/window\.__RUN__ = (.*);<\/script>/.exec(html)![1]!) as { stops: Stop[] }).stops : [];
  const by = (title: string): Stop => {
    const s = stops.find((x) => x.title === title);
    if (!s) throw new Error(`no stop ${title} among ${stops.map((x) => x.title).join(', ')}: ${r.say.join(' ')}`);
    return s;
  };
  return { ...r, html, stops, by };
}
function plain(py: string, script: string, args: string[] = []): Promise<[number | null, string, string]> {
  return new Promise((resolve) => {
    const c = spawn(py, [script, ...args], { cwd: path.join(dir, 'edge'), env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    c.stdout.on('data', (b: Buffer) => { out += b.toString('utf8'); });
    c.stderr.on('data', (b: Buffer) => { err += b.toString('utf8'); });
    c.on('close', (code) => resolve([code, out, err]));
  });
}
/** Every row the recorder wrote, for what a page would not show. */
async function recorded(py: string, script: string, values = true): Promise<string> {
  const repo = path.join(dir, 'edge');
  const r = await recordRun({ root: repo, command: [py, script], cwd: repo, values, stdio: 'pipe', env: ENV });
  const data = path.join(r.dir, 'data');
  const rows = fs.readdirSync(data).filter((f) => f.endsWith('.jsonl')).map((f) => fs.readFileSync(path.join(data, f), 'utf8')).join('');
  fs.rmSync(r.dir, { recursive: true, force: true });
  if (!rows.includes('main')) throw new Error('no rows were read');
  return rows;
}
const lines = (script: string, s: Stop): string[] => {
  const text = fs.readFileSync(path.join(dir, 'edge', script), 'utf8').split('\n');
  return s.lit.map((n) => text[n - 1]!.trim());
};

describe('the run is the same with the recorder in it', () => {
  it.each([
    ['modules of its own with the names of ones the recorder needs', 'shadow/app.py', 'main'],
    ['it catches its own deep recursion', 'deep.py', 'main'],
    ['two threads add to one shared variable', 'shared.py', 'main'],
    ['a test swaps a function of os', 'patched.py', 'main'],
    ['a sitecustomize.py of its own', 'site/app.py', 'main'],
  ])('%s', async (_what, script, first) => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const [was, got] = await Promise.all([plain(py, script), tour(py, script)]);
      expect([v, got.code, got.stdout, got.stderr]).toEqual([v, ...was]);
      expect(was[0]).toBe(0);
      const cutOff = got.html.includes('this Python stops all tracing there');   // 3.9 and 3.10 themselves, and the page says so
      expect([v, cutOff]).toEqual([v, script === 'deep.py' && (v === '3.9' || v === '3.10')]);
      if (!cutOff) expect([v, got.by(first).endName]).toEqual([v, 'Returned']);
    }));
  }, 120_000);

  it('a sitecustomize.py of the machine that fails', async () => {
    const bad = path.join(dir, 'bad');
    fs.mkdirSync(bad);
    fs.writeFileSync(path.join(bad, 'sitecustomize.py'), 'raise RuntimeError("bad site")\n');
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const env = { ...ENV, PYTHONPATH: bad };
      const was = spawnSync(py, ['words.py'], { cwd: path.join(dir, 'edge'), env, encoding: 'utf8' });
      const got = await tour(py, 'words.py', [], undefined, env);
      expect([v, got.code, got.stdout, got.stderr]).toEqual([v, was.status, was.stdout, was.stderr]);
      expect(was.stderr).toContain('bad site');
      expect(got.by('main').endName).toBe('Returned');
    }));
  }, 60_000);

  it('a time limit that runs out while the recorder writes still stops the program', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const got = await tour(py, 'limit.py');
      expect([v, got.code, got.stdout, got.stderr]).toEqual([v, 0, 'stopped\n', '']);
    }));
  }, 60_000);

  it('a time limit that runs out while the recorder finds out where a file lies still stops the program', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const got = await tour(py, 'newfiles.py');
      expect([v, got.code, got.stdout, got.stderr]).toEqual([v, 0, 'stopped\n'.repeat(12), '']);
    }));
  }, 60_000);

  it.each([['os'], ['other']])('an audit hook of its own that refuses the recorder\'s file: %s', async (kind) => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const [was, got] = await Promise.all([plain(py, 'refuses.py', [kind]), tour(py, 'refuses.py', [kind])]);
      expect(was).toEqual([0, '199990000\n', '']);
      expect([v, got.code, got.stdout, got.stderr]).toEqual([v, ...was]);
      expect([v, got.html.includes('At least')]).toEqual([v, true]);
    }));
  }, 60_000);

  it('an object goes when its last name does (Python 3.11 and later)', async () => {
    await Promise.all([...PYTHONS].filter(([v]) => Number(v.split('.')[1]) >= 11).map(async ([v, py]) => {
      const got = await tour(py, 'held.py');
      expect([v, got.stdout]).toEqual([v, '(True, 1)\n']);
    }));
  }, 60_000);
});

describe('what is recorded is what happened', () => {
  it('two awaits on one line, and exceptions that leave a function part-way', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'ends.py');
      const both = t.by('both');
      expect([v, both.endName, both.end, lines('ends.py', both)]).toEqual([v, 'Returned', '4', ['x = (await one()) + (await two())', 'y = x + 1', 'return y']]);
      for (const name of ['work', 'rows']) {
        expect([v, name, t.by(name).endName]).toEqual([v, name, 'Raised']);
        expect(t.by(name).text).not.toContain('closed');
      }
      expect([v, t.by('left').text]).toEqual([v, expect.stringMatching(v === '3.12' ? /no ending was recorded/ : /it was closed part-way/)]);
    }));
  }, 60_000);

  it('counts every call of a function past the recording\'s limit, and no other call as one of them', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'many.py', [], 40);
      expect([v, t.by('tick').times]).toEqual([v, 300]);
      expect(t.by('tick').text).toContain('It ran 300 times in all');
      // the calls kept and the calls only counted add up to the total the page opens with
      const num = (re: RegExp): number[] => re.exec(t.html)!.slice(1).map((x) => Number(x.replace(/,/g, '')));
      const [total] = num(/([\d,]+) calls to \d+ functions ran/);
      const [kept, of, rest] = num(/keeps the first ([\d,]+) of those ([\d,]+) calls\. The other ([\d,]+) were only counted/);
      expect([v, total, of, kept! + rest!]).toEqual([v, 306, 306, 306]);
    }));
  }, 60_000);

  it('counts a function that first ran past the limit, and a generator once however often it goes on', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'late.py', [], 40);
      expect([v, t.html.match(/[\d,]+ calls to \d+ functions ran/)?.[0]]).toEqual([v, '63 calls to 4 functions ran']);
      expect(t.html).not.toContain('At least');
    }));
  }, 60_000);

  it('keeps decorated functions whose body is only a docstring', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'bodiless.py');
      expect([v, t.stops.map((s) => s.title)]).toEqual([v, expect.arrayContaining(['main', 'cli', 'other', 'Base.ready'])]);
    }));
  }, 60_000);

  it('says that a value was not kept, not that values are turned off', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'past.py');
      expect([v, t.by('step').end]).toEqual([v, 'a value that was not kept (only a function\'s first 500 calls keep theirs)']);
    }));
  }, 60_000);

  it('does not show code made while the program ran as lines of the file whose name it was given', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'generated.py');
      expect([v, t.stdout]).toEqual([v, 'read by 0\n']);
      expect([v, t.stops.map((s) => s.title)]).toEqual([v, ['main']]);
      expect(t.html).toContain('One call ran code that was made while the program ran');
    }));
  }, 60_000);

  it('counts the threads, not the numbers Python gives them, and shows what ran in them', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'threads.py');
      expect([v, t.html.match(/The code ran in \d+ threads/)?.[0]]).toEqual([v, 'The code ran in 7 threads']);
      expect([v, t.by('work').times]).toEqual([v, 6]);
    }));
  }, 60_000);

  it('says "a generator expression", not "a lambda", and that a generator was started', async () => {
    const t = await tour(PY, 'words.py');
    expect(t.by('price').text).toMatch(/^A generator expression called it from line \d+\./);
    expect(t.by('numbers').text).toMatch(/^total started it from line \d+\./);
  }, 30_000);

  it('shows the lines of the file each function was loaded from, when a module is loaded twice', async () => {
    const t = await tour(PY, 'again.py');
    expect(t.stops.map((s) => s.title)).toContain('second');
    expect(t.by('second').lit).toEqual([5, 6]);
    expect(t.by('first').lit).toEqual([2]);
    const files = (JSON.parse(/window\.__RUN__ = (.*);<\/script>/.exec(t.html)![1]!) as { files: { path: string; text: string }[] }).files;
    const line = (title: string): string[] => t.by(title).lit.map((n) => (files.find((f) => f.path === t.by(title).file)!.text.split('\n')[n - 1] ?? '').trim());
    expect([line('first'), line('second')]).toEqual([['return 1'], ['x = 1', 'return x']]);
  }, 30_000);
});

describe('secrets that a value\'s own name does not give away', () => {
  it('are hidden in lists, pairs, text, addresses and errors, and nobody\'s repr is run', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'leaks.py');
      expect([v, t.stdout]).toEqual([v, '']);
      expect(t.stops.length).toBeGreaterThan(7);
      expect([v, t.html.match(/.{40}hunter2.{10}/)]).toEqual([v, null]);
      expect(t.by('argv').values[0]![1]).toBe("['--user', 'bob', '--password', ‹hidden›]");
      expect(t.by('odd').values).toEqual([['thing', '<Odd>']]);
    }));
  }, 60_000);

  it('are hidden inside texts and records, plain words are not, and the search does not slow the program', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'texts.py');
      expect([v, t.stdout]).toEqual([v, 'quick\n']);
      expect(t.by('plain').values).toEqual([['value', "'sort key: name, then more words'"]]);
      expect(t.by('digest').values).toEqual([['value', "'image:app@sha256:0f3a'"]]);
      expect(t.by('names').values).toEqual([['author', "'ann'"], ['monkey', "'banana'"], ['keyboard', "'qwerty'"], ['sort_key', "'size'"]]);
      expect(t.by('leaves').endName).toBe('Raised');
      const all = (await recorded(py, 'texts.py')).split('\n').filter((x) => x.includes('hunter2'));
      expect([v, all.map((x) => x.slice(0, 200))]).toEqual([v, []]);
    }));
  }, 90_000);
});

describe('a recording that is not whole says so', () => {
  it('a sudden end keeps the lines and calls so far, and claims no whole count', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'leaves.py', ['many']);
      expect([v, t.code]).toEqual([v, 4]);
      expect([v, lines('leaves.py', t.by('main'))]).toEqual([v, expect.arrayContaining(['total = 0', 'total = count(total)'])]);
      expect(t.by('main').text).toMatch(/At least \d+ of its \d+ lines of code ran/);
      expect(t.by('count').text).toMatch(/It ran at least [\d,]+ times/);
      expect(t.html).toMatch(/At least [\d,]+ calls to 2 functions ran/);
      expect(t.html).not.toContain('None is left out');
    }));
  }, 60_000);

  it('goes on recording once a program that used up every open file gives them back', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'files.py');
      expect([v, t.stdout, t.stops.map((s) => s.title)]).toEqual([v, 'ok\n', ['main', 'grab', 'full', 'after']]);
    }));
  }, 60_000);

  it('names what Python does not show it: signal handlers, and threads below the threading module', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'unseen.py');
      expect(t.html).toContain('Python does not show the recorder a call of that kind');
      expect([v, t.html.includes('threads below Python'), t.stops.some((s) => s.title === 'work')]).toEqual([v, !watched(v), watched(v)]);
      expect([v, t.html.includes('At least')]).toEqual([v, true]);
    }));
  }, 60_000);

  it.each([['signal'], ['choice'], ['interrupt'], ['alias'], ['weakref']])('names a handler set in other words: %s', async (how) => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'callbacks.py', [how]);
      expect([v, t.html.includes('Python does not show the recorder a call of that kind')]).toEqual([v, true]);
    }));
  }, 60_000);

  it('claims a whole count when a handler is only mentioned, never set, or is Python\'s own', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'nohandler.py');
      expect([v, t.html.includes('Python does not show the recorder a call of that kind'), t.html.includes('None is left out.')]).toEqual([v, false, true]);
    }));
  }, 60_000);

  it.each([['exit', 3, 'worked\n'], ['term', 143, 'worked\n'], ['exec', 0, 'worked\nagain\n']])('the program ends by %s', async (how, code, out) => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'leaves.py', [how]);
      expect([v, t.code, t.stdout]).toEqual([v, code, out]);
      expect(t.stops.map((s) => s.title)).toEqual(expect.arrayContaining(['main', 'work']));
      expect(t.html).toContain('The program ended without a word to the recorder');
      expect([v, lines('leaves.py', t.by('main'))]).toEqual([v, expect.arrayContaining(['work()', `if how == "${how}":`])]);
    }));
  }, 60_000);

  it.each([['asks.py', ['main', 'asks']], ['asks_all_ways.py', ['main', 'jumps', 'far']]])('a program that asks whether something traces it, and uses the answer on the spot, is told what a plain run is: %s', async (script, stops) => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const [t, alone] = await Promise.all([tour(py, script), plain(py, script)]);
      expect([v, t.code, t.stdout, t.stderr]).toEqual([v, ...alone]);
      expect([v, t.stops.map((s) => s.title)]).toEqual([v, stops]);
      expect([v, `${t.html} ${t.say.join(' ')}`.includes('asked Python whether')]).toEqual([v, false]);
    }));
  }, 60_000);

  it('a program that keeps the answer is told the truth before 3.12, its recording goes on, and the page and the terminal name who asked', async () => {
    const lib = path.join(dir, 'asker');
    fs.mkdirSync(lib, { recursive: true });
    fs.writeFileSync(path.join(lib, 'keeper.py'), 'import sys\n\n\ndef keep():\n    held = sys.gettrace()\n    return held\n');
    fs.writeFileSync(path.join(dir, 'edge', 'keeps_too.py'), 'import doctest\nimport keeper\n\n\ndef main():\n    keeper.keep()\n    doctest.run_docstring_examples(main, {})\n    return after()\n\n\ndef after():\n    return 1\n\n\nmain()\n');
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const says = 'asked Python whether a debugger was on, and the recorder looks like one. This run may differ from a plain one.';
      const t = await tour(py, 'asks_and_keeps.py');
      expect([v, t.stdout]).toEqual([v, watched(v) ? 'not traced after\n' : 'traced after\n']);
      expect([v, t.stops.map((s) => s.title)]).toEqual([v, ['main', 'kept', 'Keeper.__init__', 'after']]);
      expect([v, t.html.includes(`The program ${says}`), t.say.includes(`The program ${says}`)]).toEqual([v, !watched(v), !watched(v)]);
      const other = await tour(py, 'keeps_too.py', [], undefined, { ...ENV, PYTHONPATH: lib });
      expect([v, other.stops.map((s) => s.title)]).toEqual([v, ['main', 'after']]);
      // a library is named, and the standard library, which keeps the answer too, is not
      expect([v, other.html.includes(`keeper ${says}`), other.say.filter((l) => l.includes('asked Python'))]).toEqual([v, !watched(v), watched(v) ? [] : [`keeper ${says}`]]);
    }));
  }, 60_000);

  it.skipIf(!WATCHED.length)('3.12 and later: with no place left among the monitoring tools, the older way records, and says who asked', async () => {
    const lib = path.join(dir, 'full');
    fs.mkdirSync(lib, { recursive: true });
    fs.writeFileSync(path.join(lib, 'sitecustomize.py'), 'import sys\nfor n in range(6):\n    sys.monitoring.use_tool_id(n, "held")\n');
    await Promise.all(WATCHED.map(async ([v, py]) => {
      const t = await tour(py, 'asks_and_keeps.py', [], undefined, { ...ENV, PYTHONPATH: lib });
      expect([v, t.code, t.stops.map((s) => s.title)]).toEqual([v, 0, ['main', 'kept', 'Keeper.__init__', 'after']]);
      expect([v, t.html.includes('The program asked Python whether a debugger was on')]).toEqual([v, true]);
      // however it is asked, the answer is the same
      const each = await tour(py, 'asks.py', [], undefined, { ...ENV, PYTHONPATH: lib });
      expect([v, each.stdout, each.html.includes('The program asked Python whether a debugger was on')]).toEqual([v, 'False True yes\n', true]);
    }));
  }, 60_000);

  it.skipIf(!WATCHED.length)('3.12 and later: with its usual place among the monitoring tools taken, it takes another', async () => {
    const lib = path.join(dir, 'fourth');
    fs.mkdirSync(lib, { recursive: true });
    fs.writeFileSync(path.join(lib, 'sitecustomize.py'), 'import sys\nsys.monitoring.use_tool_id(4, "held")\n');
    await Promise.all(WATCHED.map(async ([v, py]) => {
      const t = await tour(py, 'traced.py', [], undefined, { ...ENV, PYTHONPATH: lib });   // its own tracer would stop the older way
      expect([v, t.stops.map((s) => s.title)]).toEqual([v, ['main', 'quiet', 'one', 'two', 'three']]);
      expect([v, t.html.includes('Calls made in between are missing')]).toEqual([v, false]);
    }));
  }, 60_000);

  it.skipIf(!TRACED.length)('something else traced for a while', async () => {
    await Promise.all(TRACED.map(async ([v, py]) => {
      const t = await tour(py, 'traced.py');
      expect([v, t.stops.map((s) => s.title)]).toEqual([v, ['main', 'quiet', 'one', 'three']]);
      expect([v, t.by('quiet').text]).toEqual([v, expect.stringMatching(/At least \d of its 6 lines of code ran/)]);
      expect(t.html).toContain('Calls made in between are missing');
    }));
  }, 60_000);

  it.skipIf(!WATCHED.length)('3.12 and later: something else traced for a while, and nothing is missing', async () => {
    await Promise.all(WATCHED.map(async ([v, py]) => {
      const t = await tour(py, 'traced.py');
      expect([v, t.stops.map((s) => s.title)]).toEqual([v, ['main', 'quiet', 'one', 'two', 'three']]);
      expect([v, t.by('quiet').text]).toEqual([v, expect.stringMatching(/All 6 of its lines of code ran/)]);
      expect([v, t.html.includes('Calls made in between are missing')]).toEqual([v, false]);
    }));
  }, 60_000);

  it.skipIf(!WATCHED.length)('3.12 and later: another tool of sys.monitoring beside the recorder, or in its place', async () => {
    await Promise.all(WATCHED.flatMap(([v, py]) => ['polite', 'takes', 'frees'].map(async (how) => {
      const [t, alone] = await Promise.all([tour(py, 'takes.py', [how]), plain(py, 'takes.py', [how])]);
      expect([v, how, t.code, t.stdout, t.stderr]).toEqual([v, how, ...alone]);
      // a place given back and taken by nobody may go on being told: which Pythons do is their own affair
      if (how !== 'frees') expect([v, how, t.stops.map((s) => s.title)]).toEqual([v, how, how === 'polite' ? ['main', 'before', 'after'] : ['main', 'before']]);
      expect([v, how, t.html.includes('something else took the recorder\'s place among Python\'s monitoring tools')]).toEqual([v, how, how !== 'polite']);
    })));
  }, 60_000);

  const WAYS = ['takes', 'takes and is quiet', 'frees', 'swaps start', 'swaps resume', 'swaps throw', 'swaps line', 'swaps return', 'swaps unwind',
    'swaps for a while', 'swaps in one thread and puts back in another', 'events off', 'events off for a while', 'own events off', 'own lines off', 'shares', 'clears'];
  it.skipIf(!WATCHED.length).each(WAYS)('3.12 and later: no line that ran is shown as not run when a program %s', async (how) => {
    await Promise.all(WATCHED.filter(([v]) => how !== 'clears' || Number(v.split('.')[1]) >= 14).map(async ([v, py]) => {
      const [t, alone] = await Promise.all([tour(py, 'loses.py', [how]), plain(py, 'loses.py', [how])]);
      expect([v, t.code, t.stdout, t.stderr]).toEqual([v, ...alone]);
      expect([v, alone[0]]).toEqual([v, 0]);
      expect([v, t.html.includes('The recording stopped before the program did')]).toEqual([v, true]);
      expect([v, t.by('work').text]).toEqual([v, expect.stringMatching(/At least \d of its 6 lines of code ran/)]);
      // every line of the others runs; `pick` leaves out its `raise`, and its first call the two lines after that
      const short = t.stops.filter((s) => !/All \d+ of its|Both of its|At least \d/.test(s.text) && !(s.title === 'pick' && s.lit.length >= 2));
      expect([v, short.map((s) => [s.title, s.text])]).toEqual([v, []]);
      expect([v, t.html.includes('Later calls may be missing, and so may lines of the calls that had begun')]).toEqual([v, true]);
    }));
  }, 60_000);

  it.skipIf(!WATCHED.length)('3.12 and later: its place taken before a function ran, it says so and not that none ran', async () => {
    await Promise.all(WATCHED.map(async ([v, py]) => {
      const t = await tour(py, 'takes_first.py');
      expect([v, t.code, t.stdout, t.stderr, t.page, t.say.length]).toEqual([v, 0, 'worked\n', '', null, 1]);
      expect(t.say[0]).toMatch(/^No tour: something else took the recorder's place among Python's monitoring tools, and no function in \S+ was recorded before that\.$/);
    }));
  }, 60_000);

  it.skipIf(!WATCHED.length)('3.12 and later: the place is given back in a forked child, and at the end', async () => {
    await Promise.all(WATCHED.map(async ([v, py]) => {
      const [t, alone] = await Promise.all([tour(py, 'places.py'), plain(py, 'places.py')]);
      expect([v, ...alone]).toEqual([v, 0, 'in a child: 0 held\nat the end: 0 held\n', '']);
      expect([v, t.code, t.stdout, t.stderr]).toEqual([v, ...alone]);
    }));
  }, 60_000);

  it.skipIf(!WATCHED.length)('3.12 and later: a call that begins where another ended without a word is not taken for it', async () => {
    await Promise.all(WATCHED.map(async ([v, py]) => {
      const [past, thrown] = await Promise.all([tour(py, 'reused.py', ['past the limit'], 3), tour(py, 'reused.py', ['thrown into'])]);
      expect([v, past.stdout, lines('reused.py', past.by('pick'))]).toEqual([v, 'first\nsecond\n', ['if first:', 'yield "first"']]);
      expect([v, thrown.by('wait').endName]).toEqual([v, 'Ended']);   // not the error thrown into the second one, which never began
    }));
  }, 60_000);

  it.skipIf(!WATCHED.length)('3.12 and later: a call that ends at the edge of the stack is seen to end', async () => {
    await Promise.all(WATCHED.map(async ([v, py]) => {
      const rows = (await recorded(py, 'brink.py')).trim().split('\n').map((r) => JSON.parse(r) as unknown[]);
      const began = rows.filter((r) => r[0] === 'c').map((r) => r[1]);
      const ended = new Set(rows.filter((r) => r[0] === 'e' && (r[2] === 'r' || r[2] === 'x')).map((r) => r[1]));
      expect([v, began.length > 10_000, began.filter((id) => !ended.has(id))]).toEqual([v, true, []]);
    }));
  }, 60_000);

  it('a tool that counts the files it sees run is not shown the recorder', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const [t, alone] = await Promise.all([tour(py, 'counted.py'), plain(py, 'counted.py')]);
      expect([v, ...alone]).toEqual([v, 0, "True ['counted.py']\n", '']);
      expect([v, t.code, t.stdout, t.stderr]).toEqual([v, ...alone]);
    }));
  }, 60_000);

  it.each([['SIGTERM', 143], ['SIGHUP', 129]] as const)('%s sent to repo-tour reaches the program, and the page is still written', async (signal, code) => {
    const view = path.join(dir, `sig-${signal}.html`);
    const c = spawn(process.execPath, ['--import', path.join(ROOT, 'node_modules/tsx/dist/loader.mjs'), path.join(ROOT, 'src/cli.ts'), 'run', path.join(dir, 'edge'), '--no-interpret', '--view', view, '--', PY, path.join(dir, 'edge', 'waits_long.py')], { cwd: dir, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
    c.stdout.once('data', () => { c.kill(signal); });
    const got = await new Promise((resolve) => { c.on('close', (n) => resolve(n)); });
    expect(got).toBe(code);
    expect(fs.readFileSync(view, 'utf8')).toContain('The program ended without a word to the recorder');
  }, 60_000);
});

describe('nothing the program held in memory is kept unless --values asks for it', () => {
  it('no argument, return, yielded value, error message, or name of a file, host, program or database is in the page or in the recording', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const off = await tour(py, 'unshown.py', ['mem-word', '--password', 'mem-flag'], undefined, ENV, false);
      expect([v, off.stops.map((s) => s.title)]).toEqual([v, ['main', 'argument', 'returned', 'steps', 'touched', 'fails']]);
      // the source is shown as it is, and spells `mem-` alone: what was put together at run time is what must not be here
      expect([v, off.html.match(/mem-\w+/g)]).toEqual([v, null]);
      expect([v, (await recorded(py, 'unshown.py', false)).match(/mem-\w+/g)]).toEqual([v, null]);
      expect(off.html).toMatch(/<code class="cmd">python\S* unshown\.py<\/code> <span class="rest">and 3 arguments, not shown<\/span>/);
      expect(off.by('fails').end).toContain('Refused');
      expect(off.html).toContain('No argument, return value or error message is on this page');
      expect(off.html).toContain('The source is shown as it is');
      const on = await tour(py, 'unshown.py', ['mem-word']);
      for (const word of ['mem-arg', 'mem-return', 'mem-error', 'mem-word']) expect([v, word, on.html.includes(word)]).toEqual([v, word, true]);
      expect(on.html).not.toContain('mem-named');
      const kept = await recorded(py, 'unshown.py');   // so the check above is of names the recorder really meets (3.9 gives a database's as bytes: never kept)
      for (const word of ['mem-program', 'mem-host', ...(Number(v.split('.')[1]) >= 11 ? ['mem-base'] : [])]) expect([v, word, kept.includes(word)]).toEqual([v, word, true]);
      expect(on.html).toContain('this may miss some: look the page over before you share it');
    }));
  }, 60_000);
});

describe('a comprehension inside another one', () => {
  it('lights its lines in the function that holds them all, and names that function as the caller', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'nested.py', [], undefined, ENV, false);
      const src = fs.readFileSync(path.join(dir, 'edge', 'nested.py'), 'utf8').split('\n');
      const inside: number[] = [];
      for (const name of ['grid', 'total', 'mixed', 'deep']) {
        const first = src.indexOf(`def ${name}(rows):`) + 1;
        const inner = src.findIndex((l, i) => i > first && l.includes('cell(')) + 1;
        inside.push(inner);
        const s = t.by(name);
        expect([v, name, s.lit.includes(inner)]).toEqual([v, name, true]);
        expect([v, name, /(?:All \d+|Both) of its lines of code ran/.test(s.text)]).toEqual([v, name, true]);
      }
      expect([v, t.by('cell').text]).toEqual([v, expect.stringContaining(`grid called it from line ${inside[0]}.`)]);
      expect([v, /lambda|unnamed function|calls? of/.exec(t.html.replace(/<script[\s\S]*?<\/script>/g, '') + JSON.stringify(t.stops.map((s) => [s.text, s.from_])))?.[0]]).toEqual([v, undefined]);
      const rows = (await recorded(py, 'nested.py', false)).trim().split('\n').map((l) => JSON.parse(l) as unknown[]);
      const calls = rows.filter((r) => r[0] === 'c');
      const cell = rows.find((r) => r[0] === 'f' && r[3] === 'cell')![1];
      expect([v, calls.length]).toEqual([v, 1 + 4 + 4 + 3 * 3 + 6]);   // the module, main, its four functions, cell
      expect([v, [...new Set(calls.filter((r) => r[2] === cell).map((r) => r[4]))]]).toEqual([v, inside]);
    }));
  }, 60_000);
});

describe('the totals are true', () => {
  it('counts lambdas that ran, though a stop needs a name', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'lambdas.py');
      expect([v, t.html.match(/[\d,]+ calls to \d+ functions ran/)?.[0]]).toEqual([v, '2 calls to 2 functions ran']);
      expect(t.html).toContain('3 calls of lambdas or generator expressions also ran');
      expect(t.html).not.toContain('None is left out');
      expect(t.say.join(' ')).toContain('3 calls of lambdas or generator expressions not shown');
      const only = await tour(py, 'onlylambda.py');
      expect([v, only.page, only.say.join(' ')]).toEqual([v, null, expect.stringContaining('only lambdas or generator expressions were recorded (2 calls)')]);
    }));
  }, 60_000);

  it('a generator or coroutine that was made and never started is no call, before and past the limit', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'unstarted.py', ['1']);
      expect([v, t.stops.map((s) => s.title)]).toEqual([v, ['main', 'tick', 'handled']]);
      expect([v, t.html.match(/[\d,]+ calls to \d+ functions ran/)?.[0]]).toEqual([v, '3 calls to 3 functions ran']);
      // it handled an error, and was closed later: no exception ended it. From 3.12 on, Python may close it without waking it
      expect([v, t.by('handled').endName, t.by('handled').end]).toEqual([v, 'Ended', expect.stringMatching(/^(closed part-way|with no ending recorded)$/)]);
      const long = await tour(py, 'unstarted.py', ['60'], 40);
      expect([v, long.html.match(/[\d,]+ calls to \d+ functions ran/)?.[0]]).toEqual([v, '62 calls to 3 functions ran']);
    }));
  }, 60_000);

  it('counts no lambda among the calls it says were only counted', async () => {
    const t = await tour(PY, 'mixed.py', [], 40);
    const num = (re: RegExp): number[] => re.exec(t.html)!.slice(1).map((x) => Number(x.replace(/,/g, '')));
    const [kept, of, rest] = num(/keeps the first ([\d,]+) of those ([\d,]+) calls\. The other ([\d,]+) were only counted/);
    expect([kept, of, rest]).toEqual([20, 61, 41]);   // main and 60 ticks; the 60 lambdas have a line of their own, in what was kept too
    expect(t.html).toContain('60 calls of lambdas or generator expressions also ran');
  }, 30_000);

  it('calls a function with no name of its own unnamed, not a lambda', async () => {
    const t = await tour(PY, 'unnamed.py');
    expect(t.by('seen').from_).toMatch(/^an unnamed function, unnamed\.py line \d+$/);
    expect(t.by('seen').text).toMatch(/^An unnamed function called it from line \d+\./);
  }, 30_000);

  it('says where the list of calls into other packages is cut', async () => {
    const lib = path.join(dir, 'lib');
    fs.mkdirSync(lib, { recursive: true });
    fs.writeFileSync(path.join(lib, 'nine.py'), [...'abcdefghi'].map((n) => `def ${n}():\n    return 1\n`).join('\n'));
    const t = await tour(PY, 'calls_out.py', [], undefined, { ...ENV, PYTHONPATH: lib });
    const s = t.by('main') as unknown as { outs: string[]; outsMore: string };
    expect([s.outs.length, s.outsMore]).toEqual([6, 'and 3 more']);
  }, 30_000);

  it('does not claim that nothing ran when the recorder may have been turned off', async () => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const t = await tour(py, 'unwatched.py');
      expect([v, t.code, t.page !== null]).toEqual([v, 0, watched(v)]);
      if (watched(v)) expect([v, t.stops.map((s) => s.title)]).toEqual([v, ['work']]);
      else expect(t.say.join(' ')).toMatch(/was recorded\. Either none ran, or the recorder could not see it\..* A debugger, a tracer/);
    }));
  }, 30_000);

  it.each(['a child, as a reloader starts', 'a fork', 'a pool of forks'])('does not claim that nothing ran when it ran in another process: %s', async (how) => {
    await Promise.all([...PYTHONS].map(async ([v, py]) => {
      const [was, t] = await Promise.all([plain(py, 'elsewhere.py', [how]), tour(py, 'elsewhere.py', [how])]);
      expect([v, t.code, t.stdout, t.stderr]).toEqual([v, ...was]);
      expect([v, was[0], was[1]]).toEqual([v, 0, 'home ran\n']);
      expect([v, t.page, t.say.length]).toEqual([v, null, 2]);
      expect(t.say.join(' ')).toMatch(/no function in \S+ was recorded\. Either none ran, or .*does not follow other processes: programs this one starts, or copies of itself \(fork\)\./);
    }));
  }, 60_000);
});
