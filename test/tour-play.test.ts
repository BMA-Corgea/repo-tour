/**
 * T-71: play mode. The tour runs itself, stop by stop, with captions.
 *
 * A built tour page is opened from one file (file://, every network request refused) in a
 * headless Chromium, once with motion and once under emulated reduced motion, and played the way
 * a reader plays it: the Play button, Pause, Back, Next, a chapter jump, End tour, a hidden tab,
 * and scrolling the stage away. The motion kit's check rules, held for the tour:
 *   - nothing starts by itself;
 *   - Play plays every stop, with every beat's caption, and rests on the last stop's last beat;
 *   - Pause holds;
 *   - seek is always a jump, and each beat's caption shows in its window;
 *   - a frame after a long seek history equals the frame before it;
 *   - the end frame is the same under both motion settings;
 *   - under reduced motion nothing animates while playing;
 *   - nothing runs off screen or in a hidden tab;
 *   - the caption is aria-live="polite", and text from the repository is text, never markup;
 *   - nothing leaves the machine.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { digest } from '../src/digest.js';
import { renderRepoView } from '../src/repoview.js';
import type { CodeStep } from '../src/codetour.js';
import type { Architecture, Subsystem } from '../src/architecture.js';

const LINES = 160;

function fixtureRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't71-'));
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

const CH_A = { key: 'a', title: 'The system', subtitle: '' };
const CH_B = { key: 'b', title: 'The code', subtitle: '' };
const MARKUP = 'It writes <b>bold</b> &amp; a <script>alert(1)</script> tag as plain text.';
const stop = (s: Partial<CodeStep> & { title: string }): CodeStep =>
  ({ file: '', startLine: 0, endLine: 0, text: `About ${s.title}.`, ...s }) as CodeStep;

const STEPS: CodeStep[] = [
  stop({ title: 'The whole system', architecture: { part: null }, chapter: CH_A,
    text: 'Three parts carry this repository. The app part leans on the other two, and nothing leans on it.' }),
  stop({ title: 'The lib part', architecture: { part: 'lib' }, chapter: CH_A,
    text: 'The lib part holds the helpers. It imports from core and nothing else.' }),
  stop({ title: 'Deep in main', file: 'app/main.ts', startLine: 300, endLine: 305, chapter: CH_B,
    text: `The main file starts the work. ${MARKUP} Then it hands each number to the helpers.` }),
  // a code stop with no line range (a cached tour from an older build may carry one)
  { file: 'core/base.ts', title: 'Base, no range', text: 'The base file is what everything else stands on.', chapter: CH_B } as unknown as CodeStep,
  stop({ title: 'Into util', file: 'lib/util.ts', startLine: 400, endLine: 409, chapter: CH_B,
    text: 'The util file is the last stop. It ends the tour.' }),
];
const LAST = STEPS.length - 1;

let dir = '';
let pageFile = '';
let browser: Browser;
const blocked: string[] = [];

beforeAll(async () => {
  dir = fixtureRepo();
  const r = await digest(dir, { write: false });
  const html = renderRepoView(r, {
    steps: STEPS, itinerary: ['app/main.ts', 'lib/util.ts', 'core/base.ts'], architecture: ARCH,
  });
  pageFile = path.join(dir, 'tour.html');
  fs.writeFileSync(pageFile, html);
  browser = await chromium.launch({ headless: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

async function openTour(reduced: boolean, viewport = { width: 1280, height: 800 }):
  Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ viewport, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await ctx.setOffline(true);
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('file:')) return route.continue();
    blocked.push(u);
    return route.abort();
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(pathToFileURL(pageFile).href);
  return { ctx, page, errors };
}

interface PlayState {
  on: boolean; playing: boolean; stop: number; t: number; beat: number; caption: string; duration: number;
  inView: boolean; running: boolean;
}
type Beats = { duration: number; beats: { t: number; text: string }[] }[];

const state = (page: Page): Promise<PlayState> =>
  page.evaluate(() => {
    const p = (window as any).__tourPlay;
    if (!p) throw new Error('no play mode on this page: window.__tourPlay is missing');
    return p.state();
  });
const timeline = (page: Page): Promise<Beats> =>
  page.evaluate(() => {
    const p = (window as any).__tourPlay;
    if (!p) throw new Error('no play mode on this page: window.__tourPlay is missing');
    return p.timeline();
  });
const tourIndex = (page: Page): Promise<number> => page.evaluate(() => (window as any).__tour.index());
const animating = (page: Page): Promise<number> =>
  page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);

async function pressPlay(page: Page): Promise<void> {
  const b = page.locator('#tplaybtn');
  expect(await b.count(), 'there is no Play control (#tplaybtn) on the page').toBe(1);
  await b.click();
}

/** What a reader sees at rest: the tour's frame (T-70's), plus the caption and the Play control. */
async function frameOf(page: Page) {
  return page.evaluate(() => {
    const code = document.getElementById('code')!;
    const cs = (el: Element) => getComputedStyle(el);
    // the code pane counts only while it shows: at a diagram stop it is hidden, holding the last file opened
    const codeOn = document.getElementById('codepanel')!.style.display !== 'none';
    const hits = !codeOn ? [] : Array.from(code.querySelectorAll('tr.hit')).map((tr) =>
      [tr.id, cs(tr.querySelector('td.ln')!).backgroundColor, cs(tr.querySelector('td.ln')!).backgroundImage].join('|'));
    const archOn = document.getElementById('archpanel')!.classList.contains('on');
    // the diagram's boxes count only while the diagram shows: a hidden diagram is not on screen
    const nodes = archOn ? Array.from(document.querySelectorAll('.archsvg .node')).map((g) =>
      [g.getAttribute('data-part'), g.getAttribute('class'), cs(g).opacity].join('|')) : [];
    const cap = document.getElementById('tcap');
    const btn = document.getElementById('tplaybtn');
    return {
      title: document.getElementById('gtitle')!.textContent,
      where: document.getElementById('gwhere')!.textContent,
      archOn,
      codeOn,
      file: codeOn ? (window as any).__repo.current() : null,
      scrollTop: codeOn ? code.scrollTop : null,
      hits, nodes,
      bar: (document.getElementById('gbar') as HTMLElement).style.width,
      caption: cap ? cap.textContent : null,
      captionShown: cap ? cap.getClientRects().length > 0 : false,
      button: btn ? btn.textContent : null,
    };
  });
}

