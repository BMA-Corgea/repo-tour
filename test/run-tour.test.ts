/**
 * T-115: `repo-tour run` tours only what ran.
 *
 * Every check starts from the real thing: a Python program is run by the real command with the real recorder in it, and
 * what is checked is the page that was written. The independent recording (`fixtures/run/other_recorder.py`) is made by
 * `sys.monitoring`, which shares no code and no mechanism with the recorder.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRun, runTour, RunUsage, type RunTour, type RunTourOptions } from '../src/runcmd.js';
import { buildStops, MAX_STOPS, planRun, PlanRefused, outsideName } from '../src/runplan.js';
import { readRun, recordRun, type Recording } from '../src/runrecord.js';
import { scrubText, shownCommand, startOfCommand } from '../src/scrub.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const FIXTURE = path.join(HERE, 'fixtures', 'run');

/** Each Python on this machine that the recorder supports, by version. */
const PYTHONS = new Map<string, string>();
for (const name of ['python3', 'python3.9', 'python3.10', 'python3.11', 'python3.12', 'python3.13', 'python3.14']) {
  const r = spawnSync(name, ['-c', 'import sys; print("%d.%d" % sys.version_info[:2]); print(sys.executable)'], { encoding: 'utf8' });
  const [v, exe] = (r.stdout ?? '').trim().split('\n');
  if (r.status === 0 && v && exe && Number(v.split('.')[1]) >= 9 && !PYTHONS.has(v)) PYTHONS.set(v, exe);
}
const PY = [...PYTHONS.values()][0] ?? 'python3';
const MONITORS = [...PYTHONS].filter(([v]) => Number(v.split('.')[1]) >= 12);

let scratch = '';
let repo = '';
const ENV: NodeJS.ProcessEnv = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };
delete ENV['PYTHONPATH'];

const git = (dir: string, ...a: string[]): string => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
function freshRepo(name: string): string {
  const dir = path.join(scratch, name);
  fs.cpSync(FIXTURE, dir, { recursive: true, filter: (p) => !/__pycache__|other_recorder/.test(p) });
  git(dir, 'init', '-q');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'one');
  return dir;
}

interface PageStop {
  title: string; file: string; from: number; def: number; to: number; lit: number[]; times: number; text: string; values: [string, string][];
  from_: string; fromCode: string | null; endName: string; end: string; depthText: string; path: string[];
}
interface PageData { stops: PageStop[]; files: { path: string; text: string; changed: boolean }[] }
/** The data a page carries, read back out of the page. */
function dataOf(html: string): PageData {
  const m = /window\.__RUN__ = (.*);<\/script>/.exec(html);
  if (!m) throw new Error('the page carries no run');
  return JSON.parse(m[1]!) as PageData;
}
let pages = 0;
async function tourOf(o: Partial<RunTourOptions> & { command: string[] }): Promise<RunTour & { html: string; data: PageData }> {
  const view = path.join(scratch, `page-${pages++}.html`);
  const r = await runTour({ repo, ask: null, view, values: true, cwd: repo, env: ENV, stdio: 'pipe', ...o });
  const html = r.page ? fs.readFileSync(r.page, 'utf8') : '';
  return { ...r, html, data: html ? dataOf(html) : { stops: [], files: [] } };
}
async function recordingOf(command: string[], maxCalls?: number): Promise<Recording> {
  const out = await recordRun({ root: repo, command, cwd: repo, values: true, env: ENV, stdio: 'pipe', ...(maxCalls ? { maxCalls } : {}) });
  try {
    const got = await readRun(out.dir);
    if ('none' in got) throw new Error(`${got.none}: ${out.stderr}`);
    return got.rec;
  } finally { fs.rmSync(out.dir, { recursive: true, force: true }); }
}

let shop: RunTour & { html: string; data: PageData };
beforeAll(async () => {
  scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't115-')));
  repo = freshRepo('till');
  shop = await tourOf({ command: [PY, 'app.py'], ask: 'What does `checkout` do?' });
}, 60_000);
afterAll(() => { if (scratch) fs.rmSync(scratch, { recursive: true, force: true }); });

