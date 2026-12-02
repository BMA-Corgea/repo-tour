/**
 * T-72: each stop of a tour read aloud in the voice lab's Michael voice.
 *
 * repo-tour has no voice step of its own. It hands each stop's caption beats to the motion kit's `narrate`
 * (app-template, skills/motion-kit/reference/narrate): Kokoro reads them, Whisper writes back what it heard, and
 * a beat that never matches in five takes fails the whole stop (exit 1). What comes back is kept only when every
 * beat matched: `timings.json` (when each beat starts), `narration.mp3` (what the page plays) and `narration.wav`
 * (the master a clip is cut from).
 *
 * Three rules this module keeps:
 *   - Each stop is cached by a hash of what is said, the voice, the MP3 rate and the kit, so an unchanged tour
 *     voices nothing new. The stops not in the cache go to narrate in one call (the kit's --batch, app-template
 *     21c9279), so its models load once; a stop whose beat never matches is named by its script, and the others
 *     keep their voice.
 *   - Repository text reaches narrate only as JSON in a script file, and narrate is run with execFile: no shell
 *     ever sees a stop's words.
 *   - A machine without the voice lab (narrate exits 2, or is not there at all) still gets its tour, with no voice
 *     and one plain line.
 *
 * What is said is not quite what the caption shows. Code names fail the kit's word check (the T-72 spike:
 * "builder.py" came back "BuilderPie", "src/repoview.ts" came back "SRC slash RepoView, TS"), so speakable() turns
 * a file into its stem and an identifier into its words. The caption keeps the original text.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { inert } from './inert.js';
import { ensureSafeDir, writeFileSafely, CacheWriteRefused } from './safefile.js';

export const VOICE = 'am_michael';
export const SPEED = 1.0;
/**
 * The MP3 rate the page plays (narrate's --kbps; its default is 96). Speech at 48 kbps is 6 KB a second, 8 KB a
 * second once inlined as base64, so the 12 MB budget holds about 26 minutes of voice: a 30-stop tour (10 to 11
 * minutes) fits whole, and only a much longer tour spills into the folder beside the page.
 */
export const KBPS = 48;
/** inlined voice (base64) per page; past it, stops' MP3s go in a folder beside the page */
export const INLINE_BUDGET = 12 * 1024 * 1024;
const BUDGET_LABEL = '12 MB';

export interface VoiceScript { voice: string; speed: number; beats: string[] }

export interface StopVoice {
  /** the cache key: a hash of what is said, the voice, the speed and the kit */
  key: string;
  dir: string;
  mp3: string;
  wav: string;
  /** seconds, the whole track: the kit's lead, the beats and their gaps, and its tail */
  duration: number;
  /** each beat's start in the track, seconds */
  starts: number[];
  mp3Bytes: number;
}

export interface VoiceResult {
  /** per stop, in tour order; null for a stop with no voice */
  stops: (StopVoice | null)[];
  made: number;
  fromCache: number;
  /** 1-based stops the kit's word check rejected */
  rejected: number[];
  /** 1-based stops with nothing to say */
  silent: number[];
  /** narrate could not run: its first line of explanation */
  cannot: string | null;
  /** narrate is not on this machine at all */
  missing: boolean;
  /** the voice cache folder could not be made: where, and why */
  cacheError?: string;
}

// ------------------------------------------------------------------ what is said

/** Capitalised names that are one word aloud: left whole, never split at their humps. */
const WHOLE = new Set([
  'javascript', 'typescript', 'github', 'gitlab', 'postgresql', 'mysql', 'sqlite', 'youtube', 'linkedin', 'openai',
  'iphone', 'macos', 'ios', 'powershell', 'websocket', 'webassembly', 'graphql', 'nodejs', 'devops', 'pypi',
]);

/** An identifier or a file stem as words: humps, underscores, dots and hyphens become spaces. */
function splitWords(id: string): string {
  const constant = id.includes('_') && id === id.toUpperCase();
  return id
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_.\-]+/)
    .filter(Boolean)
    // a short all-caps run is an acronym (HTML, SQL) and stays as it is; a constant's parts are words
    .map((p) => (!constant && /^[A-Z]{2,5}$/.test(p) ? p : p.toLowerCase()))
    .join(' ');
}

/** A file name aloud: its stem in words (`picks_host.py` is "picks host", `__init__.py` is "init"). */
function fileWords(name: string): string {
  let stem = name.replace(/^\.+/, '');
  const ext = /\.[A-Za-z][A-Za-z0-9]{0,6}$/.exec(stem);
  if (ext && ext.index > 0) stem = stem.slice(0, ext.index);
  return splitWords(stem);
}