const restFrames: Record<string, Awaited<ReturnType<typeof frameOf>>> = {};

for (const reduced of [false, true]) {
  const mode = reduced ? 'reduced motion' : 'motion';

  describe(`T-71: play mode (${mode})`, () => {
    it('nothing plays by itself; the Play control and an aria-live caption are there', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      await page.waitForTimeout(1500);
      expect(await tourIndex(page), 'the tour started by itself').toBe(-1);
      const s = await state(page);
      expect(s.playing, 'play started by itself').toBe(false);
      expect(s.on).toBe(false);
      expect(await page.locator('#tplaybtn').isVisible(), 'the Play control is not visible').toBe(true);
      expect(await page.locator('#tcap').getAttribute('aria-live'), 'the caption is not aria-live="polite"').toBe('polite');
      // a live region must exist before its first words arrive, or the first caption goes unannounced
      const live = await page.evaluate(() => {
        const c = document.getElementById('tcap')!;
        return { display: getComputedStyle(c).display, visibility: getComputedStyle(c).visibility, rects: c.getClientRects().length };
      });
      expect(live, 'the caption\'s live region is not rendered before Play').toEqual({ display: 'block', visibility: 'visible', rects: 1 });
      expect(await animating(page), 'something animates on a page nobody touched').toBe(0);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 60_000);

    it('Play runs every stop with every caption, and rests on the last stop with its last beat', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      const tl = await timeline(page);
      expect(tl.length, 'the play timeline does not have one entry per stop').toBe(STEPS.length);
      // record what a reader sees: every stop the tour goes to, the caption at that moment, every caption
      await page.evaluate(() => {
        const w = window as any;
        w.__seen = { stops: [] as number[], capAtStop: [] as string[], caps: [] as string[], maxAnims: 0, cut: [] as number[] };
        // a move play started and then cut short (superseded) means play left a stop before it came to rest
        document.addEventListener('tour:rest', (e: any) => { if (e.detail.superseded) w.__seen.cut.push(e.detail.index); });
        const cap = document.getElementById('tcap')!;
        document.addEventListener('tour:stop', (e: any) => {
          w.__seen.stops.push(e.detail.index);
          w.__seen.capAtStop.push(cap.textContent);
        });
        new MutationObserver(() => {
          const c = cap.textContent || '';
          const all = w.__seen.caps;
          if (c && all[all.length - 1] !== c) all.push(c);
        }).observe(cap, { childList: true, characterData: true, subtree: true });
        (function sample() {
          const n = document.getAnimations().filter((a) => a.playState === 'running').length;
          if (n > w.__seen.maxAnims) w.__seen.maxAnims = n;
          requestAnimationFrame(sample);
        })();
        w.__tourPlay.rate = 12;
      });
      await pressPlay(page);
      await page.waitForFunction(() => {
        const s = (window as any).__tourPlay.state();
        return s.on && !s.playing && s.stop === (window as any).__tour.count() - 1;
      }, null, { timeout: 45_000 });
      const seen = await page.evaluate(() => (window as any).__seen);
      expect(seen.stops, 'play did not visit every stop, in order').toEqual(STEPS.map((_, i) => i));
      expect(seen.caps, 'the captions shown are not every beat of every stop, in order')
        .toEqual(tl.flatMap((s) => s.beats.map((b) => b.text)));
      expect(seen.capAtStop, 'a stop\'s first caption did not show at the moment its move started')
        .toEqual(tl.map((s) => s.beats[0].text));
      expect(seen.cut, 'play went on before a stop\'s move came to rest').toEqual([]);
      if (reduced) expect(seen.maxAnims, 'under reduced motion something animated while playing').toBe(0);
      else expect(seen.maxAnims, 'with motion on, no stop\'s move played').toBeGreaterThan(0);
      await page.waitForTimeout(400);
      const s = await state(page);
      expect(s.playing).toBe(false);
      expect(s.t, 'not resting on the end of the last stop').toBe(tl[LAST].duration);
      expect(s.caption, 'not resting on the last beat').toBe(tl[LAST].beats[tl[LAST].beats.length - 1].text);
      expect(s.running, 'the clock still runs at rest').toBe(false);
      expect(await page.evaluate(() => (window as any).__tour.moving())).toBe(false);
      expect(await animating(page), 'still animating at rest').toBe(0);
      const f = await frameOf(page);
      expect(f.title).toBe(STEPS[LAST].title);
      expect(f.button, 'the control does not offer Play at rest').toContain('Play');
      restFrames[mode] = f;
      // Play at the end plays the tour again from its first stop
      await page.locator('#tplaybtn').click();
      await page.waitForFunction(() => { const q = (window as any).__tourPlay.state(); return q.playing && q.stop === 0; }, null, { timeout: 5000 })
        .catch(() => { throw new Error('Play at the end did not play again from the first stop'); });
      expect(await tourIndex(page)).toBe(0);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 90_000);

    it('Pause holds the clock and the caption; Play goes on from there', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      await pressPlay(page);
      await page.waitForFunction(() => { const s = (window as any).__tourPlay.state(); return s.playing && s.stop === 0 && s.t > 0.3; });
      await page.locator('#tplaybtn').click();
      const a = await state(page);
      expect(a.playing, 'Pause did not pause').toBe(false);
      expect(await page.locator('#tplaybtn').textContent()).toContain('Play');
      await page.waitForTimeout(1200);
      const b = await state(page);
      expect([b.stop, b.t, b.caption, b.playing], 'the clock or the caption moved while paused')
        .toEqual([a.stop, a.t, a.caption, false]);
      expect(b.running, 'the clock loop still runs while paused').toBe(false);
      expect(await tourIndex(page)).toBe(0);
      await page.locator('#tplaybtn').click();
      await page.waitForTimeout(400);
      const c = await state(page);
      expect(c.playing, 'Play after Pause did not play').toBe(true);
      expect(c.stop).toBe(0);
      expect(c.t, 'Play after Pause did not go on from where it was').toBeGreaterThan(a.t);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 60_000);

    it('Back, Next, the keys and a chapter jump work mid-play; play goes on from there; End tour ends it', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      const tl = await timeline(page);
      await pressPlay(page);
      await page.waitForFunction(() => { const s = (window as any).__tourPlay.state(); return s.playing && s.stop === 0; });

      const after = async (label: string, n: number, act: () => Promise<void>) => {
        await act();
        const s = await state(page);
        expect([s.stop, s.playing, s.caption], `${label}: not at stop ${n}, playing, on its first beat`)
          .toEqual([n, true, tl[n].beats[0].text]);
        expect(await tourIndex(page), `${label}: the tour is not at stop ${n}`).toBe(n);
        await page.waitForFunction((k) => { const q = (window as any).__tourPlay.state(); return q.stop === k && q.t > 0.2; }, n);
      };
      await after('Next', 1, () => page.locator('#gnext').click());
      await after('Back', 0, () => page.locator('#gback').click());
      await after('a chapter jump', 2, async () => {
        await page.locator('#chaphead').click();
        await page.locator('#toc [data-ch="1"]').click();
      });
      await after('the right arrow key', 3, () => page.keyboard.press('ArrowRight'));

      // paused, a move stays paused and shows that stop's first beat
      await page.locator('#tplaybtn').click();
      await page.locator('#gnext').click();
      const p = await state(page);
      expect([p.stop, p.playing, p.t, p.caption], 'Next while paused: not paused at stop 4\'s first beat')
        .toEqual([4, false, 0, tl[4].beats[0].text]);

      await page.locator('#tplaybtn').click();
      await page.locator('#gend').click();
      const e = await state(page);
      expect([e.on, e.playing, e.caption], 'End tour did not end play').toEqual([false, false, '']);
      await page.waitForTimeout(500);
      expect(await tourIndex(page)).toBe(-1);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 90_000);

    it('seek is a jump; each beat\'s caption shows in its window; a frame after a long seek history is the same frame', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      const tl = await timeline(page);
      for (let n = 0; n < tl.length; n++) {
        tl[n].beats.forEach((b, i) => {
          const end = i + 1 < tl[n].beats.length ? tl[n].beats[i + 1].t : tl[n].duration;
          expect(end - b.t, `stop ${n} beat ${i + 1} is held under the 2.2 s floor`).toBeGreaterThanOrEqual(2.2 - 1e-9);
        });
        for (let i = 0; i < tl[n].beats.length; i++) {
          const b = tl[n].beats[i];
          const end = i + 1 < tl[n].beats.length ? tl[n].beats[i + 1].t : tl[n].duration;
          for (const at of [b.t, (b.t + end) / 2, end - 0.01]) {
            const jumped = await page.evaluate(([k, x]) => {
              (window as any).__tourPlay.seek(k, x);
              return { moving: (window as any).__tour.moving(),
                anims: document.getAnimations().filter((a) => a.playState === 'running').length };
            }, [n, at] as const);
            expect(jumped, `seek(${n}, ${at.toFixed(2)}) was not a jump`).toEqual({ moving: false, anims: 0 });
            const s = await state(page);
            expect([s.stop, s.beat, s.caption], `at stop ${n}, t=${at.toFixed(2)}: not beat ${i + 1}'s caption`)
              .toEqual([n, i, b.text]);
          }
        }
      }
      await page.evaluate(() => (window as any).__tourPlay.seek(2, 1.0));
      const f1 = { ...(await frameOf(page)), s: await state(page) };
      for (const [k, x] of [[4, 99], [0, 0], [3, 2.5], [1, 0.4], [2, 7], [0, 3]] as const) {
        await page.evaluate(([a, b]) => (window as any).__tourPlay.seek(a, b), [k, x] as const);
      }
      await page.evaluate(() => (window as any).__tourPlay.seek(2, 1.0));
      const f2 = { ...(await frameOf(page)), s: await state(page) };
      expect(f2, 'the frame at stop 3, t=1.0 changed after seeking elsewhere').toEqual(f1);
      // the end: seek past it rests there
      await page.evaluate((k) => (window as any).__tourPlay.seek(k, 1e9), LAST);
      const e = await state(page);
      expect([e.stop, e.t, e.caption]).toEqual([LAST, tl[LAST].duration, tl[LAST].beats[tl[LAST].beats.length - 1].text]);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 120_000);

    it('await seek(stop, t) settles the page on that moment, the same as a fresh load seeking straight there', async () => {
      // the clip export (T-73) records a page frame by frame through this promise
      const a = await openTour(reduced);
      const tl = await timeline(a.page);
      const moments: [number, number][] = [[2, tl[2].beats[1].t + 0.05], [0, 0], [4, tl[4].duration], [1, 0.3], [2, 0.01]];
      for (const [k, x] of [[4, 99], [0, 0], [3, 2.5], [1, 0.4], [2, 7], [0, 3]] as const) {
        await a.page.evaluate(([p, q]) => (window as any).__tourPlay.seek(p, q), [k, x] as const);
      }
      for (const [k, x] of moments) {
        // a glide in flight must not leak into the settled moment
        await a.page.evaluate(() => { void (window as any).__tour.go(3, { motion: true }).catch(() => {}); });
        const settled = await a.page.evaluate(([p, q]) => (window as any).__tourPlay.seek(p, q).then((s: any) => ({
          s, moving: (window as any).__tour.moving(),
          anims: document.getAnimations().filter((an) => an.playState === 'running').length,
        })), [k, x] as const);
        expect([settled.s.stop, settled.moving, settled.anims], `await seek(${k}, ${x}) resolved before the page settled`)
          .toEqual([k, false, 0]);
        const fa = await frameOf(a.page);
        const b = await openTour(reduced);
        await b.page.evaluate(([p, q]) => (window as any).__tourPlay.seek(p, q), [k, x] as const);
        const fb = await frameOf(b.page);
        expect(fa, `the page after a seek history differs from a fresh load at stop ${k + 1}, t=${x}`).toEqual(fb);
        expect(fa.caption).toBe(settled.s.caption);
        expect(b.errors).toEqual([]);
        await b.ctx.close();
      }
      await expect(a.page.evaluate(() => (window as any).__tourPlay.seek(99, 0)), 'seek to a stop that is not there should reject')
        .rejects.toThrow(/no stop 99/);
      expect(a.errors).toEqual([]);
      await a.ctx.close();
    }, 120_000);

    it('a hidden tab pauses play, and play stays paused when the tab comes back', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      await pressPlay(page);
      await page.waitForFunction(() => { const s = (window as any).__tourPlay.state(); return s.playing && s.t > 0.2; });
      const setHidden = (h: boolean) => page.evaluate((hide) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hide });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hide ? 'hidden' : 'visible') });
        document.dispatchEvent(new Event('visibilitychange'));
      }, h);
      await setHidden(true);
      const a = await state(page);
      expect(a.playing, 'a hidden tab did not pause play').toBe(false);
      await page.waitForTimeout(700);
      const b = await state(page);
      expect([b.t, b.running], 'the clock ran in a hidden tab').toEqual([a.t, false]);
      await setHidden(false);
      await page.waitForTimeout(700);
      const c = await state(page);
      expect([c.playing, c.t], 'play started again by itself when the tab came back').toEqual([false, a.t]);
      expect(await page.locator('#tplaybtn').textContent()).toContain('Play');
      expect(errors).toEqual([]);
      await ctx.close();
    }, 60_000);

    it('off screen the clock holds, and runs on when the reader scrolls back', async () => {
      const { ctx, page, errors } = await openTour(reduced, { width: 700, height: 600 });
      await pressPlay(page);
      await page.waitForFunction(() => { const s = (window as any).__tourPlay.state(); return s.playing && s.t > 0.2; });
      // the reader scrolls well past the stage (room is added below the page so a short tour can go off screen)
      await page.evaluate(() => {
        const room = document.createElement('div');
        room.style.height = '3000px';
        document.body.appendChild(room);
        window.scrollTo(0, document.scrollingElement!.scrollHeight);
      });
      // measured from the page itself, not from play's own idea of where it is
      await page.waitForFunction(() => document.getElementById('tplay')!.getBoundingClientRect().bottom < 0, null, { timeout: 5000 })
        .catch(() => { throw new Error('could not scroll the play region off screen to test the hold'); });
      await page.waitForTimeout(300);
      const a = await state(page);
      await page.waitForTimeout(800);
      const b = await state(page);
      expect([b.t, b.running], 'the clock kept running off screen').toEqual([a.t, false]);
      expect(b.playing, 'going off screen should hold play, not stop it').toBe(true);
      // back to where the reader pressed Play: the play region on screen again
      await page.evaluate(() => document.getElementById('tplay')!.scrollIntoView({ block: 'end' }));
      await page.waitForFunction((t0) => (window as any).__tourPlay.state().t > t0, a.t, { timeout: 5000 })
        .catch(() => { throw new Error('play did not run on when the reader scrolled back'); });
      expect(errors).toEqual([]);
      await ctx.close();
    }, 60_000);

    it('writing a note or a question pauses play, so it stays on the stop the reader is writing about', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      await pressPlay(page);
      await page.evaluate(() => { (window as any).__tourPlay.rate = 12; return (window as any).__tourPlay.seek(2, 0); });
      // "+ Note on this stop" anchors the note and puts the cursor in the note box
      await page.locator('#gnote').click();
      await page.keyboard.type('Check this first');
      await page.waitForTimeout(1500);
      const a = await state(page);
      expect([a.playing, a.stop, await tourIndex(page)], 'play moved on while the reader wrote a note').toEqual([false, 2, 2]);
      expect(await page.locator('#notes').innerText(), 'the note lost its stop').toContain('from stop 3');
      // Play pressed with the cursor still in the note (Safari and macOS Firefox keep focus there on a
      // click): typing on pauses play before it can move the note to another stop
      await page.evaluate(() => (document.getElementById('tplaybtn') as HTMLButtonElement).click());
      expect([(await state(page)).playing, await page.evaluate(() => document.activeElement?.id)]).toEqual([true, 'ntext']);
      await page.keyboard.type(' and then this');
      await page.waitForTimeout(1500);
      const a2 = await state(page);
      expect([a2.playing, a2.stop], 'typing on in the note let play move on').toEqual([false, 2]);
      expect(await page.locator('#notes').innerText(), 'the note lost its stop').toContain('from stop 3');
      // play again, then the Ask box: typing a question pauses it too
      await pressPlay(page);
      expect((await state(page)).playing).toBe(true);
      await page.locator('#tab-ask').click();
      await page.locator('#askinput').click();
      await page.keyboard.type('Why here?');
      await page.waitForTimeout(1500);
      const b = await state(page);
      expect([b.playing, b.stop], 'play moved on while the reader wrote a question').toEqual([false, 2]);
      // a click on a line number anchors a note to those lines: that pauses play as well
      await pressPlay(page);
      await page.locator('#code td.gut').first().click();
      await page.waitForTimeout(1500);
      expect([(await state(page)).playing, await tourIndex(page)], 'play moved on from the lines the reader picked').toEqual([false, 2]);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 60_000);

    it('text from the repository with markup characters shows them as text in the caption', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      const tl = await timeline(page);
      const i = tl[2].beats.findIndex((b) => b.text.includes('<b>'));
      expect(i, 'no beat carries the stop\'s markup characters').toBeGreaterThanOrEqual(0);
      await page.evaluate(([n, t]) => (window as any).__tourPlay.seek(n, t), [2, tl[2].beats[i].t + 0.01] as const);
      const c = await page.evaluate(() => {
        const cap = document.getElementById('tcap')!;
        return { text: cap.textContent, elements: cap.querySelectorAll('*').length, scripts: document.querySelectorAll('#tcap script, #tcap b').length };
      });
      expect(c.text).toContain('<b>bold</b> &amp; a <script>alert(1)</script>');
      expect([c.elements, c.scripts], 'the caption made markup out of the stop\'s text').toEqual([0, 0]);
      expect(errors).toEqual([]);
      await ctx.close();
    }, 60_000);

    it('a code stop with no line range names its file, never "lines undefined–undefined"', async () => {
      const { ctx, page, errors } = await openTour(reduced);
      await page.evaluate(() => (window as any).__tour.go(3, { motion: false }));
      const where = await page.locator('#gwhere').textContent();
      expect(where, 'the where line prints an empty range').not.toMatch(/undefined|NaN|lines\s*$|lines 0/);
      expect(where).toBe('core/base.ts');
      await page.evaluate(() => (window as any).__tour.go(2, { motion: false }));
      expect(await page.locator('#gwhere').textContent()).toBe('app/main.ts  ·  lines 300–305');
      expect(errors).toEqual([]);
      await ctx.close();
    }, 60_000);
  });
}