const stop = (name: string, d = shop.data): PageStop => {
  const s = d.stops.find((x) => x.title === name);
  if (!s) throw new Error(`no stop ${name} among ${d.stops.map((x) => x.title).join(', ')}`);
  return s;
};
/** The text of a stop's lines, lit or dim. */
const linesOf = (s: PageStop, lit: boolean): string[] => {
  const all = shop.data.files.find((f) => f.path === s.file)!.text.split('\n');
  const out: string[] = [];
  for (let n = s.from; n <= s.to; n++) if (s.lit.includes(n) === lit) out.push(all[n - 1]!.trim());
  return out;
};

describe('the stops are calls that ran', () => {
  it('starts at the function the question names and keeps the order they ran', () => {
    expect(shop.data.stops.map((s) => s.title)).toEqual(
      ['checkout', 'total', 'tax', 'countdown', 'price_tag', 'Price.__init__', 'pay', 'rest', 'nap', 'on_a_thread'],
    );
    expect(shop.html).toContain('<h1>What does `checkout` do?</h1>');
  });

  it('lights the lines that ran in that call and leaves the others dim', () => {
    expect(linesOf(stop('total'), true)).toEqual(['if not prices:', 'amount = sum(p for p in prices)', 'if discount:', 'return amount']);
    expect(linesOf(stop('total'), false)).toEqual(['def total(prices, discount=0):', '"""Add up the prices. Then take the discount off."""', 'return 0', 'amount -= discount']);
    expect(linesOf(stop('pay'), false)).toContain('raise ValueError("no password")');
    expect(linesOf(stop('pay'), true)).toEqual(['if password is None:', 'raise ConnectionError("no route to " + url)']);
  });

  it('says who called each stop, from which line, and how deep it is', () => {
    const s = stop('total');
    expect(s.from_).toMatch(/^checkout, shop\/till\.py line \d+$/);
    expect(s.fromCode).toBe('bill = total(basket)');
    expect(s.path).toEqual(['app.py', 'checkout']);
    expect(stop('checkout').fromCode).toBe('print(len(till.checkout([300, 200])))');
    expect(stop('pay').endName).toBe('Raised');
  });

  it('collapses repeats and counts what it left out', () => {
    expect(stop('tax').times).toBe(313);
    expect(stop('tax').text).toContain('It ran 313 times in all; this is the first.');
    // checkout, total, 313 tax, countdown, price_tag, __init__, pay, rest, 2 naps, on_a_thread
    expect(shop.html).toContain('323 calls to 10 functions ran. 10 are stops here. The other 313 are left out.');
  });

  it('refuses a plan that names a call the recording does not hold', async () => {
    const rec = await recordingOf([PY, 'app.py']);
    const good = planRun(rec, 'checkout()');
    expect(buildStops(rec, good)).toHaveLength(10);
    const none = Math.max(...rec.calls.map((c) => c.id)) + 1;
    expect(() => buildStops(rec, { ...good, calls: [...good.calls, none] })).toThrow(PlanRefused);
    expect(() => buildStops(rec, { ...good, calls: [...good.calls, none] })).toThrow(`names call ${none}, which is not in the recording`);
    expect(() => buildStops(rec, { ...good, calls: [...good.calls].reverse() })).toThrow('not in the order they ran');
    expect(() => buildStops(rec, { ...good, calls: rec.calls.filter((c) => rec.funcs[c.func]!.name === 'tax').slice(0, MAX_STOPS + 1).map((c) => c.id) })).toThrow('14 at most');
    expect(() => buildStops(rec, { ...good, calls: [] })).toThrow('no stops');
  }, 30_000);
});

