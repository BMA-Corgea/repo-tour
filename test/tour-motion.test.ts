/**
 * T-70 — the tour moves between stops.
 *
 * A built tour page is opened from one file (file://, every network request refused) in a
 * headless Chromium, and driven the way a reader drives it: Next, Back, the keys. Each move
 * is sampled while it runs (the code pane's own scroll glides, the highlight grows, the
 * diagram's part lights) and then checked at rest against the frame the same stop shows with
 * no motion at all. That end frame is today's page, so "comes to rest on the same frame the
 * page shows today" is asserted, not assumed.
 *
 * Under emulated reduced motion nothing may animate: no motion class, no running animation
 * anywhere in the document, and the same end frame.
 *
 * The seam play mode (T-71) builds on is exercised directly: window.__tour.go(n, {motion}),
 * seek(), moving(), count() and the `tour:rest` event.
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

const LINES = 160; // functions per file, three lines each: 480+ lines, so a range deep in a file must scroll

function fixtureRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't70-'));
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

const stop = (s: Partial<CodeStep> & { title: string }): CodeStep =>
  ({ file: '', startLine: 0, endLine: 0, text: `About ${s.title}.`, ...s }) as CodeStep;

// The route, chosen so every kind of move happens at least once.
const STEPS: CodeStep[] = [
  stop({ title: 'The whole system', architecture: { part: null } }),              // 0: diagram, no part
  stop({ title: 'The lib part', architecture: { part: 'lib' } }),                   // 1: diagram, a part lights
  stop({ title: 'The core part', architecture: { part: 'core' } }),                 // 2: part to part
  stop({ title: 'Deep in main', file: 'app/main.ts', startLine: 300, endLine: 305 }), // 3: diagram -> code, far down
  stop({ title: 'Back up main', file: 'app/main.ts', startLine: 40, endLine: 44 }),   // 4: same file, glides up
  stop({ title: 'Into util', file: 'lib/util.ts', startLine: 400, endLine: 409 }),    // 5: a new file
  // 6: a stop with no line range at all (as a cached tour from an older build may carry)
  { file: 'core/base.ts', title: 'Base, no range', text: 'No range.' } as unknown as CodeStep,
  stop({ title: 'Base, a range', file: 'core/base.ts', startLine: 200, endLine: 202 }),
];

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

async function openTour(reduced: boolean): Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  });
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

/** What a reader sees at rest. Computed styles, so a leftover motion style cannot hide. */
type Frame = Awaited<ReturnType<typeof frameOf>>;
async function frameOf(page: Page) {
  return page.evaluate(() => {
    const code = document.getElementById('code')!;
    const arch = document.getElementById('archpanel')!;
    const svg = document.querySelector('.archsvg')!;
    const cs = (el: Element) => getComputedStyle(el);
    const hits = Array.from(code.querySelectorAll('tr.hit')).map((tr) => {
      const ln = tr.querySelector('td.ln')!, gut = tr.querySelector('td.gut')!;
      return [tr.id, cs(ln).backgroundColor, cs(ln).backgroundImage, cs(gut).backgroundColor].join('|');
    });
    const nodes = Array.from(svg.querySelectorAll('.node')).map((g) =>
      [g.getAttribute('data-part'), g.getAttribute('class'), cs(g).opacity, cs(g.querySelector('rect')!).stroke,
        cs(g.querySelector('rect')!).strokeWidth].join('|'));
    const edges = Array.from(svg.querySelectorAll('.edge')).map((g) =>
      [g.getAttribute('data-from'), g.getAttribute('data-to'), g.getAttribute('class'), cs(g).opacity, cs(g).color].join('|'));
    return {
      title: document.getElementById('gtitle')!.textContent,
      archOn: arch.classList.contains('on'),
      codeShown: document.getElementById('codepanel')!.style.display !== 'none',
      file: (window as any).__repo.current(),
      scrollTop: code.scrollTop,
      pageY: window.scrollY,
      hits, nodes, edges,
      svgClass: svg.getAttribute('class'),
      codeClass: code.getAttribute('class'),
      bar: (document.getElementById('gbar') as HTMLElement).style.width,
      barComputed: cs(document.getElementById('gbar')!).width,
    };
  });
}

/** Next through every stop, then Back through every stop. */
const ROUTE: Array<{ to: number; ctl: string }> = [];
for (let n = 1; n < STEPS.length; n++) ROUTE.push({ to: n, ctl: 'gnext' });
for (let n = STEPS.length - 2; n >= 0; n--) ROUTE.push({ to: n, ctl: 'gback' });

/**
 * The frame each move of ROUTE rests on with no motion at all: today's page. Taken along the
 * same route, not stop by stop, because a stop with no line range keeps whatever the pane
 * showed before it (today's behaviour), so its frame depends on the way in.
 */
