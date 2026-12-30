/**
 * T-115: `repo-tour run <repo> --ask "<question>" -- <command>`. Runs the command with the recorder in it, chooses the
 * stops, and writes the page. The command's own output and exit code are left as they are: what repo-tour has to say
 * goes to standard error, and only once the command has ended.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inert } from './inert.js';
import { providerById, resolveChoice, runLlm } from './llm.js';
import { chooseStops, type Chooser } from './runask.js';
import { buildStops, checkPlan, countRun, planRun, PlanRefused, type RunCounts } from './runplan.js';
import { decodeSource, readRun, recordRun, type Recording } from './runrecord.js';
import { renderRunView } from './runview.js';
import { programOf, shownCommand, startOfCommand } from './scrub.js';

export interface RunArgs { repo: string; ask: string | null; view: string | null; values: boolean; interpret: boolean; provider: string | null; model: string | null; command: string[] }

/** A command line that cannot be run; its message is for the person who typed it. */
export class RunUsage extends Error {}

/**
 * The words after `run`. Strict, unlike the other commands' options: a mistyped `--no-interpret` that was ignored would
 * ask a model that the person meant to leave out.
 */
export function parseRun(rest: string[]): RunArgs {
  const args: RunArgs = { repo: '.', ask: null, view: null, values: false, interpret: true, provider: null, model: null, command: [] };
  const dashes = rest.indexOf('--');
  if (dashes === -1 || dashes === rest.length - 1) throw new RunUsage('put the command to run after --, for example: repo-tour run . -- python app.py');
  args.command = rest.slice(dashes + 1);
  const options = rest.slice(0, dashes);
  let repos = 0;
  for (let i = 0; i < options.length; i++) {
    const a = options[i]!;
    const [, name, joined] = /^(--[a-z-]+)=([\s\S]*)$/.exec(a) ?? [null, a, undefined];
    if (name === '--ask' || name === '--view' || name === '--provider' || name === '--model') {
      const v = joined ?? options[++i];
      if (v === undefined || v.trim() === '') throw new RunUsage(`${name} needs a ${{ '--ask': 'question', '--view': 'file', '--provider': 'provider', '--model': 'model' }[name]}`);
      if (name === '--ask') args.ask = v.replace(/\s+/g, ' ').trim(); else if (name === '--view') args.view = v; else if (name === '--provider') args.provider = v; else args.model = v;
    } else if (a === '--values') args.values = !options.includes('--no-values');
    else if (a === '--no-values') args.values = false;
    else if (a === '--no-interpret') args.interpret = false;
    else if (a.startsWith('-')) throw new RunUsage(`there is no option ${a}`);
    else if (++repos > 1) throw new RunUsage(`one repository at a time: ${args.repo} and ${a}`);
    else args.repo = a;
  }
  const by = providerById(args.provider ?? resolveChoice(null).provider);
  if (!by) throw new RunUsage(`there is no provider ${args.provider}; \`repo-tour providers\` lists them`);
  if (args.model !== null && !by.models.includes(args.model)) throw new RunUsage(`${by.id} has no model ${args.model}; it has ${by.models.join(', ')}`);
  return args;
}

export interface RunTour {
  /** the command's own exit code, or 127 or 126 when it could not start */
  code: number;
  page: string | null;
  /** plain lines for the person who ran it */
  say: string[];
  /** what the program printed, when it was asked for */
  stdout: string; stderr: string;
}
export interface RunTourOptions extends Omit<RunArgs, 'interpret' | 'provider' | 'model'> {
  /** the model that chooses the stops when there is a question; without one the rule does */
  choose?: Chooser | null;
  onAsking?: (provider: string) => void;
  cwd?: string; env?: NodeJS.ProcessEnv; stdio?: 'inherit' | 'pipe';
  /** where a page goes when `view` is null */
  pages?: string;
  maxCalls?: number;
}

function git(root: string, args: string[]): Buffer | null {
  try { return execFileSync('git', ['-C', root, ...args], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 }); } catch { return null; }
}

const sameText = (a: string, b: string): boolean => a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');

/** Pages go into repo-tour's own cache, never into the repository that was run. */
const ownPages = (): string => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.cache', 'runs');

function pageFile(o: RunTourOptions, root: string, at: Date): string {
  if (o.view !== null) return path.resolve(o.cwd ?? process.cwd(), o.view);
  const two = (n: number): string => String(n).padStart(2, '0');
  const stamp = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  const name = `${path.basename(root).replace(/[^\w.-]+/g, '-') || 'repo'}-${stamp}`;
  const dir = o.pages ?? ownPages();
  for (let n = 1; ; n++) {
    const f = path.join(dir, `${name}${n === 1 ? '' : `-${n}`}.html`);
    if (!fs.existsSync(f)) return f;
  }
}