describe('T-71: the play region in the page', () => {
  it('the Play control stays put while the tour runs, and the play region never covers the code', async () => {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]) {
      const { ctx, page, errors } = await openTour(true, viewport);
      const where = () => page.evaluate(() => {
        const r = (id: string) => { const e = document.getElementById(id)!; const b = e.getBoundingClientRect(); return { top: b.top + scrollY, bottom: b.bottom + scrollY, h: b.height }; };
        const code = document.getElementById('codepanel')!.style.display !== 'none' ? r('codepanel') : null;
        const arch = document.getElementById('archpanel')!.classList.contains('on') ? r('archpanel') : null;
        return { btn: r('tplaybtn'), region: r('tplay'), code, arch };
      });
      const seen: { label: string; btn: number; x: number }[] = [];
      const look = async (label: string) => {
        const w = await where();
        const bx = await page.evaluate(() => document.getElementById('tplaybtn')!.getBoundingClientRect().left);
        seen.push({ label, btn: Math.round(w.btn.top), x: Math.round(bx) });
        for (const panel of [w.code, w.arch]) {
          if (panel) expect(w.region.top, `${viewport.width}x${viewport.height} ${label}: the play region covers the stage`).toBeGreaterThanOrEqual(panel.bottom - 0.5);
        }
      };
      await look('idle');
      await pressPlay(page);
      await page.evaluate(() => (window as any).__tourPlay.pause());
      await look('pressed');
      const tl = await timeline(page);
      for (let n = 0; n < tl.length; n++) {
        for (const b of tl[n].beats) {
          await page.evaluate(([s, t]) => (window as any).__tourPlay.seek(s, t), [n, b.t + 0.01] as const);
          await look(`stop ${n} beat at ${b.t}`);
        }
      }
      // a long file path wraps the code pane's header onto more lines: the code gives up the room
      await page.evaluate(() => (window as any).__tourPlay.seek(2, 0));
      await page.evaluate(() => { document.getElementById('crumb')!.textContent = 'packages/'.repeat(14) + 'a-file-with-a-long-name.ts'; });
      expect(await page.evaluate(() => document.querySelector('#codepanel .filehead')!.getBoundingClientRect().height),
        'the long path did not wrap, so it tests nothing').toBeGreaterThan(50);
      await look('a long file path');
      const ys = new Set(seen.map((s) => `${s.btn},${s.x}`));
      expect(ys.size, `${viewport.width}x${viewport.height}: the Play control moved: ${JSON.stringify(seen)}`).toBe(1);
      expect(errors).toEqual([]);
      await ctx.close();
    }
  }, 120_000);

  it('a page with no stops has no Play control to press, and play never claims to be playing', async () => {
    const r = await digest(dir, { write: false });
    const empty = path.join(dir, 'empty.html');
    fs.writeFileSync(empty, renderRepoView(r, { steps: [], itinerary: [], architecture: ARCH }));
    const ctx = await browser.newContext();
    await ctx.setOffline(true);
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(pathToFileURL(empty).href);
    const hasPlay = await page.evaluate(() => !!(window as any).__tourPlay);
    if (hasPlay) {
      expect(await page.locator('#tplaybtn').isVisible(), 'a Play control shows on a tour with no stops').toBe(false);
      await page.evaluate(() => (window as any).__tourPlay.play());
      await page.waitForTimeout(200);
      expect((await state(page)).playing, 'play says it is playing a tour with no stops').toBe(false);
    }
    expect(errors).toEqual([]);
    await ctx.close();
  }, 60_000);
});

describe('T-71: play mode, both settings', () => {
  it('the end frame is the same with motion and under reduced motion; nothing left the machine', () => {
    expect(restFrames['motion'], 'the motion run left no rest frame').toBeTruthy();
    expect(restFrames['reduced motion'], 'the reduced-motion run left no rest frame').toBeTruthy();
    expect(restFrames['motion']).toEqual(restFrames['reduced motion']);
    expect(blocked, 'requests left the machine').toEqual([]);
  });
});
