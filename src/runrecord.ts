/**
 * T-115: run a command with repo-tour's recorder in it, and read back what it recorded.
 *
 * The recorder is `assets/py/repo_tour_record.py`, which says how it works and what it writes. This side makes a
 * private folder for one run, puts the recorder on PYTHONPATH for the command alone, lets the command have the
 * terminal, and reads the recording. Nothing is written into the repository.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { assetsDir } from './assets.js';
import { nameDefinitions } from './extract.js';

/** Folders whose Python is not the repository's own code. */
export const SKIPPED = ['.git', '.hg', '.venv', 'venv', '.tox', '.nox', '.eggs', 'node_modules', 'site-packages', 'dist-packages', '__pycache__'];
const MAX_CALLS = 200_000;
const VERSION = 1;
/** The recorder keeps this many calls into other packages for one call: MAX_OUTS there. */
export const MAX_OUTS = 40;

/** d: a function. g: a generator. a: async. l: a lambda or a loose generator expression. c: a class body. m: a module, M: the main one.
 * x: a function made while the program ran under the name of a file that does not hold it, as templates are. */
export type FuncKind = 'd' | 'g' | 'a' | 'l' | 'c' | 'm' | 'M' | 'x';

/** `path` is the name a page shows; `disk` is where the file is. They differ for one that was changed and loaded again. */
export interface RunFile { path: string; disk: string; text: string | null }
export interface RunFunc {
  id: number; file: number; name: string; firstLine: number; kind: FuncKind; codeLines: number[]; doc: string | null;
  /** from the source, once `nameFuncs` has read it: `path::qual`, the `def` line and the last line */
  qual: string; defLine: number; endLine: number;
  /** how often it ran in all, when the recorder's limit left calls out */
  total?: number;
}
export interface Outside { module: string; name: string; line: number; standard: boolean }
export interface Touch { kind: 'network' | 'process' | 'database'; what: string | null; line: number }
export interface RunCall {
  id: number; func: number; parent: number | null;
  /** the line the nearest recorded caller stood at */
  line: number | null;
  /** the direct caller, when it is not the repository's own code */
  via: { module: string; name: string; line: number; file: string } | null;
  thread: number; values: [string, string][] | null;
  how: 'returned' | 'raised' | 'open' | 'unknown'; endLine: number | null;
  /** the recording lost sight of it for a while, or was cut off before it ended: more of its lines may have run */
  part: boolean;
  value: string | null; raised: { type: string; message: string | null } | null;
  /** the lines that ran in this call, its comprehensions' included */
  lines: number[]; resumes: number; outs: Outside[]; touches: Touch[];
  /** how many of the repository's functions were open above it, itself included */
  depth: number;
  /** ran while a module was being imported */
  importing: boolean;
}
export interface Recording {
  python: string; files: RunFile[]; funcs: RunFunc[]; calls: RunCall[];
  /** the run ended the way a program ends; false when it was cut off and the last calls may be missing */
  complete: boolean;
  /** calls made after the recorder's limit, counted and not kept */
  over: number; threads: number; forks: number; stopped: boolean; deep: number;
  /** something else took Python's tracing for a while, and gave it back */
  gap: boolean;
  /** Python ended the tracing itself, at its recursion limit */
  dropped: boolean;
  /** the limit on calls was reached; how often each function ran in all is in its `total`, unless the run was cut off */
  capped: boolean;
  modules: Map<string, string>;
  /** the program started threads below Python's own `threading`, which are not followed */
  loose: boolean;
  /** Python's `sys.monitoring` told the recorder what ran, not a trace function: a debugger or a tracer hides nothing from it */
  monitored: boolean;
  /** modules that asked Python whether something traces them, kept the answer, and were told of the recorder */
  asked: string[];
  /** the run set a signal handler, a `__del__` or a weak reference's callback: Python runs one that comes while the recorder works without a trace */
  unseen: boolean;
  /** other Python processes of the same command that ran the repository's code */
  others: number;
}

export interface RunOptions {
  root: string; command: string[]; cwd: string; values: boolean; maxCalls?: number; env?: NodeJS.ProcessEnv;
  /** a test takes the program's output; a person's terminal goes straight through */
  stdio?: 'inherit' | 'pipe';
}
export interface RunOutcome { code: number; started: boolean; error: string | null; dir: string; stdout: string; stderr: string }

/** Whether calls may have run that the recording did not see, so that its counts are the least there were. */
export function isShort(r: Recording): boolean {
  return !r.complete || r.gap || r.dropped || r.stopped || r.deep > 0 || r.loose || r.unseen;
}

export function isFunction(k: FuncKind): boolean { return k === 'd' || k === 'g' || k === 'a'; }

