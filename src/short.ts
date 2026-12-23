/**
 * T-114: a short clip for a phone, from a plan: `repo-tour short <plan.json> --out DIR`.
 *
 * The plan says what is spoken, which lines of which file are on screen, and which picture explains them. Out comes
 * one MP4, 1080 x 1920, voiced and captioned, made by the motion kit's `narrate` and `clip.mjs` as they are.
 *
 * The code on screen is never the plan's. Each line is read from git at the commit the plan pins, and the plan also
 * says what it expects those lines to be: a plan whose lines, version or license don't match that commit is refused
 * before anything is voiced or drawn. A number in a picture is `"@name"`, looked up in the plan's facts file (what
 * the measuring script beside the plan wrote), so a picture can't drift from what was measured.
 *
 * The page (assets/short/short.js) draws every frame from its time alone. It throws when words on screen break the
 * phone rules (too small, or under an app's own buttons), and a page error fails the recording.
 */
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { assetsDir } from './assets.js';
import { checkHeld, ClipRefusal, runRecorder, type RecordRun } from './clip.js';
import { embedJson } from './embed.js';
import { inert } from './inert.js';
import { LICENSE_NAMES, licenseNamed, licenseOf } from './licenses.js';

export const SHORT_FORMAT = 'repo-tour-short@1';
export const SHORT_SCENE = 'short';
export const SHORT_FPS = 30;
export const SHORT_WIDTH = 540;           // CSS px, recorded at 2x: 1080 x 1920
export const SHORT_MAX_S = 60;

export interface ShortRange { from: number; to: number; expect: string[] }
export interface ShortCode { file: string; ranges: ShortRange[] }
export interface ShortBeat { say: string; show?: string }
export interface ShortPlan {
  format: string;
  repo: { name: string; path: string; commit: string; tag?: string; /** the tag's own, and only with a tag */ version?: string; license: { /** left out, the clip says where the license is instead */ name?: string; file: string; expect: string } };
  code: ShortCode;
  voice?: { voice?: string; speed?: number; gap?: number; names?: Record<string, string[]> };
  facts?: string;
  beats: ShortBeat[];
  acts: { kind: string; beats: [number, number]; [key: string]: unknown }[];
}
export interface ShortLine { n: number; text: string }
/** One caption: from word `word` of beat `beat` (both from 0). */
export interface ShortCaption { beat: number; word: number; text: string }
export interface PreparedShort {
  /** where the repository is on this machine; never put in the page */
  repo: string;
  name: string; /** '' when the plan names no tag */ version: string; commit: string; /** '' when the plan names none */ license: string; licenseFile: string; file: string;
  /** the lines on screen, by range; between two ranges lines are left out, and the page shows a gap mark */
  code: ShortLine[][];
  acts: ShortPlan['acts'];
  captions: ShortCaption[];
  /** what `narrate` is handed */
  script: { voice: string; speed: number; gap: number; beats: string[]; names?: Record<string, string[]> };
}
export interface ShortTimings { duration: number; beats: { start: number; end: number; words: { w: string; start: number; end: number }[] }[] }

const refuse = (msg: string): never => { throw new ClipRefusal(msg); };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

function checkRanges(ranges: unknown[]): void {
  let last = 0;
  for (const r of ranges) {
    if (!isObj(r) || !Number.isInteger(r.from) || !Number.isInteger(r.to)) return refuse('each of "code.ranges" needs "from" and "to", whole line numbers');
    const from = r.from as number, to = r.to as number;
    if (from <= last || to < from) return refuse(`code.ranges ${from} to ${to}: ranges run forwards and don't overlap`);
    if (!Array.isArray(r.expect) || r.expect.length !== to - from + 1 || !r.expect.every((l) => typeof l === 'string')) {
      return refuse(`code.ranges ${from} to ${to}: "expect" must hold those ${to - from + 1} lines`);
    }
    last = to;
  }
}

