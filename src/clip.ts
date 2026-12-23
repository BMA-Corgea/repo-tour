/**
 * T-73: a stretch of a tour as a clip, with its voice: `repo-tour clip <tour> [--stops A-B]`.
 *
 * repo-tour records nothing itself. The motion kit's clip.mjs (app-template, skills/motion-kit/reference/clip.mjs,
 * checked against `87ac3bc`; found at REPO_TOUR_CLIP, else in the installed kit) records any page that mounts a player as `MotionKit.players[id]` (`duration`,
 * `seek(t)` awaited frame by frame, `pause()`, `scene.beats`, `scene.narration`, and a host with `.mk-cap` and
 * `.mk-bar`), then muxes the frames with a narration folder (`timings.json` plus its `master` WAV) and checks the
 * result by decoding it. This module prepares what clip.mjs is handed:
 *
 *   - the range, 1-based and inclusive as the page counts ("Stop 3 of 30");
 *   - an out folder snap's ffmpeg can see: under $HOME, not /tmp, not hidden, not the toured repository;
 *   - the sound: each stop's kit master (T-72's cache) laid end to end in plain JS, every stop exactly as long as
 *     the page plays it, silence for a stop with no voice, and a `timings.json` in the kit's shape;
 *   - the page: the tour with a small shim appended that wraps the stage in `<figure id="tour-clip">` and mounts
 *     it as the kit's player over play mode's `window.__tourPlay` (T-71). The figure is the stop line ("Stop 3 of
 *     30 · its title"), the stage at a fixed height (so it keeps its size when clip.mjs sizes the window to it, and
 *     a 960-px-wide clip fits a 1080p frame at 2x), and one caption; play mode's own bar is hidden in it.
 *
 * Then `runClip` hands the page to clip.mjs, with repo-tour's own playwright-core as its PW_DIR.
 *
 * T-80: the clip glides between stops. Each frame seeks play mode to its stop and time with `{ motion: true }`, and
 * the page sets T-70's move into that stop to the time itself (`__tourMotion.at`), so a frame is a function of its
 * time alone. The range's first stop jumps, so the clip starts on a still. At a stop change the stop line and the
 * caption change at the move's first frame (a swap, not a motion), then the code glides, then the highlight sweeps
 * in: one thing moves at a time. The voice starts with the stop, under the glide. clip.mjs's `--motion` is not
 * passed: it would re-pin the move's animations to its own clock, and under its default reduced motion nothing
 * else on the page moves. A page built before T-80 ignores `{ motion: true }` and its clip cuts.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { inert } from './inert.js';
import { voiceCacheDir } from './voice.js';
import { embedJson } from './embed.js';

/** A refusal said to the reader as it is: one line, nothing written. */
export class ClipRefusal extends Error {
  constructor(message: string) { super(message); this.name = 'ClipRefusal'; }
}

export const SCENE_ID = 'tour-clip';
export const FPS_RANGE = [10, 60] as const;      // what clip.mjs takes
export const WIDTH_RANGE = [320, 1920] as const;

export interface PlayStop { duration: number; beats: { t: number; text: string }[] }

export interface ClipStop {
  /** 1-based, as the page counts */
  stop: number;
  /** seconds the page plays this stop for (its voice's length when it has one) */
  duration: number;
  /** caption beats, `t` from the stop's start */
  beats: { t: number; text: string }[];
  /** the stop's kit master (narration.wav), or null for a stop with no voice */
  master: string | null;
}

export interface ClipTimeline {
  duration: number;
  stops: { stop: number; start: number; duration: number }[];
  /** every beat of the range, `t` from the clip's start */
  beats: { t: number; text: string; stop: number }[];
}

