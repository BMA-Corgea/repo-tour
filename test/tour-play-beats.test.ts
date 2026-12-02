/**
 * T-71: the caption beats, as data. `captionBeats` cuts a stop's short text into beats of
 * `{ t, text }`, each held for its reading time; `playTimeline` makes one entry per stop.
 * This is the shape T-72 re-times with a voice, so its rules are pinned here.
 */

import { describe, it, expect } from 'vitest';
import { BEAT_TIMING, captionBeats, captionTexts, holdFor, playTimeline } from '../src/tourplay.js';

const gaps = (tl: { duration: number; beats: { t: number }[] }): number[] =>
  tl.beats.map((b, i) => (i + 1 < tl.beats.length ? tl.beats[i + 1].t : tl.duration) - b.t);

describe('T-71: caption beats', () => {
  it('a beat is held for its reading time, between the floor and the ceiling', () => {
    expect(holdFor('Short.')).toBe(BEAT_TIMING.floorS);
    expect(holdFor('one two three four five six seven eight nine ten')).toBeCloseTo(1.2 + 0.3 * 10, 9);
    expect(holdFor(Array(80).fill('word').join(' '))).toBe(BEAT_TIMING.ceilingS);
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
