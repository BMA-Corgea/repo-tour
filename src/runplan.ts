/**
 * T-115: which of a run's calls the tour stops at, and what each stop says.
 *
 * A plan is a list of call numbers. Everything a stop shows is looked up in the recording by that number, so a stop
 * that did not run cannot be written: `checkPlan` refuses a number the recording does not hold.
 */
import { isFunction, isShort, MAX_OUTS, sourceLines, type Outside, type Recording, type RunCall, type RunFunc, type Touch } from './runrecord.js';

export const MAX_STOPS = 14;

export interface RunPlan {
  /** the calls to stop at, in the order they ran */
  calls: number[];
  /** the rule that chose them, one sentence, shown on the page */
  rule: string;
}

export interface RunStop {
  call: number;
  title: string;
  id: string;
  file: string;
  /** the function's own lines, and the ones of them that ran in this call */
  from: number; to: number; lit: number[];
  /** the line of its `def`, below any decorators */
  def: number;
  /** the recorded call above it */
  parent: number | null;
  /** how many of its lines hold code */
  codeLines: number;
  depth: number;
  caller: { name: string; file: string; line: number | null; code: string | null } | null;
  /** the direct caller when it is someone else's code */
  via: RunCall['via'];
  /** a generator or coroutine: its code starts when it is first asked for a value, by whoever asks */
  lazy: boolean;
  /** the recorded functions above it, outermost first */
  path: string[];
  values: [string, string][];
  outcome: { how: 'returned' | 'raised' | 'open' | 'closed' | 'unknown'; line: number | null; value: string | null };
  /** calls of this function in the whole recording */
  times: number;
  /** the count is at least this: some of the run was not seen */
  atLeast: boolean;
  /** more of its lines may have run than the lit ones */
  part: boolean;
  touches: Touch[];
  /** functions of other packages it called itself */
  outs: Outside[];
  /** it made more such calls than the recorder keeps for one call */
  moreOuts: boolean;
  thread: number;
  /** the model's own sentence, which `text` starts with: its backticks mark code. Empty without one. */
  lead: string;
  /** the docstring's first sentence, or '' */
  doc: string;
  text: string;
}

export class PlanRefused extends Error {}

const fn = (rec: Recording, c: RunCall): RunFunc => rec.funcs[c.func]!;
const calledName = (f: RunFunc): string => f.qual.replace(/@\d+$/, '').split('.<locals>.').pop()!;

/** Refuse a plan that is not made of this recording's calls, in the order they ran. */
export function checkPlan(plan: RunPlan, rec: Recording): void {
  const byId = new Map(rec.calls.map((c) => [c.id, c]));
  if (plan.calls.length === 0) throw new PlanRefused('the plan has no stops');
  if (plan.calls.length > MAX_STOPS) throw new PlanRefused(`the plan has ${plan.calls.length} stops; a tour has ${MAX_STOPS} at most`);
  let last = -1;
  for (const id of plan.calls) {
    const call = byId.get(id);
    if (!call) throw new PlanRefused(`the plan names call ${id}, which is not in the recording`);
    if (!isFunction(fn(rec, call).kind)) throw new PlanRefused(`the plan names call ${id}, which is not a function's`);
    if (id <= last) throw new PlanRefused(`the plan's calls are not in the order they ran (${id} after ${last})`);
    last = id;
  }
}

