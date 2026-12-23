/**
 * T-115, slice 2: a model chooses among recorded calls. The model here is a stub that answers what each test needs; the
 * recording, the list it is given and the page are the real ones.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTour, type RunTour } from '../src/runcmd.js';
import type { RunStop } from '../src/runplan.js';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'run');
let dir = '';
let n = 0;
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 't115a-')); fs.cpSync(FIXTURE, path.join(dir, 'till'), { recursive: true }); });
afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

type Row = { call: unknown; say?: unknown };
interface Asked { prompt: string; stops: RunStop[]; html: string; tour: RunTour; id: (title: string) => number }
/** Run the fixture with a model that answers `reply`, given the numbers of the calls by name. */
async function ask(reply: (id: (title: string) => number) => Row[] | string | Error, script = 'app.py'): Promise<Asked> {
  let prompt = '';
  const id = (title: string): number => Number(new RegExp(`^\\[(\\d+)\\] ${title.replace(/\W/g, '\\$&')}, in `, 'm').exec(prompt)?.[1] ?? NaN);
  const view = path.join(dir, `p${n++}.html`);
  const tour = await runTour({
    repo: path.join(dir, 'till'), cwd: path.join(dir, 'till'), ask: 'How is the total made?', view, values: true, stdio: 'pipe', command: ['python3', script],
    choose: {
      choice: { provider: 'claude', model: 'stub' },
      run: async (p) => {
        prompt = p;
        const r = reply(id);
        if (r instanceof Error) throw r;
        return { text: typeof r === 'string' ? r : `Here you are:\n${JSON.stringify({ stops: r })}` } as Awaited<ReturnType<typeof import('../src/llm.js').runLlm>>;
      },
    },
  });
  const html = fs.readFileSync(view, 'utf8');
  const stops = (JSON.parse(/window\.__RUN__ = (.*);<\/script>/.exec(html)![1]!) as { stops: RunStop[] }).stops;
  return { prompt, stops, html, tour, id };
}
const titles = (a: Asked): string[] => a.stops.map((s) => s.title);

