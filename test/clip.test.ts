/**
 * T-73: `repo-tour clip`, a stretch of a tour as an MP4 recorded by the motion kit's clip.mjs.
 *
 *   - `--stops`: 1-based and inclusive, as the page counts; a bad range is one line naming the tour's count.
 *   - The out folder: under $HOME, never /tmp, never a hidden folder, never the toured repository (snap's ffmpeg is
 *     handed these paths), refused in one line naming --out before anything is written.
 *   - The sound: the stops' kit masters (PCM WAV) laid end to end in plain JS, each stop exactly as long as the
 *     page plays it, silence for a stop with no voice, and a timings.json in the kit's shape for clip.mjs.
 *   - The shim: the text that mounts the tour as the kit's player (`MotionKit.players['tour-clip']`), checked in a
 *     headless Chromium over a stand-in page that has `__tour` and `__tourPlay` as T-71 plans them.
 *   - The command: refusals, a page without play mode, and the clip folder it prepares.
 *
 *   - Step 2a: the shim over a real built page (T-71's play mode as landed): the figure clip.mjs screenshots holds
 *     the stage, the stop line and one caption, and keeps its size when clip.mjs shrinks the viewport to it; the
 *     command hands the page to clip.mjs (a fake one here, through REPO_TOUR_CLIP) and says what it wrote.
 *   - Opt-in, REPO_TOUR_REAL_CLIP=1: two stops of a built page through the real clip.mjs, decoded.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Browser } from 'playwright-core';
import {
  parseStops, outDir, readWav, writeWav, clipTimeline, joinVoice, clipShim, clipPage, readPlay, ClipRefusal,
  recorderArgs, findRecorder, prepareClip, readVoiceKeys,
  type ClipStop,
} from '../src/clip.js';
import { digest } from '../src/digest.js';
import { voiceCacheDir } from '../src/voice.js';
import * as clipModule from '../src/clip.js';
import { renderRepoView } from '../src/repoview.js';
import type { CodeStep } from '../src/codetour.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = os.homedir();

// ------------------------------------------------------------------ fixture WAVs

/** A PCM WAV header (the kit's master is 44.1 kHz, mono, 24-bit) around `data`. */
function fmtChunk(rate: number, bits: number, channels = 1): Buffer {
  const f = Buffer.alloc(16);
  f.writeUInt16LE(1, 0); f.writeUInt16LE(channels, 2); f.writeUInt32LE(rate, 4);
  f.writeUInt32LE(rate * channels * (bits / 8), 8); f.writeUInt16LE(channels * (bits / 8), 12); f.writeUInt16LE(bits, 14);
  return f;
}
/** `seconds` of a constant non-zero sample, so silence and voice can be told apart byte by byte. */
function tone(seconds: number, rate = 44100, bits = 24, byte = 0x11): Buffer {
  const fmt = fmtChunk(rate, bits);
  const data = Buffer.alloc(Math.round(seconds * rate) * (bits / 8), byte);
  const head = Buffer.alloc(12); head.write('RIFF', 0); head.writeUInt32LE(4 + 8 + 16 + 8 + data.length, 4); head.write('WAVE', 8);
  // a LIST chunk before data, as ffmpeg writes one: the reader must skip it
  const list = Buffer.concat([Buffer.from('LIST'), Buffer.from([4, 0, 0, 0]), Buffer.from('INFO')]);
  const fh = Buffer.alloc(8); fh.write('fmt ', 0); fh.writeUInt32LE(16, 4);
  const dh = Buffer.alloc(8); dh.write('data', 0); dh.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, fh, fmt, list, dh, data]);
}

let scratch = '';
let homeScratch = '';
beforeAll(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-tour-t73-'));
  // the clip's out folder must be under $HOME and not hidden, so the command's own test writes there and cleans up
  homeScratch = fs.mkdtempSync(path.join(HOME, 'repo-tour-clip-test-'));
});
afterAll(() => {
  if (scratch.startsWith(os.tmpdir() + path.sep)) fs.rmSync(scratch, { recursive: true, force: true });
  if (homeScratch.startsWith(path.join(HOME, 'repo-tour-clip-test-'))) fs.rmSync(homeScratch, { recursive: true, force: true });
});

// ------------------------------------------------------------------ --stops

describe('parseStops: 1-based and inclusive, as the page counts', () => {
  it('reads a range, one stop, and no flag as the whole tour', () => {
    expect(parseStops('3-7', 30)).toEqual({ from: 3, to: 7 });
    expect(parseStops('4', 30)).toEqual({ from: 4, to: 4 });
    expect(parseStops(null, 30)).toEqual({ from: 1, to: 30 });
    expect(parseStops(' 1 - 30 ', 30)).toEqual({ from: 1, to: 30 });
  });
  it('refuses a bad range in one line that names the tour’s count', () => {
    for (const bad of ['0', '31', '7-3', '3-', '-3', 'a-b', '', '2.5', '3-31', '1-2-3']) {
      let err: unknown = null;
      try { parseStops(bad, 30); } catch (e) { err = e; }
      expect(err, bad).toBeInstanceOf(ClipRefusal);
      const msg = (err as Error).message;
      expect(msg, bad).toMatch(/--stops/);
      expect(msg, bad).toMatch(/this tour has 30 stops/);
      expect(msg, bad).not.toMatch(/\n/);
    }
  });
});

// ------------------------------------------------------------------ the out folder