/**
 * A picture of a recorded run (T-115): each stop brings its own code, and what ran is never the plan's word. The calls
 * and the commit they were recorded at must be `"@name"`, from the facts. So must the one recorded stop that each stop
 * names: its lines, path and caller all come from there, so they can't be mixed. `first` is the one the first card shows.
 * `funcs` is every function in the recording with its lines of code; a recorded stop's `func` says which is its own.
 */
function checkRan(act: Record<string, unknown>): void {
  const measured = (o: Record<string, unknown>, k: string, what: string): void => {
    if (typeof o[k] !== 'string' || !(o[k] as string).startsWith('@')) refuse(`${what}: "${k}" must come from the recording, as "@name" in the facts`);
  };
  for (const k of ['commit', 'command', 'calls', 'way', 'network', 'first', 'funcs']) measured(act, k, 'act "ran"');
  if (!Array.isArray(act.stops) || !act.stops.length) return refuse('act "ran" needs its "stops"');
  for (const s of act.stops as unknown[]) {
    if (!isObj(s) || !Number.isInteger(s.beat)) return refuse('each stop of act "ran" needs the "beat" it comes in');
    const code = s.code;
    if (!isObj(code) || !isText(code.file) || !Array.isArray(code.ranges) || !code.ranges.length) return refuse('each stop of act "ran" needs "code" with a "file" and its "ranges"');
    checkRanges(code.ranges);
    measured(s, 'stop', 'a stop of act "ran"');
    for (const k of ['ran', 'path', 'from', 'file']) if (k in s) refuse(`a stop of act "ran": "${k}" comes from the recorded stop it names; leave it out`);
  }
}

/** The plan's shape, checked field by field, so a slip is one line that names the field. */
export function parsePlan(text: string): ShortPlan {
  let p: unknown;
  try { p = JSON.parse(text); } catch (e) { return refuse(`the plan is not JSON: ${inert((e as Error).message)}`); }
  if (!isObj(p) || p.format !== SHORT_FORMAT) return refuse(`the plan's "format" must be "${SHORT_FORMAT}"`);
  const { repo, code, beats, acts } = p;
  if (!isObj(repo)) return refuse('the plan has no "repo"');
  for (const k of ['name', 'path', 'commit']) if (!isText(repo[k])) refuse(`the plan has no "repo.${k}"`);
  if (!/^[0-9a-f]{40}$/.test(repo.commit as string)) refuse('"repo.commit" must be a full commit id (40 characters), so the lines can never move');
  if (repo.tag !== undefined && !isText(repo.tag)) refuse('"repo.tag" must be a tag\'s name');
  if (repo.version !== undefined && !isText(repo.version)) refuse('"repo.version" must be the version the tag names');
  const license = repo.license;
  if (!isObj(license) || !['file', 'expect'].every((k) => isText(license[k]))) refuse('"repo.license" needs "file" and "expect" (words the license file holds), and "name" to show it by name');
  else if (license.name !== undefined && !isText(license.name)) refuse('"repo.license.name" must be the license\'s name');
  if (!isObj(code) || !isText(code.file) || !Array.isArray(code.ranges) || !code.ranges.length) return refuse('the plan has no "code" with a "file" and its "ranges"');
  checkRanges(code.ranges);
  if (!Array.isArray(beats) || !beats.length || !beats.every((b) => isObj(b) && isText(b.say) && (b.show === undefined || typeof b.show === 'string'))) {
    return refuse('the plan needs "beats", each with "say" (and "show", when the caption reads differently)');
  }
  if (!Array.isArray(acts) || !acts.length) return refuse('the plan needs "acts": the pictures, in order');
  let next = 1;
  for (const a of acts as unknown[]) {
    if (!isObj(a) || !isText(a.kind) || !Array.isArray(a.beats) || a.beats.length !== 2) return refuse('each act needs a "kind" and its "beats": [first, last]');
    const [first, end] = a.beats as [number, number];
    if (first !== next || !Number.isInteger(end) || end < first) return refuse(`act "${inert(a.kind)}": its beats must start at ${next}, where the act before it ends`);
    next = end + 1;
    if (a.kind === 'ran') checkRan(a);
  }
  if (next !== beats.length + 1) return refuse(`the acts cover beats 1 to ${next - 1}, and the plan has ${beats.length}`);
  if ((acts.at(-1) as { kind: string }).kind !== 'end') return refuse('the last act must be "end", the card that says the voice is synthetic');
  return p as unknown as ShortPlan;
}