/** Who was told that something traces the program: on the page, and in the terminal. */
export function askedLine(who: string[]): string | null {
  if (!who.length) return null;
  const names = who.map((w) => (w === '__main__' ? 'The program' : /^[\p{L}\p{N}_.]{1,120}$/u.test(w) ? w : 'A module')).sort((a, b) => Number(b === 'The program') - Number(a === 'The program'));
  const said = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  const list = said.length === 1 ? said[0]! : `${said.slice(0, -1).join(', ')} and ${said.at(-1)!}`;
  return `${list} asked Python whether a debugger was on, and the recorder looks like one. This run may differ from a plain one.`;
}

/** What the recording lacks, said plainly on the page. */
export function notesOf(rec: Recording, values: boolean, { importing, calls, kept }: Pick<RunCounts, 'importing' | 'calls' | 'kept'>): string[] {
  const n = (x: number, one: string, many: string): string => (x === 1 ? one : many.replace('%', x.toLocaleString('en-US')));
  const out = [values
    ? 'Values are shown for plain built-in types, and cut short. What looks like a secret, by its name or its shape, is hidden, but this may miss some: look the page over before you share it.'
    : 'No argument, return value or error message is on this page. The recorder did not keep them; --values does.',
  'The source is shown as it is, so anything typed into it is on the page too.'];
  if (importing) out.push(n(importing, 'One of the calls ran while a module was being imported.', '% of the calls ran while modules were being imported.'));
  if (rec.threads > 1) out.push(`The code ran in ${rec.threads} threads. Stops are in the order their calls began.${/^3\.(?:9|10)\./.test(rec.python) ? ` In Python ${/^3\.\d+/.exec(rec.python)![0]}, threads that change one shared local variable can lose changes while any tool traces them, so a total they share may differ from a plain run.` : ''}`);
  const made = rec.funcs.reduce((sum, f) => sum + (f?.kind === 'x' ? f.total ?? rec.calls.filter((c) => c.func === f.id).length : 0), 0);
  if (made) out.push(n(made, 'One call ran code that was made while the program ran. It is in no file, so it is not counted or shown.', '% calls ran code that was made while the program ran. It is in no file, so they are not counted or shown.'));
  if (rec.others) out.push(n(rec.others, 'Another Python process of this command also ran code of this repository. It is not counted here.', '% other Python processes of this command also ran code of this repository. They are not counted here.'));
  if (rec.forks) out.push('The program copied itself (fork). The copies are not followed.');
  if (rec.over && calls > kept) out.push(`The recording keeps the first ${kept.toLocaleString('en-US')} of those ${calls.toLocaleString('en-US')} calls. ${n(calls - kept, 'The other one was', 'The other % were')} only counted.`);
  if (rec.dropped) out.push("The program reached Python's recursion limit, and this Python stops all tracing there. Later calls are missing.");
  else if (rec.deep) out.push("The program reached Python's recursion limit, so some of its deepest calls may be missing.");
  const asked = askedLine(rec.asked);
  if (asked) out.push(asked);
  if (rec.stopped) out.push(`The recording stopped before the program did: ${rec.monitored ? 'something else took the recorder\'s place among Python\'s monitoring tools, or a part of it' : 'something else took over Python\'s tracing, such as a debugger, a coverage tool or an interrupt'}. ${rec.monitored ? 'Later calls may be missing, and so may lines of the calls that had begun' : 'Later calls are missing'}.`);
  if (rec.gap) out.push('Something else took over Python\'s tracing for a while and gave it back, such as a debugger or a test. Calls made in between are missing.');
  if (!rec.complete) out.push(`The program ended without a word to the recorder (os._exit, a signal, another program in its place, or no way left to write a file), so its last calls may be missing.${rec.capped ? ` The recording keeps the first ${kept.toLocaleString('en-US')} calls, and the later ones could not be counted.` : ''}`);
  if (rec.unseen) out.push('This run set a signal handler, a __del__ or the like. Python does not show the recorder a call of that kind that comes while the recorder itself is at work, so the counts are the least there were. A handler that looks at the stack, or stops the program, may show the recorder\'s own functions there.');
  if (rec.loose) out.push('The program can start threads below Python\'s threading module. What runs in those is not followed.');
  out.push('It follows the Python code of this repository in one process. It does not follow C code, the inside of other packages, or other programs the command starts.');
  return out;
}