async function stillFrames(reduced: boolean): Promise<Frame[]> {
  const { ctx, page } = await openTour(reduced);
  const out: Frame[] = [];
  await page.evaluate(() => (window as any).__tour.go(0, { motion: false }));
  for (const { to } of ROUTE) {
    await page.evaluate((k) => (window as any).__tour.go(k, { motion: false }), to);
    await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
    out.push(await frameOf(page));
  }
  await ctx.close();
  return out;
}

/** Press a control the way a script does (no pointer, so no hover transition on the button). */
async function press(page: Page, id: string): Promise<void> {
  await page.evaluate((i) => (document.getElementById(i) as HTMLButtonElement).click(), id);
}

describe('T-70: the tour moves between stops', () => {
  it('the page hands play mode its seam: go, seek, moving, count and tour:rest', async () => {
    const { ctx, page, errors } = await openTour(false);
    const seam = await page.evaluate(() => {
      const t = (window as any).__tour;
      return { go: typeof t.go, seek: typeof t.seek, moving: typeof t.moving, count: typeof t.count === 'function' ? t.count() : null };
    });
    expect(seam, 'window.__tour must expose go(), seek(), moving() and count() for play mode (T-71)').toEqual({
      go: 'function', seek: 'function', moving: 'function', count: STEPS.length,
    });
    // go() resolves at rest, and the event says the same thing
    const rest = await page.evaluate(async () => {
      const seen: unknown[] = [];
      document.addEventListener('tour:rest', (e) => seen.push((e as CustomEvent).detail));
      const t = (window as any).__tour;
      const done = await t.go(3);
      return { done, seen, moving: t.moving(), index: t.index() };
    });
    expect(rest.done).toEqual({ index: 3, seeked: false, superseded: false });
    expect(rest.seen).toEqual([{ index: 3, seeked: false, superseded: false }]);
    expect(rest.moving).toBe(false);
    expect(rest.index).toBe(3);
    // seek() finishes a running move at once and resolves its promise as seeked
    const sought = await page.evaluate(async () => {
      const t = (window as any).__tour;
      const p = t.go(5);
      const wasMoving = t.moving();
      t.seek();
      const nowMoving = t.moving();
      return { wasMoving, nowMoving, done: await p };
    });
    expect(sought.wasMoving, 'a move to a new file deep down must be running right after go()').toBe(true);
    expect(sought.nowMoving).toBe(false);
    expect(sought.done).toEqual({ index: 5, seeked: true, superseded: false });
    // a stop that does not exist is refused, not silently ignored
    const bad = await page.evaluate(() => (window as any).__tour.go(99).then(() => 'resolved', (e: Error) => e.message));
    expect(bad).toMatch(/no stop 99/);
    expect(errors).toEqual([]);
    await ctx.close();
  }, 60_000);

  it('Next and Back glide the code pane, sweep the highlight and light the part, then rest on today\'s frame', async () => {
    const still = await stillFrames(false);
    const { ctx, page, errors } = await openTour(false);
    await press(page, 'startbig');
    await page.evaluate(() => (window as any).__tour.seek());

    // Next through every stop, then Back through every stop. Odd moves are left to finish on
    // their own; even moves are seeked to their end. Both must rest on the same still frame.
    const route = ROUTE;

    const seen = { glide: 0, sweep: 0, light: 0 };
    for (let k = 0; k < route.length; k++) {
      const { to, ctl } = route[k]!;
      const seek = k % 2 === 1;
      // Sample the move frame by frame inside the page: press, then watch until rest.
      const samples = await page.evaluate(async ({ ctl, seek }) => {
        const code = document.getElementById('code')!;
        const t = (window as any).__tour;
        const rest = new Promise((res) => document.addEventListener('tour:rest', (e) => res((e as CustomEvent).detail), { once: true }));
        (document.getElementById(ctl) as HTMLButtonElement).click();
        const frames: Array<{ top: number; pageY: number; size: string[]; nodeOp: string[]; anims: number }> = [];
        const grab = () => frames.push({
          top: code.scrollTop,
          pageY: window.scrollY,
          size: Array.from(code.querySelectorAll('tr.hit td.ln')).slice(0, 3).map((td) => getComputedStyle(td).backgroundSize),
          nodeOp: Array.from(document.querySelectorAll('.archsvg .node')).map((g) => getComputedStyle(g).opacity),
          anims: document.getAnimations().length,
        });
        grab();
        if (seek) {
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          grab();
          t.seek();
        } else {
          while (t.moving()) { await new Promise((r) => requestAnimationFrame(r)); grab(); }
        }
        return { frames, rest: await rest, moving: t.moving() };
      }, { ctl, seek });

      // a move with nothing to animate (the same lines again) is at rest at once, so seek() may find nothing running
      expect((samples.rest as { index: number }).index, `move ${k} rests at stop ${to}`).toBe(to);
      expect(samples.moving).toBe(false);
      for (const f of samples.frames) expect(f.pageY, `the page itself never scrolls (move ${k})`).toBe(0);

      const end = still[k]!;
      const tops = samples.frames.map((f) => f.top);
      if (tops.some((y) => y !== end.scrollTop && y > 0 && Math.abs(y - end.scrollTop) > 1)) seen.glide++;
      if (samples.frames.some((f) => f.size.some((s) => /^(?!100%)\d+(\.\d+)?% 100%$/.test(s)))) seen.sweep++;
      if (samples.frames.some((f, i) => i > 0 && f.nodeOp.some((o, j) => o !== end.nodes[j]!.split('|')[2]))) seen.light++;

      const at = await frameOf(page);
      expect(at, `rest frame of move ${k} (${ctl} to stop ${to}) must be the still frame`).toEqual(end);
      const left = await page.evaluate(() => document.getAnimations().length);
      expect(left, `no animation may outlive the move (move ${k})`).toBe(0);
    }
    expect(seen.glide, 'some moves must glide the code pane between its start and end').toBeGreaterThanOrEqual(3);
    expect(seen.sweep, 'some moves must sweep the highlight in (a growing background)').toBeGreaterThanOrEqual(3);
    expect(seen.light, 'some moves must light a part of the diagram over time').toBeGreaterThanOrEqual(2);
    expect(errors).toEqual([]);
    expect(blocked, 'the page fetched nothing off the network').toEqual([]);
    await ctx.close();
  }, 120_000);

  it('a glide runs through the pane\'s own scroll, in order, from where it was to the stop', async () => {
    const { ctx, page } = await openTour(false);
    await page.evaluate(() => (window as any).__tour.go(3, { motion: false }));
    const r = await page.evaluate(async () => {
      const code = document.getElementById('code')!;
      const t = (window as any).__tour;
      const from = code.scrollTop;
      const p = t.go(4);
      const tops: number[] = [];
      const cls: string[] = [];
      while (t.moving()) { tops.push(code.scrollTop); cls.push(code.className); await new Promise((r) => requestAnimationFrame(r)); }
      await p;
      return { from, tops, to: code.scrollTop, cls };
    });
    expect(r.from).toBeGreaterThan(r.to);
    const between = r.tops.filter((y) => y < r.from - 1 && y > r.to + 1);
    expect(between.length, `the scroll passes through the lines between (saw ${r.tops.join(',')})`).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < r.tops.length; i++) expect(r.tops[i]!).toBeLessThanOrEqual(r.tops[i - 1]!);
    await ctx.close();
  }, 60_000);

  it('the reader scrolling mid-glide wins: the glide lets go and the highlight still lands', async () => {
    const { ctx, page } = await openTour(false);
    await page.evaluate(() => (window as any).__tour.go(3, { motion: false }));
    const r = await page.evaluate(async () => {
      const code = document.getElementById('code')!;
      const t = (window as any).__tour;
      const p = t.go(4);
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      code.scrollTop = 7; // the reader's own scroll
      const detail = await p;
      return { detail, top: code.scrollTop, hits: code.querySelectorAll('tr.hit').length };
    });
    expect(r.top, 'the page must not drag the pane back from where the reader put it').toBe(7);
    expect(r.hits).toBe(5);
    await ctx.close();
  }, 60_000);

  it('the reader scrolling after the glide, while the highlight still sweeps, also wins, at rest and on a seek', async () => {
    const { ctx, page } = await openTour(false);
    const r = await page.evaluate(async () => {
      const code = document.getElementById('code')!;
      const t = (window as any).__tour;
      const out: Array<{ how: string; afterGlide: boolean; top: number }> = [];
      for (const how of ['rest', 'seek']) {
        await t.go(4, { motion: false });
        const want = code.scrollTop; // where the glide ends
        await t.go(3, { motion: false });
        const q = t.go(4);
        // wait out the glide: the pane is at the stop's lines, the sweep is still running
        let afterGlide = false;
        for (let f = 0; f < 120 && t.moving(); f++) {
          await new Promise((res) => requestAnimationFrame(res));
          if (code.scrollTop === want) break;
        }
        // a few frames more, so the glide's own last frame is behind us
        for (let f = 0; f < 4; f++) await new Promise((res) => requestAnimationFrame(res));
        afterGlide = code.scrollTop === want && t.moving();
        code.scrollTop = 11; // the reader's own scroll, during the sweep
        if (how === 'seek') t.seek();
        await q;
        out.push({ how, afterGlide, top: code.scrollTop });
      }
      return out;
    });
    for (const o of r) {
      expect(o.afterGlide, `(${o.how}) the move must still be running after the glide`).toBe(true);
      expect(o.top, `(${o.how}) the end of the move must not drag the pane back from where the reader put it`).toBe(11);
    }
    await ctx.close();
  }, 60_000);

  it('a move cut short by the next move, or by leaving the tour, says so; an explicit seek does not', async () => {
    const { ctx, page } = await openTour(false);
    const r = await page.evaluate(async () => {
      const t = (window as any).__tour;
      const events: unknown[] = [];
      document.addEventListener('tour:rest', (e) => events.push((e as CustomEvent).detail));
      await t.go(3, { motion: false });
      events.length = 0;
      const a = t.go(4);
      const b = t.go(5);           // cuts a short
      t.seek();                    // an explicit seek of b
      const ra = await a, rb = await b;
      await t.go(3, { motion: false });
      const c = t.go(4);
      (document.getElementById('gend') as HTMLButtonElement | null)?.click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const rc = await c;
      return { ra, rb, rc, events: events.slice(0, 2), index: t.index() };
    });
    expect(r.ra, 'a move cut short by the next one').toEqual({ index: 4, seeked: true, superseded: true });
    expect(r.rb, 'a move ended by seek()').toEqual({ index: 5, seeked: true, superseded: false });
    expect(r.events, 'tour:rest carries the same detail').toEqual([r.ra, r.rb]);
    expect(r.rc, 'a move cut short by leaving the tour').toEqual({ index: 4, seeked: true, superseded: true });
    expect(r.index).toBe(-1);
    await ctx.close();
  }, 60_000);

  it('a citation re-marking the pane mid-sweep ends the move: no stale highlight paint on lines it left', async () => {
    const { ctx, page, errors } = await openTour(false);
    const r = await page.evaluate(async () => {
      const t = (window as any).__tour, code = document.getElementById('code')!;
      await t.go(3, { motion: false });
      const p = t.go(4);
      for (let f = 0; f < 36 && t.moving(); f++) await new Promise((res) => requestAnimationFrame(res));
      const wasMoving = t.moving();
      (window as any).__repo.mark(100, 101); // what a citation in the Ask panel does
      await new Promise((res) => requestAnimationFrame(res));
      const stale = Array.from(code.querySelectorAll('tr:not(.hit) td.ln'))
        .filter((td) => getComputedStyle(td).backgroundImage !== 'none').length;
      return { wasMoving, detail: await p, stale, anims: document.getAnimations().length };
    });
    expect(r.wasMoving, 'the sweep is still running when the citation lands').toBe(true);
    expect(r.stale, 'no line the citation left keeps the sweep paint').toBe(0);
    expect(r.detail).toEqual({ index: 4, seeked: true, superseded: true });
    expect(r.anims).toBe(0);
    expect(errors).toEqual([]);
    await ctx.close();
  }, 60_000);

  it('nothing moves in a pane that is off screen (a narrow layout, scrolled down to the guide)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 800, height: 600 }, reducedMotion: 'no-preference' });
    await ctx.setOffline(true);
    const page = await ctx.newPage();
    await page.goto(pathToFileURL(pageFile).href);
    const r = await page.evaluate(async () => {
      const t = (window as any).__tour;
      const code = document.getElementById('code')!;
      await t.go(3, { motion: false });
      // a long explanation pushes the controls well below the code pane; the reader scrolls down to them
      const tall = document.createElement('div');
      tall.style.height = '2400px';
      document.getElementById('gtext')!.after(tall);
      document.getElementById('gnext')!.scrollIntoView({ block: 'end' });
      const rect = code.getBoundingClientRect();
      const p = t.go(5);
      const running = document.getAnimations()
        .filter((a) => { const el = (a.effect as KeyframeEffect).target as Element | null; return !!el && code.contains(el); }).length;
      const top = code.scrollTop;
      await p;
      return { codeBottom: rect.bottom, running, gliding: top !== code.scrollTop };
    });
    expect(r.codeBottom, 'the code pane is above the viewport').toBeLessThan(0);
    expect(r.running, 'no sweep runs in a pane that is off screen').toBe(0);
    expect(r.gliding, 'no glide runs in a pane that is off screen').toBe(false);
    await ctx.close();
  }, 60_000);

  it('under reduced motion every step jumps: no motion class, no animation, the same end frame', async () => {
    const still = await stillFrames(true);
    const { ctx, page, errors } = await openTour(true);
    await press(page, 'startbig');
    const route = ROUTE;
    for (const [k, { to, ctl }] of route.entries()) {
      const r = await page.evaluate((c) => {
        (document.getElementById(c) as HTMLButtonElement).click();
        getComputedStyle(document.body).color; // flush style, so any transition would exist now
        const t = (window as any).__tour;
        const motionClass = document.querySelectorAll('[class*="tm-"]').length;
        return { moving: t.moving(), motionClass, anims: document.getAnimations().map((a) => (a as CSSTransition).transitionProperty ?? a.id ?? 'animation') };
      }, ctl);
      expect(r.moving, `reduced motion: move ${k} must already be at rest`).toBe(false);
      expect(r.motionClass, `reduced motion: move ${k} left a motion class`).toBe(0);
      expect(r.anims, `reduced motion: move ${k} ran an animation`).toEqual([]);
      expect(await frameOf(page), `reduced motion: move ${k} to stop ${to}`).toEqual(still[k]);
    }
    // the same with motion explicitly off, under no reduced-motion preference: play mode's jump
    const { ctx: c2, page: p2 } = await openTour(false);
    await p2.evaluate(() => (window as any).__tour.go(0, { motion: false }));
    for (let n = 1; n < STEPS.length; n++) {
      const anims = await p2.evaluate((k) => {
        (window as any).__tour.go(k, { motion: false });
        getComputedStyle(document.body).color;
        return document.getAnimations().length;
      }, n);
      expect(anims, `go(${n}, {motion:false}) must not animate`).toBe(0);
    }
    await c2.close();
    expect(errors).toEqual([]);
    await ctx.close();
  }, 120_000);

  it('a stop with no line range, and a stop with no diagram part, still move without an error', async () => {
    const { ctx, page, errors } = await openTour(false);
    const r = await page.evaluate(async () => {
      const t = (window as any).__tour;
      const a = await t.go(0);  // the whole system: no part
      const b = await t.go(6);  // no range
      const c = await t.go(7);
      const d = await t.go(6);  // back onto the stop with no range
      return [a, b, c, d];
    });
    expect(r).toEqual([
      { index: 0, seeked: false, superseded: false }, { index: 6, seeked: false, superseded: false }, { index: 7, seeked: false, superseded: false }, { index: 6, seeked: false, superseded: false },
    ]);
    expect(errors).toEqual([]);
    await ctx.close();
  }, 60_000);
});