/** Run the command with the recorder in it. Its recording is in `<dir>/data`; the caller removes `dir`. */
export async function recordRun(o: RunOptions): Promise<RunOutcome> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-tour-run-'));
  const hook = path.join(dir, 'hook');
  const data = path.join(dir, 'data');
  fs.mkdirSync(hook);
  fs.mkdirSync(data);
  const env = { ...(o.env ?? process.env) };
  const had = env['PYTHONPATH'];
  fs.copyFileSync(path.join(assetsDir(), 'py', 'repo_tour_record.py'), path.join(hook, 'sitecustomize.py'));
  fs.writeFileSync(path.join(hook, 'config.json'), JSON.stringify({
    root: fs.realpathSync(o.root), skip: SKIPPED, values: o.values, max_calls: o.maxCalls ?? MAX_CALLS, out: data,
    pythonpath: had ?? null,
  }));
  env['PYTHONPATH'] = had ? hook + path.delimiter + had : hook;

  const [file, ...rest] = o.command;
  // Ctrl-C reaches the program from the terminal itself. This process waits for it, then writes the page.
  const wait = (): void => {};
  const child = spawn(file!, rest, { cwd: o.cwd, env, stdio: o.stdio ?? 'inherit' });
  // Told to stop, or its terminal was closed: the program hears it too, and this process stays to clean up after it.
  const pass = (signal: NodeJS.Signals): void => { child.kill(signal); };
  process.on('SIGINT', wait);
  process.on('SIGTERM', pass);
  process.on('SIGHUP', pass);
  try {
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (b: Buffer) => { stdout += b.toString('utf8'); });
    child.stderr?.on('data', (b: Buffer) => { stderr += b.toString('utf8'); });
    return await new Promise<RunOutcome>((resolve) => {
      child.on('error', (err: NodeJS.ErrnoException) => {
        resolve({ code: err.code === 'ENOENT' ? 127 : 126, started: false, error: err.message, dir, stdout, stderr });
      });
      child.on('close', (code, signal) => {
        resolve({ code: code ?? 128 + (signal ? os.constants.signals[signal] ?? 0 : 0), started: true, error: null, dir, stdout, stderr });
      });
    });
  } finally {
    process.off('SIGINT', wait);
    process.off('SIGTERM', pass);
    process.off('SIGHUP', pass);
  }
}

type Row = unknown[];
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const nums = (v: unknown): number[] => list(v).filter((x): x is number => typeof x === 'number' && x > 0);

const linesIn = (own: unknown, inner: unknown): number[] => [...new Set([...nums(own), ...nums(inner)])].sort((a, b) => a - b);

/** Whether a file has the function where its code says it is. Code can be compiled under any file's name.
 *  Under a decorator the `def` may be further down: a body of only a docstring has no line of its own to say where. */
