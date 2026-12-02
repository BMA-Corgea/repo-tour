/**
 * T-72: play mode with a voice. Each stop is read aloud, and the caption changes beat when the voice does.
 *
 * A built tour page is opened from one file (file://, every network request refused) in a headless Chromium,
 * with a voice for some of its stops, and played the way a reader plays it. Held here:
 *   - the page's beats for a voiced stop are the voice's: its length and each beat's start (the build side);
 *   - nothing sounds before Play is pressed;
 *   - a voiced stop's voice starts when its move has come to rest, and while it sounds the caption is the beat
 *     the voice is reading: the caption and audio.currentTime agree within 0.25 s at every sample;
 *   - Pause stops the voice, and Play goes on from the same place;
 *   - Back, Next, a jump and a seek re-sync the voice to the stop and the time play is at;
 *   - with the sound off, and under reduced motion, the captions still carry the tour;
 *   - a stop whose voice file is missing plays with captions only, and the page says so in one line;
 *   - a hidden tab stops the voice, and so does a pause from outside the page (play pauses with it);
 *   - nothing leaves the machine.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { digest, type DigestResult } from '../src/digest.js';
import { renderRepoView } from '../src/repoview.js';
import { narrate } from '../src/narrate.js';
import { playTimeline } from '../src/tourplay.js';
import type { PageVoice } from '../src/voice.js';
import type { CodeStep } from '../src/codetour.js';
import type { Architecture, Subsystem } from '../src/architecture.js';

const LINES = 160;
const TRACK = path.join(__dirname, 'fixtures', 'voice', 'track-9s.mp3');
/** the fixture track's length: a 9 s tone, MP3 at 48 kbps */
const TRACK_S = 9;
const TOL = 0.25;

function fixtureRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't72-'));
  const body = (n: string): string =>
    Array.from({ length: LINES }, (_, i) => `export function ${n}${i}(x: number): number {\n  return x + ${i};\n}`).join('\n');
  for (const d of ['app', 'lib', 'core']) fs.mkdirSync(path.join(dir, d));
  fs.writeFileSync(path.join(dir, 'app/main.ts'), `import { u0 } from '../lib/util';\nimport { c0 } from '../core/base';\n${body('m')}\n`);
  fs.writeFileSync(path.join(dir, 'lib/util.ts'), `import { c1 } from '../core/base';\n${body('u')}\n`);
  fs.writeFileSync(path.join(dir, 'core/base.ts'), `${body('c')}\n`);
  return dir;
}

function sub(p: string, file: string): Subsystem {
  return {
    path: p, name: p, kind: 'directory', fileCount: 1, loc: 480, publicSymbols: LINES, score: 1,
    topFiles: [{ path: file, score: 1, why: 'only file' }], languages: { typescript: 1 }, purpose: null,
  };
}

const ARCH: Architecture = {
  subsystems: [sub('app', 'app/main.ts'), sub('lib', 'lib/util.ts'), sub('core', 'core/base.ts')],
  edges: [{ from: 'app', to: 'lib', count: 1 }, { from: 'app', to: 'core', count: 1 }, { from: 'lib', to: 'core', count: 1 }],
  layers: [['app'], ['lib'], ['core']],
  unconnected: [], unassignedFiles: 0, overview: null,
};

const stop = (s: Partial<CodeStep> & { title: string; summary: string }): CodeStep =>
  ({ file: '', startLine: 0, endLine: 0, text: s.summary, ...s }) as CodeStep;

const STEPS: CodeStep[] = [
  stop({ title: 'The whole system', architecture: { part: null },
    summary: 'Three parts carry this repository, and each one has a single plain job to do. ' +
      'The app part leans on the other two parts, and nothing at all leans back on it. ' +
      'The core part sits at the bottom, holding what every other part of the code stands on.' }),
  stop({ title: 'Deep in main', file: 'app/main.ts', startLine: 300, endLine: 305,
    summary: 'The main file starts the work when the program runs, and it reads the input first. ' +
      'It writes <b>bold</b> &amp; a <script>alert(1)</script> tag as plain text, never as markup. ' +
      'Then it hands each number on to the helpers in the lib part, one at a time.' }),
  stop({ title: 'Base', file: 'core/base.ts', startLine: 10, endLine: 14,
    summary: 'The base file is what everything else stands on.' }),
  stop({ title: 'Into util', file: 'lib/util.ts', startLine: 400, endLine: 409,
    summary: 'The util file is the last stop. It ends the tour.' }),
];
const BEATS = playTimeline(STEPS.map((s) => ({ ...s, summary: narrate(s).summary }))).map((t) => t.beats.map((b) => b.text));

