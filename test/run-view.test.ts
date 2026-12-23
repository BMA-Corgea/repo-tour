/**
 * T-115: the page `repo-tour run` writes, opened from one file with the network refused and used as a reader uses it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { runTour } from '../src/runcmd.js';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'run');
let dir = '';
let file = '';
let browser: Browser;
const blocked: string[] = [];

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 't115v-'));
  fs.cpSync(FIXTURE, path.join(dir, 'till'), { recursive: true });
  file = path.join(dir, 'page.html');
  const r = await runTour({
    repo: path.join(dir, 'till'), cwd: path.join(dir, 'till'), ask: 'What does <b>checkout()</b> do?', view: file, values: true, stdio: 'pipe', command: ['python3', 'app.py'],
  });
  expect(r.page).toBe(file);
  browser = await chromium.launch({ headless: true });
}, 120_000);
afterAll(async () => {
  await browser?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

async function open(width: number, height: number, reduced = false): Promise<{ page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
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
  await page.goto(pathToFileURL(file).href);
  return { page, errors };
}
const title = (p: Page): Promise<string | null> => p.locator('#gtitle').textContent();
/** Go to the stop with this title, at rest. */
const goTo = (p: Page, name: string): Promise<void> => p.evaluate(async (want) => {
  const t = (window as unknown as { __tour: { count(): number; step(): { title: string }; go(n: number, o: object): Promise<unknown> } }).__tour;
  for (let n = 0; n < t.count(); n++) { await t.go(n, { motion: false }); if (t.step().title === want) return; }
  throw new Error(`no stop ${want}`);
}, name);