// ------------------------------------------------------------------ T-80: a move set to a time

/**
 * T-80 — a recorded clip glides between stops. A clip is recorded frame by frame by seeking the page to each
 * time, so a move has to be settable to a time: `go(n, { motion: 'held' })` builds the move with no clock, and
 * `__tourMotion.at(ms)` sets it to ms from its start. Its own page, with moves short and long, up and down.
 */
const T80_STEPS: CodeStep[] = [
  stop({ title: 'Deep in main', file: 'app/main.ts', startLine: 300, endLine: 305 }),  // 0
  stop({ title: 'A little up', file: 'app/main.ts', startLine: 282, endLine: 285 }),   // 1: short, up
  stop({ title: 'Far up main', file: 'app/main.ts', startLine: 40, endLine: 44 }),     // 2: long, up
  stop({ title: 'A little down', file: 'app/main.ts', startLine: 58, endLine: 61 }),   // 3: short, down
  stop({ title: 'Far down main', file: 'app/main.ts', startLine: 420, endLine: 426 }), // 4: long, down
  stop({ title: 'Into util', file: 'lib/util.ts', startLine: 400, endLine: 409 }),     // 5: a new file
  stop({ title: 'The lib part', architecture: { part: 'lib' } }),                      // 6: diagram
  stop({ title: 'The core part', architecture: { part: 'core' } }),                    // 7: a part lights
];
const MOVES: Array<{ from: number; to: number; what: string }> = [
  { from: 0, to: 1, what: 'short, up' }, { from: 1, to: 2, what: 'long, up' },
  { from: 2, to: 3, what: 'short, down' }, { from: 3, to: 4, what: 'long, down' }, { from: 4, to: 5, what: 'a new file' },
];
/** The move's curve, written here from the ticket (ease-in-out cubic over 450 ms), not read from the page. */
const GLIDE = 450;
const curve = (from: number, to: number, ms: number): number => {
  const t = Math.min(1, Math.max(0, ms / GLIDE));
  const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  return from + (to - from) * e;
};