/**
 * One git read, or null. A local replace ref would answer with another object than the one asked for, so they are off.
 * So is fetching what the repository lacks, which runs a command its own config names: GIT_NO_LAZY_FETCH, and no
 * transport allowed, for a git too old to know that name.
 */
function git(repo: string, args: string[]): string | null {
  try {
    return execFileSync('git', ['--no-replace-objects', '-C', repo, ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28, env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
    });
  } catch { return null; }
}

/**
 * The versions a tag names: itself, and what is left after a `v` or a prefix the tag carries (`name@1.2.3`,
 * `release-1.2.3`), with or without a `v`. Only a whole number counts: `v1.0.0-2` is not version 2.
 */
export function versionsOf(tag: string): string[] {
  const at = tag.lastIndexOf('@'), name = tag.slice(0, Math.max(0, at));
  if (/(?:^|[^a-z0-9])v?\d/i.test(name)) return [tag];        // a number before the @ may be the version itself
  const bare = /^(?:\D*[^\da-z])?v?(\d.*)$/i.exec(tag.slice(at + 1))?.[1];
  return bare ? [...new Set([tag, bare, `v${bare}`])] : [tag];
}

/** Characters that change the order text is read in on screen, and leave its bytes alone. */
const TURNS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/**
 * The plan's lines, read from git at its commit, never from the plan or the working tree. Refused when the commit or
 * file isn't there, when the tag names another commit or another version, when the license file is not the license
 * named and nothing else (without a name, the clip says which file the license is in), or when any line differs from what the plan expects. Two ranges with nothing between them come back as one.
 */
