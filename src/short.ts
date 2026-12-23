/**
 * T-114: a short clip for a phone, from a plan: `repo-tour short <plan.json> --out DIR`.
 *
 * The plan says what is spoken, which lines of which file are on screen, and which picture explains them. Out comes
 * one MP4, 1080 x 1920, voiced and captioned, made by the motion kit's `narrate` and `clip.mjs` as they are.
 *
 * The code on screen is never the plan's. Each line is read from git at the commit the plan pins, and the plan also
 * says what it expects those lines to be: a plan whose words, tag or license don't match that commit is refused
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
import { ClipRefusal, runRecorder, type RecordRun } from './clip.js';
import { embedJson } from './embed.js';
import { inert } from './inert.js';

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
  repo: { name: string; path: string; commit: string; tag?: string; version: string; license: { name: string; file: string; expect: string } };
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
  name: string; version: string; commit: string; license: string; file: string;
  /** the lines on screen, by range; between two ranges the page shows a gap mark */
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
 * A picture of a recorded run (T-115): each stop brings its own code, and what ran is never the plan's word. The lines
 * that ran, the calls and the commit they were recorded at must be `"@name"`, from the facts.
 */
function checkRan(act: Record<string, unknown>): void {
  const measured = (o: Record<string, unknown>, k: string, what: string): void => {
    if (typeof o[k] !== 'string' || !(o[k] as string).startsWith('@')) refuse(`${what}: "${k}" must come from the recording, as "@name" in the facts`);
  };
  for (const k of ['commit', 'command', 'calls', 'way', 'network']) measured(act, k, 'act "ran"');
  if (!Array.isArray(act.stops) || !act.stops.length) return refuse('act "ran" needs its "stops"');
  for (const s of act.stops as unknown[]) {
    if (!isObj(s) || !Number.isInteger(s.beat)) return refuse('each stop of act "ran" needs the "beat" it comes in');
    const code = s.code;
    if (!isObj(code) || !isText(code.file) || !Array.isArray(code.ranges) || !code.ranges.length) return refuse('each stop of act "ran" needs "code" with a "file" and its "ranges"');
    checkRanges(code.ranges);
    for (const k of ['ran', 'path', 'from']) measured(s, k, 'a stop of act "ran"');
  }
}

/** The plan's shape, checked field by field, so a slip is one line that names the field. */
export function parsePlan(text: string): ShortPlan {
  let p: unknown;
  try { p = JSON.parse(text); } catch (e) { return refuse(`the plan is not JSON: ${inert((e as Error).message)}`); }
  if (!isObj(p) || p.format !== SHORT_FORMAT) return refuse(`the plan's "format" must be "${SHORT_FORMAT}"`);
  const { repo, code, beats, acts } = p;
  if (!isObj(repo)) return refuse('the plan has no "repo"');
  for (const k of ['name', 'path', 'commit', 'version']) if (!isText(repo[k])) refuse(`the plan has no "repo.${k}"`);
  if (!/^[0-9a-f]{40}$/.test(repo.commit as string)) refuse('"repo.commit" must be a full commit id (40 characters), so the lines can never move');
  if (repo.tag !== undefined && !isText(repo.tag)) refuse('"repo.tag" must be a tag\'s name');
  if (!isObj(repo.license) || !['name', 'file', 'expect'].every((k) => isText((repo.license as Record<string, unknown>)[k]))) {
    refuse('"repo.license" needs "name", "file" and "expect" (words the license file holds)');
  }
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
  return p as unknown as ShortPlan;
}

function git(repo: string, args: string[]): string | null {
  try {
    return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 });
  } catch { return null; }
}

/**
 * The plan's lines, read from git at its commit, never from the plan or the working tree. Refused when the commit or
 * file isn't there, when the tag names another commit, when the license file lacks the words expected of it, or when
 * any line differs from what the plan expects.
 */
export function readCode(plan: ShortPlan, repoDir: string, code: ShortCode = plan.code): ShortLine[][] {
  const { commit, tag, license } = plan.repo, at = commit.slice(0, 7);
  if (git(repoDir, ['cat-file', '-e', `${commit}^{commit}`]) === null) refuse(`${inert(repoDir)} has no commit ${at}`);
  if (tag !== undefined) {
    const is = git(repoDir, ['rev-parse', '--verify', '--quiet', '--end-of-options', `refs/tags/${tag}^{commit}`])?.trim();
    if (is !== commit) refuse(`tag ${inert(tag)} is ${is ? `commit ${is.slice(0, 7)}` : `not in ${inert(repoDir)}`}, and the plan pins ${at}`);
  }
  const show = (file: string): string => git(repoDir, ['cat-file', 'blob', `${commit}:${file}`]) ?? refuse(`${inert(file)} is not a file at commit ${at}`);
  if (!show(license.file).includes(license.expect)) refuse(`${inert(license.file)} at ${at} doesn't say "${inert(license.expect)}", so the license can't be shown as ${inert(license.name)}`);
  const lines = show(code.file).split(/\r?\n/);
  return code.ranges.map((r) => r.expect.map((want, i) => {
    const n = r.from + i, is = lines[n - 1];
    if (is !== want) {
      refuse(`${inert(code.file)} line ${n} at ${at} is not what the plan expects\n  the plan: ${inert(want)}\n  the file: ${is === undefined ? '(no such line)' : inert(is)}`);
    }
    return { n, text: is! };
  }));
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

/** A plan file, checked against its repository: everything the voice and the page need. */
export function prepareShort(planFile: string): PreparedShort {
  let text: string;
  try { text = fs.readFileSync(planFile, 'utf8'); } catch { return refuse(`cannot read the plan ${inert(planFile)}`); }
  const plan = parsePlan(text);
  const beside = path.dirname(path.resolve(planFile));
  const code = readCode(plan, path.resolve(beside, plan.repo.path));
  let facts: unknown = {};
  if (plan.facts !== undefined) {
    try { facts = JSON.parse(fs.readFileSync(path.resolve(beside, plan.facts), 'utf8')); } catch { refuse(`cannot read the plan's facts, ${inert(String(plan.facts))}`); }
  }
  const acts = fillFacts(plan.acts, facts) as ShortPlan['acts'];
  for (const act of acts) {
    if (act.kind !== 'ran') continue;
    if (act.commit !== plan.repo.commit) refuse(`the run was recorded at ${inert(String(act.commit)).slice(0, 7)}, and the plan pins ${plan.repo.commit.slice(0, 7)}`);
    for (const s of act.stops as Record<string, unknown>[]) {
      const { file } = s.code as ShortCode, lines = readCode(plan, path.resolve(beside, plan.repo.path), s.code as ShortCode);
      if (!Array.isArray(s.ran) || !s.ran.every(Number.isInteger)) refuse(`${inert(file)}: the facts must list the lines that ran, as whole numbers`);
      s.file = file; s.code = lines;
    }
  }
  const v = plan.voice ?? {};
  return {
    name: plan.repo.name, version: plan.repo.version, commit: plan.repo.commit, license: plan.repo.license.name, file: plan.code.file, code,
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
  const { script: _, ...data } = short;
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