describe('outDir: under $HOME, never /tmp, never hidden, never the toured repository', () => {
  const home = '/home/someone';
  it('defaults to ~/Videos/repo-tour/<repo>-stops-<a>-<b>/', () => {
    expect(outDir({ out: null, repoName: 'autoSQL', from: 3, to: 7, home }))
      .toBe('/home/someone/Videos/repo-tour/autoSQL-stops-3-7');
    // a repository name is made safe for a folder name
    expect(outDir({ out: null, repoName: '../we ird/.name', from: 1, to: 1, home }))
      .toBe('/home/someone/Videos/repo-tour/we-ird-name-stops-1-1');
  });
  it('takes --out as given, resolved, when it is allowed', () => {
    expect(outDir({ out: '/home/someone/clips/a', repoName: 'x', from: 1, to: 2, home })).toBe('/home/someone/clips/a');
  });
  it('refuses /tmp, a path outside $HOME, any hidden folder, and the toured repository, in one line naming --out', () => {
    // each line says what is wrong with this folder ("is under /tmp"), never what it is not
    const cases: Array<[string, RegExp]> = [
      ['/tmp/clips', /^--out \/tmp\/clips is under \/tmp, which snap's ffmpeg cannot see; pick a folder under \$HOME$/],
      ['/var/tmp/clips', /^--out \/var\/tmp\/clips is under \/var\/tmp, which snap's ffmpeg cannot see; pick a folder under \$HOME$/],
      ['/srv/clips', /^--out \/srv\/clips: the clip goes in a folder under \$HOME \(\/home\/someone\), where snap's ffmpeg can see it$/],
      ['/home/someone/.cache/clips',
        /^--out \/home\/someone\/\.cache\/clips is in a hidden folder, which snap's ffmpeg cannot see; pick a plain folder under \$HOME$/],
      ['/home/someone/work/.autodev/evidence', /^--out \/home\/someone\/work\/\.autodev\/evidence is in a hidden folder, /],
      ['/home/someone/code/repo/out', /^--out \/home\/someone\/code\/repo\/out is inside the toured repository; pick a folder outside it$/],
      ['/home/someone', /^--out \/home\/someone: the clip goes in a folder under \$HOME/],
    ];
    for (const [out, why] of cases) {
      let err: unknown = null;
      try { outDir({ out, repoName: 'x', from: 1, to: 2, home, repoPath: '/home/someone/code/repo' }); } catch (e) { err = e; }
      expect(err, out).toBeInstanceOf(ClipRefusal);
      expect((err as Error).message, out).toMatch(/^--out /);
      expect((err as Error).message, out).toMatch(why);
      expect((err as Error).message, out).not.toMatch(/\n/);
    }
  });
  it('refuses a name with terminal escapes without echoing them raw', () => {
    let err: unknown = null;
    try { outDir({ out: '/tmp/\x1b[31mred', repoName: 'x', from: 1, to: 1, home }); } catch (e) { err = e; }
    expect((err as Error).message).not.toContain('\x1b');
  });
  it('refuses a folder with a % in its path, which the recorder’s ffmpeg would read as a frame number', () => {
    let err: unknown = null;
    try { outDir({ out: '/home/someone/clips 100%/a', repoName: 'x', from: 1, to: 1, home }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ClipRefusal);
    expect((err as Error).message).toBe("--out /home/someone/clips 100%/a has a % in its path, which the recorder's ffmpeg "
      + 'reads as a frame number; pick a folder without one');
  });
  it('refuses an empty --out, and reads a leading ~ as $HOME', () => {
    expect(() => outDir({ out: '', repoName: 'x', from: 1, to: 1, home })).toThrow(/^--out needs a folder$/);
    expect(outDir({ out: '~/clips/a', repoName: 'x', from: 1, to: 2, home })).toBe('/home/someone/clips/a');
  });
  it('follows links as they are on disk: a dangling link to /tmp, a file, and a $HOME that is itself a link', () => {
    const base = fs.mkdtempSync(path.join(homeScratch, 'links-'));
    const dangling = path.join(base, 'to-tmp');
    fs.symlinkSync(path.join(os.tmpdir(), 'no-such-folder-zz'), dangling);
    expect(() => outDir({ out: dangling, repoName: 'x', from: 1, to: 1, home: HOME })).toThrow(/is under \/tmp/);
    const file = path.join(base, 'a-file'); fs.writeFileSync(file, 'x');
    expect(() => outDir({ out: file, repoName: 'x', from: 1, to: 1, home: HOME }))
      .toThrow(/^--out .*a-file is a file, not a folder; pick a folder$/);
    expect(() => outDir({ out: path.join(file, 'sub'), repoName: 'x', from: 1, to: 1, home: HOME }))
      .toThrow(/^--out .*a-file\/sub is under a file, not a folder; pick a folder$/);
    // a $HOME reached through a link: the folder is named under $HOME as given, which is how clip.mjs checks it
    const real = path.join(base, 'real-home'); fs.mkdirSync(real);
    const linked = path.join(base, 'linked-home'); fs.symlinkSync(real, linked);
    expect(outDir({ out: path.join(real, 'clips'), repoName: 'x', from: 1, to: 1, home: linked })).toBe(path.join(linked, 'clips'));
  });
});

// ------------------------------------------------------------------ the sound

describe('readWav / writeWav: the kit’s master in plain JS', () => {
  it('reads the format and the samples, skipping chunks it does not need, and writes them back', () => {
    const w = readWav(tone(0.5));
    expect(w.format).toEqual({ audioFormat: 1, channels: 1, sampleRate: 44100, bitsPerSample: 24, blockAlign: 3 });
    expect(w.data.length).toBe(22050 * 3);
    const again = readWav(writeWav(w.fmt, w.data));
    expect(again.format).toEqual(w.format);
    expect(again.data.equals(w.data)).toBe(true);
  });
  it('refuses a file that is not a PCM WAV', () => {
    expect(() => readWav(Buffer.from('ID3\x04 not a wav at all, an mp3'))).toThrow(ClipRefusal);
  });
});

describe('clipTimeline: the range as one clip, each stop as long as the page plays it', () => {
  const stops: ClipStop[] = [
    { stop: 2, duration: 3, beats: [{ t: 0, text: 'two a' }, { t: 1.5, text: 'two b' }], master: null },
    { stop: 3, duration: 2, beats: [{ t: 0, text: 'three' }], master: null },
  ];
  it('lays the stops end to end, with beats in clip time', () => {
    const tl = clipTimeline(stops);
    expect(tl.duration).toBeCloseTo(5, 9);
    expect(tl.stops).toEqual([{ stop: 2, start: 0, duration: 3 }, { stop: 3, start: 3, duration: 2 }]);
    expect(tl.beats).toEqual([
      { t: 0, text: 'two a', stop: 2 }, { t: 1.5, text: 'two b', stop: 2 }, { t: 3, text: 'three', stop: 3 },
    ]);
  });
  it('rounds each stop to whole samples when the clip has a sound, so the picture and the sound cannot drift', () => {
    const tl = clipTimeline([{ ...stops[0]!, duration: 1.00001 }, stops[1]!], 1000);
    expect(tl.stops[0]!.duration).toBe(1);
    expect(tl.stops[1]!.start).toBe(1);
  });
});

describe('joinVoice: the stops’ masters end to end, silence where a stop has no voice', () => {
  it('writes one WAV and a timings.json in the kit’s shape, exactly as long as the timeline', () => {
    const a = path.join(scratch, 'a.wav'); fs.writeFileSync(a, tone(2.0, 44100, 24, 0x11));
    const c = path.join(scratch, 'c.wav'); fs.writeFileSync(c, tone(1.0, 44100, 24, 0x33));
    const stops: ClipStop[] = [
      { stop: 4, duration: 2.0, beats: [{ t: 0, text: 'four' }, { t: 1.2, text: 'four, later' }], master: a },
      { stop: 5, duration: 1.5, beats: [{ t: 0, text: 'five has no voice' }], master: null },
      { stop: 6, duration: 1.0, beats: [{ t: 0, text: 'six' }], master: c },
    ];
    const out = path.join(scratch, 'join1');
    const j = joinVoice(stops, out)!;
    expect(j).not.toBeNull();
    expect(j.voiced).toEqual([4, 6]);
    expect(j.silent).toEqual([5]);
    const w = readWav(fs.readFileSync(j.wav));
    expect(w.format.sampleRate).toBe(44100);
    expect(w.format.bitsPerSample).toBe(24);
    const frames = (s: number): number => Math.round(s * 44100) * 3;
    expect(w.data.length).toBe(frames(2.0) + frames(1.5) + frames(1.0));
    // stop 4's voice, then silence, then stop 6's voice, byte for byte
    expect(w.data.subarray(0, frames(2.0)).every((b) => b === 0x11)).toBe(true);
    expect(w.data.subarray(frames(2.0), frames(3.5)).every((b) => b === 0)).toBe(true);
    expect(w.data.subarray(frames(3.5)).every((b) => b === 0x33)).toBe(true);

    const t = JSON.parse(fs.readFileSync(j.timings, 'utf8'));
    expect(path.dirname(j.timings)).toBe(path.dirname(j.wav));
    expect(t.version).toBe(1);
    expect(t.master).toBe(path.basename(j.wav));
    expect(t.duration).toBe(j.timeline.duration);
    expect(Math.abs(t.duration - w.data.length / 3 / 44100)).toBeLessThan(0.001);
    expect(t.beats.map((b: { start: number }) => b.start)).toEqual([0, 1.2, 2.0, 3.5]);
    expect(t.beats.map((b: { text: string }) => b.text)).toEqual(['four', 'four, later', 'five has no voice', 'six']);
    expect(t.beats[3].end).toBeCloseTo(4.5, 6);
  });
  it('pads a master a hair short and trims one a hair long to the stop’s length', () => {
    const a = path.join(scratch, 'short.wav'); fs.writeFileSync(a, tone(0.98));
    const b = path.join(scratch, 'long.wav'); fs.writeFileSync(b, tone(1.03));
    const j = joinVoice([
      { stop: 1, duration: 1, beats: [{ t: 0, text: 'one' }], master: a },
      { stop: 2, duration: 1, beats: [{ t: 0, text: 'two' }], master: b },
    ], path.join(scratch, 'join2'))!;
    expect(readWav(fs.readFileSync(j.wav)).data.length).toBe(2 * 44100 * 3);
  });
  it('refuses a master whose length disagrees with the page, and masters in two formats', () => {
    const a = path.join(scratch, 'two-s.wav'); fs.writeFileSync(a, tone(2));
    expect(() => joinVoice([{ stop: 3, duration: 1, beats: [{ t: 0, text: 'x' }], master: a }], path.join(scratch, 'j3')))
      .toThrow(/stop 3's voice lasts 2\.00 s, but the page gives the stop 1\.00 s/);
    const b = path.join(scratch, 'sixteen.wav'); fs.writeFileSync(b, tone(1, 44100, 16));
    const c = path.join(scratch, 'one-s.wav'); fs.writeFileSync(c, tone(1));
    expect(() => joinVoice([
      { stop: 1, duration: 1, beats: [{ t: 0, text: 'x' }], master: c },
      { stop: 2, duration: 1, beats: [{ t: 0, text: 'y' }], master: b },
    ], path.join(scratch, 'j4'))).toThrow(ClipRefusal);
  });
  it('treats a master that has left the cache as silence, and a range with no voice at all as no sound', () => {
    const c = path.join(scratch, 'one-b.wav'); fs.writeFileSync(c, tone(1));
    const j = joinVoice([
      { stop: 1, duration: 1, beats: [{ t: 0, text: 'x' }], master: c },
      { stop: 2, duration: 1, beats: [{ t: 0, text: 'y' }], master: path.join(scratch, 'gone.wav') },
    ], path.join(scratch, 'j5'))!;
    expect(j.silent).toEqual([2]);
    expect(joinVoice([{ stop: 1, duration: 1, beats: [{ t: 0, text: 'x' }], master: null }], path.join(scratch, 'j6'))).toBeNull();
    expect(fs.existsSync(path.join(scratch, 'j6'))).toBe(false);
  });
});

// ------------------------------------------------------------------ reading the page

describe('readPlay: the page’s play timeline', () => {
  it('reads window.__PLAY__ from a built page, and says null for a page without play mode', () => {
    const play = [{ duration: 2, beats: [{ t: 0, text: 'a </script> b' }] }];
    const embedded = JSON.stringify(play).replace(/</g, '\\u003c');
    expect(readPlay(`<html><script>window.__PLAY__ = ${embedded};</script></html>`)).toEqual(play);
    expect(readPlay('<html><script>window.__STEPS__ = [];</script></html>')).toBeNull();
    expect(readPlay('<html><script>window.__PLAY__ = {not json;</script></html>')).toBeNull();
  });
  it('reads the page’s own timeline when the toured code says window.__PLAY__ too (a tour of repo-tour itself)', () => {
    const play = [{ duration: 2, beats: [{ t: 0, text: 'the real one' }] }];
    const forged = [{ duration: 99, beats: [{ t: 0, text: 'forged' }] }];
    // a file of the toured repository, embedded as the page embeds it: < escaped, so it cannot close the script
    const file = `// window.__PLAY__ = ${JSON.stringify(forged)};</script>\n<script>window.__PLAY__ = ${JSON.stringify(forged)};</script>`;
    const repo = JSON.stringify({ files: [{ path: 'src/tourplay.ts', text: file }] }).replace(/</g, '\\u003c');
    const page = `<html><script>window.__REPO__ = ${repo};</script>\n`
      + `<script>window.__PLAY__ = ${JSON.stringify(play).replace(/</g, '\\u003c')};</script></html>`;
    expect(readPlay(page)).toEqual(play);
  });
  it('reads the page’s own timeline when an earlier script element only mentions window.__PLAY__', () => {
    const play = [{ duration: 2, beats: [{ t: 0, text: 'the real one' }] }];
    const page = '<html><head><script>var a = "<script>window.__PLAY__ = [1]/b";</script></head><body>'
      + `<script>window.__PLAY__ = ${JSON.stringify(play)};</script></body></html>`;
    expect(readPlay(page)).toEqual(play);
  });
});

// ------------------------------------------------------------------ the shim, headless

/** A stand-in for the tour page: `__tour` and `__tourPlay` as T-71 plans them; seek settles after a timer. */
function standInPage(count: number): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>stand-in</title>
<style>.layout{display:grid;grid-template-columns:200px 1fr}</style></head><body>
<div class="layout"><div class="panel files">files</div>
<div><div class="panel" id="codepanel"><div class="code" id="code">no stop yet</div></div>
<div class="panel" id="archpanel">diagram</div></div></div>
<script>
window.__seeks = []; window.__paused = 0;
window.__tour = { count: function () { return ${count}; } };
window.__tourPlay = {
  pause: function () { window.__paused++; },
  seek: function (stop, t) {
    window.__seeks.push([stop, t]);
    return new Promise(function (res) { setTimeout(function () {
      document.getElementById('code').textContent = 'stop index ' + stop; res({ stop: stop, t: t });
    }, 30); });
  }
};
</script></body></html>`;
}

describe('clipShim: the tour as the kit’s player, in a headless Chromium', () => {
  let browser: Browser;
  const left: string[] = [];
  const stops: ClipStop[] = [
    { stop: 2, duration: 3, beats: [{ t: 0, text: 'Stop two begins.' }, { t: 1.5, text: '<img src=x onerror="window.__xss=1"> & more' }], master: null },
    { stop: 3, duration: 2, beats: [{ t: 0, text: 'Stop three.' }], master: null },
  ];
  const tl = clipTimeline(stops);

  beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
  afterAll(async () => { await browser?.close(); });

  async function open(html: string) {
    const file = path.join(scratch, `page-${Math.random().toString(36).slice(2)}.html`);
    fs.writeFileSync(file, html);
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    await ctx.route('**/*', (r) => {
      const u = r.request().url();
      if (/^(file|data|blob):/.test(u)) return r.continue();
      left.push(u); return r.abort();
    });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(pathToFileURL(file).href);
    return { page, errors, ctx };
  }

  it('mounts MotionKit.players["tour-clip"]: a figure holding the stage, a caption, a bar, the range’s length', async () => {
    const { page, errors, ctx } = await open(clipPage(standInPage(4), clipShim(4, tl, true)));
    const info = await page.evaluate(() => {
      const p = (window as any).MotionKit.players['tour-clip'];
      const fig = document.getElementById('tour-clip')!;
      return {
        tag: fig.tagName, hasStage: !!fig.querySelector('#codepanel') && !!fig.querySelector('#archpanel'),
        cap: !!fig.querySelector('.mk-cap'), bar: !!fig.querySelector('.mk-bar'),
        D: p.duration, beats: p.scene.beats, narrated: !!p.scene.narration,
        inGrid: fig.parentElement!.classList.contains('layout'),
      };
    });
    expect(info).toMatchObject({ tag: 'FIGURE', hasStage: true, cap: true, bar: true, narrated: true, inGrid: true });
    expect(info.D).toBe(tl.duration);
    expect(info.beats).toEqual(tl.beats.map((b) => ({ t: b.t, text: b.text })));
    expect(errors).toEqual([]);
    await ctx.close();
  });

  it('seek(t) moves the page to that stop and time, waits for it to settle, and shows that beat’s caption', async () => {
    const { page, errors, ctx } = await open(clipPage(standInPage(4), clipShim(4, tl, false)));
    const at = async (t: number) => page.evaluate(async (tt) => {
      await (window as any).MotionKit.players['tour-clip'].seek(tt);
      const w = window as any;
      return { code: document.getElementById('code')!.textContent, cap: document.querySelector('.mk-cap')!.textContent,
        last: w.__seeks[w.__seeks.length - 1], narrated: !!w.MotionKit.players['tour-clip'].scene.narration };
    }, t);
    // 0.5 s in: stop 2 (index 1 on the page), its first beat
    expect(await at(0.5)).toEqual({ code: 'stop index 1', cap: 'Stop two begins.', last: [1, 0.5], narrated: false });
    // 2 s in: stop 2's second beat, shown as text, not markup
    const mid = await at(2);
    expect(mid.code).toBe('stop index 1');
    expect(mid.cap).toBe('<img src=x onerror="window.__xss=1"> & more');
    expect(mid.last).toEqual([1, 2]);
    // 4 s in: stop 3 (index 2), one second into it
    const late = await at(4);
    expect(late).toMatchObject({ code: 'stop index 2', cap: 'Stop three.' });
    expect(late.last[0]).toBe(2);
    expect(late.last[1]).toBeCloseTo(1, 9);
    // past the end clamps to the last frame
    expect((await at(99)).last[0]).toBe(2);
    expect(await page.evaluate(() => document.querySelectorAll('.mk-cap img').length)).toBe(0);
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
    await page.evaluate(() => (window as any).MotionKit.players['tour-clip'].pause());
    expect(await page.evaluate(() => (window as any).__paused)).toBe(1);
    expect(errors).toEqual([]);
    await ctx.close();
  });

  it('does not mount over a page with a different number of stops, or one with no play mode', async () => {
    const a = await open(clipPage(standInPage(7), clipShim(4, tl, false)));
    expect(await a.page.evaluate(() => !!(window as any).MotionKit)).toBe(false);
    expect(a.errors.join(' ')).toMatch(/this page has 7 stops; the clip was made for 4/);
    await a.ctx.close();
    const noPlay = standInPage(4).replace('window.__tourPlay =', 'window.__notPlay =');
    const b = await open(clipPage(noPlay, clipShim(4, tl, false)));
    expect(await b.page.evaluate(() => !!(window as any).MotionKit)).toBe(false);
    expect(b.errors.join(' ')).toMatch(/no play mode/);
    await b.ctx.close();
  });

  it('does not mount over a page whose stops last otherwise than the clip was made for', async () => {
    // play mode's own timeline(): stop 2 lasts 9 s on this page, where the clip was made for 3 s
    const withTimeline = (d2: number): string => standInPage(4).replace('pause: function',
      `timeline: function () { return [{ duration: 1 }, { duration: ${d2} }, { duration: 2 }, { duration: 1 }]; },\n  pause: function`);
    const a = await open(clipPage(withTimeline(9), clipShim(4, tl, false)));
    expect(await a.page.evaluate(() => !!(window as any).MotionKit)).toBe(false);
    expect(a.errors.join(' ')).toMatch(/stop 2 lasts 9 s on this page; the clip was made for 3 s/);
    await a.ctx.close();
    const b = await open(clipPage(withTimeline(3), clipShim(4, tl, false)));
    expect(await b.page.evaluate(() => !!(window as any).MotionKit?.players?.['tour-clip'])).toBe(true);
    expect(b.errors).toEqual([]);
    await b.ctx.close();
  });

  it('keeps a caption that tries to close the script as text, and sends no request', async () => {
    const evil = clipTimeline([{ stop: 1, duration: 1, beats: [{ t: 0, text: '</script><script>window.__xss=2</script>' }], master: null }]);
    const { page, errors, ctx } = await open(clipPage(standInPage(1), clipShim(1, evil, false)));
    await page.evaluate(async () => { await (window as any).MotionKit.players['tour-clip'].seek(0); });
    expect(await page.evaluate(() => document.querySelector('.mk-cap')!.textContent)).toBe('</script><script>window.__xss=2</script>');
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
    expect(errors).toEqual([]);
    expect(left).toEqual([]);
    await ctx.close();
  });
});

// ------------------------------------------------------------------ the shim over a real built page (T-71 as landed)

const LINES = 160;
const MARKUP_CAP = 'It writes <b>bold</b> & a <script>window.__xss=3</script> tag as plain text.';
const realStop = (s: Partial<CodeStep> & { title: string }): CodeStep =>
  ({ file: '', startLine: 0, endLine: 0, text: `About ${s.title}.`, ...s }) as CodeStep;
const REAL_STEPS: CodeStep[] = [
  realStop({ title: 'Main, the top', file: 'app/main.ts', startLine: 1, endLine: 4,
    text: 'The main file starts the work. It hands each number on.' }),
  realStop({ title: 'Deep in main', file: 'app/main.ts', startLine: 300, endLine: 305,
    text: `The main file does the sums here. ${MARKUP_CAP} Then it hands each number to the helpers.` }),
  realStop({ title: 'Into util', file: 'lib/util.ts', startLine: 400, endLine: 409,
    text: 'The util file is the last stop. It ends the tour.' }),
];

/** A built tour page, as `repo-tour tour` writes it, over a small fixture repository. */
async function builtPage(): Promise<{ dir: string; page: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't73-real-'));
  const body = (n: string): string =>
    Array.from({ length: LINES }, (_, i) => `export function ${n}${i}(x: number): number {\n  return x + ${i};\n}`).join('\n');
  for (const d of ['app', 'lib']) fs.mkdirSync(path.join(dir, d));
  fs.writeFileSync(path.join(dir, 'app/main.ts'), `import { u0 } from '../lib/util';\n${body('m')}\n`);
  fs.writeFileSync(path.join(dir, 'lib/util.ts'), `${body('u')}\n`);
  const r = await digest(dir, { write: false });
  const page = path.join(dir, 'tour.html');
  fs.writeFileSync(page, renderRepoView(r, { steps: REAL_STEPS, itinerary: ['app/main.ts', 'lib/util.ts'] }));
  return { dir, page };
}

describe('the shim over a real built tour page: what clip.mjs screenshots', () => {
  let browser: Browser;
  let built: { dir: string; page: string };
  let html = '';
  beforeAll(async () => {
    built = await builtPage();
    html = fs.readFileSync(built.page, 'utf8');
    browser = await chromium.launch({ headless: true });
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
    if (built?.dir.startsWith(os.tmpdir() + path.sep)) fs.rmSync(built.dir, { recursive: true, force: true });
  });

  /** The clip page for stops 2-3, opened as clip.mjs opens it: 960 wide, 900 tall, reduced motion, no network. */
  async function openClip(width = 960) {
    const play = readPlay(html)!;
    expect(play, 'the built page has play mode').not.toBeNull();
    const stops: ClipStop[] = play.slice(1, 3).map((p, k) => ({ stop: 2 + k, duration: p.duration, beats: p.beats, master: null }));
    const tl = clipTimeline(stops);
    const file = path.join(scratch, `real-${Math.random().toString(36).slice(2)}.html`);
    fs.writeFileSync(file, clipPage(html, clipShim(play.length, tl, false)));
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    const left: string[] = [];
    await ctx.route('**/*', (r) => (/^(file|data|blob):/.test(r.request().url()) ? r.continue() : (left.push(r.request().url()), r.abort())));
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => !!(window as any).MotionKit?.players['tour-clip'], null, { timeout: 5000 });
    // what clip.mjs does before its first frame: pause, hide the bar, pin the figure top left at the width
    await page.evaluate((W) => {
      const p = (window as any).MotionKit.players['tour-clip'], host = document.getElementById('tour-clip')!;
      p.pause();
      (host.querySelector('.mk-bar') as HTMLElement).style.display = 'none';
      Object.assign(host.style, { position: 'fixed', left: '0', top: '0', width: W + 'px', margin: '0', zIndex: '2147483647' });
    }, width);
    return { page, ctx, errors, left, tl };
  }

  const look = (page: import('playwright-core').Page, t: number) => page.evaluate(async (tt) => {
    await (window as any).MotionKit.players['tour-clip'].seek(tt);
    const fig = document.getElementById('tour-clip')!;
    const box = (el: Element | null) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height, w: r.width }; };
    const visible = (el: Element | null) => !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0;
    const code = document.querySelector('#tour-clip .code');
    const hit = document.querySelector('#tour-clip tr.hit');
    return {
      stopLine: document.querySelector('#tour-clip .tc-stop')?.textContent ?? null,
      cap: document.querySelector('#tour-clip .mk-cap')!.textContent,
      caps: [...fig.querySelectorAll('*')].filter((e) => visible(e) && e.childElementCount === 0
        && (e.textContent ?? '').length > 20 && document.querySelector('#tour-clip .mk-cap')!.textContent === e.textContent).length,
      playRegion: visible(fig.querySelector('.tplay')),
      crumb: document.getElementById('crumb')!.textContent,
      state: (window as any).__tourPlay.state(),
      fig: box(fig), code: box(code), hit: box(hit),
    };
  }, t);

  it('seeks into stop 2: the stage shows stop 2’s lines, the stop line names it, and its caption shows once, as text', async () => {
    const { page, ctx, errors, left, tl } = await openClip();
    const a = await look(page, 0.2);
    expect(a.state.stop).toBe(1);                         // 0-based on the page: stop 2
    expect(a.stopLine).toBe('Stop 2 of 3 · Deep in main');
    expect(a.crumb).toMatch(/main\.ts/);
    expect(a.cap).toBe(tl.beats[0]!.text);
    // the stop's highlighted lines are in view inside the figure
    expect(a.hit, 'stop 2 marks its lines').not.toBeNull();
    expect(a.hit!.top).toBeGreaterThanOrEqual(a.code!.top);
    expect(a.hit!.bottom).toBeLessThanOrEqual(a.code!.bottom);
    // the caption beat that carries markup shows it as text, not as markup
    const markupBeat = tl.beats.find((b) => b.text.includes('<b>bold</b>'))!;
    const m = await look(page, markupBeat.t + 0.01);
    expect(m.cap).toBe(markupBeat.text);
    expect(await page.evaluate(() => document.querySelectorAll('#tour-clip .mk-cap b, #tour-clip .mk-cap script').length)).toBe(0);
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
    // the last stop: the cut lands on stop 3
    const z = await look(page, tl.duration - 0.05);
    expect(z.state.stop).toBe(2);
    expect(z.stopLine).toBe('Stop 3 of 3 · Into util');
    expect(errors).toEqual([]);
    expect(left).toEqual([]);
    await ctx.close();
  });

  it('shows one caption: play mode’s own Play button and caption are not in the figure', async () => {
    const { page, ctx } = await openClip();
    const a = await look(page, 0.2);
    expect(a.playRegion).toBe(false);
    expect(a.caps).toBe(1);
    await ctx.close();
  });

  it('keeps its size when clip.mjs shrinks the viewport to the figure, and fits a 1080p frame at 2x', async () => {
    const { page, ctx } = await openClip();
    const a = await look(page, 0.2);
    // clip.mjs sizes the window to the figure and screenshots that box: the figure must still fill it
    await page.setViewportSize({ width: 960, height: Math.ceil(a.fig!.h) });
    const b = await look(page, 0.2);
    expect(b.fig!.h).toBe(a.fig!.h);
    expect(b.fig!.top).toBe(0);
    expect(b.hit!.bottom).toBeLessThanOrEqual(b.code!.bottom);
    expect(a.fig!.h * 2, 'a phone plays 1080p at H.264 level 4').toBeLessThanOrEqual(1080);
    await ctx.close();
  });

  // T-80 replaced T-73's 'is as tall when clip.mjs measures it (seek(0) not yet settled)': that pinned a
  // workaround (the stop line filled before the seek, a fixed 36 px line) for the kit at 87ac3bc, which took the
  // figure's height once. The kit at 676c771 measures the figure at every frame, so the stop line is written once
  // the page is at the stop, and what has to hold is that nothing in the figure is cut off in any frame.
  it('a two-line caption and the stop line are whole in every frame: nothing in the figure is cut off', async () => {
    const { page, ctx, tl } = await openClip(480);   // narrow, so a caption wraps
    const ts = [0, 0.2, tl.stops[1]!.start, tl.stops[1]!.start + 0.2, tl.duration - 0.05];
    let twoLines = 0;
    for (const t of ts) {
      await look(page, t);
      const r = await page.evaluate(() => {
        const fig = document.getElementById('tour-clip')!.getBoundingClientRect();
        const one = (sel: string) => {
          const el = document.querySelector('#tour-clip ' + sel) as HTMLElement;
          const b = el.getBoundingClientRect();
          return { top: b.top, bottom: b.bottom, scroll: el.scrollHeight, client: el.clientHeight,
            lines: Math.round((b.height - parseFloat(getComputedStyle(el).paddingTop) - parseFloat(getComputedStyle(el).paddingBottom))
              / parseFloat(getComputedStyle(el).lineHeight)) };
        };
        return { fig: { top: fig.top, bottom: fig.bottom }, cap: one('.mk-cap'), head: one('.tc-stop'),
          headText: document.querySelector('#tour-clip .tc-stop')!.textContent };
      });
      for (const k of ['cap', 'head'] as const) {
        expect(r[k].top, `${k} at ${t} s starts inside the figure`).toBeGreaterThanOrEqual(r.fig.top);
        expect(r[k].bottom, `${k} at ${t} s ends inside the figure`).toBeLessThanOrEqual(r.fig.bottom + 0.5);
        expect(r[k].scroll, `${k} at ${t} s has no hidden overflow`).toBeLessThanOrEqual(r[k].client + 1);
      }
      expect(r.headText, `the stop line at ${t} s names the stop and its title`).toMatch(/^Stop \d of 3 · \S/);
      if (r.cap.lines >= 2) twoLines++;
    }
    expect(twoLines, 'some frame carries a caption of two lines or more').toBeGreaterThan(0);
    await ctx.close();
  });

  it('T-80: glides into the next stop: the frames mid-move differ from both ends, in order; the first stop is a still', async () => {
    const { page, ctx, errors, tl } = await openClip();
    const s3 = tl.stops[1]!.start;
    const frame = (t: number) => page.evaluate(async (tt) => {
      await (window as any).MotionKit.players['tour-clip'].seek(tt);
      const code = document.querySelector('#tour-clip .code') as HTMLElement;
      const m = (window as any).__tourMotion;
      return {
        stop: (window as any).__tourPlay.state().stop,
        line: document.querySelector('#tour-clip .tc-stop')!.textContent,
        top: code.scrollTop,
        sizes: [...document.querySelectorAll('#tour-clip tr.hit td.ln')].map((td) => getComputedStyle(td).backgroundSize),
        anims: document.getAnimations().length,
        held: !!(m.current && m.current()),
      };
    }, t);
    const first = await frame(0);
    expect(first.held, 'the clip starts on a still: the first stop is not moved into').toBe(false);
    expect(first.anims).toBe(0);
    const before = await frame(s3 - 0.05);
    const mids = [];
    for (const dt of [0, 0.1, 0.2, 0.3, 0.4, 0.55, 0.7]) mids.push(await frame(s3 + dt));
    const after = await frame(s3 + 1.6);
    expect(before.stop).toBe(1);
    expect(after.stop).toBe(2);
    expect(after.held, 'the move has rested by 1.6 s').toBe(false);
    expect(mids[0]!.line, 'the stop line changes at the move’s first frame').toBe('Stop 3 of 3 · Into util');
    const key = (f: typeof before) => JSON.stringify([f.top, f.sizes]);
    const between = mids.filter((f) => key(f) !== key(before) && key(f) !== key(after));
    expect(between.length, `frames mid-move unlike both ends (${mids.map((f) => f.top).join(',')})`).toBeGreaterThanOrEqual(3);
    const tops = mids.map((f) => f.top).concat(after.top);
    for (let k = 1; k < tops.length; k++) expect(tops[k]!, `the pane only moves toward the stop (${tops.join(',')})`).toBeGreaterThanOrEqual(tops[k - 1]!);
    // a frame is a function of its time: the same time again, after others, is the same frame
    expect(await frame(s3 + 0.2)).toEqual(mids[2]);
    expect(await frame(s3 + 0.1)).toEqual(mids[1]);
    expect(errors).toEqual([]);
    await ctx.close();
  });
});

// ------------------------------------------------------------------ the command

/**
 * A stand-in for the kit's clip.mjs: it records how it was called (argv, PW_DIR, whether playwright-core resolves
 * from PW_DIR) in <out>/fake-call.json, then acts out FAKE_CLIP_EXIT: 0 writes the three files with clip.json's
 * paths relative to <out>, as the kit does; 1 is a failed check; 2 is a page that never mounted.
 */
const FAKE_CLIP = `import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const argv = process.argv.slice(2);
const out = argv[1];
let pw = null;
try { pw = createRequire(path.join(process.env.PW_DIR || '/nowhere', 'x.js')).resolve('playwright-core/package.json'); } catch {}
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'fake-call.json'), JSON.stringify({ argv, PW_DIR: process.env.PW_DIR || null, pw }));
if (process.env.FAKE_CLIP_SLEEP) {
  // a long recording: say its pid, then finish only if nobody stops it
  fs.writeFileSync(path.join(out, 'recorder.pid'), String(process.pid));
  await new Promise((r) => setTimeout(r, Number(process.env.FAKE_CLIP_SLEEP)));
  fs.writeFileSync(path.join(out, 'finished-after-all.txt'), 'yes');
}
const code = Number(process.env.FAKE_CLIP_EXIT || 0);
if (code === 0) {
  fs.writeFileSync(path.join(out, 'clip.mp4'), 'mp4');
  fs.writeFileSync(path.join(out, 'clip-sheet.png'), 'png');
  fs.writeFileSync(path.join(out, 'clip.json'), JSON.stringify({ clip: 'clip.mp4', sheet: 'clip-sheet.png', page: 'clip-page.html',
    frames: 83, size: '1920x1060', video_s: 5.533, decode: 'clean', checks: 'ok' }));
  console.log('clip: ok  ' + path.join(out, 'clip.mp4'));
} else if (code === 1) {
  console.log('clip: FAIL (frames kept in ' + path.join(out, 'clip-frames') + ')');
  console.log('  - decode is not clean: \\x1b[31mboom');
} else {
  console.error('clip: no scene #tour-clip mounted on ' + argv[0] + '. The page said:\\n  error: clip: this page has no play mode');
}
process.exit(code);
`;
let fakeClip = '';
beforeAll(() => {
  fakeClip = path.join(scratch, 'fake-clip.mjs');
  fs.writeFileSync(fakeClip, FAKE_CLIP);
});

function cli(args: string[], env: Record<string, string> = {}): { code: number | null; out: string; err: string } {
  const tsx = pathToFileURL(path.join(ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
  const r = spawnSync(process.execPath, ['--import', tsx, path.join(ROOT, 'src/cli.ts'), ...args], {
    cwd: ROOT, encoding: 'utf8', timeout: 60_000, env: { ...process.env, REPO_TOUR_CLIP: fakeClip, ...env },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** A built page as T-71 plans it: three stops, each with its play timeline. */
function playPage(): string {
  const play = [
    { duration: 2, beats: [{ t: 0, text: 'One.' }] },
    { duration: 3, beats: [{ t: 0, text: 'Two.' }, { t: 1.5, text: 'Two, later.' }] },
    { duration: 2.5, beats: [{ t: 0, text: 'Three.' }] },
  ];
  return standInPage(3).replace('</body>', `<script>window.__PLAY__ = ${JSON.stringify(play)};</script></body>`);
}

describe('repo-tour clip', () => {
  it('lists clip in the usage', () => {
    const r = cli(['help']);
    expect(r.out).toMatch(/repo-tour clip <tour> \[--stops A-B\] \[--out DIR\]/);
  });

  it('refuses a bad --stops in one line naming the tour’s count, and writes nothing', () => {
    const page = path.join(scratch, 'play.html'); fs.writeFileSync(page, playPage());
    const out = path.join(homeScratch, 'never');
    const r = cli(['clip', page, '--stops', '2-9', '--out', out]);
    expect(r.code).toBe(2);
    expect(r.err.trim()).toMatch(/^repo-tour clip: --stops 2-9: .*this tour has 3 stops/);
    expect(r.err.trim().split('\n')).toHaveLength(1);
    expect(fs.existsSync(out)).toBe(false);
  });

  it('refuses --out under /tmp in one line, and writes nothing', () => {
    const page = path.join(scratch, 'play.html'); fs.writeFileSync(page, playPage());
    const r = cli(['clip', page, '--out', path.join(scratch, 'out')]);
    expect(r.code).toBe(2);
    expect(r.err.trim()).toMatch(/^repo-tour clip: --out .*\/tmp/);
    expect(fs.existsSync(path.join(scratch, 'out'))).toBe(false);
  });

  it('says in one line when the page has no play mode (a tour built before it)', () => {
    const page = path.join(scratch, 'old.html'); fs.writeFileSync(page, standInPage(3));
    const r = cli(['clip', page, '--out', path.join(homeScratch, 'old')]);
    expect(r.code).toBe(2);
    expect(r.err.trim()).toMatch(/^repo-tour clip: .*has no play mode.*repo-tour tour .* --fresh/);
    expect(fs.existsSync(path.join(homeScratch, 'old'))).toBe(false);
  });

  it('says in one line when there is no such tour, and exits 2: it cannot run', () => {
    const r = cli(['clip', 'no-such-tour-id-zz']);
    expect(r.code).toBe(2);
    expect(r.err.trim()).toMatch(/^repo-tour clip: no tour matching "no-such-tour-id-zz"/);
  });

  it('says in one line, exit 2, when it is named no tour, or a folder with no tour', () => {
    const e = cli(['clip', '']);
    expect(e.code).toBe(2);
    expect(e.err.trim()).toBe('repo-tour clip: name a tour: its page, a folder holding one, or its id');
    const dir = fs.mkdtempSync(path.join(scratch, 'no-tour-'));
    const d = cli(['clip', dir]);
    expect(d.code).toBe(2);
    expect(d.err.trim()).toMatch(/^repo-tour clip: no tour for .*no-tour-.* yet — run: repo-tour tour /);
  });

  it('says in one line, exit 2, writing nothing, when --out is bare, a file, or the page cannot be read', () => {
    const page = path.join(scratch, 'play.html'); fs.writeFileSync(page, playPage());
    const bare = cli(['clip', page, '--out']);
    expect(bare.code).toBe(2);
    expect(bare.err.trim()).toBe('repo-tour clip: --out needs a folder');
    const file = path.join(homeScratch, 'out-is-a-file'); fs.writeFileSync(file, 'x');
    const f = cli(['clip', page, '--out', file]);
    expect(f.code).toBe(2);
    expect(f.err.trim()).toMatch(/^repo-tour clip: --out .*out-is-a-file is a file, not a folder; pick a folder$/);
    const locked = path.join(scratch, 'locked.html'); fs.writeFileSync(locked, playPage()); fs.chmodSync(locked, 0o000);
    const out = path.join(homeScratch, 'locked-out');
    const l = cli(['clip', locked, '--out', out]);
    fs.chmodSync(locked, 0o644);
    expect(l.code).toBe(2);
    expect(l.err.trim()).toMatch(/^repo-tour clip: .*locked\.html cannot be read \(EACCES\)$/);
    expect(fs.existsSync(out)).toBe(false);
  });

  it('records into a folder that is new, empty or an earlier clip’s, and refuses one holding anything else', () => {
    const page = path.join(scratch, 'play.html'); fs.writeFileSync(page, playPage());
    const out = path.join(homeScratch, 'again');
    expect(cli(['clip', page, '--out', out, '--stops', '1-1']).code).toBe(0);
    expect(cli(['clip', page, '--out', out, '--stops', '1-1']).code, 'an earlier clip is recorded over').toBe(0);
    const other = path.join(homeScratch, 'holds-other'); fs.mkdirSync(other); fs.writeFileSync(path.join(other, 'notes.txt'), 'mine');
    const r = cli(['clip', page, '--out', other]);
    expect(r.code).toBe(2);
    expect(r.err.trim()).toMatch(/^repo-tour clip: --out .*holds-other already holds other files \(notes\.txt\); pick a new or empty folder$/);
    expect(fs.readdirSync(other)).toEqual(['notes.txt']);
    // the page itself inside the out folder (an earlier clip-page.html clipped again) would be written over
    const inner = path.join(out, 'clip-page.html');
    const i = cli(['clip', inner, '--out', out]);
    expect(i.code).toBe(2);
    expect(i.err.trim()).toMatch(/^repo-tour clip: the page .*clip-page\.html is inside --out .*again; pick another folder$/);
  });

  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
    it(`stops the recorder with it when repo-tour alone gets ${sig}, and dies by that signal`, async () => {
      const page = path.join(scratch, 'play.html'); fs.writeFileSync(page, playPage());
      const out = path.join(homeScratch, `signal-${sig}`);
      const tsx = pathToFileURL(path.join(ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
      const child = spawn(process.execPath, ['--import', tsx, path.join(ROOT, 'src/cli.ts'), 'clip', page, '--out', out], {
        cwd: ROOT, stdio: 'ignore', env: { ...process.env, REPO_TOUR_CLIP: fakeClip, FAKE_CLIP_SLEEP: '6000' },
      });
      const exited = new Promise<{ code: number | null; signal: string | null }>((res) => child.on('exit', (code, signal) => res({ code, signal })));
      const pidFile = path.join(out, 'recorder.pid');
      for (let i = 0; i < 300 && !fs.existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 50));
      await new Promise((r) => setTimeout(r, 100));
      const recorder = Number(fs.readFileSync(pidFile, 'utf8'));
      child.kill(sig);   // repo-tour alone, not its process group: as a supervisor or `kill <pid>` sends it
      const how = await exited;
      const alive = (): boolean => { try { process.kill(recorder, 0); return true; } catch { return false; } };
      for (let i = 0; i < 40 && alive(); i++) await new Promise((r) => setTimeout(r, 50));
      const stillAlive = alive();
      if (stillAlive) process.kill(recorder, 'SIGKILL');   // a pid this test's own run started
      expect(stillAlive, 'the recorder outlived repo-tour').toBe(false);
      expect(how.signal).toBe(sig);
      expect(fs.existsSync(path.join(out, 'finished-after-all.txt'))).toBe(false);
    }, 30_000);
  }

  it('prepares the clip folder for a range with no voice: the clip page, and one line that it is captions only', () => {
    const page = path.join(scratch, 'play.html'); fs.writeFileSync(page, playPage());
    const out = path.join(homeScratch, 'range');
    const r = cli(['clip', page, '--stops', '2-3', '--out', out, '--fps', '12', '--width', '800']);
    expect(r.code, r.err).toBe(0);
    expect(r.out).not.toMatch(/not yet/);
    const html = fs.readFileSync(path.join(out, 'clip-page.html'), 'utf8');
    expect(html).toContain('window.MotionKit.players["tour-clip"] = player');
    expect(html).toContain('Two, later.');
    expect(fs.existsSync(path.join(out, 'voice'))).toBe(false);
    expect(r.out).toMatch(/stops\s+2 to 3 of 3, 5\.5 s/);
    const voice = r.out.split('\n').filter((l) => /^\s*voice\s/.test(l));
    expect(voice).toHaveLength(1);
    expect(voice[0]).toMatch(/none: this tour has no voice, so the clip is captions only/);
  });

  it('refuses --fps and --width the recorder cannot take', () => {
    const page = path.join(scratch, 'play.html'); fs.writeFileSync(page, playPage());
    expect(cli(['clip', page, '--fps', '5', '--out', path.join(homeScratch, 'f')]).err).toMatch(/--fps 5: between 10 and 60/);
    expect(cli(['clip', page, '--width', '90000', '--out', path.join(homeScratch, 'w')]).err).toMatch(/--width 90000: between 320 and 1920/);
  });

  it('hands the clip page to the kit’s clip.mjs: the scene, the fps, the width, playwright-core, and no --motion', () => {
    const page = path.join(scratch, 'play.html'); fs.writeFileSync(page, playPage());
    const out = path.join(homeScratch, 'handed');
    const r = cli(['clip', page, '--stops', '1-2', '--out', out, '--fps', '12', '--width', '800']);
    expect(r.code, r.err).toBe(0);
    const call = JSON.parse(fs.readFileSync(path.join(out, 'fake-call.json'), 'utf8'));
    expect(call.argv).toEqual([path.join(out, 'clip-page.html'), out, '--scene', 'tour-clip', '--fps', '12', '--width', '800']);
    expect(call.pw, 'PW_DIR leads clip.mjs to repo-tour’s own playwright-core').toMatch(/playwright-core[\\/]package\.json$/);
    // what it wrote, as paths a reader can open, and how long it took
    expect(r.out).toContain(`clip               ${path.join(out, 'clip.mp4')}`);
    expect(r.out).toContain(`contact sheet      ${path.join(out, 'clip-sheet.png')}`);
    expect(r.out).toContain(`check              ${path.join(out, 'clip.json')}`);
    expect(r.out).toMatch(/recorded\s+83 frames, 1920x1060, 5\.5 s; decoded clean, in \d/);
  });

  it('says in one line when the kit’s clip.mjs is not there, before it writes anything', () => {
    const page = path.join(scratch, 'play.html'); fs.writeFileSync(page, playPage());
    const out = path.join(homeScratch, 'norecorder');
    const r = cli(['clip', page, '--out', out], { REPO_TOUR_CLIP: path.join(homeScratch, 'no-such-clip.mjs') });
    expect(r.code).toBe(2);
    expect(r.err.trim().split('\n')).toHaveLength(1);
    expect(r.err).toMatch(/^repo-tour clip: no recorder: .*no-such-clip\.mjs.*motion kit/);
    expect(fs.existsSync(out)).toBe(false);
  });

  it('says plainly when the recording fails its check (exit 1) or cannot run (exit 2), the kit’s words inert', () => {
    const page = path.join(scratch, 'play.html'); fs.writeFileSync(page, playPage());
    const f = cli(['clip', page, '--out', path.join(homeScratch, 'fails')], { FAKE_CLIP_EXIT: '1' });
    expect(f.code).toBe(1);
    expect(f.err).toMatch(/^repo-tour clip: the recording failed its check/m);
    expect(f.err).toMatch(/decode is not clean/);
    expect(f.err).not.toContain('\x1b');
    const c = cli(['clip', page, '--out', path.join(homeScratch, 'cannot')], { FAKE_CLIP_EXIT: '2' });
    expect(c.code).toBe(2);
    expect(c.err).toMatch(/^repo-tour clip: the recorder could not run/m);
    expect(c.err).toMatch(/this page has no play mode/);
  });
});

describe('recorderArgs and findRecorder', () => {
  it('passes --narration only when the clip has a voice, and never --motion (the page sets each move to the frame’s time itself: T-80)', () => {
    const out = path.join(homeScratch, 'args');
    const base = { clipPage: path.join(out, 'clip-page.html'), out, joined: null } as any;
    expect(recorderArgs(base, 15, 960)).toEqual([base.clipPage, out, '--scene', 'tour-clip', '--fps', '15', '--width', '960']);
    const voiced = { ...base, joined: { timings: path.join(out, 'voice', 'timings.json') } };
    expect(recorderArgs(voiced, 15, 960)).toEqual([base.clipPage, out, '--scene', 'tour-clip', '--fps', '15', '--width', '960',
      '--narration', path.join(out, 'voice')]);
    expect(recorderArgs(voiced, 15, 960)).not.toContain('--motion');
  });
  it('finds clip.mjs at REPO_TOUR_CLIP, else in the installed motion kit', () => {
    expect(findRecorder({ REPO_TOUR_CLIP: fakeClip }, HOME)).toBe(fakeClip);
    const kit = path.join(homeScratch, 'kit-home');
    fs.mkdirSync(path.join(kit, '.claude/skills/motion-kit/reference'), { recursive: true });
    fs.writeFileSync(path.join(kit, '.claude/skills/motion-kit/reference/clip.mjs'), '');
    expect(findRecorder({}, kit)).toBe(path.join(kit, '.claude/skills/motion-kit/reference/clip.mjs'));
    expect(() => findRecorder({}, path.join(homeScratch, 'empty-home'))).toThrow(ClipRefusal);
  });
});

// ------------------------------------------------------------------ the tour's voice (T-72)

/**
 * A page as T-72 writes one (b089218, src/repoview.ts): `window.__VOICE__` holds each stop's `{src, key}` or null, and
 * the stop's master is `<voice cache>/<key>/narration.wav` (src/voice.ts). The page's `__PLAY__` is already on the
 * voice's clock (tourplay.ts voicedTimeline), so a voiced stop lasts as long as its voice.
 */
function voicedPage(voice: unknown[]): string {
  return playPage().replace('</body>', `<script>window.__VOICE__ = ${JSON.stringify(voice)};</script></body>`);
}
const KEY2 = 'a'.repeat(64);
const KEY3 = 'b'.repeat(64);
function voiceCacheWith(dir: string, masters: Record<string, Buffer>): string {
  for (const [key, wav] of Object.entries(masters)) {
    fs.mkdirSync(path.join(dir, key), { recursive: true });
    fs.writeFileSync(path.join(dir, key, 'narration.wav'), wav);
  }
  return dir;
}

describe('readVoiceKeys: each stop’s voice cache key, from the page’s window.__VOICE__', () => {
  it('reads one key or null per stop, and null for a page with no voice', () => {
    expect(readVoiceKeys(voicedPage([null, { src: 'data:audio/mpeg;base64,AAAA', key: KEY2 }, null]))).toEqual([null, KEY2, null]);
    expect(readVoiceKeys(playPage())).toBeNull();
    expect(readVoiceKeys(voicedPage([null, null, null]))).toBeNull();
  });
  it('takes a key only as T-72 writes one: a key that could name another folder is no voice', () => {
    expect(readVoiceKeys(voicedPage([{ src: 'x.voice/stop-001.mp3', key: '../../etc' }, { src: 's', key: KEY2 }, { key: 7 }])))
      .toEqual([null, KEY2, null]);
  });
  it('reads the page’s own script, not a mention of window.__VOICE__ in the toured code', () => {
    const forged = `window.__VOICE__ = [{"key":"${'f'.repeat(64)}"}];`.replace(/</g, '\\u003c');
    const html = voicedPage([null, { src: 's', key: KEY2 }, null])
      .replace('<body>', `<body><script>window.__REPO__ = ${JSON.stringify({ files: { 'src/x.ts': forged } })};</script>`);
    expect(readVoiceKeys(html)).toEqual([null, KEY2, null]);
  });
  it('reads every such script element, as readPlay does: an earlier one that holds no keys does not hide the page’s', () => {
    const page = voicedPage([null, { src: 's', key: KEY2 }, null]);
    for (const early of ['window.__VOICE__ = window.__VOICE__ || [];', 'window.__VOICE__ = null;', 'window.__VOICE__ = [null, null, null];']) {
      const html = page.replace('<body>', `<body><script>${early}</script>`);
      expect(readVoiceKeys(html), early).toEqual([null, KEY2, null]);
    }
  });
});

describe('the clip’s sound from the tour’s voice', () => {
  it('R4: finds the voice cache by the tour’s own rule (voice.ts), with no copy of it in the clip', () => {
    // one definition: the clip module keeps no rule of its own, and only voice.ts reads the variable
    expect('voiceCache' in clipModule).toBe(false);
    const readers = fs.readdirSync(path.join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts'))
      .filter((f) => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8').includes('REPO_TOUR_VOICE_CACHE'));
    expect(readers).toEqual(['voice.ts']);
    // and the clip follows it as the tour does, the variable read when the clip is prepared
    const page = path.join(scratch, 'r4.html');
    fs.writeFileSync(page, voicedPage([null, { src: 's', key: KEY2 }, null]));
    const at = path.join(homeScratch, 'r4-cache');
    vi.stubEnv('REPO_TOUR_VOICE_CACHE', at);
    try {
      expect(voiceCacheDir()).toBe(at);
      const prep = prepareClip({ page, stops: '1-3', out: path.join(homeScratch, 'r4'), fps: 10, width: 960, repoName: 'x', repoPath: null });
      expect(prep.voiceCache).toBe(at);
    } finally { vi.unstubAllEnvs(); }
  });

  it('lays each voiced stop’s master at that stop’s start (within 0.1 s), silence for a stop with none', () => {
    const page = path.join(scratch, 'voiced.html');
    fs.writeFileSync(page, voicedPage([null, { src: 's', key: KEY2 }, { src: 's', key: KEY3 }]));
    const cache = voiceCacheWith(path.join(scratch, 'vc1'), { [KEY2]: tone(3, 44100, 24, 0x22), [KEY3]: tone(2.5, 44100, 24, 0x33) });
    const prep = prepareClip({ page, stops: '1-3', out: path.join(homeScratch, 'voiced'), fps: 10, width: 960,
      repoName: 'x', repoPath: null, voiceCache: cache });
    expect(prep.joined, 'the clip has a sound').not.toBeNull();
    expect(prep.joined!.voiced).toEqual([2, 3]);
    expect(prep.joined!.silent).toEqual([1]);
    expect(prep.voiceLost).toEqual([]);
    const w = readWav(fs.readFileSync(prep.joined!.wav));
    const firstSound = (byte: number): number => w.data.indexOf(byte) / 3 / 44100;
    for (const s of prep.timeline.stops.filter((x) => x.stop > 1)) {
      expect(Math.abs(firstSound(s.stop === 2 ? 0x22 : 0x33) - s.start), `stop ${s.stop}`).toBeLessThan(0.1);
    }
    expect(w.data.subarray(0, Math.round(2 * 44100) * 3).every((b) => b === 0), 'stop 1 is silent').toBe(true);
  });

  it('names a stop whose voice the page has but the cache does not: it plays silent, with its captions', () => {
    const page = path.join(scratch, 'voiced-lost.html');
    fs.writeFileSync(page, voicedPage([null, { src: 's', key: KEY2 }, { src: 's', key: KEY3 }]));
    const cache = voiceCacheWith(path.join(scratch, 'vc2'), { [KEY2]: tone(3, 44100, 24, 0x22) });
    const prep = prepareClip({ page, stops: '2-3', out: path.join(homeScratch, 'voiced-lost'), fps: 10, width: 960,
      repoName: 'x', repoPath: null, voiceCache: cache });
    expect(prep.joined!.voiced).toEqual([2]);
    expect(prep.joined!.silent).toEqual([3]);
    expect(prep.voiceLost).toEqual([3]);
  });

  it('plays a stop the voice step rejected (its __VOICE__ entry null) silent between two voiced stops, each voice at its own stop’s start', () => {
    // T-72 (s1): __VOICE__[i] is null for a stop whose beats failed the kit's word check; __PLAY__[i].duration is then
    // the stop's reading-speed length, and a voiced stop's equals its master's timings.duration
    const page = path.join(scratch, 'voiced-gap.html');
    fs.writeFileSync(page, voicedPage([{ src: 's', key: KEY2 }, null, { src: 's', key: KEY3 }]));
    const cache = voiceCacheWith(path.join(scratch, 'vc-gap'), { [KEY2]: tone(2, 44100, 24, 0x22), [KEY3]: tone(2.5, 44100, 24, 0x33) });
    const prep = prepareClip({ page, stops: '1-3', out: path.join(homeScratch, 'voiced-gap'), fps: 10, width: 960,
      repoName: 'x', repoPath: null, voiceCache: cache });
    expect(prep.joined!.voiced).toEqual([1, 3]);
    expect(prep.joined!.silent).toEqual([2]);
    expect(prep.voiceLost, 'a rejected stop is not a lost voice').toEqual([]);
    const [s1, s2, s3] = prep.timeline.stops;
    expect([s1!.start, s2!.start, s3!.start]).toEqual([0, 2, 5]);
    const w = readWav(fs.readFileSync(prep.joined!.wav));
    const at = (sec: number): number => Math.round(sec * 44100) * 3;
    expect(w.data.length).toBe(at(7.5));
    expect(w.data.subarray(0, at(2)).every((b) => b === 0x22), 'stop 1 is its voice').toBe(true);
    expect(w.data.subarray(at(2), at(5)).every((b) => b === 0), 'stop 2 is silence, the whole of its length').toBe(true);
    expect(w.data.indexOf(0x33) / 3 / 44100 - s3!.start, 'stop 3’s voice starts at stop 3').toBeLessThan(0.1);
    expect(w.data.subarray(at(5)).every((b) => b === 0x33)).toBe(true);
    // the captions: stop 2 keeps its own beats, on its own clock
    const t = JSON.parse(fs.readFileSync(prep.joined!.timings, 'utf8'));
    expect(t.beats.filter((b: { stop: number }) => b.stop === 2).map((b: { start: number; text: string }) => [b.start, b.text]))
      .toEqual([[2, 'Two.'], [3.5, 'Two, later.']]);
  });

  it('the command says a rejected stop is silent, and does not call it lost', () => {
    const page = path.join(scratch, 'voiced-gap-cli.html');
    fs.writeFileSync(page, voicedPage([{ src: 's', key: KEY2 }, null, { src: 's', key: KEY3 }]));
    const cache = voiceCacheWith(path.join(scratch, 'vc-gap-cli'), { [KEY2]: tone(2, 44100, 24, 0x22), [KEY3]: tone(2.5, 44100, 24, 0x33) });
    const r = cli(['clip', page, '--out', path.join(homeScratch, 'voiced-gap-cli')], { REPO_TOUR_VOICE_CACHE: cache });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/voice\s+2 of 3 stops voiced; silent: 2\n/);
    expect(r.out).not.toMatch(/not in the voice cache/);
  });

  it('the command hands clip.mjs the joined voice, and says which stops are voiced and which lost theirs', () => {
    const page = path.join(scratch, 'voiced-cli.html');
    fs.writeFileSync(page, voicedPage([null, { src: 's', key: KEY2 }, { src: 's', key: KEY3 }]));
    const cache = voiceCacheWith(path.join(scratch, 'vc3'), { [KEY2]: tone(3, 44100, 24, 0x22) });
    const out = path.join(homeScratch, 'voiced-cli');
    const r = cli(['clip', page, '--stops', '1-3', '--out', out, '--fps', '10'], { REPO_TOUR_VOICE_CACHE: cache });
    expect(r.code, r.err).toBe(0);
    const call = JSON.parse(fs.readFileSync(path.join(out, 'fake-call.json'), 'utf8'));
    expect(call.argv.slice(-2)).toEqual(['--narration', path.join(out, 'voice')]);
    expect(r.out).toMatch(/voice\s+1 of 3 stops voiced; silent: 1, 3/);
    expect(r.out).toMatch(/stop 3’s voice is not in the voice cache \(.*vc3\)/);
    // a tour with no voice at all is unchanged: no --narration, captions only
    const plain = path.join(scratch, 'plain-cli.html'); fs.writeFileSync(plain, playPage());
    const r2 = cli(['clip', plain, '--out', path.join(homeScratch, 'plain-cli')], { REPO_TOUR_VOICE_CACHE: cache });
    expect(r2.code, r2.err).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(homeScratch, 'plain-cli', 'fake-call.json'), 'utf8')).argv).not.toContain('--narration');
    expect(r2.out).toMatch(/voice\s+none: this tour has no voice/);
  });

  it('says plainly when the tour has a voice but none of it is in the cache: the clip is captions only', () => {
    const page = path.join(scratch, 'voiced-gone.html');
    fs.writeFileSync(page, voicedPage([null, { src: 's', key: KEY2 }, null]));
    const r = cli(['clip', page, '--out', path.join(homeScratch, 'voiced-gone')],
      { REPO_TOUR_VOICE_CACHE: path.join(scratch, 'vc-empty') });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/voice\s+none: stop 2’s voice is not in the voice cache \(.*vc-empty\), so the clip is captions only/);
  });

  // ---- the early review of 2b (R1 to R10)

  it('R1: a voiced tour whose range holds only stops the voice step passed by says so, not that the tour has no voice', () => {
    const page = path.join(scratch, 'r1-rejected.html');
    fs.writeFileSync(page, voicedPage([{ src: 's', key: KEY2 }, null, { src: 's', key: KEY3 }]));
    const cache = voiceCacheWith(path.join(scratch, 'vc-r1'), { [KEY2]: tone(2), [KEY3]: tone(2.5) });
    const r = cli(['clip', page, '--stops', '2', '--out', path.join(homeScratch, 'r1')], { REPO_TOUR_VOICE_CACHE: cache });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/voice\s+none in this range: stop 2 has no voice, so the clip is captions only\n/);
    expect(r.out).not.toMatch(/this tour has no voice/);
  });

  it('R2: a master the cache holds but damaged plays silent, named with the folder to delete; the clip is still made', () => {
    const page = path.join(scratch, 'r2-damaged.html');
    fs.writeFileSync(page, voicedPage([null, { src: 's', key: KEY2 }, { src: 's', key: KEY3 }]));
    const half = tone(3, 44100, 24, 0x22);
    const cache = voiceCacheWith(path.join(scratch, 'vc-r2'), {
      [KEY2]: half.subarray(0, half.length / 2),                // cut short: lasts 1.5 s, the page says 3
      [KEY3]: Buffer.from('ID3\x04 not a wav at all, an mp3'),   // not a WAV
    });
    const prep = prepareClip({ page, stops: '1-3', out: path.join(homeScratch, 'r2'), fps: 10, width: 960,
      repoName: 'x', repoPath: null, voiceCache: cache });
    expect(prep.joined, 'no stop is left with a voice').toBeNull();
    expect(prep.voiceLost).toEqual([]);
    expect(prep.voiceDamaged.map((d) => d.stop)).toEqual([2, 3]);
    expect(prep.voiceDamaged[0]!.folder).toBe(path.join(cache, KEY2));
    expect(prep.voiceDamaged[0]!.why).toMatch(/lasts 1\.50 s, but the page gives the stop 3\.00 s/);
    expect(prep.voiceDamaged[1]!.folder).toBe(path.join(cache, KEY3));

    // one stop damaged and one sound: the sound is made, the damaged stop silent for its whole length
    fs.writeFileSync(path.join(cache, KEY2, 'narration.wav'), tone(3, 44100, 24, 0x22));
    const out = path.join(homeScratch, 'r2-cli');
    const r = cli(['clip', page, '--out', out], { REPO_TOUR_VOICE_CACHE: cache });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/voice\s+1 of 3 stops voiced; silent: 1, 3; stop 3’s voice in the cache is damaged/);
    expect(r.out).toContain(`delete ${path.join(cache, KEY3)}, then rebuild the tour with --voice`);
    expect(r.out).not.toMatch(/--fresh/);
    const w = readWav(fs.readFileSync(path.join(out, 'voice', 'narration.wav')));
    expect(w.data.subarray(Math.round(5 * 44100) * 3).every((b) => b === 0), 'stop 3 is silent').toBe(true);
  });

  it('R3: refuses an --out whose voice (or any of the clip’s own names) is a link, and writes nothing through it', () => {
    const page = path.join(scratch, 'r3.html');
    fs.writeFileSync(page, voicedPage([null, { src: 's', key: KEY2 }, null]));
    const cache = voiceCacheWith(path.join(scratch, 'vc-r3'), { [KEY2]: tone(3) });
    const elsewhere = fs.mkdtempSync(path.join(scratch, 'r3-elsewhere-'));
    const out = path.join(homeScratch, 'r3'); fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'clip.json'), '{}');
    fs.symlinkSync(elsewhere, path.join(out, 'voice'));
    expect(() => prepareClip({ page, stops: '1-3', out, fps: 10, width: 960, repoName: 'x', repoPath: null, voiceCache: cache }))
      .toThrow(/^--out .*r3 holds voice as a link, where the clip writes its own; pick a new or empty folder$/);
    expect(fs.readdirSync(elsewhere)).toEqual([]);
    expect(fs.existsSync(path.join(out, 'clip-page.html'))).toBe(false);
  });

  it('R5: with no cache named, a page’s voice is looked for in the voice cache the tour writes to', () => {
    const page = path.join(scratch, 'r5.html');
    fs.writeFileSync(page, voicedPage([null, { src: 's', key: KEY2 }, null]));
    const prep = prepareClip({ page, stops: '1-3', out: path.join(homeScratch, 'r5'), fps: 10, width: 960, repoName: 'x', repoPath: null });
    expect(prep.voiceCache).toBe(voiceCacheDir());
  });

  it('R6: a cache path with control characters and a master that cannot be read prints as visible escapes', () => {
    const cache = path.join(scratch, 'vc-r6-\x1b[31m-red');
    voiceCacheWith(cache, { [KEY2]: tone(3) });
    fs.chmodSync(path.join(cache, KEY2, 'narration.wav'), 0o000);
    const page = path.join(scratch, 'r6.html');
    fs.writeFileSync(page, voicedPage([null, { src: 's', key: KEY2 }, null]));
    try {
      const r = cli(['clip', page, '--out', path.join(homeScratch, 'r6')], { REPO_TOUR_VOICE_CACHE: cache });
      expect(r.code, r.err).toBe(0);
      expect(r.out + r.err).not.toContain('\x1b');
      expect(r.out).toMatch(/stop 2’s voice in the cache is damaged/);
    } finally {
      fs.chmodSync(path.join(cache, KEY2, 'narration.wav'), 0o644);
    }
  });

  it('R8: a captions-only clip into an earlier voiced clip’s folder leaves no old voice beside it', () => {
    const page = path.join(scratch, 'r8.html');
    fs.writeFileSync(page, voicedPage([null, { src: 's', key: KEY2 }, null]));
    const cache = voiceCacheWith(path.join(scratch, 'vc-r8'), { [KEY2]: tone(3) });
    const out = path.join(homeScratch, 'r8');
    const a = prepareClip({ page, stops: '1-3', out, fps: 10, width: 960, repoName: 'x', repoPath: null, voiceCache: cache });
    expect(a.joined).not.toBeNull();
    fs.writeFileSync(path.join(out, 'clip.json'), '{}');
    const b = prepareClip({ page, stops: '1', out, fps: 10, width: 960, repoName: 'x', repoPath: null, voiceCache: cache });
    expect(b.joined).toBeNull();
    expect(fs.existsSync(path.join(out, 'voice', 'narration.wav'))).toBe(false);
    expect(fs.existsSync(path.join(out, 'voice', 'timings.json'))).toBe(false);
  });

  it('R9: a stop whose voice left the cache is silence the whole of its length, and keeps its captions', () => {
    const page = path.join(scratch, 'r9.html');
    fs.writeFileSync(page, voicedPage([null, { src: 's', key: KEY2 }, { src: 's', key: KEY3 }]));
    const cache = voiceCacheWith(path.join(scratch, 'vc-r9'), { [KEY2]: tone(3, 44100, 24, 0x22) });
    const prep = prepareClip({ page, stops: '2-3', out: path.join(homeScratch, 'r9'), fps: 10, width: 960,
      repoName: 'x', repoPath: null, voiceCache: cache });
    expect(prep.voiceLost).toEqual([3]);
    const w = readWav(fs.readFileSync(prep.joined!.wav));
    const at = (sec: number): number => Math.round(sec * 44100) * 3;
    expect(w.data.length).toBe(at(5.5));
    expect(w.data.subarray(at(3)).every((b) => b === 0), 'stop 3 is silent').toBe(true);
    const t = JSON.parse(fs.readFileSync(prep.joined!.timings, 'utf8'));
    expect(t.beats.filter((b: { stop: number }) => b.stop === 3).map((b: { start: number; text: string }) => [b.start, b.text]))
      .toEqual([[3, 'Three.']]);
  });

  it('R10: names two lost stops in plain words', () => {
    const page = path.join(scratch, 'r10.html');
    fs.writeFileSync(page, voicedPage([{ src: 's', key: KEY2 }, { src: 's', key: KEY3 }, { src: 's', key: 'c'.repeat(64) }]));
    const cache = voiceCacheWith(path.join(scratch, 'vc-r10'), { [KEY2]: tone(2) });
    const r = cli(['clip', page, '--out', path.join(homeScratch, 'r10')], { REPO_TOUR_VOICE_CACHE: cache });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/the voices of stops 2 and 3 are not in the voice cache \(/);
  });
});

/**
 * Opt-in (REPO_TOUR_REAL_CLIP=1): two stops of a built page through the real clip.mjs at 10 fps, under $HOME. Slow
 * (a Chromium and an ffmpeg); run it under the machine's cpu lock: flock ~/.cache/motion-kit/cpu.lock nice -n 19.
 */
describe.skipIf(process.env.REPO_TOUR_REAL_CLIP !== '1')('repo-tour clip through the real clip.mjs', () => {
  it('records two stops of a built tour into an MP4 that decodes clean, with its contact sheet', async () => {
    const built = await builtPage();
    try {
      const out = path.join(homeScratch, 'real');
      const kit = findRecorder(process.env, HOME);
      const r = cli(['clip', built.page, '--stops', '2-3', '--out', out, '--fps', '10'], { REPO_TOUR_CLIP: kit });
      expect(r.code, r.out + r.err).toBe(0);
      const report = JSON.parse(fs.readFileSync(path.join(out, 'clip.json'), 'utf8'));
      expect(report).toMatchObject({ decode: 'clean', checks: 'ok', scene: 'tour-clip', fps: 10 });
      const tl = prepareClip({ page: built.page, stops: '2-3', out: path.join(homeScratch, 'real-again'), fps: 10, width: 960,
        repoName: 'x', repoPath: null }).timeline;
      expect(report.frames).toBe(Math.ceil(tl.duration * 10 - 1e-9) + 1);
      expect(fs.statSync(path.join(out, 'clip.mp4')).size).toBeGreaterThan(1000);
      expect(fs.statSync(path.join(out, 'clip-sheet.png')).size).toBeGreaterThan(1000);
      const [w, h] = String(report.size).split('x').map(Number);
      expect(w).toBe(1920);
      expect(h).toBeLessThanOrEqual(1080);
    } finally {
      if (built.dir.startsWith(os.tmpdir() + path.sep)) fs.rmSync(built.dir, { recursive: true, force: true });
    }
  }, 600_000);

  it('records a voiced range with its sound: clip.mjs takes the joined voice, and its audio matches it within 0.1 s', async () => {
    const built = await builtPage();
    try {
      // T-72's shape (b089218): the page names each voiced stop's cache key; the master is <cache>/<key>/narration.wav
      const html = fs.readFileSync(built.page, 'utf8');
      const play = readPlay(html)!;
      const cache = voiceCacheWith(path.join(homeScratch, 'real-vc'), {
        [KEY2]: tone(play[1]!.duration, 44100, 24, 0x22), [KEY3]: tone(play[2]!.duration, 44100, 24, 0x33),
      });
      fs.writeFileSync(built.page, html.replace('</body>',
        `<script>window.__VOICE__ = ${JSON.stringify([null, { src: 's', key: KEY2 }, { src: 's', key: KEY3 }])};</script></body>`));
      const out = path.join(homeScratch, 'real-voiced');
      const r = cli(['clip', built.page, '--stops', '2-3', '--out', out, '--fps', '10'],
        { REPO_TOUR_CLIP: findRecorder(process.env, HOME), REPO_TOUR_VOICE_CACHE: cache });
      expect(r.code, r.out + r.err).toBe(0);
      expect(r.out).toMatch(/voice\s+2 of 2 stops voiced/);
      const report = JSON.parse(fs.readFileSync(path.join(out, 'clip.json'), 'utf8'));
      expect(report).toMatchObject({ decode: 'clean', checks: 'ok' });
      expect(String(report.audio)).toMatch(/aac/);
      expect(Math.abs(report.audio_vs_narration_ms)).toBeLessThan(100);
    } finally {
      if (built.dir.startsWith(os.tmpdir() + path.sep)) fs.rmSync(built.dir, { recursive: true, force: true });
    }
  }, 600_000);
});

// ------------------------------------------------------------------ against T-72's own page
// The contract with T-72, held on a page its code writes: `repo-tour tour --voice` (T-72's fake narrate, a scratch
// voice cache), then the clip's sound from that page. It runs where T-72's voice step is in the tree (on main once
// T-72 lands; on a branch with T-72 merged in), and skips where it is not.
const HAS_T72 = fs.existsSync(path.join(ROOT, 'src', 'voice.ts'));
const FAKE_NARRATE = path.join(ROOT, 'test', 'fixtures', 'voice', 'fake-narrate');

describe.skipIf(!HAS_T72)('the clip’s sound from a page T-72 writes (tour --voice)', () => {
  it('finds every voiced stop’s master by the page’s key, lays each at its stop, and names one the cache lost', () => {
    const repo = fs.mkdtempSync(path.join(scratch, 't72-repo-'));
    for (const d of ['app', 'lib', 'core']) {
      fs.mkdirSync(path.join(repo, d));
      for (const f of ['a', 'b']) {
        fs.writeFileSync(path.join(repo, d, `${f}.ts`),
          `import { x } from '../core/a';\nexport function ${d}${f}(n: number): number {\n  return n + 1;\n}\n`);
      }
    }
    const cache = fs.mkdtempSync(path.join(scratch, 't72-vc-'));
    const view = path.join(fs.mkdtempSync(path.join(scratch, 't72-view-')), 'tour.html');
    const built = cli(['tour', repo, '--voice', '--no-write', '--no-interpret', '--view', view],
      { REPO_TOUR_NARRATE: FAKE_NARRATE, REPO_TOUR_VOICE_CACHE: cache });
    expect(built.code, built.out + built.err).toBe(0);
    const html = fs.readFileSync(view, 'utf8');
    const play = readPlay(html)!;
    const keys = readVoiceKeys(html);
    expect(play.length, 'the tour has at least five stops').toBeGreaterThanOrEqual(5);
    expect(keys, 'the page names a key for every stop').toHaveLength(play.length);
    expect(keys!.every((k) => k && fs.existsSync(path.join(cache, k, 'narration.wav'))), 'each key is a master in the cache').toBe(true);

    // the kit's master is as long as its timings.duration (narrate.py sets one from the other), and T-72 gives a
    // voiced stop that duration. The fake's master is a 0.1 s stand-in, so each is replaced by a tone of its stop's
    // length, a different byte per key. A key is the hash of what is said, so two stops that say the same share one
    // master (and the same length): the page names it twice, the cache holds it once.
    const uniq = [...new Set(keys as string[])];
    const byteOf = (k: string): number => 0x20 + uniq.indexOf(k);
    play.forEach((p, i) => fs.writeFileSync(path.join(cache, keys![i]!, 'narration.wav'), tone(p.duration, 44100, 24, byteOf(keys![i]!))));
    // stops 2-5; stop 4's master is taken out of the cache, and with it every stop that says the same
    const gone = keys![3]!;
    fs.rmSync(path.join(cache, gone), { recursive: true, force: true });
    const range = [2, 3, 4, 5];
    const lost = range.filter((n) => keys![n - 1] === gone);
    const prep = prepareClip({ page: view, stops: '2-5', out: path.join(homeScratch, 't72-page'), fps: 10, width: 960,
      repoName: 'x', repoPath: null, voiceCache: cache });
    expect(prep.joined, 'the clip has a sound').not.toBeNull();
    expect(prep.joined!.voiced).toEqual(range.filter((n) => !lost.includes(n)));
    expect(prep.joined!.silent).toEqual(lost);
    expect(prep.voiceLost).toEqual(lost);
    // each stop as long as the page plays it, end to end from 0
    let t = 0;
    prep.timeline.stops.forEach((s, i) => { expect(Math.abs(s.start - t), `stop ${s.stop}`).toBeLessThan(0.001); t += play[i + 1]!.duration; });
    const w = readWav(fs.readFileSync(prep.joined!.wav));
    expect(Math.abs(w.data.length / 3 / 44100 - t)).toBeLessThan(0.001);
    // each stop's span holds its own voice, or silence for a lost one, from 0.05 s in to 0.05 s before its end:
    // a voice laid 0.05 s or more off its stop would show a neighbour's byte, or silence, inside the span
    const at = (sec: number): number => Math.round(sec * 44100) * 3;
    for (const s of prep.timeline.stops) {
      const want = lost.includes(s.stop) ? 0 : byteOf(keys![s.stop - 1]!);
      const span = w.data.subarray(at(s.start + 0.05), at(s.start + play[s.stop - 1]!.duration - 0.05));
      expect(span.every((b) => b === want), `stop ${s.stop}`).toBe(true);
    }
  }, 120_000);
});