export function readCode(plan: ShortPlan, repoDir: string, code: ShortCode = plan.code): ShortLine[][] {
  const { commit, tag, version, license } = plan.repo, at = commit.slice(0, 7);
  const kind = git(repoDir, ['cat-file', '-t', commit])?.trim();
  if (kind !== 'commit') refuse(kind ? `${at} is a ${inert(kind)}, not a commit; pin the commit itself` : `${inert(repoDir)} has no commit ${at}`);
  if (tag === undefined) {
    if (version !== undefined) refuse(`version ${inert(version)} can't be shown: the plan names no tag for it; name the tag, or leave "repo.version" out to show only the commit`);
  } else {
    if (git(repoDir, ['check-ref-format', `refs/tags/${tag}`]) === null) refuse(`${inert(tag)} is not a tag's name`);
    const is = git(repoDir, ['rev-parse', '--verify', '--quiet', '--end-of-options', `refs/tags/${tag}^{commit}`])?.trim();
    if (is !== commit) refuse(`tag ${inert(tag)} is ${is ? `commit ${is.slice(0, 7)}` : `not in ${inert(repoDir)}`}, and the plan pins ${at}`);
    if (version !== undefined && !versionsOf(tag).includes(version)) refuse(`version ${inert(version)} is not what tag ${inert(tag)} says; it may be shown as ${versionsOf(tag).map(inert).join(', ')}`);
  }
  const show = (file: string): string => {
    // a clone made with --filter may lack the file, or even the folder: it is there all the same, and git can get it
    const quoted = (t: string): string => `'${t.replaceAll("'", `'\\''`)}'`;
    const absent = (): never => refuse(`${inert(file)} at commit ${at} isn't downloaded in ${inert(repoDir)}, and this command never fetches; to get it, run\n  git -C ${inert(quoted(repoDir))} cat-file -e ${inert(quoted(`${commit}:${file}`))}`);
    const listed = git(repoDir, ['ls-tree', '-z', '--full-tree', commit, '--', file]);
    if (listed === null) return absent();
    // a link's own text is only where it points, so the entry has to be a file, under the name that is shown
    const [, mode, type, id, name] = /^(\d+) (\w+) (\w+)\t([^\0]*)\0$/.exec(listed) ?? [];
    if (mode === '120000') refuse(`${inert(file)} is a link at commit ${at}; name the file it leads to`);
    if (type !== 'blob' || name !== file) refuse(`${inert(file)} is not a file at commit ${at}`);
    return git(repoDir, ['cat-file', 'blob', id!]) ?? absent();
  };
  const where = inert(license.file), neutral = `leave "repo.license.name" out, and the clip says "license: see ${where}"`;
  const text = show(license.file);
  if (license.name !== undefined) {
    const named = licenseNamed(license.name), is = licenseOf(text);
    if (named === null) refuse(`the license "${inert(license.name)}" is not one that can be checked; these can: ${LICENSE_NAMES.join(', ')}. Or ${neutral}`);
    if (is !== named) refuse(`${where} at ${at} is ${is ? `the ${is} license` : `not the ${named} license word for word and nothing else`}, so the license can't be shown as ${inert(license.name)}; ${neutral}`);
  } else if (!/licen[sc]e|copying/i.test(path.posix.basename(license.file))) refuse(`${where} is not named as a license file, so the clip can't say the license is there`);
  if (!text.includes(license.expect)) refuse(`${where} at ${at} doesn't say "${inert(license.expect)}", which the plan expects of its license`);
  const lines = show(code.file).split(/\r?\n/), out: ShortLine[][] = [];
  for (const shown of [plan.repo.name, tag ?? '', code.file, license.file]) if (TURNS.test(shown)) refuse(`${inert(shown)} holds a character that changes the order it reads in on screen`);
  for (const r of code.ranges) {
    const read = r.expect.map((want, i) => {
      const n = r.from + i, is = lines[n - 1];
      if (is !== want) {
        refuse(`${inert(code.file)} line ${n} at ${at} is not what the plan expects\n  the plan: ${inert(want)}\n  the file: ${is === undefined ? '(no such line)' : inert(is)}`);
      }
      if (TURNS.test(is!)) refuse(`${inert(code.file)} line ${n} at ${at} holds a character that changes the order it reads in, so the screen would not show it as it is`);
      return { n, text: is! };
    });
    if (out.at(-1)?.at(-1)?.n === r.from - 1) out.at(-1)!.push(...read); else out.push(read);
  }
  return out;
}

/** Every `"@a.b"` in a picture's settings, looked up in the measured facts. */
export function fillFacts(value: unknown, facts: unknown): unknown {
  if (typeof value === 'string' && value.startsWith('@')) {
    let v: unknown = facts;
    for (const k of value.slice(1).split('.')) v = (isObj(v) || Array.isArray(v)) && Object.hasOwn(v, k) ? (v as Record<string, unknown>)[k] : undefined;
    return v === undefined ? refuse(`the plan's facts have no "${inert(value.slice(1))}"`) : v;
  }
  if (Array.isArray(value)) return value.map((v) => fillFacts(v, facts));
  if (isObj(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillFacts(v, facts)]));
  return value;
}

const wordsOf = (s: string): string[] => s.split(/\s+/).filter(Boolean);

/**
 * A beat's captions. `|` splits a beat where its caption changes, in `say` and in `show` alike, so each caption
 * starts with the word it starts with in the voice. An empty `show` has no caption (the end card says it itself).
 */