function whyNone(none: 'no-python' | 'old-python' | 'no-calls', rec: Recording | undefined, root: string): string[] {
  if (none === 'old-python') return ['No tour: this Python is too old. The recorder needs Python 3.9 or later.'];
  if (none === 'no-python') {
    return ['No tour: no Python program was recorded. repo-tour run records Python programs only, for now.',
      'If this is one, check that it is not started with -I, -E or -S, which keep the recorder out.'];
  }
  // the package that ran came from somewhere else: an installed copy, most often
  const own = new Set<string>();
  for (const base of [root, path.join(root, 'src'), path.join(root, 'lib')]) {
    try {
      for (const e of fs.readdirSync(base, { withFileTypes: true })) {
        if (e.isDirectory() && fs.existsSync(path.join(base, e.name, '__init__.py'))) own.add(e.name);
        else if (e.isFile() && e.name.endsWith('.py')) own.add(e.name.slice(0, -3));
      }
    } catch { /* no such folder */ }
  }
  const other = [...(rec?.modules ?? [])].find(([name, file]) => own.has(name) && !path.resolve(file).startsWith(root + path.sep));
  if (other) {
    return [`No tour: the program used another copy of ${other[0]}, at ${other[1]}, not the one in ${root}.`,
      'Install this one into the same Python first, for example: python -m pip install -e .'];
  }
  if (rec && !rec.complete) return [`No tour: the program ended without a word to the recorder (os._exit, a signal, or another program in its place), and no function in ${root} was recorded before that.`];
  const unnamed = rec?.calls.filter((c) => rec.funcs[c.func]!.kind === 'l').length ?? 0;
  if (unnamed) return [`No tour: of ${root}, only lambdas or generator expressions were recorded (${unnamed.toLocaleString('en-US')} ${unnamed === 1 ? 'call' : 'calls'}), and a stop needs a function with a name.`];
  if (rec?.monitored && rec.stopped) return [`No tour: something else took the recorder's place among Python's monitoring tools, and no function in ${root} was recorded before that.`];
  // Never that none ran: the recorder knows of one process only.
  return [`No tour: the program ran, but no function in ${root} was recorded.`,
    `Either none ran, or the recorder could not see it. It does not follow other processes: programs this one starts, or copies of itself (fork).${rec?.monitored ? '' : ' A debugger, a tracer of the program\'s own, or a thread started below Python\'s threading module can hide a call from it too.'}`];
}