describe('T-80: a move can be set to a time', () => {
  let page80 = '';
  beforeAll(async () => {
    const r = await digest(dir, { write: false });
    page80 = path.join(dir, 'tour80.html');
    fs.writeFileSync(page80, renderRepoView(r, {
      steps: T80_STEPS, itinerary: ['app/main.ts', 'lib/util.ts', 'core/base.ts'], architecture: ARCH,
    }));
  }, 120_000);

  async function open80(reduced: boolean) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
    await ctx.setOffline(true);
    await ctx.route('**/*', (route) => (route.request().url().startsWith('file:') ? route.continue() : (blocked.push(route.request().url()), route.abort())));
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(pathToFileURL(page80).href);
    return { ctx, page, errors };
  }

  /** The resting scroll of stop n with no motion, from a still page. */
  async function restTop(page: Page, n: number): Promise<number> {
    return page.evaluate(async (k) => {
      await (window as any).__tour.go(k, { motion: false });
      return document.getElementById('code')!.scrollTop;
    }, n);
  }

  it('a held move set to 0, 25, 50, 75 and 100% of it is on its curve, its highlight at that time; 100% is the rest', async () => {
    for (const reduced of [false, true]) {
      const { ctx, page, errors } = await open80(reduced);
      for (const mv of MOVES) {
        const toTop = await restTop(page, mv.to);
        for (const pct of [0, 25, 50, 75, 100]) {
          const r = await page.evaluate(async ({ a, b, pct }) => {
            const t = (window as any).__tour, m = (window as any).__tourMotion;
            await t.go(a, { motion: false });
            const before = document.getElementById('code')!.scrollTop;
            t.go(b, { motion: 'held' });
            const c = m.current && m.current();
            if (!c) return { none: true } as any;
            const ms = (c.length * pct) / 100;
            m.at(ms);
            const anims = document.getAnimations();
            const sizes = Array.from(document.querySelectorAll('#code tr.hit td.ln')).map((td) => getComputedStyle(td).backgroundSize);
            const after = m.current();
            // two frames later nothing has moved on its own: no clock runs a held move
            const top = document.getElementById('code')!.scrollTop;
            await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
            return {
              none: false, before, ms, length: c.length, glide: c.glide, held: c.held, index: c.index, top,
              later: document.getElementById('code')!.scrollTop,
              times: anims.map((x) => [x.playState, x.currentTime]), sizes, after, moving: t.moving(),
            };
          }, { a: mv.from, b: mv.to, pct });
          const tag = `${mv.what} (${mv.from} to ${mv.to}) at ${pct}%${reduced ? ', reduced motion' : ''}`;
          expect(r.none, `go(n, {motion:'held'}) makes a move to set (${tag})`).toBe(false);
          expect(r.held, tag).toBe(true);
          expect(r.index, tag).toBe(mv.to);
          expect(r.glide, `${tag}: the move glides`).not.toBeNull();
          expect(r.glide.to, `${tag}: the glide ends on the stop's resting scroll`).toBe(toTop);
          expect(r.later, `${tag}: a held move does not run by itself`).toBe(r.top);
          if (pct === 100) {
            expect(r.after, `${tag}: at its end the move rests`).toBeNull();
            expect(r.moving, tag).toBe(false);
            expect(r.top, tag).toBe(toTop);
            expect(r.times, `${tag}: no animation outlives the move`).toEqual([]);
            continue;
          }
          expect(Math.abs(r.top - curve(r.glide.from, r.glide.to, r.ms)), `${tag}: scroll ${r.top} on the curve`).toBeLessThanOrEqual(2);
          expect(r.moving, tag).toBe(true);
          for (const [state, ct] of r.times) {
            expect(state, `${tag}: every animation of a held move is paused`).toBe('paused');
            expect(Math.abs((ct as number) - r.ms), `${tag}: every animation is at the move's time`).toBeLessThan(0.01);
          }
          // the sweep starts after the glide: while the glide runs, no line of the range is painted yet
          if (r.ms < GLIDE) for (const s of r.sizes) expect(s, `${tag}: no sweep during the glide`).toBe('0% 100%');
          if (pct === 75 && r.ms > GLIDE + 80) {
            expect(r.sizes.some((s: string) => s !== '0% 100%'), `${tag}: the sweep has begun after the glide`).toBe(true);
          }
        }
      }
      expect(errors).toEqual([]);
      await ctx.close();
    }
  }, 120_000);

  it('the same time gives the same frame, whatever the page showed before; a move to a diagram part lights at that time', async () => {
    const { ctx, page } = await open80(false);
    const shot = (a: number, b: number, ms: number, detour: number) => page.evaluate(async ({ a, b, ms, detour }) => {
      const t = (window as any).__tour, m = (window as any).__tourMotion;
      await t.go(detour, { motion: false });
      await t.go(a, { motion: false });
      t.go(b, { motion: 'held' });
      m.at(ms);
      return {
        top: document.getElementById('code')!.scrollTop,
        sizes: Array.from(document.querySelectorAll('#code tr.hit td.ln')).map((td) => getComputedStyle(td).backgroundSize),
        ops: Array.from(document.querySelectorAll('.archsvg .node')).map((g) => getComputedStyle(g).opacity),
      };
    }, { a, b, ms, detour });
    for (const ms of [120, 300, 600]) {
      expect(await shot(3, 4, ms, 7), `3 to 4 at ${ms} ms after a diagram stop`).toEqual(await shot(3, 4, ms, 5));
    }
    const mid = await shot(6, 7, 190, 0);
    const end = await shot(6, 7, 5000, 0);
    expect(mid.ops, 'midway, the diagram is between how it looked and how it rests').not.toEqual(end.ops);
    await ctx.close();
  }, 60_000);

  it('a live glide lies on the same curve, within one frame’s travel', async () => {
    const { ctx, page } = await open80(false);
    for (const mv of [MOVES[1]!, MOVES[3]!, MOVES[4]!]) {
      const r = await page.evaluate(async ({ a, b }) => {
        const t = (window as any).__tour, m = (window as any).__tourMotion, code = document.getElementById('code')!;
        await t.go(a, { motion: false });
        const p = t.go(b);
        const seen: Array<[number, number]> = [];
        let g: any = null;
        while (t.moving()) {
          const now: number = await new Promise((res) => requestAnimationFrame(res));
          const c = m.current && m.current();
          if (c && c.glide) g = c.glide;
          seen.push([now, code.scrollTop]);
        }
        await p;
        return { g, seen, end: code.scrollTop };
      }, { a: mv.from, b: mv.to });
      expect(r.g, `${mv.what}: current() reports the live glide`).not.toBeNull();
      expect(r.g.t0, `${mv.what}: and when it started`).toBeGreaterThan(0);
      const frame = 1000 / 60;
      let onCurve = 0;
      for (const [now, top] of r.seen) {
        const ms = now - r.g.t0;
        if (ms < 0 || ms > GLIDE) continue;
        const travel = Math.abs(curve(r.g.from, r.g.to, ms + frame) - curve(r.g.from, r.g.to, ms));
        expect(Math.abs(top - curve(r.g.from, r.g.to, ms)), `${mv.what}: scroll ${top} at ${ms.toFixed(1)} ms`).toBeLessThanOrEqual(travel + 1);
        onCurve++;
      }
      expect(onCurve, `${mv.what}: frames sampled mid-glide`).toBeGreaterThanOrEqual(5);
    }
    await ctx.close();
  }, 60_000);

  it('a live move given a time stops its clock there', async () => {
    const { ctx, page } = await open80(false);
    const r = await page.evaluate(async () => {
      const t = (window as any).__tour, m = (window as any).__tourMotion, code = document.getElementById('code')!;
      await t.go(1, { motion: false });
      t.go(2);
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      m.at(200);
      const c = m.current();
      const top = code.scrollTop;
      await new Promise((res) => setTimeout(res, 300));
      return { held: c.held, g: c.glide, top, later: code.scrollTop, moving: t.moving(),
        states: document.getAnimations().map((a) => a.playState) };
    });
    expect(r.held).toBe(true);
    expect(Math.abs(r.top - curve(r.g.from, r.g.to, 200))).toBeLessThanOrEqual(2);
    expect(r.later).toBe(r.top);
    expect(r.moving).toBe(true);
    for (const s of r.states) expect(s).toBe('paused');
    await ctx.close();
  }, 60_000);

  it('play seeks into a move: seek(n, t, {motion: true}) is the move from stop n-1 at t, the same in any order', async () => {
    const { ctx, page, errors } = await open80(true);   // a clip records under reduced motion
    const look = (n: number, t: number, motion: boolean) => page.evaluate(async ({ n, t, motion }) => {
      const p = (window as any).__tourPlay, m = (window as any).__tourMotion;
      const s = await p.seek(n, t, motion ? { motion: true } : undefined);
      const c = m.current && m.current();
      return {
        stop: s.stop, t: s.t, caption: s.caption, held: !!(c && c.held), from: c && c.glide ? c.glide.from : null,
        title: document.getElementById('gtitle')!.textContent,
        top: document.getElementById('code')!.scrollTop,
        sizes: Array.from(document.querySelectorAll('#code tr.hit td.ln')).map((td) => getComputedStyle(td).backgroundSize),
        anims: document.getAnimations().map((a) => [a.playState, a.currentTime]),
      };
    }, { n, t, motion });
    const ts = [0, 0.1, 0.2, 0.3, 0.45, 0.6, 2];
    const inOrder = [];
    for (const t of ts) inOrder.push(await look(2, t, true));
    // the same times, backwards, each after a detour elsewhere in the tour
    const shuffled: unknown[] = [];
    for (const t of [...ts].reverse()) {
      await look(5, 0.3, true);
      await look(0, 0.1, false);
      shuffled.unshift(await look(2, t, true));
    }
    expect(shuffled).toEqual(inOrder);
    expect(inOrder[0]!.stop).toBe(2);
    expect(inOrder[0]!.title).toBe('Far up main');
    expect(inOrder[0]!.held, 'at 0 s the move into stop 2 is held at its start').toBe(true);
    // T-70 starts a long glide at most two pane-heights from the stop, so 0 s is the glide's start, which
    // is the same for every way in
    expect(inOrder[0]!.top, 'at 0 s the pane is where the glide starts').toBe(inOrder[0]!.from);
    const tops = inOrder.map((f) => f.top);
    for (let k = 1; k < tops.length; k++) expect(tops[k]!, `the pane only moves toward the stop (${tops.join(',')})`).toBeLessThanOrEqual(tops[k - 1]!);
    expect(new Set(tops.slice(1, 4)).size, 'it is still on its way at 0.1, 0.2 and 0.3 s').toBe(3);
    expect(inOrder[6]!.held, 'at 2 s the move has rested').toBe(false);
    expect(inOrder[6]!.anims).toEqual([]);
    expect(inOrder[6]!.t).toBe(2);
    // stop 0 has no stop before it: it jumps
    const zero = await look(0, 0.2, true);
    expect(zero.held).toBe(false);
    expect(zero.anims).toEqual([]);
    // the plain seek is still a jump (T-71's contract)
    const plain = await look(4, 0.1, false);
    expect(plain.held).toBe(false);
    expect(plain.anims).toEqual([]);
    expect(errors).toEqual([]);
    await ctx.close();
  }, 120_000);

  it('Play after a held seek runs on: the held move rests and the stop plays out', async () => {
    const { ctx, page } = await open80(false);
    const r = await page.evaluate(async () => {
      const p = (window as any).__tourPlay, t = (window as any).__tour;
      await p.seek(2, 0.1, { motion: true });
      p.rate = 4;
      p.play();
      const until = performance.now() + 15_000;
      while (p.state().stop === 2 && performance.now() < until) await new Promise((res) => setTimeout(res, 50));
      const s = p.state();
      p.pause();
      return { stop: s.stop, moving: t.moving() };
    });
    expect(r.stop, 'play moved on from stop 2').toBe(3);
    await ctx.close();
  }, 30_000);

  // auto-review finding 1: a move ended by something that sends no tour:stop (a citation, the reader) must not
  // leave its frame behind for the next held seek
  it('a held seek after something else ended the move shows the frame a fresh seek shows', async () => {
    const { ctx, page } = await open80(true);
    const r = await page.evaluate(async () => {
      const p = (window as any).__tourPlay, repo = (window as any).__repo, code = document.getElementById('code')!;
      const look = () => ({ top: code.scrollTop, hits: Array.from(code.querySelectorAll('tr.hit')).map((tr) => tr.id).join(',') });
      await p.seek(0, 0.1);
      await p.seek(2, 2.0, { motion: true });
      const fresh = look();
      // a citation re-marks the pane while the move is held
      await p.seek(0, 0.1);
      await p.seek(2, 0.2, { motion: true });
      repo.mark(5, 9);
      await new Promise((res) => setTimeout(res, 50));   // the MutationObserver has run
      await p.seek(2, 2.0, { motion: true });
      const afterMark = look();
      // the reader scrolls after the move has rested
      await p.seek(2, 2.0, { motion: true });
      code.scrollTop = 0;
      await p.seek(2, 2.1, { motion: true });
      const afterScroll = look();
      return { fresh, afterMark, afterScroll };
    });
    expect(r.afterMark, 'after a citation re-marked the held move').toEqual(r.fresh);
    expect(r.afterScroll, 'after the reader scrolled the rested move').toEqual(r.fresh);
    await ctx.close();
  }, 30_000);

  // auto-review finding 2
  it('Play does not stall when a held move is made by name while it plays', async () => {
    const { ctx, page } = await open80(false);
    const r = await page.evaluate(async () => {
      const p = (window as any).__tourPlay, t = (window as any).__tour;
      await t.go(1, { motion: false });
      p.rate = 4;
      p.play();
      t.go(2, { motion: 'held' });
      const until = performance.now() + 15_000;
      while (p.state().stop === 2 && performance.now() < until) await new Promise((res) => setTimeout(res, 50));
      const s = p.state();
      p.pause();
      return { stop: s.stop };
    });
    expect(r.stop, 'play moved on from stop 2').toBe(3);
    await ctx.close();
  }, 30_000);

  // auto-review finding 4: a live move's ms runs to its end, not only to the glide's end
  it('current().ms of a live move is the move’s own time, past the glide and with no glide', async () => {
    const { ctx, page } = await open80(false);
    const r = await page.evaluate(async ({ moves }) => {
      const t = (window as any).__tour, m = (window as any).__tourMotion;
      const out: Array<{ ms: number; sweep: number }> = [];
      for (const [a, b, past] of moves) {
        await t.go(a, { motion: false });
        const p = t.go(b);
        const sweep = () => {
          const td = document.querySelector('#code tr.hit td.ln');
          const an = td ? td.getAnimations()[0] : null;
          return an && an.currentTime != null ? Number(an.currentTime) : -1;
        };
        while (t.moving() && sweep() < past) await new Promise((res) => requestAnimationFrame(res));
        const c = m.current();
        out.push({ ms: c ? c.ms : -1, sweep: sweep() });
        await p;
      }
      return out;
    }, { moves: [[1, 2, 500], [4, 5, 60]] });
    for (const o of r) {
      expect(o.sweep, 'sampled mid-sweep').toBeGreaterThan(0);
      expect(Math.abs(o.ms - o.sweep), `ms ${o.ms} against the sweep's ${o.sweep}`).toBeLessThanOrEqual(1);
    }
    await ctx.close();
  }, 30_000);

  it('a live tour under reduced motion still jumps: Next makes no move to hold', async () => {
    const { ctx, page } = await open80(true);
    const r = await page.evaluate(async () => {
      const t = (window as any).__tour, m = (window as any).__tourMotion;
      await t.go(1, { motion: false });
      (document.getElementById('gnext') as HTMLButtonElement).click();
      return { current: m.current ? m.current() : 'no current()', anims: document.getAnimations().length, moving: t.moving(), index: t.index() };
    });
    expect(r).toEqual({ current: null, anims: 0, moving: false, index: 2 });
    await ctx.close();
  }, 30_000);
});