/** A voice for a stop: the fixture track, its beats spread evenly after the kit's 0.3 s lead. */
function voiceFor(i: number, src: string): PageVoice {
  const k = BEATS[i]!.length;
  return {
    src, key: `k${i}`, duration: TRACK_S, beats: BEATS[i]!,
    starts: BEATS[i]!.map((_, j) => +(0.3 + j * ((TRACK_S - 0.8) / k)).toFixed(3)),
  };
}

let dir = '';
let pageFile = '';
let plainFile = '';
let result: DigestResult;
let browser: Browser;
const blocked: string[] = [];
let VOICES: (PageVoice | null)[] = [];

beforeAll(async () => {
  dir = fixtureRepo();
  result = await digest(dir, { write: false });
  const data = 'data:audio/mpeg;base64,' + fs.readFileSync(TRACK).toString('base64');
  // stops 1 and 2 voiced inline, stop 3 has no voice, stop 4's voice is a file beside the page that is not there
  VOICES = [voiceFor(0, data), voiceFor(1, data), null, voiceFor(3, 'tour.voice/stop-004.mp3')];
  const base = { steps: STEPS, itinerary: ['app/main.ts', 'lib/util.ts', 'core/base.ts'], architecture: ARCH };
  pageFile = path.join(dir, 'tour.html');
  fs.writeFileSync(pageFile, renderRepoView(result, { ...base, voice: VOICES }));
  plainFile = path.join(dir, 'plain.html');
  fs.writeFileSync(plainFile, renderRepoView(result, base));
  browser = await chromium.launch({ headless: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

/** The one console error a missing voice file makes: the browser's own load error for that file. */
const missingFile = (e: string): boolean => /ERR_FILE_NOT_FOUND|Failed to load resource/.test(e);

async function openTour(reduced: boolean, file = pageFile): Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await ctx.setOffline(true);
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('file:') || u.startsWith('data:')) return route.continue();
    blocked.push(u);
    return route.abort();
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(pathToFileURL(file).href);
  return { ctx, page, errors };
}

interface Sample {
  stop: number; t: number; beat: number; caption: string; playing: boolean; moving: boolean;
  /** the <audio> element's own clock and whether it sounds */
  audioT: number; sounding: boolean; src: string;
}

/** Play's state, the tour's motion and the audio element's own state, read together in the page. */
const sample = (page: Page): Promise<Sample> => page.evaluate(() => {
  const p = (window as any).__tourPlay;
  const a = document.getElementById('tvoice') as HTMLAudioElement | null;
  if (!p) throw new Error('no play mode on this page');
  if (!a) throw new Error('no <audio id="tvoice"> on this page');
  const s = p.state();
  return { stop: s.stop, t: s.t, beat: s.beat, caption: s.caption, playing: s.playing, moving: (window as any).__tour.moving(),
    audioT: a.currentTime, sounding: !a.paused && !a.ended, src: a.currentSrc || a.src || '' };
});

/** Starts sampling in the page every 50 ms; the returned function stops it and hands back what it saw. */
async function record(page: Page): Promise<() => Promise<Sample[]>> {
  await page.evaluate(() => {
    const w = window as any;
    w.__samples = [];
    w.__sampler = setInterval(() => {
      const s = w.__tourPlay.state();
      const a = document.getElementById('tvoice') as HTMLAudioElement;
      w.__samples.push({ stop: s.stop, t: s.t, beat: s.beat, caption: s.caption, playing: s.playing, moving: w.__tour.moving(),
        audioT: a.currentTime, sounding: !a.paused && !a.ended, src: a.currentSrc || a.src || '' });
    }, 50);
  });
  return () => page.evaluate(() => { const w = window as any; clearInterval(w.__sampler); return w.__samples; });
}

type Timeline = { duration: number; beats: { t: number; text: string }[] }[];
const timeline = (page: Page): Promise<Timeline> => page.evaluate(() => (window as any).__tourPlay.timeline());

/** The beat a time falls in. */
function beatAt(beats: { t: number }[], t: number): number {
  let i = 0;
  for (let j = 0; j < beats.length; j++) if (t >= beats[j]!.t) i = j;
  return i;
}

/** Every sample where the voice sounds: the caption is the beat the voice is at, within TOL either way. */
function disagreements(samples: Sample[], tl: Timeline): string[] {
  const bad: string[] = [];
  for (const s of samples) {
    if (!s.sounding || s.stop < 0) continue;
    const beats = tl[s.stop]!.beats;
    const ok = [s.audioT - TOL, s.audioT, s.audioT + TOL].some((x) => beats[beatAt(beats, x)]!.text === s.caption);
    if (!ok) bad.push(`stop ${s.stop} audio ${s.audioT.toFixed(2)} s: caption "${s.caption.slice(0, 40)}" is beat ${beats.findIndex((b) => b.text === s.caption)}, the voice is at beat ${beatAt(beats, s.audioT)}`);
    if (Math.abs(s.t - s.audioT) > TOL) bad.push(`stop ${s.stop}: play's clock ${s.t.toFixed(2)} s, the audio ${s.audioT.toFixed(2)} s`);
  }
  return bad;
}

async function pressPlay(page: Page): Promise<void> {
  await page.locator('#tplaybtn').click();
}
const until = (page: Page, fn: string, timeout = 20_000): Promise<unknown> =>
  page.waitForFunction(fn, undefined, { timeout, polling: 30 });

describe('T-72: the voice in the page, built', () => {
  it('a voiced stop is timed by its voice: its length, and each beat at the voice\'s start; the first at 0', async () => {
    const { ctx, page } = await openTour(false);
    const tl = await timeline(page);
    for (const i of [0, 1, 3]) {
      const v = VOICES[i]!;
      expect(tl[i]!.duration, `stop ${i + 1}'s length is not its voice's`).toBe(v.duration);
      expect(tl[i]!.beats.map((b) => b.t)).toEqual(v.starts.map((s, j) => (j === 0 ? 0 : s)));
      expect(tl[i]!.beats.map((b) => b.text)).toEqual(BEATS[i]);
    }
    // a stop with no voice keeps T-71's reading-speed beats
    const plain = playTimeline(STEPS.map((s) => ({ ...s, summary: narrate(s).summary })));
    expect(tl[2]).toEqual(plain[2]);
    expect(BEATS[0]!.length, 'the fixture stop should have several beats').toBeGreaterThanOrEqual(3);
    // the page carries each stop's source and key, and nothing else of the voice
    const v = await page.evaluate(() => (window as any).__VOICE__);
    expect(v.map((x: any) => (x ? Object.keys(x).sort() : null))).toEqual([['key', 'src'], ['key', 'src'], null, ['key', 'src']]);
    expect(v[3].src).toBe('tour.voice/stop-004.mp3');
    await ctx.close();
  }, 60_000);

  it('a voice whose beats are not the stop\'s caption beats, or whose source is not a voice file, is left out', () => {
    const data = 'data:audio/mpeg;base64,' + fs.readFileSync(TRACK).toString('base64');
    const wrong = { ...voiceFor(0, data), beats: ['Something else was said.'], starts: [0.3] };
    const hostile = voiceFor(1, 'javascript:alert(1)');
    const away = voiceFor(2, 'https://example.com/a.mp3');
    const html = renderRepoView(result, {
      steps: STEPS, itinerary: ['app/main.ts'], architecture: ARCH, voice: [wrong, hostile, away, null],
    });
    const voice = /window\.__VOICE__ = (.*?);<\/script>/.exec(html);
    expect(voice?.[1]).toBe('[null,null,null,null]');
    expect(html).not.toContain('javascript:alert');
    expect(html).not.toContain('example.com/a.mp3');
  });

  it('a page with no voice has no Sound control and plays as T-71\'s does', async () => {
    const { ctx, page, errors } = await openTour(false, plainFile);
    expect(await page.locator('#tsoundbtn').isVisible()).toBe(false);
    await pressPlay(page);
    await until(page, '(() => { const s = window.__tourPlay.state(); return s.stop === 0 && s.t > 0.3; })()');
    const s = await sample(page);
    expect(s.sounding).toBe(false);
    expect(errors).toEqual([]);
    await ctx.close();
  }, 60_000);
});

for (const reduced of [false, true]) {
  const mode = reduced ? 'reduced motion' : 'motion';

  describe(`T-72: the voice (${mode})`, () => {
    it('nothing sounds before Play; then each voiced stop is read, and the caption follows the voice within 0.25 s', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      await page.waitForTimeout(800);
      const idle = await sample(page);
      expect(idle.sounding, 'the voice started by itself').toBe(false);
      expect(await page.locator('#tsoundbtn').getAttribute('aria-pressed')).toBe('true');
      const tl = await timeline(page);
      const stopRec = await record(page);
      await pressPlay(page);
      // through stops 1 and 2 (both voiced) and into stop 3 (no voice)
      await until(page, '(() => window.__tourPlay.state().stop === 2)()', 40_000);
      const samples = await stopRec();
      expect(disagreements(samples, tl)).toEqual([]);
      for (const i of [0, 1]) {
        const heard = samples.filter((s) => s.stop === i && s.sounding);
        expect(heard.length, `stop ${i + 1} was never read aloud`).toBeGreaterThan(20);
        // every beat of the stop was on screen while the voice read it
        expect(new Set(heard.map((s) => s.beat)).size, `stop ${i + 1}: not every beat showed with the voice`).toBe(tl[i]!.beats.length);
      }
      // the voice waits for the move to rest
      expect(samples.filter((s) => s.moving && s.sounding), 'the voice sounded while the stop was still moving').toEqual([]);
      // a stop with no voice runs on the clock, in silence
      await until(page, '(() => { const s = window.__tourPlay.state(); return s.stop === 2 && s.t > 0.5; })()');
      expect((await sample(page)).sounding).toBe(false);
      if (reduced) expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 90_000);

    it('Pause stops the voice; Play goes on from the same place', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      await pressPlay(page);
      await until(page, '(() => { const a = document.getElementById("tvoice"); return !a.paused && a.currentTime > 2; })()');
      await pressPlay(page);   // the same button, now Pause
      const a = await sample(page);
      expect([a.playing, a.sounding], 'Pause did not stop the voice').toEqual([false, false]);
      await page.waitForTimeout(700);
      const b = await sample(page);
      expect(b.audioT, 'the voice moved on while paused').toBe(a.audioT);
      expect(b.caption).toBe(a.caption);
      expect(Math.abs(a.t - a.audioT)).toBeLessThanOrEqual(TOL);
      await pressPlay(page);
      await until(page, '(() => !document.getElementById("tvoice").paused)()');
      const c = await sample(page);
      expect(c.stop).toBe(a.stop);
      expect(Math.abs(c.audioT - a.audioT), 'Play did not go on from where it paused').toBeLessThanOrEqual(TOL);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 60_000);

    it('Next, Back and a seek re-sync the voice to the stop and the time play is at', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      const tl = await timeline(page);
      await pressPlay(page);
      await until(page, '(() => { const a = document.getElementById("tvoice"); return !a.paused && a.currentTime > 2.5; })()');
      // Next, mid-voice: stop 2's voice from its start, once its move rests
      await page.locator('#gnext').click();
      await until(page, '(() => { const s = window.__tourPlay.state(); const a = document.getElementById("tvoice"); return s.stop === 1 && !a.paused; })()');
      const n = await sample(page);
      expect(n.audioT, 'Next did not start the next stop\'s voice from its start').toBeLessThan(1);
      expect(n.caption).toBe(tl[1]!.beats[beatAt(tl[1]!.beats, n.audioT)]!.text);
      // Back: stop 1's voice from its start
      await page.locator('#gback').click();
      await until(page, '(() => { const s = window.__tourPlay.state(); const a = document.getElementById("tvoice"); return s.stop === 0 && !a.paused; })()');
      const b = await sample(page);
      expect(b.audioT, 'Back did not start the stop\'s voice from its start').toBeLessThan(1);
      // a seek on the stop play is at, then to another stop: the voice goes there too
      await page.evaluate(() => (window as any).__tourPlay.seek(0, 6));
      await until(page, '(() => { const a = document.getElementById("tvoice"); return !a.paused && a.currentTime >= 6; })()');
      const s1 = await sample(page);
      expect(s1.audioT).toBeLessThan(6 + 0.6);
      expect(s1.caption).toBe(tl[0]!.beats[beatAt(tl[0]!.beats, s1.audioT)]!.text);
      await page.evaluate(() => (window as any).__tourPlay.seek(1, 4));
      await until(page, '(() => { const s = window.__tourPlay.state(); const a = document.getElementById("tvoice"); return s.stop === 1 && !a.paused && a.currentTime >= 4; })()');
      const s2 = await sample(page);
      expect(s2.audioT).toBeLessThan(4 + 0.6);
      expect(s2.caption).toBe(tl[1]!.beats[beatAt(tl[1]!.beats, s2.audioT)]!.text);
      // End tour stops the voice
      await page.locator('#gend').click();
      await until(page, '(() => window.__tourPlay.state().stop === -1)()');
      expect((await sample(page)).sounding, 'the voice went on after the tour ended').toBe(false);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 60_000);

    it('with the sound off, the captions carry the tour on the voice\'s beats; on again, the voice picks up there', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      const tl = await timeline(page);
      await pressPlay(page);
      await until(page, '(() => !document.getElementById("tvoice").paused)()');
      await page.locator('#tsoundbtn').click();
      expect(await page.locator('#tsoundbtn').getAttribute('aria-pressed')).toBe('false');
      const a = await sample(page);
      expect(a.sounding, 'Sound off did not stop the voice').toBe(false);
      expect(a.playing, 'Sound off paused play').toBe(true);
      await page.waitForTimeout(1500);
      const b = await sample(page);
      expect(b.sounding).toBe(false);
      expect(b.t - a.t, 'the captions did not go on with the sound off').toBeGreaterThan(1);
      expect(b.caption).toBe(tl[b.stop]!.beats[beatAt(tl[b.stop]!.beats, b.t)]!.text);
      await page.locator('#tsoundbtn').click();
      await until(page, '(() => !document.getElementById("tvoice").paused)()');
      const c = await sample(page);
      expect(Math.abs(c.audioT - c.t), 'the voice did not pick up where the captions were').toBeLessThanOrEqual(TOL);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 60_000);

    it('a stop whose voice file is missing plays with captions only, says so in one line, and the tour goes on', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      await page.evaluate(() => (window as any).__tourPlay.seek(3, 0));
      await pressPlay(page);
      await until(page, '(() => window.__tourPlay.state().t > 1)()');
      const s = await sample(page);
      expect(s.stop).toBe(3);
      expect(s.sounding).toBe(false);
      const note = await page.locator('#tvnote').textContent();
      expect(note).toMatch(/stop 4/i);
      expect(note!.split('\n')).toHaveLength(1);
      await until(page, '(() => { const s = window.__tourPlay.state(); return !s.playing && s.t >= s.duration; })()', 20_000);
      expect(errors.filter((e) => !missingFile(e))).toEqual([]);
      await ctx.close();
    }, 60_000);

    it('a hidden tab stops the voice, and it stays stopped when the tab comes back', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      await pressPlay(page);
      await until(page, '(() => { const a = document.getElementById("tvoice"); return !a.paused && a.currentTime > 1; })()');
      const setHidden = (h: boolean) => page.evaluate((hide) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hide });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hide ? 'hidden' : 'visible') });
        document.dispatchEvent(new Event('visibilitychange'));
      }, h);
      await setHidden(true);
      expect((await sample(page)).sounding).toBe(false);
      await setHidden(false);
      await page.waitForTimeout(500);
      expect((await sample(page)).sounding).toBe(false);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 60_000);

    it('paused from outside the page (media keys, a headset): play pauses too, and Play goes on from there', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      await pressPlay(page);
      await until(page, '(() => { const a = document.getElementById("tvoice"); return !a.paused && a.currentTime > 1; })()');
      await page.evaluate(() => (document.getElementById('tvoice') as HTMLAudioElement).pause());
      await page.waitForTimeout(600);
      const held = await sample(page);
      expect(held.sounding, 'the voice started again on its own').toBe(false);
      expect(held.playing).toBe(false);
      await page.locator('#tplaybtn').click();
      await until(page, '(() => { const a = document.getElementById("tvoice"); return !a.paused; })()');
      const on = await sample(page);
      expect(on.stop).toBe(held.stop);
      expect(Math.abs(on.audioT - held.audioT)).toBeLessThan(0.5);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 60_000);

    it('paused from outside, with frames running before the browser delivers the pause event: play still pauses', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      await pressPlay(page);
      await until(page, '(() => { const a = document.getElementById("tvoice"); return !a.paused && a.currentTime > 1; })()');
      // the page's own pause listener never hears it: the frame loop alone must see the voice was stopped from outside
      await page.evaluate(() => {
        const a = document.getElementById('tvoice') as HTMLAudioElement;
        a.addEventListener('pause', (e) => e.stopImmediatePropagation(), true);
        a.pause();
      });
      await page.waitForTimeout(600);
      const held = await sample(page);
      expect(held.sounding, 'the voice started again on its own').toBe(false);
      expect(held.playing).toBe(false);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 60_000);
  });
}

describe('T-72: nothing leaves the machine', () => {
  it('no request was made to anywhere but the page\'s own files', () => {
    expect(blocked).toEqual([]);
  });
});