export interface Joined {
  timeline: ClipTimeline;
  /** the joined WAV and its timings.json, side by side: the folder is clip.mjs's --narration */
  wav: string;
  timings: string;
  voiced: number[];
  silent: number[];
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

// ------------------------------------------------------------------ the range

/** `--stops` as a range of the page's stops: "3-7", "4", or none for the whole tour. */
export function parseStops(spec: string | null, count: number): { from: number; to: number } {
  if (spec === null) return { from: 1, to: count };
  const has = `this tour has ${plural(count, 'stop')}`;
  const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(spec);
  if (!m) throw new ClipRefusal(`--stops ${inert(spec)}: give one stop (4) or a range (3-7); ${has}`);
  const from = Number(m[1]);
  const to = m[2] === undefined ? from : Number(m[2]);
  if (from < 1 || to > count || from > to) {
    throw new ClipRefusal(`--stops ${inert(spec)}: stops count from 1, as the page counts them, and ${has}`);
  }
  return { from, to };
}

// ------------------------------------------------------------------ the out folder

/** Whether anything is at `p`, a link to nothing included (existsSync follows the link, and says no). */
const lexists = (p: string): boolean => { try { fs.lstatSync(p); return true; } catch { return false; } };

/**
 * A path with every link in its existing part followed, so a link under $HOME cannot lead to /tmp: a link to a
 * folder that is not there yet included, since writing through it would create that folder.
 */
function realish(p: string, depth = 0): string {
  let head = p;
  const tail: string[] = [];
  while (!lexists(head)) {
    const up = path.dirname(head);
    if (up === head) return p;
    tail.unshift(path.basename(head));
    head = up;
  }
  try { return path.join(fs.realpathSync(head), ...tail); } catch { /* a link to nothing, below */ }
  if (depth < 40) {
    try {
      if (fs.lstatSync(head).isSymbolicLink()) {
        return realish(path.join(path.resolve(path.dirname(head), fs.readlinkSync(head)), ...tail), depth + 1);
      }
    } catch { /* unreadable: as it is */ }
  }
  return p;
}

/** What is at the first part of `p` that exists: the folder itself, a file where the folder would be, or above it. */
function fileInTheWay(p: string): 'is' | 'under' | null {
  let at = p;
  while (!lexists(at)) {
    const up = path.dirname(at);
    if (up === at) return null;
    at = up;
  }
  let dir = false;
  try { dir = fs.statSync(at).isDirectory(); } catch { dir = false; }
  return dir ? null : at === p ? 'is' : 'under';
}

const inside = (dir: string, root: string): boolean => {
  const r = path.relative(root, dir);
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
};

function folderName(repoName: string): string {
  return repoName.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[-.]+|-+$/g, '') || 'tour';
}

/**
 * Where the clip goes: `--out`, else `~/Videos/repo-tour/<repo>-stops-<a>-<b>/`. snap's ffmpeg is handed this
 * folder, and it sees neither /tmp nor a hidden folder, so those are refused here, before anything is written,
 * as is the toured repository itself.
 */
export function outDir(o: {
  out: string | null; repoName: string; from: number; to: number; home?: string; repoPath?: string | null;
}): string {
  if (o.out === '') throw new ClipRefusal('--out needs a folder');
  const given = path.resolve(o.home ?? os.homedir());
  const home = realish(given);
  const out = o.out && (o.out === '~' || o.out.startsWith('~/')) ? path.join(given, o.out.slice(1)) : o.out;
  const asked = out
    ? path.resolve(out)
    : path.join(given, 'Videos', 'repo-tour', `${folderName(o.repoName)}-stops-${o.from}-${o.to}`);
  const dir = realish(asked);
  const say = `--out ${inert(asked)}`;
  if (/^\/(?:var\/)?tmp(?:\/|$)/.test(dir)) {
    throw new ClipRefusal(`${say} is under ${dir.startsWith('/var') ? '/var/tmp' : '/tmp'}, which snap's ffmpeg cannot see; pick a folder under $HOME`);
  }
  if (dir === home || !inside(dir, home)) {
    throw new ClipRefusal(`${say}: the clip goes in a folder under $HOME (${inert(home)}), where snap's ffmpeg can see it`);
  }
  if (path.relative(home, dir).split(path.sep).some((part) => part.startsWith('.'))) {
    throw new ClipRefusal(`${say} is in a hidden folder, which snap's ffmpeg cannot see; pick a plain folder under $HOME`);
  }
  if (o.repoPath && inside(dir, realish(path.resolve(o.repoPath)))) {
    throw new ClipRefusal(`${say} is inside the toured repository; pick a folder outside it`);
  }
  const inTheWay = fileInTheWay(dir);
  if (inTheWay) throw new ClipRefusal(`${say} ${inTheWay === 'is' ? 'is' : 'is under'} a file, not a folder; pick a folder`);
  if (dir.includes('%')) {
    throw new ClipRefusal(`${say} has a % in its path, which the recorder's ffmpeg reads as a frame number; pick a folder without one`);
  }
  // named under $HOME as it is spelled, which is how clip.mjs checks it when $HOME is reached through a link
  return given === home ? asked : path.join(given, path.relative(home, dir));
}

// ------------------------------------------------------------------ WAV, in plain JS

export interface WavFormat { audioFormat: number; channels: number; sampleRate: number; bitsPerSample: number; blockAlign: number }