export function captionsOf(beats: ShortBeat[]): ShortCaption[] {
  return beats.flatMap((b, beat) => {
    if (b.show === '') return [{ beat, word: 0, text: '' }];
    const said = b.say.split('|'), shown = (b.show ?? b.say).split('|');
    if (said.length !== shown.length) refuse(`beat ${beat + 1}: "say" has ${said.length} parts and "show" has ${shown.length}`);
    let word = 0;
    return said.map((part, i) => {
      const c = { beat, word, text: shown[i]!.trim() };
      word += wordsOf(part).length;
      return c;
    });
  });
}

interface RecordedStop { file: string; lit: number[]; path: string[]; from: unknown; func: number }
interface RecordedFunc { name: string; file: string; lines: number[] }
/** The one recorded stop a plan names, held to the code shown for it: the same file, lines of that call, and no other function's. */
function recordedStop(is: unknown, name: unknown, file: string, code: ShortLine[][], funcs: unknown): RecordedStop {
  const called = inert(String(name));
  if (!isObj(is) || !isText(is.file)) return refuse(`the facts' "${called}" is not a recorded stop with its "file"`);
  if (is.file !== file) refuse(`"${called}" was recorded in ${inert(is.file)}, and the plan shows ${inert(file)} for it`);
  if (!Array.isArray(is.lit) || !is.lit.every(Number.isInteger)) refuse(`${inert(file)}: the facts must list the lines that ran, as whole numbers in "lit"`);
  const stop = is as unknown as RecordedStop;
  if (!code.flat().some((l) => stop.lit.includes(l.n))) refuse(`"${called}" ran none of the lines the plan shows for it in ${inert(file)}`);
  // another function's line would be dim here, under "didn't run", and this call can't tell whether it ran
  if (!Array.isArray(funcs) || !funcs.every((f) => isObj(f) && isText(f.name) && isText(f.file) && Array.isArray(f.lines))) return refuse('the facts\' "funcs" must list each recorded function\'s "name", "file" and "lines"');
  const all = funcs as RecordedFunc[], own = all[stop.func];
  if (own?.file !== file) return refuse(`"${called}" must say which of the facts' "funcs" is its own, as "func"`);
  for (const { n } of code.flat()) {
    const other = own.lines.includes(n) || stop.lit.includes(n) ? undefined : all.find((f) => f.file === file && f.lines.includes(n));
    if (other) refuse(`"${called}" is shown with ${inert(file)} line ${n}, which is code of ${inert(other.name)}, not of ${inert(own.name)}; leave it out, or give ${inert(other.name)} a stop of its own`);
  }
  return stop;
}