describe('the page of a run', () => {
  it('says how many calls into other packages its list leaves out', async () => {
    const lib = path.join(dir, 'lib');
    fs.mkdirSync(lib);
    fs.writeFileSync(path.join(lib, 'nine.py'), [...'abcdefghi'].map((n) => `def ${n}():\n    return 1\n`).join('\n'));
    const repo = path.join(dir, 'till', 'edge');
    const view = path.join(dir, 'nine.html');
    await runTour({ repo, cwd: repo, ask: null, view, values: false, stdio: 'pipe', command: ['python3', 'calls_out.py'], env: { ...process.env, PYTHONPATH: lib } });
    const { page, errors } = await open(1440, 900);
    await page.goto(pathToFileURL(view).href);
    await goTo(page, 'main');
    const list = await page.locator('dd', { hasText: 'nine.a' }).innerText();
    expect(list.match(/nine\.\w/g)).toHaveLength(6);
    expect(list).toMatch(/\band 3 more$/);
    expect(errors).toEqual([]);
    await page.context().close();
  }, 30_000);

  it('moves with Next, Back, the arrow keys, the list and the tags', async () => {
    const { page, errors } = await open(1440, 900);
    expect(await title(page)).toBe('checkout');
    expect(await page.locator('#gback').isDisabled()).toBe(true);
    await page.click('#gnext');
    expect(await title(page)).toBe('total');
    await page.keyboard.press('ArrowRight');
    expect(await title(page)).toBe('tax');
    await page.keyboard.press('ArrowLeft');
    await page.click('#gback');
    expect(await title(page)).toBe('checkout');
    await page.click('button.tag:has-text("countdown")');
    expect(await title(page)).toBe('countdown');
    await page.click('#path button:has-text("on_a_thread")');
    expect(await title(page)).toBe('on_a_thread');
    expect(await page.locator('#gnext').isDisabled()).toBe(true);
    expect(await page.locator('#path [aria-current]').textContent()).toBe('on_a_thread');
    expect(errors).toEqual([]);
    await page.context().close();
  }, 60_000);

  it('shows the lines that ran brighter than the lines that did not', async () => {
    const { page } = await open(1440, 900, true);
    await goTo(page, 'total');
    const look = await page.evaluate(() => [...document.querySelectorAll('#code tr.fn')].map((tr) => ({
      text: tr.querySelector('td.ln')!.firstChild!.parentElement!.textContent!.trim(), hit: tr.classList.contains('hit'), opacity: Number(getComputedStyle(tr.querySelector('td.ln')!).opacity),
    })));
    expect(look.filter((l) => l.hit).map((l) => l.text)).toEqual(['if not prices:', 'amount = sum(p for p in prices)', 'if discount:', 'return amount']);
    for (const l of look) expect(l.opacity, l.text).toBe(l.hit ? 1 : 0.55);
    await page.context().close();
  }, 60_000);

  it('shows recorded text as text', async () => {
    const { page, errors } = await open(1440, 900);
    expect(await page.locator('h1').textContent()).toBe('What does <b>checkout()</b> do?');
    expect(await page.locator('#rows').textContent()).toContain('<img src=x onerror=');
    await goTo(page, 'pay');
    expect(await page.locator('#gtext').textContent()).toContain('Pay at the bank.');
    expect(await page.evaluate(() => (window as unknown as { __owned?: number }).__owned)).toBeUndefined();
    expect(await page.locator('img').count()).toBe(0);
    expect(errors).toEqual([]);
    expect(blocked).toEqual([]);
    await page.context().close();
  }, 60_000);

  it('sets the code names in a model\'s sentence as code, and leaves the marks out of the captions', async () => {
    const view = path.join(dir, 'asked.html');
    const repo = path.join(dir, 'till');
    await runTour({ repo, cwd: repo, ask: 'How?', view, values: true, stdio: 'pipe', command: ['python3', 'app.py'], choose: {
      choice: { provider: 'claude', model: 'stub' },
      run: async (p) => ({ text: JSON.stringify({ stops: [{ call: Number(/^\[(\d+)\] total, in /m.exec(p)![1]), say: 'It adds up the `prices` it is given.' }] }) }) as Awaited<ReturnType<typeof import('../src/llm.js').runLlm>>,
    } });
    const { page, errors } = await open(390, 844);
    await page.goto(pathToFileURL(view).href);
    expect(await page.locator('#gtext').textContent()).toMatch(/^It adds up the prices it is given\. checkout called it from line \d+\./);
    expect(await page.locator('#gtext code').allTextContents()).toEqual(['prices']);
    expect(await page.evaluate(() => JSON.stringify((window as unknown as { __PLAY__: unknown }).__PLAY__))).not.toContain('`');
    expect(errors).toEqual([]);
    await page.context().close();
  }, 60_000);

  it('plays by itself, with captions', async () => {
    const { page, errors } = await open(1440, 900);
    await page.click('#tplaybtn');
    await page.waitForFunction(() => (document.getElementById('tcap')!.textContent ?? '').length > 5, undefined, { timeout: 10_000 });
    await page.waitForFunction(() => document.getElementById('gtitle')!.textContent === 'total', undefined, { timeout: 30_000 });
    expect(errors).toEqual([]);
    await page.context().close();
  }, 60_000);

  it('on a phone the code comes first, nothing runs off the side, and Next is always in reach', async () => {
    const { page } = await open(390, 844);
    const at = await page.evaluate(() => {
      const y = (id: string): number => document.getElementById(id)!.getBoundingClientRect().top;
      return { wide: document.documentElement.scrollWidth, code: y('code'), side: y('side'), list: y('path') };
    });
    expect(at.wide).toBe(390);
    expect(at.code).toBeLessThan(500);
    expect(at.code).toBeLessThan(at.side);
    expect(at.side).toBeLessThan(at.list);
    for (const y of [0, 100_000]) {
      await page.evaluate((v) => window.scrollTo(0, v), y);
      const b = (await page.locator('#gnext').boundingBox())!;
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.y + b.height).toBeLessThanOrEqual(844);
    }
    await page.context().close();
  }, 60_000);
});

/** The two phones the page is held to. */
const PHONES: [number, number][] = [[390, 844], [349, 700]];
const SKINS = ['system', 'dark', 'gunmetal', 'titanium', 'classic', 'jrpg'];
interface Look { name: boolean; first: boolean; last: boolean; span: number; low: string[]; small: string[]; wide: number[]; folds: number; tags: number }

