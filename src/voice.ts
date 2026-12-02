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
 *   - One narrate call per stop, cached by a hash of what is said, the voice and the kit, so an unchanged tour
 *     voices nothing new and one edited stop costs one call.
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

export const VOICE = 'am_michael';
export const SPEED = 1.0;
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

/** The cache key: what is said, by whom, how fast, and by which version of the kit. */
export function voiceKey(script: VoiceScript, kitHash: string): string {
  return createHash('sha256')
    .update(JSON.stringify(['repo-tour-voice-1', script.voice, script.speed, script.beats, kitHash]))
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

function runNarrate(narrate: string, script: string, out: string, env: Record<string, string>): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(narrate, [script, out], {
      env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024, timeout: 60 * 60 * 1000, windowsHide: true,
    }, (err, _stdout, stderr) => {
      if (!err) return resolve({ code: 0, stderr: String(stderr) });
      const code = typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : null;
      resolve({ code, stderr: String(stderr ?? ''), error: err.message });
    });
  });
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
  /** told before each stop that has to be voiced (not for cache hits) */
  onVoicing?: (stop: number, of: number) => void;
}

/**
 * Voice each stop's beats, one narrate call at a time, from the cache where it can. `beatsPerStop[i]` is stop
 * i+1's caption beats as the page shows them.
 */
export async function voiceStops(beatsPerStop: string[][], opts: VoiceOptions): Promise<VoiceResult> {
  const r: VoiceResult = { stops: [], made: 0, fromCache: 0, rejected: [], silent: [], cannot: null, missing: false };
  const narrate = opts.narrate;
  if (!narrate || !fs.existsSync(narrate)) {
    r.missing = true;
    r.stops = beatsPerStop.map(() => null);
    return r;
  }
  const kit = kitHashOf(narrate);
  fs.mkdirSync(opts.cacheDir, { recursive: true });

  for (let i = 0; i < beatsPerStop.length; i++) {
    const script = voiceScript(beatsPerStop[i]!);
    if (!script) { r.silent.push(i + 1); r.stops.push(null); continue; }
    const key = voiceKey(script, kit);
    const dir = path.join(opts.cacheDir, key);
    const hit = cached(dir, script, key);
    if (hit) { r.fromCache++; r.stops.push(hit); continue; }
    if (r.cannot) { r.stops.push(null); continue; }

    // narrate writes into a work folder of this run's own; only a stop every beat of which matched becomes `dir`
    opts.onVoicing?.(i + 1, beatsPerStop.length);
    const work = path.join(opts.cacheDir, `work-${key.slice(0, 16)}-${process.pid}`);
    fs.rmSync(work, { recursive: true, force: true });
    fs.mkdirSync(work);
    const scriptFile = path.join(work, 'script.json');
    fs.writeFileSync(scriptFile, JSON.stringify(script, null, 1) + '\n');
    const ran = await runNarrate(narrate, scriptFile, work, opts.env ?? {});
    const made = ran.code === 0 ? cached(work, script, key) : null;
    if (made) {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.renameSync(work, dir);
      r.made++;
      r.stops.push(cached(dir, script, key));
      continue;
    }
    fs.rmSync(work, { recursive: true, force: true });
    r.stops.push(null);
    if (ran.code === 1) { r.rejected.push(i + 1); continue; }
    // exit 2, a signal, a timeout, or no way to run it at all: nothing later will run either
    const why = ran.stderr.split('\n').map((l) => l.trim()).find(Boolean) ?? ran.error ?? `exit ${ran.code}`;
    r.cannot = why;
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
