/**
 * T-73 step 1: the parts of `repo-tour clip` that need neither T-71's play mode nor T-72's voice wiring.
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
 * The recording itself (the kit's clip.mjs driving the real `__tourPlay`) is step 2.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Browser } from 'playwright-core';
import {
  parseStops, outDir, readWav, writeWav, clipTimeline, joinVoice, clipShim, clipPage, readPlay, ClipRefusal,
  type ClipStop,
} from '../src/clip.js';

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
    const cases: Array<[string, RegExp]> = [
      ['/tmp/clips', /\/tmp/],
      ['/var/tmp/clips', /\/var\/tmp/],
      ['/srv/clips', /under \$HOME/],
      ['/home/someone/.cache/clips', /hidden/],
      ['/home/someone/work/.autodev/evidence', /hidden/],
      ['/home/someone/code/repo/out', /the toured repository/],
      ['/home/someone', /under \$HOME/],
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

// ------------------------------------------------------------------ the command

function cli(args: string[]): { code: number | null; out: string; err: string } {
  const tsx = pathToFileURL(path.join(ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
  const r = spawnSync(process.execPath, ['--import', tsx, path.join(ROOT, 'src/cli.ts'), ...args], {
    cwd: ROOT, encoding: 'utf8', timeout: 60_000,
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

  it('says in one line when there is no such tour', () => {
    const r = cli(['clip', 'no-such-tour-id-zz']);
    expect(r.code).toBe(1);
    expect(r.err.trim()).toMatch(/^repo-tour clip: no tour matching "no-such-tour-id-zz"/);
  });

  it('prepares the clip folder for a range with no voice: the clip page, and one line that it is captions only', () => {
    const page = path.join(scratch, 'play.html'); fs.writeFileSync(page, playPage());
    const out = path.join(homeScratch, 'range');
    const r = cli(['clip', page, '--stops', '2-3', '--out', out, '--fps', '12', '--width', '800']);
    expect(r.code, r.err).toBe(0);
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
});