describe('the page of a run, on a phone', () => {
  let tall = '';
  const looks: { at: string; n: number; height: number; look: Look }[] = [];
  const errors: string[] = [];

  /** What a reader has in front of them at a stop, and every size on the page in every skin. */
  const look = (p: Page): Promise<Look> => p.evaluate((skins) => {
    const pane = document.getElementById('code')!.getBoundingClientRect();
    /** The whole height of it is on the screen, with nothing fixed over it. */
    const clear = (e: Element): boolean => {
      const r = e.getBoundingClientRect(), x = Math.max(r.left, pane.left) + 20;
      return r.height > 0 && [r.top + 1.5, r.bottom - 1.5].every((y) => { const t = document.elementFromPoint(x, y); return !!t && e.contains(t); });
    };
    const hits = [...document.querySelectorAll('#code tr.hit')], end = hits.at(-1)!;
    const shown = (e: Element): boolean => e.getClientRects().length > 0;
    const seen = { name: clear(document.getElementById('gtitle')!), first: clear(hits[0]), last: clear(end), span: end.getBoundingClientRect().bottom - hits[0].getBoundingClientRect().top };
    const was = window.scrollY;
    window.scrollTo(500, was);
    const wide = [window.scrollX, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth];
    window.scrollTo(0, was);
    const controls = [...document.querySelectorAll<HTMLElement>('button, select, a[href], input, summary, [role="button"]')].filter(shown);
    const texts = new Set<Element>(), w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const e = w.currentNode.parentElement!;
      if (w.currentNode.textContent!.trim() && !e.closest('script, style, option') && shown(e)) texts.add(e);
    }
    controls.filter((e) => e.matches('select')).forEach((e) => texts.add(e));
    const low = new Set<string>(), small = new Set<string>(), what = (e: Element): string => e.id || e.className || `${e.parentElement!.id || e.parentElement!.className} ${e.tagName}`;
    for (const skin of skins) {
      document.documentElement.setAttribute('data-theme', skin);
      for (const e of controls) { const h = e.getBoundingClientRect().height; if (h < 43.99) low.add(`${skin}: ${what(e)} ${h.toFixed(1)}`); }
      for (const e of texts) { const px = parseFloat(getComputedStyle(e).fontSize); if (px < 13) small.add(`${skin}: ${what(e)} ${px}`); }
    }
    document.documentElement.removeAttribute('data-theme');
    return { ...seen, low: [...low], small: [...small], wide, folds: document.querySelectorAll('tr.fold button').length, tags: document.querySelectorAll('button.tag').length };
  }, SKINS);

  beforeAll(async () => {
    // a program with what is hard on a small screen: long functions, long names, and notes that fold
    const repo = path.join(dir, 'a_repository_whose_name_is_one_long_word_without_any_break');
    fs.mkdirSync(repo);
    const adds = (n: number): string[] => Array.from({ length: n }, (_, k) => `    total = total + rows[${k % 3}] * ${k}`);
    fs.writeFileSync(path.join(repo, 'ledger_of_everything_that_was_ever_sold_here.py'), [
      'def opening(rows):', '    """Open the ledger.', ...Array.from({ length: 12 }, (_, k) => `    Note ${k}.`), '    """', '    total = small(rows)', '    total += fits(rows)', '    total += taller(rows)',
      '    return total + one_function_name_that_goes_on_and_on_past_the_side_of_any_phone(rows)', '',
      'def small(rows):', '    return len(rows)', '',
      'def fits(rows):', '    total = 0', ...adds(24), '    return total', '',
      'def taller(rows):', '    total = 0', ...adds(60), '    return total', '',
      'def one_function_name_that_goes_on_and_on_past_the_side_of_any_phone(rows):', '    return rows[0]', '',
    ].join('\n'));
    fs.writeFileSync(path.join(repo, 'app.py'), 'from ledger_of_everything_that_was_ever_sold_here import opening\nopening([1, 2, 3])\n');
    tall = path.join(dir, 'tall.html');
    await runTour({ repo, cwd: repo, ask: 'What runs?', view: tall, values: true, stdio: 'pipe', command: ['python3', 'app.py'] });
    // every stop of both pages on both phones, each reached with Next, from wherever the reader had scrolled to
    await Promise.all(PHONES.flatMap(([w, h]) => [file, tall].map(async (view) => {
      const { page, errors: e } = await open(w, h, true);
      await page.goto(pathToFileURL(view).href);
      for (let n = 0; ; n++) {
        looks.push({ at: `${w} x ${h}, ${path.basename(view)}, ${await title(page)}`, n, height: h, look: await look(page) });
        if (await page.locator('#gnext').isDisabled()) break;
        await page.evaluate((y) => window.scrollTo(0, y), [0, 100_000, 400][n % 3]);
        await page.click('#gnext');
      }
      errors.push(...e);
      await page.context().close();
    })));
  }, 120_000);

  it('shows the name of the stop and its lit lines after each Next, wherever the reader had scrolled', () => {
    const after = looks.filter((l) => l.n > 0);
    expect(after.filter((l) => !l.look.name || !l.look.first).map((l) => l.at)).toEqual([]);
    // 140 px of a screen are the name and the two buttons; the rest can be lit lines
    const fit = after.filter((l) => l.look.span <= l.height - 140);
    expect(fit.filter((l) => !l.look.last).map((l) => `${l.at}: ${l.look.span} px`)).toEqual([]);
    expect(fit.filter((l) => l.look.span > 500).map((l) => l.at)).toHaveLength(2);
    expect(after.length - fit.length).toBe(2);
    expect(errors).toEqual([]);
  });

  it('shows them after a Next that moves, and after a press in the list', async () => {
    const { page } = await open(349, 700);
    await page.goto(pathToFileURL(tall).href);
    for (const press of ['#gnext', '#gnext', '#path button:nth-child(2)', '#gnext', '#gback']) {
      await page.click(press);
      await page.waitForFunction(() => !(window as unknown as { __tour: { moving(): boolean } }).__tour.moving());
      expect(await look(page), `${press} to ${await title(page)}`).toMatchObject({ name: true, first: true, last: true });
    }
    await page.context().close();
  }, 60_000);

  it('lays the page out again when the width of the screen changes', async () => {
    /** Where the parts of the page are, on the page and in each other, and which code line the pane starts at. */
    const layout = (p: Page): Promise<unknown> => p.evaluate(() => {
      window.scrollTo(0, 0);
      const at = (id: string): number[] => { const r = document.getElementById(id)!.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); };
      return { name: at('ghead'), nameIsIn: document.getElementById('ghead')!.parentElement!.id || 'the side', code: at('code'), side: at('side'), list: at('path'), from: Math.round(document.getElementById('code')!.scrollTop) };
    });
    const WIDE: [number, number] = [1440, 900], widths: [number, number][] = [PHONES[0]!, WIDE, PHONES[0]!, PHONES[1]!, WIDE];
    // what a page opened at each width looks like is what the turned page has to look like
    const opened = new Map<number, unknown>();
    for (const [w, h] of [WIDE, ...PHONES]) {
      const { page } = await open(w, h, true);
      await page.goto(pathToFileURL(tall).href);
      await goTo(page, 'fits');
      opened.set(w, await layout(page));
      await page.context().close();
    }
    const { page, errors: e } = await open(...WIDE, true);
    await page.goto(pathToFileURL(tall).href);
    await goTo(page, 'fits');
    for (const [k, [width, height]] of widths.entries()) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      expect(await layout(page), `turn ${k + 1}, to ${width} px`).toEqual(opened.get(width));
    }
    expect(e).toEqual([]);
    await page.context().close();
  }, 60_000);

  it('keeps the captions in sight with the lit lines while Play runs', async () => {
    const { page } = await open(349, 700, true);
    await page.goto(pathToFileURL(tall).href);
    await page.click('#tplaybtn');
    for (let n = 0; n < 3; n++) {
      await page.click('#gnext');
      const at = await page.evaluate(() => {
        const box = (id: string): DOMRect => document.getElementById(id)!.getBoundingClientRect();
        const pane = box('code'), cap = box('tcap'), end = Math.min(pane.bottom, cap.top, document.getElementById('gnext')!.parentElement!.getBoundingClientRect().top);
        const lit = [...document.querySelectorAll('#code tr.hit')].map((r) => r.getBoundingClientRect());
        return {
          playing: document.getElementById('tplay')!.classList.contains('playing'), words: document.getElementById('tcap')!.textContent!.length > 0,
          under: Math.max(0, Math.round(cap.bottom - document.getElementById('gnext')!.parentElement!.getBoundingClientRect().top)),
          lit: lit.some((r) => r.top >= Math.max(0, pane.top) - 1 && r.bottom <= end + 1),
        };
      });
      expect(at, `at ${await title(page)}`).toEqual({ playing: true, words: true, under: 0, lit: true });
    }
    await page.context().close();
  }, 60_000);

  /** Let Play go on to its next stop by itself, and hold it there. */
  const playOn = (p: Page): Promise<void> => p.evaluate(() => new Promise<void>((done) => {
    const play = (window as unknown as { __tourPlay: { rate: number } }).__tourPlay;
    document.addEventListener('tour:stop', () => { play.rate = 1e-6; setTimeout(done, 150); }, { once: true });
    play.rate = 1000;
  }));
  /** Press Play where the page stands: a click of the test's own would first scroll the button into sight. */
  const pressPlay = async (p: Page): Promise<void> => {
    await p.evaluate(() => { (window as unknown as { __tourPlay: { rate: number } }).__tourPlay.rate = 1e-6; document.getElementById('tplaybtn')!.click(); });
    await p.waitForTimeout(150);
  };
  const capsUnder = (p: Page): Promise<number> => p.evaluate(() => Math.max(0, Math.round(document.getElementById('tcap')!.getBoundingClientRect().bottom - document.getElementById('gnext')!.parentElement!.getBoundingClientRect().top)));
  const panelTop = (p: Page): Promise<number> => p.evaluate(() => document.getElementById('codepanel')!.getBoundingClientRect().top);

  it('shows the first stop\'s words as soon as Play is pressed at the top of the page', async () => {
    for (const [w, h] of PHONES) for (const view of [file, tall]) {
      const { page } = await open(w, h, true);
      await page.goto(pathToFileURL(view).href);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await pressPlay(page);
      const at = await page.evaluate(() => {
        const cap = document.getElementById('tcap')!, r = cap.getBoundingClientRect();
        return { stop: (window as unknown as { __tour: { index(): number } }).__tour.index(), words: cap.textContent!.length > 0, over: r.top >= 0, under: Math.max(0, Math.round(r.bottom - document.getElementById('gnext')!.parentElement!.getBoundingClientRect().top)) };
      });
      expect(at, `${w} x ${h}, ${path.basename(view)}`).toEqual({ stop: 0, words: true, over: true, under: 0 });
      expect(await look(page)).toMatchObject({ name: true, first: true });
      await page.context().close();
    }
  }, 60_000);

  // Chrome holds the text in place by itself when something above it changes height; Safari doesn't
  for (const holds of [true, false]) it(`in Play, follows the stops until the reader scrolls, and again from the next press${holds ? '' : ', in a browser that does not hold the text in place'}`, async () => {
    const { page, errors: e } = await open(390, 844, true);
    await page.goto(pathToFileURL(tall).href);
    if (!holds) await page.addStyleTag({ content: '* { overflow-anchor:none !important; }' });
    const text = (): Promise<number> => page.evaluate(() => document.getElementById('gtext')!.getBoundingClientRect().top);
    await pressPlay(page);
    for (const name of ['small', 'fits', 'taller']) {
      await playOn(page);
      expect(await title(page)).toBe(name);
      expect(await look(page), name).toMatchObject({ name: true, first: true });
      expect(await capsUnder(page), `${name}, px of its words under the buttons`).toBe(0);
    }
    await page.click('#gback');
    await page.click('#gback');
    await page.waitForTimeout(150);
    // down to the text under the code, with some of Play still in sight: out of sight, Play waits
    await page.evaluate(() => window.scrollBy(0, document.getElementById('tplay')!.getBoundingClientRect().bottom - 60));
    await page.waitForTimeout(150);
    expect(await panelTop(page)).toBeLessThan(-100);
    const reading = await text();
    for (const name of ['fits', 'taller']) {
      await playOn(page);
      expect(await title(page)).toBe(name);
      expect(await panelTop(page), `${name}, by itself`).toBeLessThan(-100);
      expect(Math.abs(await text() - reading), `${name}, px the text moved`).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(150);
    expect(await panelTop(page), 'turned').toBeLessThan(-100);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    await page.click('#gback');
    expect(await title(page)).toBe('fits');
    expect(await look(page), 'Back').toMatchObject({ name: true, first: true, last: true });
    await page.waitForTimeout(150);
    await playOn(page);
    expect(await look(page), 'after Back').toMatchObject({ name: true, first: true });
    expect(e).toEqual([]);
    await page.context().close();
  }, 60_000);

  it('in Play, goes on following after a nudge, and leaves a reader who went 60 px down where they are', async () => {
    for (const px of [8, 60]) {
      const { page } = await open(390, 844, true);
      await page.goto(pathToFileURL(tall).href);
      const text = (): Promise<number> => page.evaluate(() => document.getElementById('gtext')!.getBoundingClientRect().top);
      await pressPlay(page);
      await playOn(page);
      expect(await title(page)).toBe('small');
      await page.evaluate((by) => window.scrollBy(0, by), px);
      await page.waitForTimeout(150);
      const reading = await text();
      for (const name of ['fits', 'taller']) {
        await playOn(page);
        expect(await title(page)).toBe(name);
        if (px === 8) {
          expect(await look(page), `${name}, after 8 px`).toMatchObject({ name: true, first: true });
          expect(await capsUnder(page), `${name}, after 8 px: px of its words under the buttons`).toBe(0);
        } else expect(Math.abs(await text() - reading), `${name}, after 60 px: px the text moved`).toBeLessThanOrEqual(1);
      }
      await page.context().close();
    }
  }, 60_000);

  it('keeps the lit lines clear of the buttons when the phone is turned', async () => {
    const bad: string[] = [];
    let turned = 0;
    for (const [w, h] of PHONES) for (const [a, b] of [[w, h], [h, w]] as const) for (const view of [file, tall]) {
      const { page } = await open(a, b, true);
      await page.goto(pathToFileURL(view).href);
      while (!(await page.locator('#gnext').isDisabled())) {
        await page.click('#gnext');
        await page.waitForTimeout(60);
        await page.setViewportSize({ width: b, height: a });
        await page.waitForTimeout(60);
        const s = await look(page);
        turned++;
        if (!s.name || !s.first || (s.span <= a - 140 && !s.last)) bad.push(`${a} x ${b} turned, ${await title(page)}`);
        await page.setViewportSize({ width: a, height: b });
        await page.waitForTimeout(60);
      }
      await page.context().close();
    }
    expect(bad).toEqual([]);
    expect(turned).toBeGreaterThan(30);
  }, 90_000);

  it('keeps a line number on one line when the text is twice the size', async () => {
    const repo = path.join(dir, 'long'), view = path.join(dir, 'long.html');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'app.py'), `${'# a note\n'.repeat(10_000)}def far():\n    return 1\n\nfar()\n`);
    await runTour({ repo, cwd: repo, ask: 'What runs?', view, values: true, stdio: 'pipe', command: ['python3', 'app.py'] });
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto(pathToFileURL(view).href);
    await page.addStyleTag({ content: 'html { -webkit-text-size-adjust:200% !important; text-size-adjust:200% !important; }' });
    const at = await page.evaluate(() => ['L999', 'L1034', 'L10002'].map((id) => {
      const td = document.querySelector(`#${id} td.gut`)!, g = document.createRange();
      g.selectNodeContents(td);
      return { number: td.textContent, size: getComputedStyle(td).fontSize, lines: new Set([...g.getClientRects()].map((r) => Math.round(r.top))).size };
    }));
    expect(at).toEqual(['999', '1034', '10002'].map((number) => ({ number, size: '26px', lines: 1 })));
    await ctx.close();
  }, 60_000);

  it('has no control under 44 px high', () => {
    expect([...new Set(looks.flatMap((l) => l.look.low))]).toEqual([]);
    expect(looks.some((l) => l.look.folds > 0) && looks.some((l) => l.look.tags > 0)).toBe(true);
  });

  it('has no text under 13 px', () => {
    expect([...new Set(looks.flatMap((l) => l.look.small))]).toEqual([]);
  });

  it('starts with a button that does something in sight', async () => {
    for (const [w, h] of PHONES) for (const view of [file, tall]) {
      const { page } = await open(w, h, true);
      await page.goto(pathToFileURL(view).href);
      // the first in the page's order, which is the order a keyboard and a screen reader meet them in
      const first = page.locator('button:visible:enabled').first();
      const at = `${w} x ${h}, ${path.basename(view)}: ${await first.textContent()}`;
      expect((await first.boundingBox())!.y, at).toBeLessThan(h);
      const words = (): Promise<string> => page.evaluate(() => (document.getElementById('stage') as HTMLElement).innerText);
      const was = await words();
      await first.click();
      expect(await words(), at).not.toBe(was);
      await page.context().close();
    }
  }, 60_000);

  it('never scrolls sideways', () => {
    expect(looks.filter((l) => l.look.wide.some((x) => x !== 0)).map((l) => `${l.at}: ${l.look.wide}`)).toEqual([]);
  });
});
