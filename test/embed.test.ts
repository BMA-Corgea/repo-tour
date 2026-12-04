/** T-77: the served page keeps embedded values as data. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright-core';
import { digest } from '../src/digest.js';
import { buildCodeTour } from '../src/codetour.js';
import { renderRepoView } from '../src/repoview.js';
import { embedJson } from '../src/embed.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

const ORIGIN = 'http://127.0.0.1:7796';
let top = '';
let browser: Browser;

/** A small repository at `dir`, toured and rendered as the server serves it for `dir`. */
async function servedPage(dir: string): Promise<string> {
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'main.ts'), "import { add } from './lib/add';\nexport const two = add(1, 1);\n");
  fs.writeFileSync(path.join(dir, 'lib/add.ts'), 'export function add(a: number, b: number): number {\n  return a + b;\n}\n');
  const r = await digest(dir, { write: false });
  const plan = buildCodeTour(r, { maxFiles: 2, perFile: 1 });
  return renderRepoView(r, {
    steps: plan.steps,
    itinerary: plan.itinerary,
    servedBy: { homeUrl: '/', repoPath: dir, builtAt: '2026-12-01T00:00:00.000Z' },
  });
}

interface Seen { scripts: number; errors: string[]; rebuild: boolean; buildPath: string | null; chip: string }

/** Open the page at ORIGIN with the server's answers stubbed, and press Rebuild. */
async function open(html: string, repoPath: string): Promise<Seen> {
  const ctx = await browser.newContext();
  const seen: Seen = { scripts: 0, errors: [], rebuild: false, buildPath: null, chip: '' };
  await ctx.route('**/*', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.origin !== ORIGIN) return route.abort();
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (u.pathname === '/') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    if (u.pathname === '/api/repos') return json({ repos: [{ path: repoPath, running: false, current: false }] });
    if (u.pathname === '/api/build') return json({ ok: true });
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => seen.errors.push(String(e)));
  await page.goto(`${ORIGIN}/`);
  seen.scripts = await page.evaluate(() => document.scripts.length);
  const chip = page.locator('.freshchip');
  const rebuild = chip.getByRole('button', { name: 'Rebuild' });
  seen.rebuild = await rebuild.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false);
  if (seen.rebuild) {
    const sent = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/build');
    await rebuild.click();
    seen.buildPath = ((await sent).postDataJSON() as { path: string }).path;
  }
  seen.chip = (await chip.count()) ? await chip.first().innerText() : '';
  await ctx.close();
  return seen;
}

beforeAll(async () => {
  top = fs.mkdtempSync(path.join(os.tmpdir(), 't77-'));
  browser = await chromium.launch({ headless: true });
}, 60_000);

afterAll(async () => {
  await browser?.close();
  if (top) fs.rmSync(top, { recursive: true, force: true });
});

describe('T-77', () => {
  it('served page keeps embedded values as data (T-77)', async () => {
    const plain = path.join(top, 'plain', 'repo');
    const other = path.join(top, 'a<', 'script><b>"q\' & <!--', 'repo<i>');
    const want = await open(await servedPage(plain), plain);
    expect(want.errors).toEqual([]);
    expect(want.rebuild).toBe(true);
    expect(want.buildPath).toBe(plain);

    const got = await open(await servedPage(other), other);
    expect(got.errors).toEqual([]);
    expect(got.scripts).toBe(want.scripts);
    expect(got.rebuild).toBe(true);
    expect(got.buildPath).toBe(other);
    expect(got.chip).toBe(want.chip);
  }, 120_000);

  it('page scripts take every value through embedJson (T-77)', () => {
    // a server-sent event line is not a page
    const allowed = ['res.write(`event: ${kind}\\ndata: ${JSON.stringify(data)}\\n\\n`);'];
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.ts')) {
          fs.readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
            if (line.includes('${JSON.stringify(') && !allowed.includes(line.trim())) {
              found.push(`${path.relative(SRC, p)}:${i + 1}`);
            }
          });
        }
      }
    };
    walk(SRC);
    expect(found).toEqual([]);
  });

  it('embedJson writes a value with no JSON form as null (T-77)', () => {
    expect(embedJson(undefined)).toBe('null');
    expect(embedJson(() => 1)).toBe('null');
    expect(embedJson('a<b')).toBe('"a\\u003cb"');
  });
});

describe('T-89', () => {
  it('src/ defines embedJson once, in embed.ts (T-89)', () => {
    const defines = /^\s*(?:export\s+)?(?:async\s+)?function\s*\*?\s*embedJson\b|^\s*(?:export\s+)?(?:const|let|var)\s+embedJson\s*[:=]/m;
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.ts') && defines.test(fs.readFileSync(p, 'utf8'))) found.push(path.relative(SRC, p));
      }
    };
    walk(SRC);
    expect(found).toEqual(['embed.ts']);
  });
});