describe('a recording made another way agrees', () => {
  const RUNS = MONITORS.flatMap(([v, py]) => [[v, 'app.py', py, 7, 323], [v, 'loops.py', py, 0, 5]] as const);
  it.skipIf(RUNS.length === 0).each(RUNS)('on Python %s, %s: every call, its lines and its caller', async (_v, script, py, code, calls) => {
    const out = path.join(scratch, `other-${pages++}.json`);
    const other = spawnSync(py, [path.join(FIXTURE, 'other_recorder.py'), out, repo, script], { cwd: repo, env: ENV, encoding: 'utf8' });
    expect(other.status).toBe(code);
    type Row = { file: string; name: string; first: number; lines: number[]; by: [string, number] | null };
    const theirs = JSON.parse(fs.readFileSync(out, 'utf8')) as Row[];
    const rec = await recordingOf([py, script]);
    const byId = new Map(rec.calls.map((c) => [c.id, c]));
    const ours = rec.calls.filter((c) => /^[dga]$/.test(rec.funcs[c.func]!.kind)).map((c): Row => {
      const f = rec.funcs[c.func]!;
      const up = c.parent === null ? null : rec.files[rec.funcs[byId.get(c.parent)!.func]!.file]!.path;
      return { file: rec.files[f.file]!.path, name: f.name, first: f.firstLine, lines: [...c.lines].sort((a, b) => a - b), by: up === null ? null : [up, c.line!] };
    });
    expect(ours).toHaveLength(calls);
    expect(ours).toEqual(theirs);
    if (script === 'loops.py') expect(ours.map((c) => [c.name, c.lines])).toEqual([
      ['cells', [2, 3, 4, 6]], ['cells', [2, 4, 6]], ['nested', [10, 11, 12, 13, 15]], ['later', [20, 22]], ['read', [27]],
    ]);
  }, 60_000);
});

describe('what a stop says', () => {
  it.each([...PYTHONS])('Python %s: a docstring is found, and another string is not taken for one', async (_v, py) => {
    const rec = await recordingOf([py, 'waits.py']);
    const docs = rec.funcs.filter((f) => /^[dga]$/.test(f.kind)).map((f) => [f.name, f.doc]);
    expect(docs).toEqual([['outer', null], ['inner', null], ['stubborn', 'Catches it.'], ['fragile', null], ['wait', null]]);
  }, 60_000);

  it('says that generated code called it, where that code has no name', async () => {
    const rec = await recordingOf(['python3', 'made.py']);
    const stop = buildStops(rec, planRun(rec, 'x'))[0]!;
    expect(stop.text).toBe('Go. Generated code called it, below made.py. Its one line of code ran, and it returned 1.');
    expect(outsideName(stop.via!)).toBe('generated code');
  }, 60_000);
});

describe('generators and coroutines', () => {
  it.each([...PYTHONS])('Python %s: a yield is not an end, and an end is', async (_v, py) => {
    const rec = await recordingOf([py, 'waits.py']);
    const seen = rec.calls.filter((c) => /^[dga]$/.test(rec.funcs[c.func]!.kind)).map((c) => {
      const f = rec.funcs[c.func]!;
      const text = rec.files[f.file]!.text!.split('\n');
      return [f.name, c.how, c.value ?? c.raised?.type ?? null, c.lines.map((n) => text[n - 1]!.trim())];
    });
    expect(seen).toEqual([
      ['outer', 'returned', "'outer done'", ['got = yield from inner()', 'return "outer " + got']],
      ['inner', 'returned', "'done'", ['x = yield 1', 'yield x', 'return "done"']],
      ['stubborn', 'returned', "'caught'", ['try:', 'yield 1', 'except KeyError:', 'return "caught"']],
      ['fragile', 'raised', 'KeyError', ['yield 1']],
      ['wait', 'returned', '7', ['await asyncio.sleep(0)', 'return 7']],
    ]);
  }, 30_000);
});