function holdsDef(text: string | null, f: RunFunc): boolean {
  if (text === null) return true;
  const last = f.codeLines.length ? Math.max(f.firstLine, Math.min(...f.codeLines)) : f.firstLine;
  const all = sourceLines(text);
  const nameAt = (l: string): string | undefined => /\bdef\s+([^\s(\[]+)/.exec(l)?.[1]?.normalize('NFKC');
  if (all.slice(f.firstLine - 1, last).some((l) => nameAt(l) === f.name)) return true;
  if (!/^\s*@/.test(all[f.firstLine - 1] ?? '')) return false;
  const next = all.slice(f.firstLine).find((l) => /^\s*(?:async\s+)?def\b/.test(l));
  return next !== undefined && nameAt(next) === f.name;
}

/** Where a file sets something Python calls by itself: a signal handler, a `__del__`, a weak reference's callback. */
function handlersIn(text: string): { from: number; to: number }[] {
  // comments and texts in triple quotes say things, they do not do them; a short text may hold either's marks
  text = text.replace(/#[^\r\n]*|("""|''')(?:\\[\s\S]|(?!\1)[^\\])*\1|"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'/g,
    (all, triple: string | undefined) => (triple || all[0] === '#' ? all.replace(/[^\r\n]/g, ' ') : all));
  const ways = [/\bdef __del__\b|\b__del__\s*=(?!=)|["']__del__["']\s*[,:]/g, /\badd_signal_handler\(/g, /\bgc\.callbacks\b/g];
  if (/\bimport\b[^\n]*\bsignal\b|\bfrom\s+signal\b/.test(text)) {
    ways.push(/\bsignal\(\s*[^,]{1,200},(?!\s*(?:\w+\.)*(?:SIG_DFL|SIG_IGN|default_int_handler)\s*\))/g, /\bfrom\s+signal\s+import\b[^\n]*\bsignal\s+as\b/g);
  }
  if (/\bweakref\b/.test(text)) ways.push(/\b(?:ref|proxy|WeakMethod|finalize)\(\s*[^,()]{0,200}(?:\([^()]{0,200}\))?[^,()]{0,200},/g);
  const lineAt = (at: number): number => sourceLines(`${text.slice(0, at)}.`).length;
  return ways.flatMap((w) => [...text.matchAll(w)].map((m) => ({ from: lineAt(m.index), to: lineAt(m.index + m[0].length) })));
}

/** Python's own line breaks: \n, \r\n and \r. */
export function sourceLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** One process's recording. Null when it holds none of the repository's functions. */
export async function readRecording(file: string): Promise<Recording | null> {
  const files: RunFile[] = [];
  const funcs: RunFunc[] = [];
  const calls: RunCall[] = [];
  const byId = new Map<number, RunCall>();
  const rec: Recording = {
    python: '', files, funcs, calls, complete: false, over: 0, threads: 1, forks: 0, stopped: false, deep: 0, gap: false, dropped: false, capped: false,
    loose: false, monitored: false, asked: [], unseen: false, modules: new Map(), others: 0,
  };
  const early = new Map<number, Touch[]>();
  const never = new Set<number>();
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    let r: Row;
    try { r = JSON.parse(line) as Row; } catch { continue; }   // the last line of a run that was cut off
    if (!Array.isArray(r)) continue;
    const id = num(r[1]) ?? -1;
    if (r[0] === 'h') {
      if (r[1] !== VERSION) return null;
      rec.python = str(r[2]) ?? '';
    } else if (r[0] === 'w') {
      rec.monitored = true;
    } else if (r[0] === 'q') {
      rec.stopped = true;
    } else if (r[0] === 's') {
      const b64 = str(r[3]);
      const at = str(r[2]) ?? '';
      const before = files.filter((f) => f?.disk === at).length;
      files[id] = { path: before ? `${at} (loaded again${before > 1 ? `, ${before}` : ''})` : at, disk: at, text: b64 === null ? null : decodeSource(Buffer.from(b64, 'base64')) };
    } else if (r[0] === 'f') {
      const firstLine = num(r[4]) ?? 1;
      const codeLines = nums(r[6]);
      const name = str(r[3]) ?? '?';
      funcs[id] = {
        id, file: num(r[2]) ?? 0, name, firstLine, kind: (str(r[5]) ?? 'd') as FuncKind, codeLines, doc: str(r[7]),
        qual: name, defLine: firstLine, endLine: Math.max(firstLine, ...codeLines),
      };
    } else if (r[0] === 'c') {
      const via = Array.isArray(r[5]) ? { module: str(r[5][0]) ?? '?', name: str(r[5][1]) ?? '?', line: num(r[5][2]) ?? 0, file: (str(r[5][3]) ?? '').split(/[\\/]/).pop()! } : null;
      const func = funcs[num(r[2]) ?? -1];
      if (!func || !files[func.file]) { rec.deep++; continue; }   // its rows were lost, so it cannot be shown
      if (byId.has(id)) continue;
      const call: RunCall = {
        id, func: func.id, parent: num(r[3]), line: num(r[4]), via, thread: num(r[6]) ?? 0,
        values: Array.isArray(r[7]) ? r[7].map((p) => [str(list(p)[0]) ?? '?', str(list(p)[1]) ?? '?']) : null,
        how: 'open', endLine: null, value: null, raised: null, lines: [], resumes: 0, outs: [], touches: early.get(id) ?? [],
        depth: 0, importing: false, part: true,
      };
      calls.push(call);
      byId.set(id, call);
    } else if (r[0] === 't') {
      const t: Touch = { kind: r[2] as Touch['kind'], what: str(r[3]), line: num(r[4]) ?? 0 };
      const call = byId.get(id);
      if (call) call.touches.push(t);
      else early.set(id, [...(early.get(id) ?? []), t]);
    } else if (r[0] === 'p') {
      const call = byId.get(id);
      if (call?.part) call.lines = linesIn(r[2], r[3]);
    } else if (r[0] === 'e') {
      const call = byId.get(id);
      if (!call) continue;
      call.how = r[2] === 'r' ? 'returned' : r[2] === 'x' ? 'raised' : r[2] === 'u' ? 'unknown' : 'open';
      call.endLine = num(r[3]);
      if (call.how === 'returned') call.value = str(r[4]);
      if (call.how === 'raised' && Array.isArray(r[4])) call.raised = { type: str(r[4][0]) ?? 'exception', message: str(r[4][1]) };
      call.lines = linesIn(r[5], r[6]);
      call.part = r[9] === true;
      call.resumes = num(r[7]) ?? 0;
      call.outs = list(r[8]).map((o) => {
        const x = list(o);
        return { line: num(x[0]) ?? 0, module: str(x[1]) ?? '?', name: str(x[2]) ?? '?', standard: x[3] === true };
      });
    } else if (r[0] === 'v') {
      never.add(id);
    } else if (r[0] === 'a') {
      const who = str(r[1]);
      if (who) rec.asked.push(who);
    } else if (r[0] === 'l') {
      rec.capped = true;
    } else if (r[0] === 'n') {
      const f = funcs[id];
      const total = num(r[2]);
      if (f && total !== null) f.total = total;
    } else if (r[0] === 'z') {
      rec.complete = true;
      for (const n of list(r[2])) {
        const [what, count] = String(n).split(':');
        if (what === 'tracer') rec.stopped = true;
        else if (what === 'gap') rec.gap = true;
        else if (what === 'dropped') rec.dropped = true;
        else if (what === 'loose') rec.loose = true;
        else if (what === 'over') rec.over = Number(count);
        else if (what === 'threads') rec.threads = Number(count);
        else if (what === 'forks') rec.forks = Number(count);
        else if (what === 'deep') rec.deep = Number(count);
      }
      for (const m of list(r[3])) rec.modules.set(str(list(m)[0]) ?? '', str(list(m)[1]) ?? '');
    }
  }
  if (never.size) calls.splice(0, calls.length, ...calls.filter((c) => !never.has(c.id)));
  for (const f of funcs) if (f && isFunction(f.kind) && !holdsDef(files[f.file]!.text, f)) f.kind = 'x';
  const ran = new Map<number, Set<number>>();
  for (const c of calls) {
    const file = funcs[c.func]!.file;
    if (!ran.has(file)) ran.set(file, new Set());
    for (const n of c.lines) ran.get(file)!.add(n);
  }
  const whole = rec.complete && !rec.over && !rec.gap && !rec.stopped && !rec.dropped && !rec.deep;
  for (const [n, f] of files.entries()) {
    if (!f?.text) continue;
    const lines = ran.get(n);
    // one that is only written, in a docstring or a function that never ran, sets nothing
    if (handlersIn(f.text).some((h) => !whole || [...(lines ?? [])].some((l) => l >= h.from && l <= h.to))) rec.unseen = true;
    if (!rec.monitored && /\bstart_new_thread\(/.test(f.text)) rec.loose = true;
  }
  // Threads can write a call's row a moment out of turn; its number is the order it began in.
  calls.sort((a, b) => a.id - b.id);
  for (const c of calls) {
    const up = c.parent === null ? undefined : byId.get(c.parent);
    const kind = funcs[c.func]!.kind;
    const here = isFunction(kind) || kind === 'l' || kind === 'x' ? 1 : 0;
    c.depth = (up?.depth ?? 0) + here;
    c.importing = kind === 'm' || (up?.importing ?? false);
  }
  return rec;
}

/** A source file's text, as the recording and the page both read it. */
export function decodeSource(b: Buffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return b.toString('latin1'); }
}

/** What the runs in `<dir>/data` recorded: the process that ran most of the repository's functions, or why there is none. */
export async function readRun(dir: string): Promise<{ rec: Recording } | { none: 'no-python' | 'old-python' | 'no-calls'; rec?: Recording }> {
  const data = path.join(dir, 'data');
  const names = fs.readdirSync(data);
  let best: Recording | null = null;
  let most = -1;
  let others = 0;
  for (const n of names.filter((x) => /^run-\d+\.jsonl$/.test(x)).sort()) {
    const rec = await readRecording(path.join(data, n));
    if (!rec) continue;
    const count = rec.calls.filter((c) => isFunction(rec.funcs[c.func]!.kind)).length;
    if (count > 0 && most > 0) others++;
    if (count > most) { best = rec; most = count; }
  }
  if (!best) return { none: names.some((n) => n.startsWith('old-')) ? 'old-python' : 'no-python' };
  if (most <= 0) return { none: 'no-calls', rec: best };
  best.others = others;
  await nameFuncs(best);
  return { rec: best };
}

/** Give each function its `path::qualname` and its last line, from the source as it was when it ran. */
export async function nameFuncs(rec: Recording): Promise<void> {
  const byFile = new Map<number, RunFunc[]>();
  for (const f of rec.funcs) if (f && isFunction(f.kind)) byFile.set(f.file, [...(byFile.get(f.file) ?? []), f]);
  for (const [n, funcs] of byFile) {
    const file = rec.files[n];
    if (!file || file.text === null) continue;
    const defs = await nameDefinitions(file.path, file.text, 'python').catch(() => []);
    for (const f of funcs) {
      // Python counts a decorated function from its first decorator; the namer gives the line of its `def`.
      const first = Math.min(...f.codeLines, Infinity);
      const def = defs.filter((d) => d.kind !== 'class' && d.name === f.name && d.line >= f.firstLine && d.line <= Math.max(first, f.firstLine))
        .sort((a, b) => a.line - b.line)[0];
      if (def) { f.qual = def.qualname; f.defLine = def.line; f.endLine = Math.max(def.endLine, f.endLine); }
    }
  }
}