/** A PCM (or float) WAV: its format, its `fmt ` chunk as it is, and its samples. Other chunks are skipped. */
export function readWav(buf: Buffer): { format: WavFormat; fmt: Buffer; data: Buffer } {
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') {
    throw new ClipRefusal('not a PCM WAV file');
  }
  let fmt: Buffer | null = null;
  let data: Buffer | null = null;
  for (let off = 12; off + 8 <= buf.length;) {
    const id = buf.toString('latin1', off, off + 4);
    let size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'data') {
      // a WAV written to a pipe cannot say its length: the samples run to the end of the file
      if (size === 0xffffffff || body + size > buf.length) size = buf.length - body;
      data = buf.subarray(body, body + size);
      if (fmt) break;
    } else if (id === 'fmt ') {
      fmt = buf.subarray(body, Math.min(buf.length, body + size));
    }
    off = body + size + (size & 1);
  }
  if (!fmt || fmt.length < 16 || !data) throw new ClipRefusal('not a PCM WAV file');
  const audioFormat = fmt.readUInt16LE(0);
  const kind = audioFormat === 0xfffe && fmt.length >= 26 ? fmt.readUInt16LE(24) : audioFormat;
  const format: WavFormat = {
    audioFormat, channels: fmt.readUInt16LE(2), sampleRate: fmt.readUInt32LE(4),
    bitsPerSample: fmt.readUInt16LE(14), blockAlign: fmt.readUInt16LE(12),
  };
  if ((kind !== 1 && kind !== 3) || !format.blockAlign || !format.sampleRate) throw new ClipRefusal('not a PCM WAV file');
  return { format, fmt, data: data.subarray(0, data.length - (data.length % format.blockAlign)) };
}