describe('values are shown safely', () => {
  it('shows plain values, names other types, and hides secrets', () => {
    expect(stop('total').values).toEqual([['prices', '[300, 200]'], ['discount', '0']]);
    expect(stop('total').end).toBe('500');
    expect(stop('price_tag').end).toBe('<Price>');
    const pay = Object.fromEntries(stop('pay').values);
    expect(pay['password']).toBe('‹hidden›');
    expect(pay['api_token']).toBe('‹hidden›');
    expect(pay['url']).toContain('bank.example/pay');
    for (const v of shop.data.stops) expect(JSON.stringify([v.values, v.end, v.text])).not.toMatch(/hunter2|swordfish|tok-9f8e7d6c/);
  });

  it('--no-values leaves every value off the page', async () => {
    const r = await tourOf({ command: [PY, 'app.py'], values: false });
    expect(r.data.stops.length).toBeGreaterThan(5);
    for (const s of r.data.stops) {
      expect(s.values).toEqual([]);
      expect(s.end).not.toMatch(/500|Price|no route/);
      expect(s.text).not.toMatch(/500|no route/);
    }
    expect(r.html).toContain('No argument, return value or error message is on this page');
  }, 30_000);

  it('hides secrets in the command it shows, and shortens its paths', () => {
    const cmd = ['/usr/bin/python3', `${repo}/app.py`, '--password', 'swordfish', '--api-key=abc123', 'https://bob:hunter2@x.example/a', "it's"];
    const shown = shownCommand(cmd, repo, '/home/someone');
    expect(shown).toBe("python3 app.py --password ‹hidden› --api-key=‹hidden› https://‹hidden›@x.example/a 'it'\\''s'");
    expect(shownCommand(['python', '/home/someone/x.py'], repo, '/home/someone')).toBe('python ~/x.py');
    expect(scrubText('Authorization: Bearer abcdef123456')).not.toContain('abcdef');
    for (const args of [
      ['a.py', '--password=correct hunter2 battery'], ['a.py', '--db-pass', 'hunter2'], ['curl.py', '-u', 'bob:hunter2'], ['curl.py', '--user=bob:hunter2'],
      ['-c', 'login(password="correct hunter2 battery")'], ['-c', 'x = 1; PGPASSWORD="a hunter2"; run("--token hunter2")'], ['a.py', "{'password': 'hunter2'}"],
      ['a.py', 'postgres://bob:hunter2@h/x'], ['a.py', '--primary-key', 'hunter2'], ['a.py', 'AZURE_PRIMARY_KEY=hunter2'], ['a.py', 'DOMAIN/bob:hunter2@h'],
      ['a.py', '{"value": "hunter2", "name": "DB_PASSWORD"}'], ['a.py', 'password for bob: hunter2'],
      ['a.py', '- name: DB_PASSWORD\n  required: true\n  value: hunter2'], ['a.py', '{"value": "hunter2", "type": "env", "name": "DB_PASSWORD"}'],
      ['a.py', 'bob:hunter2@sha1.example.com'], ['a.py', 'password for bob is hunter2'], ['a.py', 'password (bob): hunter2'],
    ]) expect(shownCommand(['python', ...args], repo)).not.toContain('hunter2');
    expect(shownCommand(['python', 'a.py', '--user', 'bob', 'plain'], repo)).toBe('python a.py --user bob plain');
  });

  it('shows Python with its script or module, any other program by its name alone, and counts the rest', () => {
    const start = (...c: string[]): string => { const s = startOfCommand(c); return `${s.text} +${s.hidden}`; };
    for (const [want, ...c] of [
      ['python3 app.py +2', '/usr/bin/python3', `${repo}/app.py`, 'hunter2', '-phunter2'],
      ['python -X -m pytest +3', 'python', '-X', 'opt=hunter2', '-m', 'pytest', '-k', 'hunter2'],
      ['python -W app.py +1', 'python', '-W', 'ignore:hunter2', 'app.py'],
      ['python -W -uX app.py +2', 'python', '-Wignore:hunter2', '-uXopt=hunter2', '/srv/hunter2/app.py'],
      ['python -um pytest +1', 'python', '-umpytest', 'hunter2'],
      ['python -c +1', 'python', '-c', 'login("hunter2")'], ['python -c +1', 'python', '-chunter2'], ['python - +1', 'python', '-', 'hunter2'],
      ['python +2', 'python', '--hunter2', 'app.py'], ['python +2', 'python', '-khunter2', 'app.py'],
      ['python +2', 'python', '-uhunter2', 'app.py'],   // it starts like Python's own -u
      // what a launcher does with its arguments isn't known here, so only its own name is safe to show
      ['env +4', 'env', 'PYSPARK_PYTHON=/usr/bin/python3', 'STRIPE_SK=hunter2live', 'python3', 'nest.py'],
      ['uv +7', 'uv', 'run', '--python', 'python3.12', '--index', 'https://hunter2/python', 'python', 'app.py'],
      ['nice +4', '/usr/bin/nice', '-n', '5', 'python3', 'hunter2.py'],
      ['serve +3', './serve', '--interpreter', '/usr/bin/python3', 'hunter2'],
      ['timeout +4', 'timeout', '--signal=hunter2', '9', 'python', 'app.py'],
      ['pytest +2', 'pytest', '-k', 'hunter2'],
      ['STRIPE_SK= +2', 'STRIPE_SK=a/hunter2', 'python3', 'app.py'],
    ] as [string, ...string[]][]) expect([c, start(...c)]).toEqual([c, want]);
  });

  it('shows a launched run by its launcher alone, in the page and the terminal', async () => {
    const r = await tourOf({ ask: null, values: false, command: ['env', 'PYSPARK_PYTHON=/usr/bin/python3', 'STRIPE_SK=hunter2live', PY, 'app.py'] });
    expect(r.html).toContain('<code class="cmd">env</code> <span class="rest">and 4 arguments, not shown</span>');
    expect(r.html).toContain('<title>What does env run?');
    expect(r.html + r.say.join(' ')).not.toMatch(/hunter2live|STRIPE_SK|PYSPARK/);
  }, 30_000);

  it('writes recorded text into the page inert', () => {
    expect(shop.html).not.toContain('<script>window.__owned');
    expect(shop.html).not.toContain('<img src=x');
    expect(shop.html).not.toContain('\x1b');
  });
});

