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
 * Stop changes in the clip are cuts: clip.mjs records under reduced motion, and T-70's moves cannot be set to a time.
 * clip.mjs's `--motion` is never passed: glides in a clip are a later ticket.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { inert } from './inert.js';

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

/** A path with every link in its existing part followed, so a link under $HOME cannot lead to /tmp. */
function realish(p: string): string {
  let head = p;
  const tail: string[] = [];
  while (!fs.existsSync(head)) {
    const up = path.dirname(head);
    if (up === head) return p;
    tail.unshift(path.basename(head));
    head = up;
  }
  try { return path.join(fs.realpathSync(head), ...tail); } catch { return p; }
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
  const home = realish(path.resolve(o.home ?? os.homedir()));
  const asked = o.out
    ? path.resolve(o.out)
    : path.join(home, 'Videos', 'repo-tour', `${folderName(o.repoName)}-stops-${o.from}-${o.to}`);
  const dir = realish(asked);
  const say = `--out ${inert(asked)}`;
  if (/^\/(?:var\/)?tmp(?:\/|$)/.test(dir)) {
    throw new ClipRefusal(`${say}: not under ${dir.startsWith('/var') ? '/var/tmp' : '/tmp'}, which snap's ffmpeg cannot see; pick a folder under $HOME`);
  }
  if (dir === home || !inside(dir, home)) {
    throw new ClipRefusal(`${say}: the clip goes in a folder under $HOME (${inert(home)}), where snap's ffmpeg can see it`);
  }
  if (path.relative(home, dir).split(path.sep).some((part) => part.startsWith('.'))) {
    throw new ClipRefusal(`${say}: not in a hidden folder, which snap's ffmpeg cannot see; pick a plain folder under $HOME`);
  }
  if (o.repoPath && inside(dir, realish(path.resolve(o.repoPath)))) {
    throw new ClipRefusal(`${say}: not inside the toured repository; pick a folder outside it`);
  }
  return asked;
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
    if (!s.master || !fs.existsSync(s.master) || !fs.statSync(s.master).isFile()) return null;
    try {
      return readWav(fs.readFileSync(s.master));
    } catch (e) {
      throw new ClipRefusal(`stop ${s.stop}'s voice ${inert(s.master)}: ${(e as Error).message}`);
    }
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
    if (m) {
      const secs = m.data.length / ba / rate;
      if (Math.abs(secs - stops[i]!.duration) > LENGTH_SLACK_S) {
        throw new ClipRefusal(`stop ${stops[i]!.stop}'s voice lasts ${secs.toFixed(2)} s, but the page gives the stop `
          + `${stops[i]!.duration.toFixed(2)} s: rebuild the tour with its voice (repo-tour tour <repo> --voice --fresh)`);
      }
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
  const m = /<script>\s*window\.__PLAY__\s*=\s*([\s\S]*?);?\s*<\/script>/.exec(html);
  if (!m) return null;
  let v: unknown;
  try { v = JSON.parse(m[1]!); } catch { return null; }
  if (!Array.isArray(v) || !v.length) return null;
  const ok = v.every((s) => s && typeof s.duration === 'number' && s.duration > 0 && Array.isArray(s.beats)
    && s.beats.every((b: { t?: unknown; text?: unknown }) => b && typeof b.t === 'number' && typeof b.text === 'string'));
  return ok ? (v as PlayStop[]) : null;
}

/** JSON that is safe inside a <script>: nothing in it can close the element. */
function embed(v: unknown): string {
  return JSON.stringify(v)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/**
 * The shim clip.mjs records through: plain JS, no library. It mounts only over the page it was made for (`count`
 * stops, with play mode), wraps the stage in `<figure id="tour-clip">` with a caption (`.mk-cap`, written by
 * textContent) and a bar (`.mk-bar`, which clip.mjs hides), and mounts the kit's player. `seek(t)` finds the stop
 * and the time in it, hands them to play mode's `__tourPlay.seek(index, t)` (0-based, as `__tour.go` counts), and
 * resolves once the page has settled there.
 */
export function clipShim(count: number, timeline: ClipTimeline, narrated: boolean): string {
  return `(function () {
  'use strict';
  var COUNT = ${Math.trunc(count)}, T = ${embed(timeline)}, NARRATED = ${narrated ? 'true' : 'false'};
  function mount() {
    var tour = window.__tour, play = window.__tourPlay;
    if (!tour || typeof tour.count !== 'function') throw new Error('clip: this page has no tour');
    if (tour.count() !== COUNT) throw new Error('clip: this page has ' + tour.count() + ' stops; the clip was made for ' + COUNT);
    if (!play || typeof play.seek !== 'function') throw new Error('clip: this page has no play mode (window.__tourPlay)');
    var stage = document.getElementById('codepanel'), col = stage && stage.parentNode;
    if (!col || !col.parentNode) throw new Error('clip: this page has no stage (#codepanel)');
    var fig = document.createElement('figure');
    fig.id = ${JSON.stringify(SCENE_ID)};
    col.parentNode.insertBefore(fig, col);
    var head = document.createElement('p'); head.className = 'tc-stop'; fig.appendChild(head);
    fig.appendChild(col);
    // the stop line is filled at once (clip.mjs measures the figure before its first seek settles), and the
    // stop's title is added when the page has moved there; CLIP_CSS keeps it one line of a fixed height
    function stopLine(index, settled) {
      var s = settled && typeof tour.step === 'function' ? tour.step() : null;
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
        cap.textContent = a.text;
        stopLine(a.index, false);
        return Promise.resolve(play.seek(a.index, a.local)).then(function () { cap.textContent = a.text; stopLine(a.index, true); });
      }
    };
    window.MotionKit = { players: {} };
    window.MotionKit.players[${JSON.stringify(SCENE_ID)}] = player;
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
#${SCENE_ID} .tc-stop{margin:0;padding:8px 16px;height:36px;box-sizing:border-box;font:600 14px/20px system-ui,sans-serif;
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
}

/**
 * Everything before the recording: the range, the out folder, the sound and the clip page. Every refusal comes
 * before anything is written. `voiceFor(stop)` names a stop's kit master, when the tour has one.
 */
export function prepareClip(o: {
  page: string; stops: string | null; out: string | null; fps: number; width: number;
  repoName: string; repoPath: string | null; voiceFor?: (stop: number) => string | null;
}): PreparedClip {
  if (!(o.fps >= FPS_RANGE[0] && o.fps <= FPS_RANGE[1])) {
    throw new ClipRefusal(`--fps ${o.fps}: between ${FPS_RANGE[0]} and ${FPS_RANGE[1]}`);
  }
  if (!(o.width >= WIDTH_RANGE[0] && o.width <= WIDTH_RANGE[1])) {
    throw new ClipRefusal(`--width ${o.width}: between ${WIDTH_RANGE[0]} and ${WIDTH_RANGE[1]} CSS px`);
  }
  const html = fs.readFileSync(o.page, 'utf8');
  const play = readPlay(html);
  if (!play) {
    throw new ClipRefusal(`${inert(o.page)} has no play mode (it was built before play mode); `
      + 'rebuild it with: repo-tour tour <repo> --fresh');
  }
  const { from, to } = parseStops(o.stops, play.length);
  const out = outDir({ out: o.out, repoName: o.repoName, from, to, repoPath: o.repoPath });
  const stops: ClipStop[] = play.slice(from - 1, to).map((p, k) => ({
    stop: from + k, duration: p.duration, beats: p.beats, master: o.voiceFor?.(from + k) ?? null,
  }));
  const joined = joinVoice(stops, path.join(out, 'voice'));
  const timeline = joined ? joined.timeline : clipTimeline(stops);
  fs.mkdirSync(out, { recursive: true });
  const pagePath = path.join(out, 'clip-page.html');
  fs.writeFileSync(pagePath, clipPage(html, clipShim(play.length, timeline, !!joined)));
  return { page: o.page, out, from, to, count: play.length, timeline, joined, clipPage: pagePath };
}

// ------------------------------------------------------------------ the recording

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
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  try { createRequire(path.join(root, 'x.js')).resolve('playwright-core/package.json'); return root; } catch { return null; }
}

/** What clip.mjs wrote, from its clip.json (paths relative to the out folder). */
export interface Recorded {
  clip: string; sheet: string; check: string;
  frames: number | null; size: string | null; videoS: number | null; decode: string | null;
}

export interface RecordRun {
  /** clip.mjs's exit: 0 the clip passed its check, 1 a check failed, 2 it could not run (null: it was stopped) */
  code: number | null;
  /** its own words, each line inert */
  said: string[];
  seconds: number;
  recorded: Recorded | null;
}

/** Runs the kit's clip.mjs over the prepared page. It takes minutes: a frame per 1/fps of the range. */
export function runClip(prep: PreparedClip, o: { fps: number; width: number; recorder: string }): RecordRun {
  const t0 = Date.now();
  const pw = ownPlaywright();
  const r = spawnSync(process.execPath, [o.recorder, ...recorderArgs(prep, o.fps, o.width)], {
    encoding: 'utf8', maxBuffer: 64 << 20, env: { ...process.env, ...(pw ? { PW_DIR: pw } : {}) },
  });
  const said = `${r.stdout ?? ''}\n${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`
    .split('\n').map((l) => l.trimEnd()).filter(Boolean).map(inert);
  let recorded: Recorded | null = null;
  if (r.status === 0) {
    const check = path.join(prep.out, 'clip.json');
    let rep: Record<string, unknown> = {};
    try { rep = JSON.parse(fs.readFileSync(check, 'utf8')); } catch { rep = {}; }
    const at = (v: unknown, d: string): string => path.resolve(prep.out, typeof v === 'string' && v ? v : d);
    const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    recorded = {
      clip: at(rep.clip, 'clip.mp4'), sheet: at(rep.sheet, 'clip-sheet.png'), check,
      frames: num(rep.frames), size: typeof rep.size === 'string' ? rep.size : null, videoS: num(rep.video_s),
      decode: typeof rep.decode === 'string' ? rep.decode : null,
    };
  }
  return { code: r.status, said, seconds: (Date.now() - t0) / 1000, recorded };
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