/** A plan file, checked against its repository: everything the voice and the page need. */
export function prepareShort(planFile: string): PreparedShort {
  let text: string;
  try { text = fs.readFileSync(planFile, 'utf8'); } catch { return refuse(`cannot read the plan ${inert(planFile)}`); }
  const plan = parsePlan(text);
  const beside = path.dirname(path.resolve(planFile));
  const dir = path.resolve(beside, plan.repo.path), code = readCode(plan, dir);
  let facts: unknown = {};
  if (plan.facts !== undefined) {
    try { facts = JSON.parse(fs.readFileSync(path.resolve(beside, plan.facts), 'utf8')); } catch { refuse(`cannot read the plan's facts, ${inert(String(plan.facts))}`); }
  }
  const acts = fillFacts(plan.acts, facts) as ShortPlan['acts'];
  for (const [i, act] of acts.entries()) {
    if (act.kind !== 'ran') continue;
    const named = plan.acts[i]!;                                      // as the plan wrote it, for the names it used
    if (act.commit !== plan.repo.commit) refuse(`the run was recorded at ${inert(String(act.commit)).slice(0, 7)}, and the plan pins ${plan.repo.commit.slice(0, 7)}`);
    const net = act.network;
    if (net !== null && !(isObj(net) && isText(net.file) && Number.isInteger(net.line))) refuse('the facts\' network needs the "file" and the "line" that made the connection, or is null');
    // the first card says "this makes N calls", so its lines ran, in the call the count starts from
    const first = recordedStop(act.first, named.first, plan.code.file, code, act.funcs), idle = code.flat().find((l) => l.text.trim() && !first.lit.includes(l.n));
    if (idle) refuse(`the first card shows ${inert(plan.code.file)} line ${idle.n}, which didn't run in "${inert(String(named.first))}"`);
    const start = (act.calls as { name?: unknown }[] | null)?.[0]?.name;
    if (first.path?.at(-1) !== start) refuse(`the calls are counted from ${inert(String(start))}, and the first card shows "${inert(String(named.first))}"`);
    delete act.first;
    for (const [k, s] of (act.stops as Record<string, unknown>[]).entries()) {
      const { file } = s.code as ShortCode, lines = readCode(plan, dir, s.code as ShortCode);
      const is = recordedStop(s.stop, (named.stops as Record<string, unknown>[])[k]!.stop, file, lines, act.funcs);
      delete s.stop;
      Object.assign(s, { file, code: lines, ran: is.lit, path: is.path, from: is.from });
    }
    delete act.funcs;                                                // for the checks only: the page doesn't draw it
  }
  const v = plan.voice ?? {};
  return {
    repo: git(dir, ['rev-parse', '--show-toplevel'])?.replace(/\n$/, '') || dir,
    name: plan.repo.name, version: plan.repo.version ?? plan.repo.tag ?? '', commit: plan.repo.commit, license: plan.repo.license.name ?? '', licenseFile: plan.repo.license.file, file: plan.code.file, code,
    acts,
    captions: captionsOf(plan.beats),
    script: {
      voice: v.voice ?? 'am_michael', speed: v.speed ?? 1, gap: v.gap ?? 0.45,
      beats: plan.beats.map((b) => wordsOf(b.say.replaceAll('|', ' ')).join(' ')), ...(v.names ? { names: v.names } : {}),
    },
  };
}

const FONTS = [
  ['Inter Display', 700, 'InterDisplay-Bold.woff2'], ['Inter', 600, 'Inter-SemiBold.woff2'],
  ['JetBrains Mono', 400, 'JetBrainsMono-Regular.woff2'], ['JetBrains Mono', 700, 'JetBrainsMono-Bold.woff2'],
] as const;