describe('it does not change the run', () => {
  it.each([...PYTHONS])('Python %s: same output, same errors, same exit code', async (_v, py) => {
    const plain = spawnSync(py, ['app.py'], { cwd: repo, env: ENV, encoding: 'utf8' });
    const r = await tourOf({ command: [py, 'app.py'] });
    expect([r.code, r.stdout, r.stderr]).toEqual([plain.status, plain.stdout, plain.stderr]);
    expect(r.code).toBe(7);
    expect(r.data.stops.length).toBe(10);
  }, 60_000);

  it('adds nothing to the repository, and leaves no recording behind', async () => {
    const r = await tourOf({ command: [PY, 'app.py'] });
    expect(r.page).not.toBeNull();
    expect(git(repo, 'status', '--porcelain', '--ignored')).toBe('');
  }, 30_000);

  it('a program cannot tell it was recorded from its environment or its path', async () => {
    const code = 'import os, sys; print(sorted(k for k in os.environ if "TOUR" in k or k == "PYTHONPATH"), [p for p in sys.path if "tour-run" in p])';
    const r = await tourOf({ command: [PY, '-c', code] });
    expect(r.stdout.trim()).toBe('[] []');
  });

  it('keeps the first calls of a very long run and counts the rest', async () => {
    const r = await tourOf({ command: [PY, 'app.py'], maxCalls: 40 });
    expect(r.code).toBe(7);
    expect(r.html).toMatch(/The other [\d,]+ were only counted/);
    expect(r.html).toMatch(/calls to \d+ functions ran/);
  }, 30_000);
});