describe('a model chooses the stops', () => {
  it('takes its calls in the order they ran, with its sentence first and the recorded facts after', async () => {
    const a = await ask((id) => [{ call: id('tax'), say: 'It works out the tax on the `amount`.' }, { call: id('total'), say: 'It adds up the `prices`.' }]);
    expect(titles(a)).toEqual(['total', 'tax']);
    expect(a.stops[0]!.text).toMatch(/^It adds up the `prices`\. checkout called it from line \d+\./);
    expect(a.html).toContain('A model (claude, stub) chose these stops');
    expect(a.html).toContain('first sentence at 2 of the 2 stops');
  }, 30_000);

  it('is offered every function that ran, and still stops at 14 at most', async () => {
    const all = Array.from({ length: 20 }, (_, i) => `f${i + 1}`);
    const a = await ask((id) => all.map((f) => ({ call: id(f) })), 'many.py');
    expect(all.map(a.id).every(Number.isFinite)).toBe(true);
    expect(a.html).toContain('A model (claude, stub) chose these stops');
    expect(titles(a)).toEqual(all.slice(0, 14));
  }, 30_000);

  it('drops a number that is not on the list, and a second call of the same number', async () => {
    const a = await ask((id) => [{ call: 999_999, say: 'It opens the zebra crossing.' }, { call: '1' }, { call: id('total'), say: 'The first words for this stop.' }, { call: id('total'), say: 'Later words for this stop.' }, { call: -1 }]);
    expect(titles(a)).toEqual(['total']);
    expect(a.stops[0]!.text).toMatch(/^The first words for this stop\./);
    expect(a.html).not.toContain('zebra crossing');
  }, 30_000);

  it.each([
    ['a function that is not in the stop', 'It adds the prices and then calls `checkout_all`.', 'checkout_all'],
    ['another recorded function, in plain words', 'It adds the prices and calls countdown at the end.', 'countdown at the end'],
    ['a file', 'It adds the prices read from ledger.py at the start.', 'ledger.py'],
    ['a value', 'It adds the prices and gives back 90210.', '90210'],
    ['a class', 'It adds each price held by a PriceList object.', 'PriceList'],
    ['quoted text', 'It adds the prices and prints "thank you" at the end.', 'thank you'],
    ['quoted text in everyday words', 'It adds the prices and prints "good sum" at the end.', 'good sum'],
    ['another function of the repository, in lower case', 'It adds the prices once pay has taken the money.', 'once pay has'],
    ['a product it does not show', 'It adds the prices and sends them to Stripe.', 'Stripe'],
    ['a product whose name is an everyday word', 'It adds the prices and sends them to Square.', 'to Square'],
    ['a product it does not show, in lower case', 'It adds the prices and keeps them in redis.', 'redis'],
    ['a person', 'It adds the prices for alice.', 'alice'],
    ['a function that never ran', 'It adds the prices and then calls scan.', 'calls scan'],
    ['another function as the one that acts', 'It adds the prices, then scan writes them down.', 'then scan writes'],
    ['another function as the one it hands to', 'It hands the sum to scan, which shows it.', 'to scan, which'],
    ['another function at the end', 'It adds the prices and leaves the others to scan.', 'the others to scan'],
    ['a name in another alphabet', 'It adds the prices for \u0430\u043b\u0438\u0441\u0430.', '\u0430\u043b\u0438\u0441\u0430'],
    ['a name in wide letters', 'It adds the prices through \uff52\uff45\uff44\uff49\uff53.', '\uff52\uff45\uff44'],
    ['a number in words', 'It adds up twelve prices.', 'twelve prices'],
    ['the list it was given', 'It is marked as reaching the prices.', 'is marked as'],
    ['two sentences', 'It adds the prices. Then it takes the discount off.', 'Then it takes'],
  ])('refuses a sentence that names %s, and keeps the recorded words', async (_what, say, trace) => {
    const a = await ask((id) => [{ call: id('total'), say }]);
    const plain = await ask((id) => [{ call: id('total') }]);
    expect(a.stops[0]!.text).toBe(plain.stops[0]!.text);
    expect(a.html).not.toContain(trace);
  }, 30_000);

  it('refuses a name that is only in a line that did not run', async () => {
    // pay()'s `raise ValueError` is on the page, dim: to say it happened would be false
    const a = await ask((id) => [{ call: id('pay'), say: 'It stops with a `ValueError` when it cannot pay.' }]);
    expect(a.html).toContain('raise ValueError');
    expect(a.stops[0]!.text).not.toContain('ValueError');
    const b = await ask((id) => [{ call: id('pay'), say: 'It stops with a `ConnectionError` when it cannot pay.' }]);
    expect(b.stops[0]!.text).toMatch(/^It stops with a `ConnectionError` when it cannot pay\./);
  }, 30_000);

  it('is never sent a recorded value', async () => {
    const { prompt, html } = await ask((id) => [{ call: id('total') }]);
    expect(html).toContain('[300, 200]');   // recorded, and only app.py's own line spells it
    expect(prompt).toContain('How is the total made?');
    expect(prompt).not.toMatch(/300, 200|<Price>|hunter2/);
    expect(prompt).toContain('api_token="‹hidden›"');  // a default written into the source goes out hidden too
    expect(prompt).not.toContain('tok-9f8e7d6c');
  }, 30_000);

  it.each([
    ['an error', new Error('not signed in')], ['no JSON', 'I would rather not.'], ['no stop from the list', [{ call: 999_999 }]],
  ])('keeps the rule, and says so, when the model gives %s', async (_what, reply) => {
    const a = await ask(() => reply as Row[]);
    expect(titles(a).length).toBeGreaterThan(5);
    expect(a.html).not.toContain('A model (');
    expect(a.tour.say[0]).toMatch(/^claude did not choose the stops \(.+\), so the usual rule did\.$/);
    expect(a.tour.code).toBe(7);
  }, 30_000);
});