/** The page clip.mjs records: one file, with its fonts, its script, the plan's checked data and the voice's times. */
export function shortPage(short: PreparedShort, timings: ShortTimings): string {
  const dir = path.join(assetsDir(), 'short');
  const faces = FONTS.map(([family, weight, file]) => `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/woff2;base64,${
    fs.readFileSync(path.join(dir, 'fonts', file)).toString('base64')}) format("woff2")}`).join('\n');
  const { script: _script, repo: _repo, ...data } = short;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>repo-tour short</title>
<style>
${faces}
${fs.readFileSync(path.join(dir, 'short.css'), 'utf8')}</style></head>
<body><figure id="${SHORT_SCENE}"><canvas></canvas><figcaption class="mk-cap"></figcaption><div class="mk-bar"></div></figure>
<script>window.__short = ${embedJson({ ...data, timings: { duration: timings.duration, beats: timings.beats.map(({ start, end, words }) => ({ start, end, words })) } })};</script>
<script>${fs.readFileSync(path.join(dir, 'short.js'), 'utf8').replace(/<\/script/gi, '<\\/script')}</script>
</body></html>
`;
}

/** The file that says a folder is `short`'s own, written before anything else, and all that `short` writes there. */
const MARK = '.repo-tour-short';
const SHORT_OWN = new Set([MARK, 'script.json', 'short.html', 'voice', 'clip.mp4', 'clip.json', 'clip-sheet.png', 'clip-frames']);

/**
 * The folder, made ready to write in: new, empty, or one an earlier `short` made (it holds the mark). Its names are
 * common ones, so in any other folder a script.json may be somebody's, and nothing there is touched.
 */
export function claimOut(out: string): void {
  checkHeld(out, SHORT_OWN, (held) => (held.includes(MARK) ? [] : held));
  checkHeld(path.join(out, 'voice'), null, () => []);
  try {
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, MARK), 'The clip files in this folder are made by repo-tour short, which writes over them.\n');
  } catch (e) { refuse(`--out ${inert(out)} cannot be written (${inert(String((e as NodeJS.ErrnoException).code ?? (e as Error).message))})`); }
}

export interface VoicedShort { dir: string; timings: ShortTimings; reused: boolean }

/** The voice, by the kit's narrate, in `<out>/voice/`. The same script is not voiced twice. */
export async function voiceShort(short: PreparedShort, out: string, narrate: string): Promise<VoicedShort> {
  const dir = path.join(out, 'voice'), scriptFile = path.join(out, 'script.json'), text = JSON.stringify(short.script, null, 1) + '\n';
  const read = (): ShortTimings => JSON.parse(fs.readFileSync(path.join(dir, 'timings.json'), 'utf8')) as ShortTimings;
  const madeFrom = path.join(dir, 'made-from.json');
  if (fs.existsSync(madeFrom) && fs.readFileSync(madeFrom, 'utf8') === text) return { dir, timings: read(), reused: true };
  if (!fs.existsSync(narrate)) refuse(`no voice: ${inert(narrate)} is not there; install the motion kit, or name its narrate in REPO_TOUR_NARRATE`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(scriptFile, text);
  const ran = await new Promise<{ code: number | string | null; said: string }>((resolve) => {
    execFile(narrate, [scriptFile, dir], { maxBuffer: 1 << 26 }, (err, stdout, stderr) => resolve({ code: err ? err.code ?? null : 0, said: `${stdout}\n${stderr}` }));
  });
  if (ran.code !== 0) {
    const why = ran.said.split('\n').filter((l) => l.startsWith('narrate:')).map(inert);
    refuse(`the voice was not made${why.length ? `:\n  ${why.join('\n  ')}` : ` (narrate: exit ${ran.code})`}`);
  }
  fs.writeFileSync(madeFrom, text);
  return { dir, timings: read(), reused: false };
}

/** The page and its voice through clip.mjs: `<out>/clip.mp4`, its contact sheet and its check. */
export function recordShort(page: string, out: string, voice: string, recorder: string): Promise<RecordRun> {
  return runRecorder(recorder, [page, out, '--scene', SHORT_SCENE, '--fps', String(SHORT_FPS), '--width', String(SHORT_WIDTH), '--narration', voice], out);
}

/** The longest the picture may stand still before the end card. A phone's thumb moves on at about this. */
export const SHORT_STILL_S = 1.5;
export interface Still { from: number; to: number }

/**
 * Where the finished clip's picture stands still for longer than `most` seconds before `until`: ffmpeg's freezedetect,
 * on the picture alone (CSS y 122 to 622), since the progress bar above it and the captions below it always move.
 */
export async function stillStretches(clip: string, until: number, most = SHORT_STILL_S, ffmpeg = 'ffmpeg'): Promise<Still[]> {
  const ran = await new Promise<{ err: Error | null; said: string }>((resolve) => {
    execFile(ffmpeg, ['-hide_banner', '-nostdin', '-t', String(until), '-i', clip, '-an', '-vf', `crop=1080:1000:0:244,freezedetect=n=-60dB:d=${most}`, '-f', 'null', '-'],
      { maxBuffer: 1 << 26 }, (err, stdout, stderr) => resolve({ err, said: `${stdout}\n${stderr}` }));
  });
  if (ran.err) refuse(`the finished clip could not be checked for still stretches: ${inert(ran.said.trim().split('\n').at(-1) || ran.err.message)}`);
  const at = (what: string): number[] => [...ran.said.matchAll(new RegExp(`freeze_${what}: ([\\d.]+)`, 'g'))].map((m) => Number(m[1]));
  const ends = at('end');
  return at('start').map((from, i) => ({ from, to: ends[i] ?? until }));   // one that runs to the end has no end line
}
