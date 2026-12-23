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
