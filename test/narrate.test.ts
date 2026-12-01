/**
 * T-69: a stop's short summary keeps its opening words.
 *
 * compress() used to find sentences with a global match that could neither end at nor
 * contain a dot with no space after it ("builder.py", "v1.2"), so it restarted after the dot
 * and silently dropped everything before it. These tests pin the property that rules that
 * out for good: the short form is always the opening of the text, never a piece from inside.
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

  it('a last sentence that ends at the end of the text, with no space, still counts', () => {
    const text = 'The parser reads main.py first. ' + 'It then walks lib/util.py and stops.';
    const out = compress(text, text.length - 1);
    expect(out).toBe('The parser reads main.py first.');
    const whole = 'a'.repeat(20) + ' reads x.py. ' + 'b'.repeat(20) + ' ends v2.0.';
    expect(compress(whole + ' ' + 'c '.repeat(300), whole.length + 1)).toBe(whole);
  });
});