export function writeWav(fmt: Buffer, data: Buffer): Buffer {
  const chunk = (id: string, body: Buffer): Buffer => {
    const h = Buffer.alloc(8);
    h.write(id, 0, 'latin1');
    h.writeUInt32LE(body.length, 4);
    return Buffer.concat([h, body, Buffer.alloc(body.length & 1)]);
  };
  const body = Buffer.concat([Buffer.from('WAVE', 'latin1'), chunk('fmt ', fmt), chunk('data', data)]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

// ------------------------------------------------------------------ the timeline and the sound

/**
 * The range as one clip: stops end to end, each as long as the page plays it, beats in clip time. With a sound,
 * each stop is a whole number of samples at `rate`, so the picture's stop changes and the sound's cannot drift.
 */
export function clipTimeline(stops: ClipStop[], rate: number | null = null): ClipTimeline {
  const tl: ClipTimeline = { duration: 0, stops: [], beats: [] };
  let start = 0;
  for (const s of stops) {
    const d = rate ? Math.round(s.duration * rate) / rate : s.duration;
    tl.stops.push({ stop: s.stop, start, duration: d });
    for (const b of s.beats) tl.beats.push({ t: start + Math.min(Math.max(b.t, 0), d), text: b.text, stop: s.stop });
    start += d;
  }
  tl.duration = start;
  return tl;
}

/** Past this, a stop's voice and the page's length for it disagree: the tour was rebuilt without its voice. */
const LENGTH_SLACK_S = 0.05;

type Wav = ReturnType<typeof readWav>;

/**
 * A stop's master, read and held to the length the page gives the stop: the kit sets a voice's timings.duration
 * from its master's samples, and T-72 gives a voiced stop that duration, so a master of another length (or none
 * that reads) is damaged. The WAV, or why it cannot be used.
 */
function readMaster(file: string, duration: number): { wav: Wav } | { why: string } {
  let wav: Wav;
  try {
    wav = readWav(fs.readFileSync(file));
  } catch (e) {
    return { why: e instanceof ClipRefusal ? `is ${e.message}` : `cannot be read (${String((e as NodeJS.ErrnoException).code ?? (e as Error).message)})` };
  }
  const secs = wav.data.length / wav.format.blockAlign / wav.format.sampleRate;
  if (Math.abs(secs - duration) > LENGTH_SLACK_S) {
    return { why: `lasts ${secs.toFixed(2)} s, but the page gives the stop ${duration.toFixed(2)} s` };
  }
  return { wav };
}

const sameFormat = (a: WavFormat, b: WavFormat): boolean =>
  a.audioFormat === b.audioFormat && a.channels === b.channels && a.sampleRate === b.sampleRate
  && a.bitsPerSample === b.bitsPerSample && a.blockAlign === b.blockAlign;

const describe = (f: WavFormat): string => `${f.sampleRate} Hz, ${f.bitsPerSample}-bit, ${plural(f.channels, 'channel')}`;

/**
 * The range's sound: each stop's master in turn, padded or trimmed to the stop's length, silence for a stop with
 * no voice (or whose master has left the cache). Writes `narration.wav` and `timings.json` into `out`, which is
 * then clip.mjs's `--narration`. Null, and nothing written, when no stop in the range has a voice.
 */
export function joinVoice(stops: ClipStop[], out: string): Joined | null {
  const masters = stops.map((s) => {
    if (!s.master || !isFile(s.master)) return null;
    const m = readMaster(s.master, s.duration);
    if ('why' in m) throw new ClipRefusal(`stop ${s.stop}'s voice ${inert(m.why)}`);
    return m.wav;
  });
  const firstAt = masters.findIndex(Boolean);
  if (firstAt < 0) return null;
  const first = masters[firstAt]!;
  const { sampleRate: rate, blockAlign: ba, audioFormat, bitsPerSample } = first.format;
  masters.forEach((m, i) => {
    if (m && !sameFormat(m.format, first.format)) {
      throw new ClipRefusal(`stops ${stops[firstAt]!.stop} and ${stops[i]!.stop} have voices in two formats `
        + `(${describe(first.format)}; ${describe(m.format)}): rebuild the tour's voice`);
    }
  });

  const timeline = clipTimeline(stops, rate);
  const quiet = audioFormat === 1 && bitsPerSample === 8 ? 0x80 : 0;   // 8-bit PCM is unsigned
  const parts: Buffer[] = [];
  const voiced: number[] = [];
  const silent: number[] = [];
  timeline.stops.forEach((ts, i) => {
    const bytes = Math.round(ts.duration * rate) * ba;
    const m = masters[i];
    const seg = Buffer.alloc(bytes, quiet);
    if (m) { m.data.copy(seg, 0, 0, Math.min(bytes, m.data.length)); voiced.push(ts.stop); } else silent.push(ts.stop);
    parts.push(seg);
  });

  fs.mkdirSync(out, { recursive: true });
  const wav = path.join(out, 'narration.wav');
  const timings = path.join(out, 'timings.json');
  fs.writeFileSync(wav, writeWav(first.fmt, Buffer.concat(parts)));
  const stopEnd = new Map(timeline.stops.map((s) => [s.stop, s.start + s.duration]));
  fs.writeFileSync(timings, JSON.stringify({
    version: 1,
    duration: timeline.duration,
    master: path.basename(wav),
    beats: timeline.beats.map((b, k) => {
      const next = timeline.beats[k + 1];
      const end = next && next.stop === b.stop ? next.t : stopEnd.get(b.stop)!;
      return { n: k + 1, stop: b.stop, text: b.text, start: b.t, end };
    }),
    stops: timeline.stops,
  }, null, 1) + '\n');
  return { timeline, wav, timings, voiced, silent };
}

// ------------------------------------------------------------------ the page

/**
 * The page's play timeline (`window.__PLAY__`, T-71), or null for a page built before play mode. Read from the
 * script element the page writes for it, never from the first mention: the toured code can say `window.__PLAY__`
 * too (a tour of repo-tour itself does), but it reaches the page with `<` escaped, so it cannot open a script.
 */
export function readPlay(html: string): PlayStop[] | null {
  // every such element, the first that holds a timeline: one that only mentions __PLAY__ is not the page's
  for (const m of html.matchAll(/<script>\s*window\.__PLAY__\s*=\s*([\s\S]*?);?\s*<\/script>/g)) {
    let v: unknown;
    try { v = JSON.parse(m[1]!); } catch { continue; }
    if (!Array.isArray(v) || !v.length) continue;
    const ok = v.every((s) => s && typeof s.duration === 'number' && s.duration > 0 && Array.isArray(s.beats)
      && s.beats.every((b: { t?: unknown; text?: unknown }) => b && typeof b.t === 'number' && typeof b.text === 'string'));
    if (ok) return v as PlayStop[];
  }
  return null;
}

/** A voice cache key as T-72 writes one (tourplay.ts takes no other): a name in the cache folder, never a path. */
const VOICE_KEY = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Each stop's voice cache key, from the page's `window.__VOICE__` (T-72: per stop `{src, key}` or null), or null for
 * a page with no voice. Read, like `__PLAY__`, from the script element the page writes, never from a mention of it.
 */
export function readVoiceKeys(html: string): (string | null)[] | null {
  // every such element, the first that holds a key, as readPlay reads __PLAY__
  for (const m of html.matchAll(/<script>\s*window\.__VOICE__\s*=\s*([\s\S]*?);?\s*<\/script>/g)) {
    let v: unknown;
    try { v = JSON.parse(m[1]!); } catch { continue; }
    if (!Array.isArray(v)) continue;
    const keys = v.map((s): string | null => {
      const key = s && typeof s === 'object' ? (s as { key?: unknown }).key : null;
      return typeof key === 'string' && VOICE_KEY.test(key) ? key : null;
    });
    if (keys.some(Boolean)) return keys;
  }
  return null;
}

/** repo-tour's own package folder (src/.. or dist/..). */
function packageRoot(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
}

const isFile = (p: string): boolean => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isLink = (p: string): boolean => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

/**
 * The shim clip.mjs records through: plain JS, no library. It mounts only over the page it was made for (`count`
 * stops, with play mode), wraps the stage in `<figure id="tour-clip">` with a caption (`.mk-cap`, written by
 * textContent) and a bar (`.mk-bar`, which clip.mjs hides), and mounts the kit's player. `seek(t)` finds the stop
 * and the time in it, hands them to play mode's `__tourPlay.seek(index, t, { motion: true })` (0-based, as `__tour.go`
 * counts; the range's first stop without motion), and
 * resolves once the page has settled there.
 */
export function clipShim(count: number, timeline: ClipTimeline, narrated: boolean): string {
  return `(function () {
  'use strict';
  var COUNT = ${Math.trunc(count)}, T = ${embedJson(timeline)}, NARRATED = ${narrated ? 'true' : 'false'};
  function mount() {
    var tour = window.__tour, play = window.__tourPlay;
    if (!tour || typeof tour.count !== 'function') throw new Error('clip: this page has no tour');
    if (tour.count() !== COUNT) throw new Error('clip: this page has ' + tour.count() + ' stops; the clip was made for ' + COUNT);
    if (!play || typeof play.seek !== 'function') throw new Error('clip: this page has no play mode (window.__tourPlay)');
    // and each stop lasts as long on this page as the clip was made for (play mode's own timeline, read in the page)
    var own = typeof play.timeline === 'function' ? play.timeline() : null;
    if (own) T.stops.forEach(function (s) {
      var d = own[s.stop - 1] && own[s.stop - 1].duration;
      if (typeof d !== 'number' || Math.abs(d - s.duration) > 1e-3) {
        throw new Error('clip: stop ' + s.stop + ' lasts ' + d + ' s on this page; the clip was made for ' + s.duration + ' s');
      }
    });
    var stage = document.getElementById('codepanel'), col = stage && stage.parentNode;
    if (!col || !col.parentNode) throw new Error('clip: this page has no stage (#codepanel)');
    var fig = document.createElement('figure');
    fig.id = ${embedJson(SCENE_ID)};
    col.parentNode.insertBefore(fig, col);
    var head = document.createElement('p'); head.className = 'tc-stop'; fig.appendChild(head);
    fig.appendChild(col);
    // the stop line, written once the page is at the stop (the kit measures the figure at every frame)
    function stopLine(index) {
      var s = typeof tour.step === 'function' ? tour.step() : null;
      head.textContent = 'Stop ' + (index + 1) + ' of ' + COUNT + (s && s.title ? ' \u00b7 ' + s.title : '');
    }
    var cap = document.createElement('p'); cap.className = 'mk-cap'; fig.appendChild(cap);
    var bar = document.createElement('div'); bar.className = 'mk-bar'; fig.appendChild(bar);
    function at(t) {
      t = Math.min(Math.max(Number(t) || 0, 0), T.duration);
      var k = 0, i, b = null;
      for (i = 0; i < T.stops.length; i++) if (T.stops[i].start <= t + 1e-9) k = i;
      var s = T.stops[k];
      for (i = 0; i < T.beats.length; i++) if (T.beats[i].stop === s.stop && T.beats[i].t <= t + 1e-9) b = T.beats[i];
      return { index: s.stop - 1, local: Math.min(t - s.start, s.duration), text: b ? b.text : '' };
    }
    var player = {
      duration: T.duration,
      scene: { beats: T.beats.map(function (b) { return { t: b.t, text: b.text }; }), narration: NARRATED ? {} : null },
      pause: function () { if (typeof play.pause === 'function') play.pause(); },
      seek: function (t) {
        var a = at(t);
        // T-80: every stop after the first is shown with its move from the stop before, set to this frame's time
        var moved = a.index !== T.stops[0].stop - 1 ? { motion: true } : undefined;
        return Promise.resolve(play.seek(a.index, a.local, moved)).then(function () { cap.textContent = a.text; stopLine(a.index); });
      }
    };
    window.MotionKit = { players: {} };
    window.MotionKit.players[${embedJson(SCENE_ID)}] = player;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();`;
}

/**
 * The stage's height in the clip, in CSS px. The page sizes it from the window's height (T-71), and clip.mjs sizes
 * the window to the figure before it records, so in the clip it is fixed. With the stop line and a two-line caption,
 * a 960-px-wide figure is under 540 px: 1080 at 2x, which a phone plays at H.264 level 4.
 */
export const CLIP_STAGE_PX = 420;

const CLIP_CSS = `#${SCENE_ID}{margin:0;background:var(--bg,#fff);color:var(--ink,inherit)}
#${SCENE_ID} #stage{--stage-h:${CLIP_STAGE_PX}px}
#${SCENE_ID} .tplay{display:none}
#${SCENE_ID} .tc-stop{margin:0;padding:8px 16px;box-sizing:border-box;font:600 14px/20px system-ui,sans-serif;
color:var(--muted,inherit);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#${SCENE_ID} .mk-cap{margin:0;padding:12px 16px;font:500 18px/1.4 system-ui,sans-serif;color:inherit}
#${SCENE_ID} .mk-bar{display:none}`;

/** The tour page with the shim (and its few style rules) appended, ready for clip.mjs. */
export function clipPage(html: string, shim: string): string {
  const add = `<style>${CLIP_CSS}</style>\n<script>\n${shim}\n</script>\n`;
  const at = html.lastIndexOf('</body>');
  return at < 0 ? html + add : html.slice(0, at) + add + html.slice(at);
}

// ------------------------------------------------------------------ the command's first half

export interface PreparedClip {
  page: string;
  out: string;
  from: number;
  to: number;
  count: number;
  timeline: ClipTimeline;
  joined: Joined | null;
  clipPage: string;
  /** stops in the range whose voice the page names but the voice cache no longer has: silent, with captions */
  voiceLost: number[];
  /** stops in the range whose master the cache holds but cannot be used (cut short, not a WAV, unreadable):
   * silent, with captions, each with its cache folder, to delete so `tour --voice` makes it again */
  voiceDamaged: { stop: number; folder: string; why: string }[];
  /** where their voice was looked for */
  voiceCache: string | null;
  /** the page has a voice (some stop of the tour, in the range or not) */
  tourVoiced: boolean;
}

/**
 * Refuses an `--out` that holds `others` (the files there that the command may not write among), or that holds one of
 * the command's `own` names as a link, which would be written through (`own` null: any name). A new folder is fine.
 */
export function checkHeld(out: string, own: ReadonlySet<string> | null, others: (held: string[]) => string[]): void {
  let held: string[] = [];
  try { held = fs.readdirSync(out).sort(); } catch { held = []; }
  const rest = others(held);
  if (rest.length) {
    const named = rest.slice(0, 3).map(inert).join(', ') + (rest.length > 3 ? ', …' : '');
    throw new ClipRefusal(`--out ${inert(out)} already holds other files (${named}); pick a new or empty folder`);
  }
  // the clip writes into its own names there (voice/, clip.mp4, …): one that is a link would be written through
  const linked = held.filter((n) => (!own || own.has(n)) && isLink(path.join(out, n)));
  if (linked.length) {
    throw new ClipRefusal(`--out ${inert(out)} holds ${linked.map(inert).join(', ')} as a link, where the clip writes `
      + 'its own; pick a new or empty folder');
  }
}

/**
 * Everything before the recording: the range, the out folder, the sound and the clip page. Every refusal comes
 * before anything is written. A stop's kit master is `voiceFor(stop)` when given, else the one the page names
 * (`window.__VOICE__`) in `voiceCache`.
 */
export function prepareClip(o: {
  page: string; stops: string | null; out: string | null; fps: number; width: number;
  repoName: string; repoPath: string | null; voiceFor?: (stop: number) => string | null; voiceCache?: string | null;
}): PreparedClip {
  if (!(o.fps >= FPS_RANGE[0] && o.fps <= FPS_RANGE[1])) {
    throw new ClipRefusal(`--fps ${o.fps}: between ${FPS_RANGE[0]} and ${FPS_RANGE[1]}`);
  }
  if (!(o.width >= WIDTH_RANGE[0] && o.width <= WIDTH_RANGE[1])) {
    throw new ClipRefusal(`--width ${o.width}: between ${WIDTH_RANGE[0]} and ${WIDTH_RANGE[1]} CSS px`);
  }
  let html: string;
  try { html = fs.readFileSync(o.page, 'utf8'); } catch (e) {
    throw new ClipRefusal(`${inert(o.page)} cannot be read (${inert(String((e as NodeJS.ErrnoException).code ?? (e as Error).message))})`);
  }
  const play = readPlay(html);
  if (!play) {
    throw new ClipRefusal(`${inert(o.page)} has no play mode (it was built before play mode); `
      + 'rebuild it with: repo-tour tour <repo> --fresh');
  }
  const { from, to } = parseStops(o.stops, play.length);
  const out = outDir({ out: o.out, repoName: o.repoName, from, to, repoPath: o.repoPath });
  if (inside(realish(path.resolve(o.page)), realish(out))) {
    throw new ClipRefusal(`the page ${inert(o.page)} is inside --out ${inert(out)}; pick another folder`);
  }
  checkHeld(out, CLIP_OWN, (held) => (held.includes('clip.json') ? [] : held.filter((n) => !CLIP_OWN.has(n))));
  const keys = o.voiceFor ? null : readVoiceKeys(html);
  // T-72's voice cache, where `tour --voice` writes each stop's master (`<key>/narration.wav`), by the tour's own rule
  const cache = keys ? (o.voiceCache ?? voiceCacheDir()) : null;
  const masterOf = (stop: number): string | null => {
    if (o.voiceFor) return o.voiceFor(stop);
    const key = cache ? keys![stop - 1] : null;
    return key ? path.join(cache!, key, 'narration.wav') : null;
  };
  const stops: ClipStop[] = play.slice(from - 1, to).map((p, k) => ({
    stop: from + k, duration: p.duration, beats: p.beats, master: masterOf(from + k),
  }));
  const pagePath = path.join(out, 'clip-page.html');
  const voiceLost = keys ? stops.filter((s) => keys[s.stop - 1] && !(s.master && isFile(s.master))).map((s) => s.stop) : [];
  // a master the cache holds but cannot be used plays silent, and is named, rather than stopping the clip: the
  // tour would reuse it as it is, so the way out is to delete its folder
  const voiceDamaged: PreparedClip['voiceDamaged'] = [];
  if (keys) {
    for (const s of stops) {
      if (!s.master || !isFile(s.master)) continue;
      const m = readMaster(s.master, s.duration);
      if ('why' in m) { voiceDamaged.push({ stop: s.stop, folder: path.dirname(s.master), why: m.why }); s.master = null; }
    }
  }
  const voiceDir = path.join(out, 'voice');
  // an earlier clip's sound in this folder is not this clip's
  const clearVoice = (): void => {
    for (const f of ['narration.wav', 'timings.json']) fs.rmSync(path.join(voiceDir, f), { force: true });
    try { fs.rmdirSync(voiceDir); } catch { /* not there, or holds something else */ }
  };
  let joined: Joined | null;
  let timeline: ClipTimeline;
  try {
    clearVoice();
    joined = joinVoice(stops, voiceDir);
    timeline = joined ? joined.timeline : clipTimeline(stops);
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(pagePath, clipPage(html, clipShim(play.length, timeline, !!joined)));
  } catch (e) {
    try { clearVoice(); } catch { /* the refusal below says why */ }
    if (e instanceof ClipRefusal) throw e;
    throw new ClipRefusal(`--out ${inert(out)} cannot be written (${inert(String((e as NodeJS.ErrnoException).code ?? (e as Error).message))})`);
  }
  return {
    page: o.page, out, from, to, count: play.length, timeline, joined, clipPage: pagePath,
    voiceLost, voiceDamaged, voiceCache: cache, tourVoiced: !!keys,
  };
}

// ------------------------------------------------------------------ the recording

/** What a clip folder holds: an earlier clip (it has a clip.json), or these alone, is recorded over. */
const CLIP_OWN = new Set(['clip-page.html', 'clip.mp4', 'clip.json', 'clip-sheet.png', 'clip-frames', 'voice']);

/** The kit's clip.mjs: REPO_TOUR_CLIP, else the installed motion kit's. Not there is one line, before anything is written. */
export function findRecorder(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  const p = env.REPO_TOUR_CLIP || path.join(home, '.claude', 'skills', 'motion-kit', 'reference', 'clip.mjs');
  let ok = false;
  try { ok = fs.statSync(p).isFile(); } catch { ok = false; }
  if (!ok) {
    throw new ClipRefusal(`no recorder: ${inert(p)} is not there; install the motion kit (its reference/clip.mjs), `
      + 'or name its clip.mjs in REPO_TOUR_CLIP');
  }
  return p;
}

/** clip.mjs's arguments: the clip page, the out folder, the scene, the rate and width, and the voice when there is one. */
export function recorderArgs(prep: Pick<PreparedClip, 'clipPage' | 'out' | 'joined'>, fps: number, width: number): string[] {
  return [prep.clipPage, prep.out, '--scene', SCENE_ID, '--fps', String(fps), '--width', String(width),
    ...(prep.joined ? ['--narration', path.dirname(prep.joined.timings)] : [])];
}

/** repo-tour's own package folder, when playwright-core resolves from it: clip.mjs's PW_DIR. */
function ownPlaywright(): string | null {
  const root = packageRoot();
  try { createRequire(path.join(root, 'x.js')).resolve('playwright-core/package.json'); return root; } catch { return null; }
}

/** What clip.mjs wrote, from its clip.json (paths relative to the out folder). */
export interface Recorded {
  clip: string; sheet: string; check: string;
  frames: number | null; size: string | null; videoS: number | null; decode: string | null;
}

/** Signals that stop a recording: each is passed to the recorder's whole process group, then repo-tour dies by it. */
const STOPPING: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];

export interface RecordRun {
  /** clip.mjs's exit: 0 the clip passed its check, 1 a check failed, 2 it could not run (null: it was stopped) */
  code: number | null;
  /** its own words, each line inert */
  said: string[];
  seconds: number;
  recorded: Recorded | null;
  /** the signal that stopped repo-tour while it recorded, passed on to the recorder; null when none came */
  stopped: NodeJS.Signals | null;
}

/**
 * Runs the kit's clip.mjs over the prepared page. It takes minutes: a frame per 1/fps of the range. The recorder
 * runs in its own process group, and a SIGINT, SIGTERM or SIGHUP to repo-tour is passed to that whole group (the
 * recorder, its ffmpeg; Playwright closes its Chromium on the signal), so none of them outlives repo-tour. Ctrl-C at
 * the terminal reaches repo-tour alone for the same reason, and is passed on the same way.
 */
export function runClip(prep: PreparedClip, o: { fps: number; width: number; recorder: string }): Promise<RecordRun> {
  return runRecorder(o.recorder, recorderArgs(prep, o.fps, o.width), prep.out);
}

/** clip.mjs with these arguments, its clip going to `out`: the clip command's run, and the short's (T-114). */
export function runRecorder(recorder: string, args: string[], out: string): Promise<RecordRun> {
  const t0 = Date.now();
  const pw = ownPlaywright();
  return new Promise((resolve) => {
    let stdout = '', stderr = '', error: Error | null = null, stopped: NodeJS.Signals | null = null, done = false;
    const child = spawn(process.execPath, [recorder, ...args], {
      detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...(pw ? { PW_DIR: pw } : {}) },
    });
    const pass = (signal: NodeJS.Signals): void => {
      stopped ??= signal;
      try { if (child.pid) process.kill(-child.pid, signal); } catch { /* already gone */ }
    };
    for (const sig of STOPPING) process.on(sig, pass);
    child.stdout!.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
    child.stderr!.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
    const finish = (code: number | null): void => {
      if (done) return;
      done = true;
      for (const sig of STOPPING) process.off(sig, pass);
      const said = `${stdout}\n${stderr}${error ? `\n${error.message}` : ''}`
        .split('\n').map((l) => l.trimEnd()).filter(Boolean).map(inert);
      resolve({ code, said, seconds: (Date.now() - t0) / 1000, recorded: code === 0 ? readRecorded(out) : null, stopped });
    };
    child.on('error', (e) => { error = e; if (!child.pid) finish(null); });
    child.on('close', (code) => finish(code));
  });
}