/** The function names a question spells out: `requests.get`, `prepare_url`, `HTTPAdapter`, `main()`, or any in backticks. */
export function namedIn(question: string): string[][] {
  const out: string[][] = [];
  const seen = /`([^`]+)`|([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)(?:\(\))?|\b([A-Za-z_]\w*)\(\)|\b([A-Za-z]\w*_\w*|_\w+|[A-Z]+[a-z]\w*[A-Z]\w*)\b/g;
  for (const m of question.matchAll(seen)) {
    const parts = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').replace(/\(.*$/, '').trim().split('.').filter(Boolean);
    if (parts.length && parts.every((p) => /^\w+$/.test(p))) out.push(parts);
  }
  return out;
}

/** The first call, nearest the outside, of a function the question names. */
function startOf(rec: Recording, calls: RunCall[], question: string): RunCall | null {
  for (const parts of namedIn(question)) {
    const want = parts[parts.length - 1]!;
    const owner = parts.length > 1 ? parts[parts.length - 2]! : null;
    let best: RunCall | null = null;
    let rank = Infinity;
    for (const c of calls) {
      const f = fn(rec, c);
      const names = f.qual.replace(/@\d+$/, '').split('.').filter((x) => x !== '<locals>');
      const own = names[names.length - 1] === want;
      const asClass = names.length > 1 && names[names.length - 2] === want;
      if (!own && !asClass) continue;
      const places = [...names.slice(0, -1), ...rec.files[f.file]!.path.replace(/\.py$/, '').split('/')];
      const r = (own ? 0 : 1000) + (owner === null || places.includes(owner) ? 0 : 100_000) + c.depth;
      if (r < rank) { best = c; rank = r; }
    }
    // `a.b` names b only if a is where it lives: "session.get" must not start at some other class's get
    if (best && rank < 100_000) return best;
  }
  return null;
}

/** Choose the stops by the one rule the page states. */
export function planRun(rec: Recording, question: string): RunPlan {
  const { calls, rule } = chart(rec, question);
  return { calls, rule };
}

/** One call for each function that ran, the rule's own stops first, then the nearest its path. */
export function offersOf(rec: Recording, question: string): number[] { return chart(rec, question).offers; }

function chart(rec: Recording, question: string): RunPlan & { offers: number[] } {
  const byId = new Map(rec.calls.map((c) => [c.id, c]));
  const all = rec.calls.filter((c) => isFunction(fn(rec, c).kind));
  if (all.length === 0) throw new PlanRefused('no function of the repository ran');
  const running = all.filter((c) => !c.importing);
  const start = startOf(rec, running.length ? running : all, question);
  const under = new Set<number>();
  if (start) {
    under.add(start.id);
    for (const c of rec.calls) if (c.parent !== null && under.has(c.parent)) under.add(c.id);
  }
  const scope = start ? all.filter((c) => under.has(c.id)) : running.length ? running : all;
  const inScope = new Set(scope.map((c) => c.id));

  // How many different functions ran in a call and below it: the measure of the way that leads to the most code.
  const below = new Map<number, Set<number>>();
  for (let i = rec.calls.length - 1; i >= 0; i--) {
    const c = rec.calls[i]!;
    const mine = below.get(c.id) ?? new Set<number>();
    mine.add(c.func);
    below.set(c.id, mine);
    if (c.parent === null) continue;
    const up = below.get(c.parent);
    if (!up) below.set(c.parent, new Set(mine));
    else for (const f of mine) up.add(f);
  }
  const weight = (c: RunCall): number => below.get(c.id)!.size;
  const heaviest = (cs: RunCall[]): RunCall | null =>
    cs.reduce<RunCall | null>((a, c) => (a === null || weight(c) > weight(a) || (weight(c) === weight(a) && c.lines.length > a.lines.length) ? c : a), null);
  const kids = new Map<number, RunCall[]>();
  const nearest = (c: RunCall): number | null => {   // the function above it, past any class body or lambda
    let p = c.parent === null ? undefined : byId.get(c.parent);
    while (p && !inScope.has(p.id)) p = p.parent === null ? undefined : byId.get(p.parent);
    return p?.id ?? null;
  };
  const tops: RunCall[] = [];
  for (const c of scope) {
    const p = nearest(c);
    if (p === null) tops.push(c);
    else if (kids.has(p)) kids.get(p)!.push(c);
    else kids.set(p, [c]);
  }

  // The path: down to what the run reached outside itself, or else down the way that leads to the most code.
  const reach = (['network', 'database', 'process'] as const)
    .map((k) => ({ k, c: scope.find((c) => c.touches.some((t) => t.kind === k)) })).find((x) => x.c);
  const spine: RunCall[] = [];
  if (reach?.c) {
    for (let c: RunCall | undefined = reach.c; c; ) {
      spine.unshift(c);
      const p = nearest(c);
      c = p === null ? undefined : byId.get(p);
    }
  } else {
    const c = start ?? heaviest(tops);
    if (c) spine.push(c);
  }

  // One stop a function: the path's own call of it, or the first.
  const picked = new Map<number, RunCall>();
  const ends = [spine[0]!, spine[spine.length - 1]!];
  const byLines = (a: RunCall, b: RunCall): number => b.lines.length - a.lines.length || a.id - b.id;
  for (const c of [...ends, ...spine.slice(1, -1).sort(byLines)]) {
    if (picked.size < MAX_STOPS && !picked.has(c.func)) picked.set(c.func, c);
  }
  // Then the calls nearest the path, a level at a time, the longest first: each one's caller is likely a stop too.
  const far = new Map<number, number>(spine.map((c) => [c.id, 0]));
  const first = new Map<number, RunCall>();
  for (const c of scope) {
    if (!far.has(c.id)) {
      const p = nearest(c);
      const d = p === null ? undefined : far.get(p);
      if (d === undefined) continue;
      far.set(c.id, d + 1);
    }
    const was = first.get(c.func);
    if (!was || far.get(c.id)! < far.get(was.id)!) first.set(c.func, c);
  }
  const near = [...first.values()].sort((a, b) => far.get(a.id)! - far.get(b.id)! || byLines(a, b));
  for (const c of near) {
    if (picked.size < MAX_STOPS && !picked.has(c.func)) picked.set(c.func, c);
  }
  // Room left: what ran apart from the path, such as in another thread or called straight from the script.
  const onPath = picked.size;
  for (const c of scope) if (picked.size < MAX_STOPS && !picked.has(c.func)) picked.set(c.func, c);

  const from = calledName(fn(rec, spine[0]!));
  const goal = reach
    && { network: 'the first network connection', database: 'the first database it opened', process: 'the first program it started' }[reach.k];
  const rest = picked.size > onPath ? 'longest first, then others in the order they ran,' : 'longest first,';
  const rule = goal && spine.length > 1
    ? `The stops follow the calls from ${from} to ${goal}, then add the calls nearest that path, ${rest} one for each function and ${MAX_STOPS} at most.`
    : `The stops start at ${from}, then add the calls nearest it, ${rest} one for each function and ${MAX_STOPS} at most.`;
  const offered = new Map(picked);
  for (const c of [...near, ...scope, ...(running.length ? running : all)]) if (!offered.has(c.func)) offered.set(c.func, c);
  return { calls: [...picked.values()].map((c) => c.id).sort((a, b) => a - b), rule, offers: [...offered.values()].map((c) => c.id) };
}

const times = (n: number): string => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n.toLocaleString('en-US')} times`);