/** One whitespace-free piece of text, with no wrapping marks, aloud. '' when there is nothing to say. */
function speakToken(core: string): string {
  if (!/[A-Za-z0-9]/.test(core)) return '';
  if (/^[$€£]?\d[\d,.]*%?$/.test(core)) return core;                 // numbers: the kit spells them
  if (/^[A-Z][a-z]+\.js$/.test(core)) return core;                   // Node.js, Vue.js
  if (core.includes('/')) {
    const segs = core.split('/').filter(Boolean);
    if (!segs.length) return '';
    const isPath = core.includes('.') || segs.length >= 3 || core.endsWith('/') || core.startsWith('/') || core.startsWith('@');
    if (isPath) return fileWords(segs[segs.length - 1]!);
    return segs.map(speakToken).filter(Boolean).join(' ');           // read/write
  }
  if (/^\.[A-Za-z]/.test(core) || /^[A-Za-z_][\w-]*(\.[\w-]+)*\.[A-Za-z][A-Za-z0-9]{0,6}$/.test(core)) return fileWords(core);
  const camel = /^[a-z]+[A-Z]/.test(core) || (/^[A-Z][a-z0-9]*[A-Z]/.test(core) && !WHOLE.has(core.toLowerCase()));
  if (core.includes('_') || camel) return splitWords(core);
  return core;
}

/**
 * Caption text as words Kokoro says and Whisper writes back the same way. Files say their stem, paths their last
 * part, identifiers their words; "e.g." and "i.e." are said in full; brackets, backticks, quotes and other marks
 * the voice cannot say are dropped. Sentence punctuation stays (it shapes the reading).
 */