/** clip.json, as the kit wrote it in the out folder. */
function readRecorded(out: string): Recorded {
  const check = path.join(out, 'clip.json');
  let rep: Record<string, unknown> = {};
  try { rep = JSON.parse(fs.readFileSync(check, 'utf8')); } catch { rep = {}; }
  const at = (v: unknown, d: string): string => path.resolve(out, typeof v === 'string' && v ? v : d);
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    clip: at(rep.clip, 'clip.mp4'), sheet: at(rep.sheet, 'clip-sheet.png'), check,
    frames: num(rep.frames), size: typeof rep.size === 'string' ? rep.size : null, videoS: num(rep.video_s),
    decode: typeof rep.decode === 'string' ? rep.decode : null,
  };
}

/** A length as a reader says it: "5.5 s", "4 min 12 s". */
export function spoken(seconds: number): string {
  if (seconds < 60) return `${Number(seconds.toFixed(1))} s`;
  const m = Math.floor(seconds / 60);
  return `${m} min ${Math.round(seconds - m * 60)} s`;
}

/** The repository a page belongs to, from where it sits: `<repo>/.repo-tour/...`. */
export function repoOfPage(page: string): { name: string; path: string | null } {
  const parts = path.resolve(page).split(path.sep);
  const at = parts.lastIndexOf('.repo-tour');
  if (at > 1) return { name: parts[at - 1]!, path: parts.slice(0, at).join(path.sep) || path.sep };
  return { name: path.basename(page).replace(/\.html?$/i, ''), path: null };
}
