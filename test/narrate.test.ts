/**
 * T-69: a stop's short summary keeps its opening words.
 *
 * compress() used to find sentences with a global match that could neither end at nor
 * contain a dot with no space after it ("builder.py", "v1.2"), so it restarted after the dot
 * and silently dropped everything before it. These tests pin the property that rules that
 * out: the short form is always the opening of the text, never a piece from inside. Checked
 * on hand-picked cases and on a few thousand seeded random texts.
 */
import { describe, expect, it } from 'vitest';
import { compress, narrate } from '../src/narrate.js';
import { SUMMARY_MAX } from '../src/interpret.js';

const clean = (t: string): string => t.trim().replace(/\s+/g, ' ');

/** the short form must be the text's own opening: a prefix, or a prefix cut with "…" */
function expectOpeningOf(text: string, summary: string): void {
  const c = clean(text);
  const body = summary.endsWith('…') ? summary.slice(0, -1) : summary;
  expect(body.length, `empty summary for ${JSON.stringify(text)}`).toBeGreaterThan(0);
  expect(
    c.startsWith(body),
    `summary is not the opening of its text:\n  text:    ${JSON.stringify(c.slice(0, 120))}\n  summary: ${JSON.stringify(summary)}`,
  ).toBe(true);
}

describe('T-69: compress keeps the opening words of the text', () => {
  it("the ticket's case: a first sentence that names a file keeps the file name", () => {
    const text = 'builder.py compiles it to SQL. Then the runner executes it. ' + 'x'.repeat(600);
    const out = compress(text, 200);
    expect(out, `summary lost its opening words: ${JSON.stringify(out)}`).toMatch(/^builder\.py /);
    expect(out).toBe('builder.py compiles it to SQL. Then the runner executes it.');
  });

  it("autoSQL's demo stop: the summary starts at the text's first word", () => {
    // the deterministic text of the "demo" system stop in autoSQL's tour, verbatim
    const text =
      'The orchestrator at the center of the demo: legality.py and gate.py vet an incoming ' +
      'expression, builder.py compiles it to SQL, and the result is handed to demo/server, ' +
      'demo/seed, and demo/pyrunner to persist, populate, and cross-check it.\n\n' +
      '42 code files, 18,269 lines, 636 public symbols. It is imported by frontend, pyrunner; ' +
      'imports pyrunner, seed, server. The files carrying most of its weight: gate.py, ' +
      'builder.py, README.md, legality.py.';
    const n = narrate({ text, summary: undefined });
    expect(n.summary, `summary: ${JSON.stringify(n.summary)}`).toMatch(
      /^The orchestrator at the center of the demo: legality\.py and gate\.py/,
    );
    expect(n.summary).toContain('builder.py compiles it to SQL');
    expect(n.summary.length).toBeLessThanOrEqual(SUMMARY_MAX);
    expectOpeningOf(text, n.summary);
    // the old split also glued a stray "py." from the file list onto the end
    expect(n.summary).not.toMatch(/ py\.$/);
  });

  const tricky: Array<[string, string]> = [
    ['a decimal version', 'Ship v1.2 now, then measure. Then v1.3 follows. '],
    ['an ellipsis', 'Wait... then go on with the build. Done here. '],
    ['an abbreviation', 'Use a tool, e.g. grep, to search the tree. Next step follows. '],
    ['a doubled stop', 'Hello there. . World turns. '],
    ['a leading question mark', '? Why not do it this way. Ok then. '],
    ['a file name mid-sentence', 'It reads config.json and app.js on start. Then it listens. '],
  ];
  for (const [label, head] of tricky) {
    it(`the summary is the opening of the text with ${label}`, () => {
      const text = head + 'filler words go here. '.repeat(40);
      expectOpeningOf(text, compress(text, 60));
      expectOpeningOf(text, compress(text));
    });
  }

  it('an opening of bare punctuation is never the whole summary', () => {
    const text = '?! ' + 'word '.repeat(200) + 'end.';
    const out = compress(text);
    expect(out, `summary: ${JSON.stringify(out)}`).toMatch(/\p{L}/u);
    expect(out.endsWith('…')).toBe(true);
    expectOpeningOf(text, out);
  });

  it('a boundary after a file name or a version is found, and an unpunctuated end fits whole', () => {
    const text = 'The parser reads main.py first. ' + 'It then walks lib/util.py and stops.';
    expect(compress(text, text.length - 1)).toBe('The parser reads main.py first.');
    const whole = 'a'.repeat(20) + ' reads x.py. ' + 'b'.repeat(20) + ' ends v2.0.';
    expect(compress(whole + ' ' + 'c '.repeat(300), whole.length + 1)).toBe(whole);
    // a text that fits needs no boundary at all: it comes back whole, ending with no space
    expect(compress('Ends at the end with no space after v1.2.')).toBe('Ends at the end with no space after v1.2.');
  });

  it('a boundary landing exactly on the budget is kept', () => {
    expect(compress('abc def. ghi. more words', 13)).toBe('abc def. ghi.');
  });

  it('a full stop before a closing quote or bracket ends the sentence', () => {
    // every documented symbol stop reads: The author says: “<doc>” N lines, from line L. ...
    const doc = 'Read every row of the source table into memory. ' + 'It keeps each row as a plain dict and more. '.repeat(7) + 'Then it stops here. ';
    const text = `The author says: “${doc.trim()}” 6 lines, from line 1. It is public, and nothing calls it.`;
    const out = compress(text);
    expect(out, `summary: ${JSON.stringify(out)}`).toBe(`The author says: “${doc.trim()}”`);
    expect(compress('Say it (see a.py.) Then more words follow here. ' + 'z '.repeat(200), 20)).toBe('Say it (see a.py.)');
  });

  it('a stray mark or an abbreviation never ends the summary', () => {
    const stray = compress('Hello there. . World turns over. ' + 'q '.repeat(200), 20);
    expect(stray, `summary: ${JSON.stringify(stray)}`).toBe('Hello there.');
    // "e.g." is the only mark inside the budget: it must not become the end of the summary
    const eg = 'The author says: “Pick a helper, e.g. ' + 'the one in util.py '.repeat(30) + 'and call it.” Done.';
    const out = compress(eg);
    expect(out, `summary: ${JSON.stringify(out)}`).not.toMatch(/e\.g\.$/);
    expect(out.endsWith('…')).toBe(true);
    expectOpeningOf(eg, out);
    const ie = compress('Keep it short, i.e. ' + 'one long line '.repeat(10) + 'end. More.', 40);
    expect(ie, `summary: ${JSON.stringify(ie)}`).not.toMatch(/i\.e\.$/);
    expectOpeningOf('Keep it short, i.e. ' + 'one long line '.repeat(10) + 'end. More.', ie);
  });

  it('a quoted or bracketed mark inside a sentence does not end it', () => {
    const quoted = compress("Split the dotted name on '.' and return every part as a list of words.", 60);
    expect(quoted, `summary: ${JSON.stringify(quoted)}`).not.toBe("Split the dotted name on '.'");
    expect(quoted.endsWith('…')).toBe(true);
    const call = compress("It calls name.split('.') once and keeps every piece it finds along the way.", 60);
    expect(call, `summary: ${JSON.stringify(call)}`).not.toBe("It calls name.split('.')");
    expect(call.endsWith('…')).toBe(true);
    // a CLOSING quote before the mark still ends the sentence
    const closed = compress('Set the flag to "on". Then restart the server and watch it come back up.', 30);
    expect(closed, `summary: ${JSON.stringify(closed)}`).toBe('Set the flag to "on".');
  });

  it('only e.g. and i.e. are skipped as abbreviations; U.S. can end a sentence', () => {
    const us = compress('It was built in the U.S. Then it moved to a much larger team abroad.', 40);
    expect(us, `summary: ${JSON.stringify(us)}`).toBe('It was built in the U.S.');
  });

  it('a long run of marks stays fast', () => {
    const t0 = performance.now();
    compress('word' + '.'.repeat(50_000) + 'x');
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  it('seeded random texts: always the opening, never over budget, never empty', () => {
    let seed = 69;
    const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
    const pieces = ['word', 'a.py', 'v1.2', 'e.g.', '.', '. ', '!', '? ', '... ', '“', '”', '"', ')', '(', ' ', '\n', '7', 'é'];
    for (let k = 0; k < 3000; k++) {
      let t = '';
      const len = 5 + rnd(120);
      for (let j = 0; j < len; j++) t += pieces[rnd(pieces.length)];
      if (t.trim().length === 0) continue;
      const max = 10 + rnd(80);
      const out = compress(t, max);
      expect(out.length, `over budget for ${JSON.stringify(t)} at ${max}`).toBeLessThanOrEqual(max);
      expectOpeningOf(t, out);
    }
  });
});