/** A docstring's first sentence, as plain words. */
function firstSentence(doc: string | null): string {
  if (!doc) return '';
  const flat = doc.replace(/:[a-z:]+[:;]`[~.!]*([^`<]*?)(?:\s*<[^`>]*>)?`/g, '$1').replace(/``?([^`]+)``?/g, '$1').replace(/\s+/g, ' ').trim();
  if (/^[:@>.]/.test(flat)) return '';
  const end = flat.search(/[.!?](?:\s|$)/);
  const s = end === -1 ? flat : flat.slice(0, end + 1);
  if (s.length > 180) return `${s.slice(0, 180).replace(/\s+\S*$/, '')}\u2026`;
  return /[.!?\u2026]$/.test(s) ? s : `${s.replace(/[:;,]$/, '')}.`;
}

const TOUCHED = { network: 'the network connection', process: 'another program', database: 'the database' } as const;

function touchSentence(t: Touch, own: boolean): string {
  const what = t.what ? ` ${t.kind === 'network' ? 'to ' : ''}${t.what}` : '';
  if (t.kind === 'process') return `From line ${t.line} it starts another program${what ? `,${what}` : ''}.`;
  return `${own ? 'Below' : 'From'} line ${t.line}, ${TOUCHED[t.kind]}${what} opens.`;
}

/** Someone else's code, by a name a reader knows: a script by its file, a package by its module. */
export function outsideName(v: { module: string; file: string }): string {
  if (v.module === '__main__') return v.file || 'the command';
  return v.module !== '?' ? v.module : v.file.endsWith('.py') ? v.file : 'generated code';
}
const opening = (s: string): string => s.replace(/^generated code$/, 'Generated code').replace(/^a(n unnamed function| lambda| generator expression)$/, 'A$1');

/** Build every stop of a plan from the recording. The plan is checked first; nothing here can add a call.
 * `words`: a sentence for a call, already checked against it, to open with instead of the docstring's. */
export function buildStops(rec: Recording, plan: RunPlan, words?: Map<number, string>): RunStop[] {
  checkPlan(plan, rec);
  return describeCalls(rec, plan.calls, words);
}

/** What the recording holds about some of its calls, each in the form of a stop. */
export function describeCalls(rec: Recording, ids: number[], words?: Map<number, string>): RunStop[] {
  const byId = new Map(rec.calls.map((c) => [c.id, c]));
  const counts = new Map<number, number>();
  const order = new Map<number, number>();
  for (const c of rec.calls) {
    const n = (counts.get(c.func) ?? 0) + 1;
    counts.set(c.func, n);
    order.set(c.id, n);
  }
  const texts = new Map<number, string[]>();
  const linesOf = (file: number): string[] => {
    let l = texts.get(file);
    if (!l) { l = sourceLines(rec.files[file]?.text ?? ''); texts.set(file, l); }
    return l;
  };
  return ids.map((id) => {
    const c = byId.get(id)!;
    const f = fn(rec, c);
    const file = rec.files[f.file]!;
    const up = c.parent === null ? undefined : byId.get(c.parent);
    const upFunc = up ? fn(rec, up) : null;
    const nameOf = (g: RunFunc): string => (g.kind === 'm' || g.kind === 'M' ? rec.files[g.file]!.path.split('/').pop()! : g.kind === 'x' ? 'generated code' : g.kind === 'l' ? (g.name === '<genexpr>' ? 'a generator expression' : g.name === '<lambda>' ? 'a lambda' : 'an unnamed function') : calledName(g));
    const above: string[] = [];
    for (let p = up; p; p = p.parent === null ? undefined : byId.get(p.parent)) above.unshift(nameOf(fn(rec, p)));
    const caller = up && upFunc
      ? { name: nameOf(upFunc), file: rec.files[upFunc.file]!.path, line: c.line, code: c.line === null || upFunc.kind === 'x' ? null : (linesOf(upFunc.file)[c.line - 1] ?? '').trim() || null }
      : null;
    const closed = f.kind !== 'd' && c.how === 'raised' && c.raised?.type === 'GeneratorExit';
    const outcome: RunStop['outcome'] = {
      how: closed ? 'closed' : c.how, line: c.endLine,
      value: c.how === 'returned' ? c.value : c.raised && !closed ? c.raised.type + (c.raised.message ? `: ${c.raised.message}` : '') : null,
    };
    const n = Math.max(f.total ?? 0, counts.get(c.func)!);
    const atLeast = isShort(rec);
    const code = new Set([...f.codeLines, ...c.lines]);
    const title = calledName(f);
    const said: string[] = [];
    const doc = firstSentence(f.doc);
    const lead = words?.get(id) ?? doc;
    if (lead) said.push(lead);
    const lazy = f.kind !== 'd';
    const did = lazy ? 'started' : 'called';
    if (caller) said.push(c.via ? `${opening(outsideName(c.via))} ${did} it, below ${caller.name}.` : `${opening(caller.name)} ${did} it from line ${caller.line}.`);
    else said.push(c.via ? `${opening(outsideName(c.via))} ${did} it${c.via.module === '__main__' ? ` from line ${c.via.line}` : ''}.` : `The command ${did} it.`);
    const touch = c.touches[0];
    if (touch) said.push(touchSentence(touch, true));
    const some = `${c.lines.length} of its ${code.size} lines of code`;
    const ran = c.part && c.lines.length < code.size ? (c.lines.length ? `At least ${some} ran` : 'Which of its lines ran was not recorded')
      : c.lines.length === code.size ? (code.size === 1 ? 'Its one line of code ran' : code.size === 2 ? 'Both of its lines of code ran' : `All ${code.size} of its lines of code ran`) : `${some} ran`;
    said.push(outcome.how === 'returned' ? `${ran}, and it returned${outcome.value === null ? '' : outcome.value === 'None' ? ' nothing' : ` ${outcome.value}`}.`
      : outcome.how === 'raised' ? `${ran}, and it ended in ${c.raised ? c.raised.type : 'an exception'}.`
        : outcome.how === 'closed' ? `${ran}, and it was closed part-way.` : outcome.how === 'unknown' ? `${ran}. It ended at Python's recursion limit, where the recorder could not see how.`
            // Python 3.12 closes a generator that waits at a plain yield without a word to a tracer
            : lazy || (c.part && rec.complete) ? `${ran}, and no ending was recorded for it.` : `${ran}, and it had not finished when the recording ended.`);
    if (n > 1) said.push(`It ran ${atLeast ? 'at least ' : ''}${times(n)}${atLeast ? '' : ' in all'}; this is ${order.get(id) === 1 ? 'the first' : `number ${order.get(id)!.toLocaleString('en-US')}`}.`);
    return {
      call: id, title, id: `${file.path}::${f.qual}`, file: file.path,
      from: f.firstLine, def: f.defLine, to: f.endLine, parent: c.parent, lit: c.lines, codeLines: code.size, depth: c.depth, caller, via: c.via, lazy, path: above,
      values: c.values ?? [], outcome, times: n, atLeast, part: c.part, touches: c.touches, outs: c.outs.filter((o) => !o.standard), moreOuts: c.outs.length >= MAX_OUTS, thread: c.thread, doc, lead: words?.get(id) ?? '', text: said.join(' '),
    };
  });
}