export async function runTour(o: RunTourOptions): Promise<RunTour> {
  const cwd = o.cwd ?? process.cwd();
  const given = path.resolve(cwd, o.repo);
  if (!fs.existsSync(given) || !fs.statSync(given).isDirectory()) throw new RunUsage(`not a folder: ${o.repo}`);
  const root = fs.realpathSync(given);
  if (o.view !== null) {
    const f = path.resolve(cwd, o.view);
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) throw new RunUsage(`--view needs a file, and ${o.view} is a folder`);
  }
  const at = new Date();
  const commit = git(root, ['rev-parse', '--verify', 'HEAD'])?.toString('utf8').trim() || null;
  const out = await recordRun({
    root, command: o.command, cwd, values: o.values,
    ...(o.env ? { env: o.env } : {}), ...(o.stdio ? { stdio: o.stdio } : {}), ...(o.maxCalls ? { maxCalls: o.maxCalls } : {}),
  });
  const done = (page: string | null, say: string[]): RunTour => ({ code: out.code, page, say, stdout: out.stdout, stderr: out.stderr });
  try {
    if (!out.started) return done(null, [`could not start ${programOf(o.command)}: ${out.code === 127 ? 'no such program' : out.error ?? 'it cannot be run'}`]);
    const got = await readRun(out.dir);
    const noTour = (none: 'no-python' | 'old-python' | 'no-calls', rec: Recording | undefined): string[] => {
      const asked = askedLine(rec?.asked ?? []);
      return [...whyNone(none, rec, root), ...(asked ? [asked] : [])];
    };
    if ('none' in got) return done(null, noTour(got.none, got.rec));
    const rec = got.rec;
    const { text: command, hidden } = o.values ? { text: shownCommand(o.command, root), hidden: 0 } : startOfCommand(o.command);
    const question = o.ask ?? `What does ${command.length > 80 ? `${command.slice(0, 80)}\u2026` : command} run?`;
    let plan;
    try { plan = planRun(rec, question); } catch (err) {
      if (err instanceof PlanRefused) return done(null, noTour('no-calls', rec));
      throw err;
    }
    const by = o.ask !== null && o.choose ? o.choose : null;
    let words: Map<number, string> | undefined;
    const model: string[] = [];
    const heard: string[] = [];
    if (by) {
      o.onAsking?.(by.choice.provider);
      try {
        const got = await chooseStops(rec, question, by, root);
        plan = got.plan;
        words = got.said;
        if (got.said.size) model.push(`The model also wrote the first sentence at ${got.said.size} of the ${plan.calls.length} stops. Each was checked for names, files and numbers its stop does not show${got.refused.length ? `, and ${got.refused.length === 1 ? 'one was' : `${got.refused.length} were`} left out` : ''}. The check cannot tell whether a sentence is true, and a name that is also an everyday word can get past it. The rest of the words come from the recording.`);
      } catch (err) {
        heard.push(`${by.choice.provider} did not choose the stops (${(err as Error).message.split('\n')[0]!.slice(0, 160)}), so the usual rule did.`);
      }
    }
    checkPlan(plan, rec);
    const stops = buildStops(rec, plan, words);
    const counts = countRun(rec, plan);
    const paths = [...new Set(stops.map((s) => s.file))];
    let dirty = false;
    const files = paths.map((p) => {
      const file = rec.files.find((f) => f?.path === p);
      const text = file?.text ?? '';
      const disk = file?.disk ?? p;
      let now: string | null = null;
      try { now = decodeSource(fs.readFileSync(path.join(root, disk))); } catch { /* it is gone, so it changed */ }
      if (commit) {
        const then = git(root, ['cat-file', 'blob', `${commit}:./${disk}`]);
        if (!then || !sameText(decodeSource(then), text)) dirty = true;
      }
      return { path: p, text, changed: now === null || !sameText(now, text) };
    });
    const byCall = new Map(rec.calls.map((c) => [c.id, c]));
    const html = renderRunView({
      question, repo: path.basename(root), command, hidden, exitCode: out.code, commit, dirty, recordedAt: at, python: rec.python, values: o.values,
      stops, rule: plan.rule, counts, files, code: stops.map((s) => rec.funcs[byCall.get(s.call)!.func]!.codeLines),
      notes: [...model, ...notesOf(rec, o.values, counts)],
    });
    const page = pageFile(o, root, at);
    try {
      fs.mkdirSync(path.dirname(page), { recursive: true });
      fs.writeFileSync(page, html);
    } catch (err) {
      return done(null, [`No tour: the page could not be written to ${page} (${(err as Error).message}).`]);
    }
    const left = counts.left === 0 ? '' : `; ${counts.left.toLocaleString('en-US')} of ${counts.atLeast ? 'at least ' : ''}${counts.calls.toLocaleString('en-US')} calls left out`;
    const unnamed = counts.unnamed === 0 ? '' : `; ${counts.unnamed.toLocaleString('en-US')} ${counts.unnamed === 1 ? 'call' : 'calls'} of lambdas or generator expressions not shown`;
    const asked = askedLine(rec.asked);
    return done(page, [...heard, ...(asked ? [asked] : []), `${stops.length} ${stops.length === 1 ? 'stop' : 'stops'}, each a call that ran${left}${unnamed}.`, page]);
  } finally {
    fs.rmSync(out.dir, { recursive: true, force: true });
  }
}

/** The command itself. Resolves to the exit code: the program's own, or 2 when the command line is wrong. */
export async function runCommand(rest: string[]): Promise<number> {
  // the `repo-tour` script names a file to put the page's path in; the program must not see it
  const tell = process.env['REPO_TOUR_PAGE_OUT'];
  delete process.env['REPO_TOUR_PAGE_OUT'];
  delete process.env['TSX_TSCONFIG_PATH'];
  const say = (l: string): void => { process.stderr.write(`repo-tour: ${inert(l)}\n`); };
  let args: RunArgs;
  let tour: RunTour;
  try {
    args = parseRun(rest);
    tour = await runTour({
      ...args, choose: args.interpret ? { choice: resolveChoice({ provider: args.provider ?? undefined, model: args.model ?? undefined }), run: runLlm } : null,
      onAsking: (who) => say(`asking ${who} which of the calls answer the question (--no-interpret skips this)`),
    });
  } catch (err) {
    if (!(err instanceof RunUsage)) throw err;
    say(err.message);
    return 2;
  }
  for (const l of tour.say) if (!(tell && l === tour.page)) say(l);   // the script prints the page's path itself
  if (tell && tour.page) fs.writeFileSync(tell, tour.page);
  return tour.code;
}
