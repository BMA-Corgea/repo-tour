/**
 * T-71: the caption beats, as data. `captionBeats` cuts a stop's short text into beats of
 * `{ t, text }`, each held for its reading time; `playTimeline` makes one entry per stop.
 * This is the shape T-72 re-times with a voice, so its rules are pinned here.
 */

import { describe, it, expect } from 'vitest';
import { BEAT_TIMING, captionBeats, captionTexts, holdFor, playTimeline, textWidth } from '../src/tourplay.js';

const gaps = (tl: { duration: number; beats: { t: number }[] }): number[] =>
  tl.beats.map((b, i) => (i + 1 < tl.beats.length ? tl.beats[i + 1].t : tl.duration) - b.t);

describe('T-71: caption beats', () => {
  it('a beat is held for its reading time: by words, between the floor and the ceiling, and never faster than the character rate', () => {
    expect(holdFor('Short.')).toBe(BEAT_TIMING.floorS);
    expect(holdFor('one two three four five six seven eight nine ten')).toBeCloseTo(1.2 + 0.3 * 10, 9);
    expect(holdFor(Array(20).fill('go').join(' ')))
      .toBe(BEAT_TIMING.ceilingS);
    // a long beat is held by its characters, past the ceiling: the ceiling caps the word rule only
    const long = Array(80).fill('word').join(' ');
    expect(holdFor(long)).toBeCloseTo(long.length / BEAT_TIMING.charsPerS, 9);
    // a wide (CJK) character is read about half as fast as a Latin letter
    expect(textWidth('漢字かなカナ한글')).toBe(16);
    expect(textWidth('abc')).toBe(3);
  });

  it('no beat is shown faster than it can be read: long file names, long tokens, CJK text, long sentences', () => {
    const cases = [
      'It reads src/digest.ts, src/interpret.ts, src/codetour.ts, src/architecture.ts and src/repoview.ts, in that order, before anything else.',
      'See https://example.com/' + 'a'.repeat(380) + ' for the whole story.',
      'x'.repeat(417),
      '这个文件读取仓库里的每一个文件，并记录每个文件导出和导入的名字。'.repeat(10),
      'このファイルはリポジトリのすべてのファイルを読み、それぞれが公開する名前を記録します。'.repeat(6),
      Array.from({ length: 14 }, (_, i) => `Sentence ${i} is a long one that says a good deal more about the code than a short sentence would.`).join(' '),
    ];
    for (const text of cases) {
      const tl = captionBeats(text);
      for (let i = 0; i < tl.beats.length; i++) {
        const hold = (i + 1 < tl.beats.length ? tl.beats[i + 1].t : tl.duration) - tl.beats[i].t;
        const rate = textWidth(tl.beats[i].text) / hold;
        expect(rate, `beat ${i} of "${text.slice(0, 30)}…" runs at ${rate.toFixed(1)} characters a second`)
          .toBeLessThanOrEqual(BEAT_TIMING.charsPerS + 0.01);
      }
    }
  });

  it('CJK text is cut at its own sentence and clause marks, joined without a space, and keeps every character', () => {
    const zh = '这个文件读取仓库里的每一个文件，并记录每个文件导出和导入的名字。然后它把这些名字交给下一步。'.repeat(4);
    const pieces = captionTexts(zh);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.join('')).toBe(zh);
    for (const p of pieces) expect(textWidth(p)).toBeLessThanOrEqual(BEAT_TIMING.maxChars);
    for (const p of pieces.slice(0, -1)) expect(p, 'a CJK beat ends mid-clause').toMatch(/[。，！？；：、]$/);
  });

  it('no character is lost, added or moved, whatever the text', () => {
    const squash = (s: string): string => s.replace(/\s+/g, '');
    const texts = [
      'The author says: “' + 'a quoted sentence that goes on '.repeat(8) + '” and that is all.',
      'One (two, three (four; five) six) seven: eight — nine – ten - eleven. ' + 'x'.repeat(300) + ' end.',
      '这个文件读取仓库。It reads the repo! 然后，它停止。' + 'あ'.repeat(200),
      'e.g. i.e. cf. vs. Mr. Dr. A. B. C. 3. 5. ... !!! ??? “” ‘’ () [] {}',
      ' '.repeat(5) + 'a' + ' '.repeat(5),
    ];
    let seed = 7;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const alphabet = ['a', 'B', ' ', '.', ',', ';', ':', ' — ', '(', ')', '“', '”', '"', '。', '，', '字', 'e.g.', 'x'.repeat(30), '!', '?', '…'];
    for (let k = 0; k < 300; k++) texts.push(Array.from({ length: 20 + Math.floor(rnd() * 200) }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join(''));
    for (const t of texts) {
      const beats = captionBeats(t).beats.map((b) => b.text);
      if (!squash(t)) continue;
      expect(squash(beats.join('')), JSON.stringify(t)).toBe(squash(t));
      expect(beats.length).toBeGreaterThanOrEqual(1);
      expect(beats.length).toBeLessThanOrEqual(BEAT_TIMING.maxBeats);
    }
  });

  it('beats start at 0, follow one another, and fill the stop exactly', () => {
    const tl = captionBeats('The main file starts the work. It reads the input. Then it hands each number to the helpers, which add them up and print the total.');
    expect(tl.beats[0].t).toBe(0);
    for (let i = 1; i < tl.beats.length; i++) expect(tl.beats[i].t).toBeGreaterThan(tl.beats[i - 1].t);
    for (const g of gaps(tl)) expect(g).toBeGreaterThanOrEqual(BEAT_TIMING.floorS - 1e-9);
    expect(tl.duration).toBeCloseTo(tl.beats.reduce((s, b) => s + holdFor(b.text), 0), 2);
  });

  it('every word of the text is kept, in order, and nothing is added', () => {
    const text = 'One. Two, three; four — five. Six! Seven? Eight… Nine (ten). Eleven "twelve." Thirteen.';
    expect(captionTexts(text).join(' ')).toBe(text);
    const long = Array.from({ length: 40 }, (_, i) => `Sentence ${i} says a little more about the code.`).join(' ');
    expect(captionTexts(long).join(' ')).toBe(long);
  });

  it('a stop has 1 to 6 beats, and a beat is short unless one sentence has no clause to cut at', () => {
    const long = Array.from({ length: 40 }, (_, i) => `Sentence ${i} says a little more about the code.`).join(' ');
    expect(captionBeats(long).beats.length).toBe(BEAT_TIMING.maxBeats);
    expect(captionBeats('One sentence.').beats.length).toBe(1);
    const clauses = 'This sentence runs long on purpose, so that it has to be cut somewhere in the middle, at a clause break, and not in the middle of a word.';
    for (const b of captionBeats(clauses).beats) expect(b.text.length).toBeLessThanOrEqual(BEAT_TIMING.maxChars);
    expect(captionBeats(clauses).beats.length).toBeGreaterThan(1);
  });

  it('short sentences are joined into one beat; a beat never splits inside a sentence that fits', () => {
    expect(captionTexts('It reads. It writes.')).toEqual(['It reads. It writes.']);
    const s1 = 'The digest walks every file in the repository and records what each one exports and imports.';
    const s2 = 'The tour then picks the files that matter most and orders them from the top down to the base.';
    expect(captionTexts(`${s1} ${s2}`)).toEqual([s1, s2]);
  });

  it('abbreviations and a file name do not end a sentence', () => {
    expect(captionTexts('It reads src/main.ts first, e.g. the entry point. Then it stops.'))
      .toEqual(['It reads src/main.ts first, e.g. the entry point. Then it stops.']);
    // both halves are long, so a wrong split would not be hidden by joining short pieces
    const eg = 'The digest reads every exported name in the repository, e.g. the functions and classes that other files import.';
    expect(captionTexts(`${eg} Then it stops.`)[0]).toBe(eg);
    const a = 'The cache lives in .repo-tour/cache.json and holds every stop the model wrote, so a second run is fast.';
    expect(captionTexts(`${a} It is rebuilt when the files change and the old one is thrown away.`)[0]).toBe(a);
  });

  it('an abbreviation before a capital does not end a sentence (e.g., i.e., cf.)', () => {
    for (const [abbr, next] of [['e.g.', 'React components'], ['i.e.', 'TypeScript compiles'], ['cf.', 'Section 4 of the spec']]) {
      const s = `The parser reads every exported symbol in the repository and its packages, ${abbr} ${next} and the hooks that other files import.`;
      const first = captionTexts(`${s} Then it stops.`)[0];
      expect(first.endsWith(abbr), `a beat ended on "${abbr}"`).toBe(false);
    }
    expect(captionTexts('It was written by J. Smith and reviewed twice before the release went out to everyone who asked for it.')).toHaveLength(1);
  });

  it('a long sentence is cut at a clause outside brackets and quotes, never leaving a short lead-in or a dangling dash', () => {
    const paren = 'It reads the on-disk cache defensively (symlink-safe, content-hash keyed); if the cache write is refused, it says so in one line and goes on with the tour it already has.';
    for (const b of captionTexts(paren)) expect((b.match(/\(/g) ?? []).length, `"${b}" splits inside a parenthesis`).toBe((b.match(/\)/g) ?? []).length);
    const quote = 'The author says: “The digest walks every file in the repository, records what each one exports, and hands the tour a map of the parts that matter most.”';
    const q = captionTexts(quote);
    expect(q.length).toBeGreaterThan(1);
    expect(q[0], 'the lead-in was left alone in its own beat').not.toBe('The author says:');
    for (const b of q) expect(b.length).toBeGreaterThanOrEqual(BEAT_TIMING.minPieceChars);
    const dash = 'The page draws the diagram from the digest and nothing else, so it always matches the code — a box for every part and an arrow for every import between them.';
    const d = captionTexts(dash);
    expect(d.length).toBeGreaterThan(1);
    for (const b of d) expect(b, `"${b}" ends on a dash`).not.toMatch(/[—–-]$/);
    expect(d[1]).toMatch(/^—/);
  });

  it('markup characters stay raw text in the data; the page writes them with textContent', () => {
    const tl = captionBeats('It writes <b>bold</b> &amp; a <script>alert(1)</script> tag.');
    expect(tl.beats.map((b) => b.text).join(' ')).toBe('It writes <b>bold</b> &amp; a <script>alert(1)</script> tag.');
  });

  it('a stop with no words captions its title; with neither, one quiet beat', () => {
    expect(captionBeats('', 'The lib part').beats).toEqual([{ t: 0, text: 'The lib part' }]);
    expect(captionBeats('   ', '').beats).toEqual([{ t: 0, text: '…' }]);
  });

  it('playTimeline has one entry per stop and uses the short summary when there is one', () => {
    const tl = playTimeline([
      { title: 'A', text: 'The long text, which runs on and on.', summary: 'The short one.' },
      { title: 'B', text: 'Only text here.' },
      { title: 'C' },
    ]);
    expect(tl.map((s) => s.beats.map((b) => b.text))).toEqual([['The short one.'], ['Only text here.'], ['C']]);
  });
});