export interface RunCounts {
  /** some of the run was not seen, so there were at least this many */
  atLeast: boolean;
  calls: number; functions: number; stops: number; left: number; importing: number;
  /** calls of lambdas and loose generator expressions: they have no name to stop at, so they are counted apart */
  unnamed: number;
  /** the calls of functions that are kept in full, when the recorder's limit left the rest only counted */
  kept: number;
}

/** What ran, and how much of it the tour leaves out. */
export function countRun(rec: Recording, plan: RunPlan): RunCounts {
  const all = rec.calls.filter((c) => isFunction(fn(rec, c).kind));
  const totalOf = (is: (k: RunFunc['kind']) => boolean): number => rec.over
    ? rec.funcs.reduce((n, f) => n + (f && is(f.kind) ? f.total ?? 0 : 0), 0) : rec.calls.filter((c) => is(fn(rec, c).kind)).length;
  const calls = totalOf(isFunction);
  return {
    atLeast: isShort(rec), calls,
    functions: rec.over ? rec.funcs.filter((f) => f && isFunction(f.kind) && f.total).length : new Set(all.map((c) => c.func)).size, stops: plan.calls.length,
    left: calls - plan.calls.length, unnamed: totalOf((k) => k === 'l'), kept: all.length, importing: all.filter((c) => c.importing).length,
  };
}