describe('the page says what it is', () => {
  it('names the command, the commit, the date and the rule', () => {
    const head = git(repo, 'rev-parse', 'HEAD').trim();
    expect(shop.html).toContain(`commit <b>${head.slice(0, 10)}</b>, Python`);
    expect(shop.html).toMatch(/Recorded on <b>\d{1,2} [A-Z][a-z]+ \d{4}, \d\d:\d\d<\/b>/);
    expect(shop.html).toMatch(/<code class="cmd">python\S* app\.py<\/code>/);
    expect(shop.html).toContain('exit code 7');
    expect(shop.html).toContain('The stops start at checkout, then add the calls nearest it');
  });

  it('says so when a file differs from the commit, or changed while it ran', async () => {
    const other = freshRepo('edited');
    const till = path.join(other, 'shop', 'till.py');
    fs.appendFileSync(till, '\n# one more line\n');
    const r = await tourOf({ command: [PY, 'app.py'], repo: other, cwd: other });
    expect(r.html).toContain('with changes that are not committed');
    expect(r.data.files.every((f) => !f.changed)).toBe(true);
    const code = 'from shop import till; till.tax(5); f = open("shop/till.py", "a"); f.write("# changed\\n"); f.close()';
    const s = await tourOf({ command: [PY, '-c', code], repo: other, cwd: other });
    expect(s.data.files).toMatchObject([{ path: 'shop/till.py', changed: true }]);
    expect(s.data.files[0]!.text).not.toContain('# changed');
    expect(shop.data.files.every((f) => !f.changed)).toBe(true);
    expect(shop.html).not.toContain('with changes that are not committed');
  }, 60_000);
});

describe('when there is nothing to tour it says why', () => {
  it('a program that is not Python, one that cannot start, one that runs none of the code', async () => {
    const node = await tourOf({ command: [process.execPath, '-e', 'process.exit(3)'] });
    expect([node.code, node.page]).toEqual([3, null]);
    expect(node.say.join(' ')).toContain('Python programs only');
    const none = await tourOf({ command: ['no-such-program-t115'] });
    expect([none.code, none.page]).toEqual([127, null]);
    expect(none.say.join(' ')).toContain('could not start no-such-program-t115: no such program');
    const set = await tourOf({ command: ['STRIPE_SK=hunter2live', PY, 'app.py'] });   // as a shell would take it: here it is no program
    expect([set.code, set.page, set.say]).toEqual([127, null, ['could not start STRIPE_SK=: no such program']]);
    const idle = await tourOf({ command: [PY, '-c', 'print(1)'] });
    expect([idle.code, idle.page]).toEqual([0, null]);
    expect(idle.say.join(' ')).toContain('no function in');
  }, 30_000);

  it('a program that used another copy of the package', async () => {
    const copy = freshRepo('copy');
    const r = await tourOf({ command: [PY, 'app.py'], cwd: copy });
    expect(r.page).toBeNull();
    expect(r.say.join(' ')).toContain('used another copy of shop');
  }, 30_000);

  it('a command line with a mistake runs nothing', () => {
    expect(() => parseRun(['.', '--ask', 'q'])).toThrow(RunUsage);
    expect(() => parseRun(['.', '--no-value', '--', 'x'])).toThrow('there is no option --no-value');
    expect(() => parseRun(['a', 'b', '--', 'x'])).toThrow('one repository at a time');
    expect(parseRun(['r', '--ask', 'why?', '--', 'python', '--ask', '--help'])).toEqual({ repo: 'r', ask: 'why?', view: null, values: false, interpret: true, provider: null, model: null, command: ['python', '--ask', '--help'] });
    const values = (...a: string[]): boolean => parseRun(['r', ...a, '--', 'python', '--values']).values;
    expect([values(), values('--values'), values('--no-values'), values('--values', '--no-values'), values('--no-values', '--values')]).toEqual([false, true, false, false, false]);
  });
});

describe('the repo-tour script', () => {
  it('leaves standard output to the program and passes its exit code on', () => {
    const view = path.join(scratch, 'script.html');
    const r = spawnSync(path.join(ROOT, 'repo-tour'), ['run', '.', '--ask', 'What does checkout() do?', '--no-interpret', '--view', view, '--', PY, 'app.py'], { cwd: repo, env: ENV, encoding: 'utf8' });
    const plain = spawnSync(PY, ['app.py'], { cwd: repo, env: ENV, encoding: 'utf8' });
    expect([r.status, r.stdout]).toEqual([7, plain.stdout]);
    expect(r.stderr).toContain(view);
    expect(dataOf(fs.readFileSync(view, 'utf8')).stops[0]!.title).toBe('checkout');
  }, 60_000);
});