export function speakable(text: string): string {
  const s = text
    .replace(/[’‘]/g, "'")
    .replace(/\bhttps?:\/\/\S*?(?=[.,;:!?)\]]*(?:\s|$))/gi, 'a link')
    .replace(/\be\.g\.(?=[\s,;:)]|$)/gi, 'for example')
    .replace(/\bi\.e\.(?=[\s,;:)]|$)/gi, 'that is')
    .replace(/\s*[—–]\s*/g, ' , ')
    .replace(/…/g, '.')
    .replace(/\s*(?:->|=>|→)\s*/g, ' to ')
    .replace(/&/g, ' and ');
  const words = s.split(/\s+/).filter(Boolean).map((tok) => {
    const run = /[.,;:!?)\]}"'`”>]+$/.exec(tok);
    const trail = run ? (run[0].match(/[.,;:!?]/)?.[0] ?? '') : '';
    let core = run ? tok.slice(0, run.index) : tok;
    core = core.replace(/^[(\[{<"'`“*#]+/, '');
    const said = core
      .replace(/[`"“”()\[\]{}<>*#|~^=\\]/g, ' ')
      .split(/\s+/)
      .map(speakToken)
      .filter(Boolean)
      .join(' ');
    return said + trail;
  });
  return words
    .join(' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/([.,;:!?])[.,;:!?]+/g, '$1')
    .replace(/^[\s.,;:!?]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A stop's script for narrate: one kit beat per caption beat. Null when any beat has nothing to say. */
export function voiceScript(beats: string[]): VoiceScript | null {
  if (!beats.length) return null;
  const said = beats.map(speakable);
  if (said.some((b) => !/[A-Za-z0-9]/.test(b))) return null;
  return { voice: VOICE, speed: SPEED, beats: said };
}

/** The cache key: what is said, by whom, how fast, at which MP3 rate, and by which version of the kit. */
export function voiceKey(script: VoiceScript, kitHash: string, kbps: number = KBPS): string {
  return createHash('sha256')
    .update(JSON.stringify(['repo-tour-voice-2', script.voice, script.speed, kbps, script.beats, kitHash]))
    .digest('hex');
}

// ------------------------------------------------------------------ the budget

export function base64Size(bytes: number): number {
  return 4 * Math.ceil(bytes / 3);
}

/**
 * Which stops' voice goes inside the page and which beside it. Stops are inlined in tour order while the total
 * base64 fits the budget; from the first that does not, every later stop goes beside the page, so a reader who
 * plays from the start hears the inlined run first.
 */
export function fitBudget(sizes: (number | null)[], budget: number = INLINE_BUDGET): ('inline' | 'beside' | null)[] {
  let used = 0;
  let spilled = false;
  return sizes.map((n) => {
    if (n === null) return null;
    const b = base64Size(n);
    if (!spilled && used + b <= budget) { used += b; return 'inline'; }
    spilled = true;
    return 'beside';
  });
}

/** A saved tour is reused as it is unless a voice was asked for and it has none. */
export function savedTourServes(record: { voice?: { voiced: number; stops: number } }, wantVoice: boolean): boolean {
  return !wantVoice || (record.voice?.voiced ?? 0) > 0;
}

// ------------------------------------------------------------------ the page's voice

/**
 * One stop's voice as the page is given it (src/repoview.ts, `window.__VOICE__` and the stop's beats on play's clock).
 * `beats` are the caption beats the voice was made for: the page uses the voice only while they are its own.
 */
export interface PageVoice {
  /** `data:audio/mpeg;base64,…` inside the page, or `<folder>/stop-NNN.mp3` beside it */
  src: string;
  /** the voice cache key, so a later step (T-73's clip) can find the stop's master */
  key: string;
  duration: number;
  starts: number[];
  beats: string[];
}

/** A stop's MP3 that goes beside the page, in `folder`, named `name`. */
export interface BesideFile { stop: number; name: string; mp3: string }

/** The folder a page's voice goes in when it is past the budget: the page's own name, `view.html` -> `view.voice`. */
/** A path part as the page names it: every character but `A-Za-z0-9._~-` percent-encoded (the page's src rule). */
function pageUrlPart(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

export function voiceFolderFor(page: string): string {
  return path.basename(page).replace(/\.html?$/i, '') + '.voice';
}

/**
 * Each stop's voice for the page: inside it as base64 while the budget lasts (fitBudget), the rest as files in
 * `folder` beside the page. A cached MP3 that cannot be read leaves its stop with captions only.
 */
export function pageVoices(
  r: VoiceResult, beatsPerStop: string[][], folder: string, budget: number = INLINE_BUDGET,
): { voices: (PageVoice | null)[]; beside: BesideFile[] } {
  const where = fitBudget(r.stops.map((v) => (v ? v.mp3Bytes : null)), budget);
  const beside: BesideFile[] = [];
  const voices = r.stops.map((v, i): PageVoice | null => {
    if (!v || !where[i]) return null;
    const base = { key: v.key, duration: v.duration, starts: v.starts, beats: beatsPerStop[i] ?? [] };
    if (where[i] === 'beside') {
      const name = `stop-${String(i + 1).padStart(3, '0')}.mp3`;
      beside.push({ stop: i + 1, name, mp3: v.mp3 });
      return { ...base, src: `${pageUrlPart(folder)}/${name}` };
    }
    try {
      return { ...base, src: 'data:audio/mpeg;base64,' + fs.readFileSync(v.mp3).toString('base64') };
    } catch {
      return null;
    }
  });
  return { voices, beside };
}

/**
 * Write the MP3s that went past the budget into `folder` beside a page in `pageDir`. When the page is inside a toured
 * repository's `.repo-tour/` cache (`cacheRoot`), the folder goes through T-67's write guard: a link the repository
 * committed at its name is never written through (CacheWriteRefused is thrown, and the caller says one line).
 */
export function writeVoiceBeside(pageDir: string, folder: string, files: BesideFile[], cacheRoot: string | null): void {
  if (!files.length) return;
  const dir = path.join(pageDir, folder);
  if (cacheRoot) ensureSafeDir(cacheRoot, dir);
  try {
    if (!cacheRoot) fs.mkdirSync(dir, { recursive: true });
    for (const f of files) writeFileSafely(dir, f.name, fs.readFileSync(f.mp3));
  } catch (err) {
    // a full disk, a folder that cannot be written, an MP3 gone from the voice cache: one line, never a crash
    if (err instanceof CacheWriteRefused) throw err;
    throw new CacheWriteRefused(`the voice folder ${dir} could not be written (${(err as NodeJS.ErrnoException).code ?? (err as Error).message})`);
  }
}

// ------------------------------------------------------------------ running the kit

/** The kit's narrate: `REPO_TOUR_NARRATE`, else where the motion kit is installed for Claude on this machine. */
export function defaultNarrate(): string {
  return process.env.REPO_TOUR_NARRATE || path.join(os.homedir(), '.claude', 'skills', 'motion-kit', 'reference', 'narrate');
}

/** The kit's version, for the cache key: its narrate.py beside the wrapper, else the wrapper itself. */
function kitHashOf(narrate: string): string {
  const py = path.join(path.dirname(narrate), 'narrate.py');
  const file = fs.existsSync(py) ? py : narrate;
  try { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return 'unknown'; }
}

interface Ran { code: number | null; stderr: string; error?: string }

function runNarrate(narrate: string, args: string[], env: Record<string, string>, timeout: number): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(narrate, args, {
      env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024, timeout, windowsHide: true,
    }, (err, _stdout, stderr) => {
      if (!err) return resolve({ code: 0, stderr: String(stderr) });
      const code = typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : null;
      resolve({ code, stderr: String(stderr ?? ''), error: err.message });
    });
  });
}

/** The scripts a batch names as failed: `narrate: FAIL <script> beat N...`, the script as the path it was given. */
function namedFailures(stderr: string): Set<string> {
  const named = new Set<string>();
  for (const line of stderr.split('\n')) {
    const m = /^narrate: FAIL (.+?) beat \d/.exec(line.trim());
    if (m) named.add(path.resolve(m[1]!));
  }
  return named;
}

/** Why narrate could not run: its last `narrate:` line (Python's warnings go to stderr too), else anything it said. */
function whyNot(ran: Ran): string {
  const lines = ran.stderr.split('\n').map((l) => l.trim()).filter(Boolean);
  return [...lines].reverse().find((l) => l.startsWith('narrate:')) ?? lines[lines.length - 1] ?? ran.error ?? `exit ${ran.code}`;
}

/** A cached voice is used only if the kit checked every beat and it says exactly this script. */
function cached(dir: string, script: VoiceScript, key: string): StopVoice | null {
  try {
    const t = JSON.parse(fs.readFileSync(path.join(dir, 'timings.json'), 'utf8')) as {
      version?: number; duration?: number; check?: { every_beat_matches?: boolean };
      beats?: { text?: string; start?: number }[];
    };
    const mp3 = path.join(dir, 'narration.mp3');
    const wav = path.join(dir, 'narration.wav');
    if (t.version !== 1 || t.check?.every_beat_matches !== true || typeof t.duration !== 'number') return null;
    if (!t.beats || t.beats.length !== script.beats.length) return null;
    if (t.beats.some((b, i) => b.text !== script.beats[i] || typeof b.start !== 'number')) return null;
    const st = fs.statSync(mp3);
    if (!st.isFile() || !fs.statSync(wav).isFile()) return null;
    return { key, dir, mp3, wav, duration: t.duration, starts: t.beats.map((b) => b.start!), mp3Bytes: st.size };
  } catch {
    return null;
  }
}

export interface VoiceOptions {
  /** where each stop's voice is kept, one folder per key */
  cacheDir: string;
  /** the kit's narrate; null or a missing file means no voice */
  narrate: string | null;
  env?: Record<string, string>;
  /** told once, before the batch, how many stops have to be voiced (cache hits are not counted) */
  onVoicing?: (count: number, of: number) => void;
}

/** How long one batch may take: 15 minutes a script on a busy machine, and never under an hour. */
function batchTimeout(scripts: number): number {
  return Math.max(60, 15 * scripts) * 60 * 1000;
}

/**
 * Voice each stop's beats: from the cache where it can, and every other stop in one narrate call (the kit's
 * --batch). `beatsPerStop[i]` is stop i+1's caption beats as the page shows them.
 *
 * The batch writes each script's voice into a folder of this run's own; a folder only becomes the stop's cache
 * folder when the kit checked every beat of it. narrate's exit codes, read per script:
 *   0  every script voiced.
 *   1  the scripts it names (and any whose folder holds narrate-failed.json) failed the word check: those stops are
 *      captions only. The batch went on past them, so the rest keep their voice.
 *   2  it could not run, or stopped part way: what it finished is kept, the rest are not voiced, and why is said.
 */
export async function voiceStops(beatsPerStop: string[][], opts: VoiceOptions): Promise<VoiceResult> {
  const r: VoiceResult = {
    stops: beatsPerStop.map(() => null), made: 0, fromCache: 0, rejected: [], silent: [], cannot: null, missing: false,
  };
  const narrate = opts.narrate;
  if (!narrate || !fs.existsSync(narrate)) {
    r.missing = true;
    return r;
  }
  const kit = kitHashOf(narrate);
  try {
    fs.mkdirSync(opts.cacheDir, { recursive: true });
    fs.accessSync(opts.cacheDir, fs.constants.W_OK);
  } catch (err) {
    r.cacheError = `${opts.cacheDir} cannot be written (${(err as NodeJS.ErrnoException).code ?? (err as Error).message})`;
    return r;
  }

  // what the cache holds; the rest, one script per distinct key (two stops that say the same words share one)
  const todo = new Map<string, { script: VoiceScript; stops: number[] }>();
  beatsPerStop.forEach((beats, i) => {
    const script = voiceScript(beats);
    if (!script) { r.silent.push(i + 1); return; }
    const key = voiceKey(script, kit);
    const hit = cached(path.join(opts.cacheDir, key), script, key);
    if (hit) { r.fromCache++; r.stops[i] = hit; return; }
    const t = todo.get(key);
    if (t) t.stops.push(i); else todo.set(key, { script, stops: [i] });
  });
  if (!todo.size) return r;

  opts.onVoicing?.([...todo.values()].reduce((n, t) => n + t.stops.length, 0), beatsPerStop.length);
  const batch = path.join(opts.cacheDir, `batch-${process.pid}-${Date.now()}`);
  fs.rmSync(batch, { recursive: true, force: true });
  fs.mkdirSync(batch);
  const list: [string, string][] = [];
  for (const [key, t] of todo) {
    fs.mkdirSync(path.join(batch, key));
    fs.writeFileSync(path.join(batch, key, 'script.json'), JSON.stringify(t.script, null, 1) + '\n');
    list.push([`${key}/script.json`, key]);                     // relative to the list, as the kit reads them
  }
  const listFile = path.join(batch, 'list.json');
  fs.writeFileSync(listFile, JSON.stringify(list, null, 1) + '\n');

  try {
    const ran = await runNarrate(narrate, ['--batch', listFile, '--kbps', String(KBPS)], opts.env ?? {}, batchTimeout(todo.size));
    const named = namedFailures(ran.stderr);
    for (const [key, t] of todo) {
      const work = path.join(batch, key);
      if (cached(work, t.script, key)) {
        const dir = path.join(opts.cacheDir, key);
        fs.rmSync(dir, { recursive: true, force: true });
        fs.renameSync(work, dir);
        const v = cached(dir, t.script, key);
        for (const i of t.stops) r.stops[i] = v;
        r.made += t.stops.length;
        continue;
      }
      const failed = named.has(path.join(work, 'script.json')) || fs.existsSync(path.join(work, 'narrate-failed.json'));
      if (failed || ran.code === 1) r.rejected.push(...t.stops.map((i) => i + 1));
    }
    r.rejected.sort((a, b) => a - b);
    if (ran.code !== 0 && ran.code !== 1) r.cannot = whyNot(ran);
  } finally {
    fs.rmSync(batch, { recursive: true, force: true });
  }
  return r;
}

// ------------------------------------------------------------------ the one line

function stopList(ns: number[]): string {
  if (ns.length === 1) return `stop ${ns[0]}`;
  const run = ns.every((n, i) => i === 0 || n === ns[i - 1]! + 1);
  return run ? `stops ${ns[0]} to ${ns[ns.length - 1]}` : `stops ${ns.join(', ')}`;
}

/** What the voice step did, in one line for the CLI. `beside` names stops whose voice went beside the page. */
export function voiceLine(r: VoiceResult, beside?: { beside: number[]; folder: string }): string {
  if (r.missing) return "not made: the motion kit's narrate is not on this machine";
  if (r.cacheError) return `not made: the voice cache ${inert(r.cacheError)}`;
  const voiced = r.stops.filter(Boolean).length;
  if (r.cannot && voiced === 0) return `not made: narrate could not run (${inert(r.cannot)})`;
  const parts: string[] = [];
  if (r.fromCache) parts.push(`${r.fromCache} from the cache`);
  if (r.made || !r.fromCache) parts.push(`${r.made} voiced`);
  if (r.rejected.length) parts.push(`${stopList(r.rejected)} not voiced: the word check failed`);
  if (r.silent.length) parts.push(`${stopList(r.silent)} not voiced: nothing to say`);
  let line = `${r.stops.length} stops: ${parts.join(', ')}`;
  if (r.cannot) line += `; narrate stopped (${inert(r.cannot)}), the rest not voiced`;
  if (beside && beside.beside.length) {
    line += `; ${stopList(beside.beside)} in ${beside.folder}/, past the ${BUDGET_LABEL} inline budget`;
  }
  return line;
}
