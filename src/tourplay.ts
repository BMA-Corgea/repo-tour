/**
 * T-71: play mode. The tour runs itself, stop by stop, with captions.
 *
 * Play walks the tour through T-70's seam (`window.__tour.go`, with the `tour:rest` event and
 * `moving()`). At each stop, the stop's move plays and the stop's short text shows as captions
 * under the stage. The captions come in short beats, starting at the same moment as the move,
 * and each beat is held long enough to read. Then play goes to the next stop, until it rests on
 * the last stop with the last beat showing. Pause holds play. Back, Next, a chapter jump and End
 * tour all work mid-play: play continues from the stop the reader moved to, or ends with the
 * tour.
 *
 * The motion kit's contract, kept here without its canvas player:
 *   - caption beats are data, `[{ t, text }]` per stop (the shape below);
 *   - seek is always a jump;
 *   - the page rests on the end;
 *   - nothing starts by itself (under reduced motion, or otherwise), and Play still plays;
 *   - the clock runs only on screen and in a visible tab: a hidden tab pauses play, and play
 *     resumes only when Play is pressed;
 *   - the caption is `aria-live="polite"`.
 * T-72 adds a voice: a stop that has one is read aloud (the motion kit's narrate, src/voice.ts), and its
 * beats on the clock are the voice's own (voicedTimeline, below). While the voice sounds, play's clock is
 * the voice's clock (audio.currentTime), so the caption changes beat when the voice does. The voice starts
 * once the stop's move has come to rest, and the clock holds at the stop's start until then. Pause stops
 * the voice; Back, Next, a jump and a seek re-cue it to the stop and the time play is at; a hidden tab or
 * a stage scrolled away stops it. With the sound off (the Sound control), or a stop with no voice, or a
 * voice the browser cannot play, the clock runs on its own and the captions carry the tour. Under reduced
 * motion the moves jump and the voice still reads, as the motion kit does.
 *
 * THE BEAT SHAPE (what the narration ticket, T-72, re-times):
 *   window.__PLAY__ = [{ duration, beats: [{ t, text }] }]   one entry per stop, in tour order
 * `t` is the beat's start, in seconds from the moment the stop's move starts; the first beat is
 * at 0. `duration` is the stop's length on the clock. The kit's narration timings map onto it one
 * to one: `t` = the voice's beats[i].start minus the stop's start, `duration` = the voice's
 * length.
 *
 * THE EVENT PLAY FOLLOWS. Besides T-70's seam, the tour page fires one event of its own (in
 * `src/repoview.ts`, `show()` and `stop()`):
 *   document 'tour:stop'  { index }   at the moment the tour starts to move to stop `index`,
 *                                      whoever asked (play, Back, Next, a chapter, a key); -1 when
 *                                      the reader leaves the tour (End tour, Escape).
 * It fires before the move's `tour:rest`. Play starts a stop's clock on it and ends on -1.
 *
 * A reader who starts to write (a text box gets focus: a note, a question) pauses play, so a note
 * or a question is filed against the stop the reader was looking at.
 *
 * Text from the toured repository or the model reaches the page only through textContent.
 */

/** One caption beat: its start in seconds from the stop's start, and its words, as plain text. */
export interface CaptionBeat {
  t: number;
  text: string;
}

/** One stop on play's clock. */
export interface StopTimeline {
  duration: number;
  beats: CaptionBeat[];
}

/**
 * Reading-speed timing. A beat is held for 1.2 s plus 0.3 s a word (about 200 words a minute,
 * with a moment to look up), never less than 2.2 s; the word rule stops at 7 s. A beat is also
 * never shown faster than 15 characters a second, counting a wide (CJK) character as two, so a
 * beat of long file names, a long token or Chinese text is held by its characters, past 7 s if
 * it needs it. A beat is about 120 characters at most (two short subtitle lines); a stop has 1 to
 * 6 beats. A long sentence is cut at a clause, and never so that either side is under 24
 * characters.
 */
export const BEAT_TIMING = {
  baseS: 1.2, perWordS: 0.3, floorS: 2.2, ceilingS: 7, charsPerS: 15,
  maxChars: 120, minPieceChars: 24, maxBeats: 6,
} as const;

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;

/** East Asian wide characters (CJK ideographs, kana, hangul, full-width forms): read as two. */
const WIDE = /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]/u;

/** A text's reading width: one per character, two per wide (CJK) character. */
export function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += WIDE.test(ch) ? 2 : 1;
  return w;
}

/** How long a beat is held on screen, in seconds. */
export function holdFor(text: string): number {
  const { baseS, perWordS, floorS, ceilingS, charsPerS } = BEAT_TIMING;
  return Math.max(floorS, Math.min(ceilingS, baseS + perWordS * words(text)), textWidth(text) / charsPerS);
}

/** A piece of the text, and what stood between it and the piece before it in the text (' ' or ''). */
interface Piece { text: string; sep: string }

/** Words before a full stop that do not end a sentence. "etc." and "no." often do, so they are not here. */
const ABBREVIATIONS = new Set(['e.g', 'i.e', 'cf', 'vs', 'viz', 'mr', 'mrs', 'ms', 'dr', 'fig', 'eq', 'approx', 'incl', 'al', 'ca']);
const CLOSERS = '"\'”’)]}»」』）';
const OPENERS = '"\'“‘([{`<&*_«「『（';
const CJK_ENDS = '。！？';

/** Cuts a text into pieces at the given positions; each piece trimmed, each knowing its separator. */
function cutAt(s: string, cuts: number[]): Piece[] {
  const out: Piece[] = [];
  let from = 0;
  for (const at of [...cuts, s.length]) {
    const text = s.slice(from, at).trim();
    const spaced = /^\s/.test(s.slice(from, at)) || /\s$/.test(s.slice(0, from));
    if (text) out.push({ text, sep: out.length && spaced ? ' ' : '' });
    from = at;
  }
  return out;
}

/** Where sentences end: . ! ? … before a space and a capital or a digit (not after an abbreviation or an initial); 。！？ anywhere. */
function sentenceCuts(s: string): number[] {
  const cuts: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i] ?? '';
    const cjk = CJK_ENDS.includes(c);
    if (!cjk && !'.!?…'.includes(c)) continue;
    let j = i + 1;
    while (j < s.length && CLOSERS.includes(s[j] ?? '')) j++;
    if (j >= s.length) break;
    if (cjk) { cuts.push(j); continue; }
    if (s[j] !== ' ') continue;
    let k = j + 1;
    while (k < s.length && OPENERS.includes(s[k] ?? '')) k++;
    const next = s[k] ?? '';
    if (!/[A-Z0-9]/.test(next) && !WIDE.test(next)) continue;
    if (c === '.') {
      let w = i;
      while (w > 0 && /[A-Za-z.]/.test(s[w - 1] ?? '')) w--;
      const token = s.slice(w, i).replace(/\.+$/, '');
      if (ABBREVIATIONS.has(token.toLowerCase())) continue;
      if (/^[A-Za-z]$/.test(token) && (w === 0 || s[w - 1] === ' ')) continue;   // an initial: "J. Smith"
    }
    cuts.push(j);
  }
  return cuts;
}

/**
 * Splits a piece that is too long to read as one beat. It cuts at the clause break nearest the
 * middle: after , ; : and their CJK forms, or before a spaced dash, so the dash opens the next
 * beat. A break outside brackets and quotes is taken first. Neither side may be under
 * minPieceChars, so a lead-in ("The author says:") stays with what it leads into. With no clause
 * to cut at, it cuts at the space nearest the middle, and a long run with no space (a token, CJK
 * text) is cut in the middle.
 */
function splitLong(p: Piece): Piece[] {
  const { maxChars, minPieceChars } = BEAT_TIMING;
  const s = p.text;
  const total = textWidth(s);
  if (total <= maxChars) return [p];
  const chars = Array.from(s);
  const cands: { at: number; w: number; top: boolean; space: boolean }[] = [];
  let depth = 0, straight = false, w = 0, at = 0;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] ?? '', next = chars[i + 1] ?? '', after = chars[i + 2] ?? '';
    const top = depth === 0 && !straight;
    if (',;:'.includes(c) && next === ' ') cands.push({ at: at + c.length, w: w + 1, top, space: false });
    else if ('，；：、'.includes(c)) cands.push({ at: at + c.length, w: w + 2, top, space: false });
    else if (c === ' ' && '—–-'.includes(next) && after === ' ') cands.push({ at, w, top, space: false });
    else if (c === ' ') cands.push({ at, w, top, space: true });
    if ('([{“«「『（'.includes(c)) depth++;
    else if (')]}”»」』）'.includes(c)) depth = Math.max(0, depth - 1);
    else if (c === '"') straight = !straight;
    w += WIDE.test(c) ? 2 : 1;
    at += c.length;
  }
  const fits = (c: { w: number }): boolean => c.w >= minPieceChars && total - c.w >= minPieceChars;
  const nearest = (list: typeof cands): (typeof cands)[number] | undefined =>
    list.filter(fits).sort((a, b) => Math.abs(a.w - total / 2) - Math.abs(b.w - total / 2))[0];
  const pick = nearest(cands.filter((c) => !c.space && c.top)) ?? nearest(cands.filter((c) => !c.space)) ??
    nearest(cands.filter((c) => c.space));
  let pos = pick?.at ?? 0;
  if (!pick) {
    // no break at all: cut in the middle, on a character boundary
    let half = 0;
    for (const c of chars) { if (half >= total / 2) break; half += WIDE.test(c) ? 2 : 1; pos += c.length; }
  }
  const [head, tail] = cutAt(s, [pos]);
  if (!head || !tail) return [p];
  return [...splitLong({ text: head.text, sep: p.sep }), ...splitLong(tail)];
}

/** A stop's text cut into caption pieces: sentences, long ones cut at a clause, short ones joined. */
export function captionTexts(text: string): string[] {
  return captionPieces(text).map((p) => p.text);
}

function captionPieces(text: string): Piece[] {
  const { maxChars, maxBeats } = BEAT_TIMING;
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return [];
  const pieces = cutAt(flat, sentenceCuts(flat)).flatMap(splitLong);
  const width = (a: Piece, b: Piece): number => textWidth(a.text) + b.sep.length + textWidth(b.text);
  const join = (a: Piece, b: Piece): Piece => ({ text: a.text + b.sep + b.text, sep: a.sep });
  // join a short piece to its neighbour while the two still make one short beat
  const joined: Piece[] = [];
  for (const p of pieces) {
    const last = joined[joined.length - 1];
    if (last !== undefined && width(last, p) <= maxChars && (textWidth(last.text) < 50 || textWidth(p.text) < 50)) {
      joined[joined.length - 1] = join(last, p);
    } else joined.push(p);
  }
  // at most maxBeats: merge the neighbouring pair that makes the shortest beat (held by its length)
  while (joined.length > maxBeats) {
    const pair = (i: number): number => width(joined[i] as Piece, joined[i + 1] as Piece);
    let best = 0;
    for (let i = 1; i < joined.length - 1; i++) if (pair(i) < pair(best)) best = i;
    joined.splice(best, 2, join(joined[best] as Piece, joined[best + 1] as Piece));
  }
  return joined;
}

/** A stop's caption beats and its length on the clock. A stop with no words captions its title. */
export function captionBeats(text: string, title = ''): StopTimeline {
  let pieces = captionTexts(text);
  if (!pieces.length) pieces = captionTexts(title);
  if (!pieces.length) pieces = ['…'];
  const beats: CaptionBeat[] = [];
  let t = 0;
  for (const p of pieces) {
    beats.push({ t: +t.toFixed(3), text: p });
    t += holdFor(p);
  }
  return { duration: +t.toFixed(3), beats };
}

/** One stop's voice, as voicedTimeline takes it (src/voice.ts's PageVoice). */
export interface StopVoiceIn {
  src: string;
  key: string;
  /** seconds, the whole track */
  duration: number;
  /** each beat's start in the track, seconds */
  starts: number[];
  /** the caption beats the voice was made for */
  beats: string[];
  /**
   * What the caption shows for each beat while this voice plays, when a beat had to be reworded for the voice to
   * be heard right (a plain word the check kept mishearing). Absent: the caption beats as they are.
   */
  captions?: string[];
}

/** What the page is given of a stop's voice: where it is, and its cache key. No words the kit heard. */
export interface PageVoiceRef { src: string; key: string }

/** A voice MP3 inside the page, or one beside it in the page's `<name>.voice/` folder. Nothing else is played. */
const VOICE_SRC = /^(?:data:audio\/mpeg;base64,[A-Za-z0-9+/]*={0,2}|[A-Za-z0-9._~%-]*\.voice\/stop-\d{3,}\.mp3)$/;

/**
 * T-72: play's clock re-timed by each stop's voice. A voiced stop's length is its voice's, and each beat
 * starts when the voice starts reading it (the first beat at 0, so the stop opens on its first words). A
 * voice is used only when it was made for exactly this stop's caption beats, with starts that rise inside
 * the track, and a source that is a voice MP3 inside the page or beside it; anything else leaves the stop on
 * its reading-speed beats, in silence. A voice that carries `captions` shows them in place of the beats' text.
 */
export function voicedTimeline(
  timeline: StopTimeline[], voices: ReadonlyArray<StopVoiceIn | null | undefined>,
): { timeline: StopTimeline[]; voice: (PageVoiceRef | null)[] } {
  const voice: (PageVoiceRef | null)[] = [];
  const out = timeline.map((tl, i): StopTimeline => {
    const v = voices[i];
    const ok = !!v && typeof v.src === 'string' && VOICE_SRC.test(v.src) && typeof v.key === 'string' &&
      /^[A-Za-z0-9_-]{1,128}$/.test(v.key) &&
      Number.isFinite(v.duration) && v.duration > 0 && v.duration < 3600 &&
      Array.isArray(v.starts) && Array.isArray(v.beats) &&
      v.starts.length === tl.beats.length && v.beats.length === tl.beats.length &&
      tl.beats.every((b, j) => b.text === v.beats[j]) &&
      v.starts.every((t, j) => Number.isFinite(t) && t >= 0 && t < v.duration && (j === 0 || t >= v.starts[j - 1]!));
    if (!ok) { voice.push(null); return tl; }
    voice.push({ src: v.src, key: v.key });
    const shown = Array.isArray(v.captions) && v.captions.length === tl.beats.length &&
      v.captions.every((c) => typeof c === 'string' && c.trim() !== '') ? v.captions : null;
    return {
      duration: +v.duration.toFixed(3),
      beats: tl.beats.map((b, j) => ({ t: j === 0 ? 0 : +v.starts[j]!.toFixed(3), text: shown ? shown[j]! : b.text })),
    };
  });
  return { timeline: out, voice };
}

/** Play's clock for a whole tour: each stop's short text (`summary`, else `text`) as beats. */
export function playTimeline(steps: ReadonlyArray<{ title?: string; text?: string; summary?: string }>): StopTimeline[] {
  return steps.map((s) => captionBeats(s.summary || s.text || '', s.title || ''));
}

/**
 * The play region, under the stage (#stage: the code pane or the diagram, then this region).
 * Whichever panel shows has one fixed height, and its scrolling body (the code, the diagram)
 * takes what its header leaves, so a long file path that wraps shortens the code instead of
 * pushing the region down. The region sits in the same place on every stop, under the code,
 * never over it. The caption keeps room for three lines and is always
 * rendered, so its live region exists before the first words arrive; a longer caption grows the
 * region downwards, and the button, at its top, stays put.
 */
export const TOUR_PLAY_CSS = `
#stage { display:grid; grid-template-columns:minmax(0,1fr); grid-template-rows:auto auto; align-content:start;
  --stage-h:max(260px, calc(100vh - 302px)); }
#stage > #codepanel, #stage > #archpanel.on { grid-row:1; display:flex; flex-direction:column; height:var(--stage-h); }
#stage .code, #stage .archwrap { flex:1 1 auto; min-height:0; max-height:none; }
.tplay { grid-row:2; display:flex; align-items:flex-start; gap:12px;
  margin-top:10px; padding:10px 12px; background:var(--bg); border:1px solid var(--line); border-radius:6px; }
.tplay[hidden] { display:none; }
.tplay .btn { flex:none; min-width:92px; }
.tplay #tsoundbtn[hidden], .tplay .tvnote[hidden] { display:none; }
.tplay { flex-wrap:wrap; }
.tplay .tvnote { margin:0; flex:0 0 100%; color:var(--muted); font-size:13px; }
.tplay .tcap { margin:0; flex:1; min-width:0; min-height:4.2em; font-size:15px; line-height:1.4; color:var(--ink);
  white-space:pre-wrap; overflow-wrap:anywhere; }
.tplay:not(.on) .tcap { flex:0 0 0; }
.tplay .thint { margin:0; align-self:center; color:var(--muted); font-size:13px; }
.tplay.on .thint { display:none; }
@media (max-width:600px) { .tplay { flex-wrap:wrap; } .tplay.on .tcap { flex-basis:100%; } }
@media (prefers-reduced-motion: reduce) { .tplay .btn { transition:none; } }
`;

/** The play region's markup. Fixed text only: the captions are written by the script, as text. */
export const TOUR_PLAY_HTML = `<div class="tplay" id="tplay">
    <button class="btn primary" id="tplaybtn" type="button" aria-label="Play">▶ Play</button>
    <button class="btn" id="tsoundbtn" type="button" aria-label="Sound" aria-pressed="true" hidden>Sound: on</button>
    <p class="tcap" id="tcap" aria-live="polite"></p>
    <p class="thint" id="thint">Play runs the tour by itself, with captions. Pause, Back and Next work while it plays.</p>
    <p class="tvnote" id="tvnote" role="status" hidden></p>
    <audio id="tvoice" preload="none"></audio>
  </div>`;

/**
 * The timeline. Defines `window.__tourPlay`; reads `window.__PLAY__` (and T-72's `window.__VOICE__`, one
 * `{ src, key }` or null per stop) and drives `window.__tour`.
 */
export const TOUR_PLAY_SCRIPT = `
(function () {
  var data = window.__PLAY__ || [];
  var voices = window.__VOICE__ || [];
  var region = document.getElementById('tplay');
  var btn = document.getElementById('tplaybtn');
  var cap = document.getElementById('tcap');
  if (!region || !btn || !cap) return;
  // a tour with no stops has nothing to play: no control to press
  if (!data.length) region.hidden = true;

  // T-72: the voice. One <audio> element, given each voiced stop's track in turn.
  var audio = document.getElementById('tvoice');
  var soundBtn = document.getElementById('tsoundbtn');
  var noteEl = document.getElementById('tvnote');
  var hasVoice = false;
  for (var k = 0; k < voices.length; k++) if (voices[k] && voices[k].src) hasVoice = true;
  if (!audio || !audio.play) hasVoice = false;
  // sound: the reader's Sound control. cur: the stop whose track the element holds. starting: when the
  // last play() was asked for, while it has not begun. done: the track ran to its end. blocked: the browser
  // refused to play sound. bad: stops whose track could not be played.
  // want: play asked the element to sound and has not asked it to stop. seq: which play() call is the
  // latest. noted: the stop the "could not be played" note is about.
  var vo = { sound: true, cur: -1, starting: 0, done: false, blocked: false, bad: {}, primed: false, want: false, seq: 0,
    noted: -1 };
  if (hasVoice) {
    if (soundBtn) soundBtn.hidden = false;
    var hintEl = document.getElementById('thint');
    if (hintEl) hintEl.textContent = 'Play reads the tour aloud, with captions. Pause, Back and Next work while it plays.';
  }

  // on: play has been started in this visit to the tour, so captions show. t: seconds into the stop.
  var st = { on: false, playing: false, stop: -1, t: 0, raf: 0, last: 0, inView: true };
  var pendingT = null;   // a seek's t, taken up when its stop shows
  // T-80: the stop whose move from the stop before a seek put on the page (held, or rested since), its length in ms,
  // and whether that seek is moving the tour now
  var held = -1, heldLen = 0, seeking = false;
  // the pane as a held seek left it at rest: a later seek trusts that rest only while the pane still shows it
  var restSig = null;
  var shown = null;
  function tour() { return window.__tour; }
  function tl(n) { return data[n] || { duration: 0, beats: [] }; }
  function beatAt(beats, t) { var i = 0; for (var j = 0; j < beats.length; j++) if (t >= beats[j].t) i = j; return i; }
  function clampT(n, t) { var d = tl(n).duration; t = +t || 0; return t < 0 ? 0 : (t > d ? d : t); }
  function atEnd() { return st.stop === data.length - 1 && st.t >= tl(st.stop).duration; }

  function voiceOf(n) { var v = voices[n]; return hasVoice && v && v.src && !vo.bad[n] ? v : null; }
  /** Does stop n play by its voice: it has one that plays, and the sound is on. */
  function speaking(n) { return vo.sound && !vo.blocked && !!voiceOf(n); }
  function note(text) { if (noteEl) { noteEl.textContent = text; noteEl.hidden = !text; } }
  /** Stop the voice. Where it was reading the stop play is at, play's clock keeps the voice's time. */
  function hush() {
    if (!audio) return;
    vo.want = false;
    if (!audio.paused) {
      if (vo.cur === st.stop && st.stop >= 0 && !vo.starting) st.t = clampT(st.stop, audio.currentTime);
      audio.pause();
    }
    vo.starting = 0;
    vo.done = false;
  }
  function load(n) {
    if (vo.cur !== n) { vo.cur = n; vo.done = false; audio.src = voices[n].src; }
  }
  /** A stop's track could not be played: that stop goes on in captions, and the page says so. */
  function fail(n) {
    if (n < 0 || vo.bad[n]) return;
    vo.bad[n] = true;
    vo.starting = 0;
    if (vo.cur === n) { vo.want = false; if (!audio.paused) audio.pause(); }
    vo.noted = n;
    note('Stop ' + (n + 1) + '\u2019s voice could not be played, so it plays with captions only.');
    kick();
  }
  /** Start the voice for the stop play is at, from play's time. */
  function say() {
    var n = st.stop;
    load(n);
    vo.done = false;
    // past the track's real end (its timings ran a little longer): it has been read; play() would start it over
    if (isFinite(audio.duration) && st.t >= audio.duration - 0.05) { vo.done = true; return; }
    if (Math.abs(audio.currentTime - st.t) > 0.05) { try { audio.currentTime = st.t; } catch (e) { /* not loaded yet */ } }
    audio.playbackRate = rateNow();
    vo.starting = performance.now() || 1;
    vo.want = true;
    var token = ++vo.seq;
    var p;
    try { p = audio.play(); } catch (e) { p = Promise.reject(e); }
    Promise.resolve(p).then(function () { if (vo.seq === token) vo.starting = 0; }, function (err) {
      if (vo.seq === token) { vo.starting = 0; vo.want = false; }
      var name = err && err.name;
      if (name === 'AbortError') return;   // paused, or moved on, before it began: nothing went wrong
      if (name === 'NotAllowedError') {
        vo.blocked = true;
        note('This browser would not play the voice, so the captions carry the tour. Press Sound to try again.');
        renderSound();
        kick();
      } else fail(n);
    });
  }
  function rateNow() { return api.rate > 0 ? Math.min(4, Math.max(0.25, api.rate)) : 1; }
  /** While a stop plays by its voice, the voice is the clock. */
  function follow(d) {
    if (tour().moving()) { hush(); return; }    // the voice starts when the stop's move has come to rest
    if (vo.cur === st.stop && vo.done) { st.t = d; return; }
    if (vo.starting) {
      // a track that never begins (it will not load) is given up after 5 s; its captions carry on
      if (performance.now() - vo.starting > 5000) fail(st.stop);
      return;
    }
    if (vo.cur === st.stop && !audio.paused) {
      if (audio.playbackRate !== rateNow()) audio.playbackRate = rateNow();
      st.t = Math.min(d, audio.currentTime);
      return;
    }
    // the voice was started and has begun, and nothing in the page paused it (hush clears want): it was paused from
    // outside. A frame can run before the browser delivers the pause event, so this is checked here too.
    if (vo.cur === st.stop && vo.want && !audio.ended) { st.t = clampT(st.stop, audio.currentTime); pause(); return; }
    if (st.t < d) say();
  }
  if (audio) {
    audio.addEventListener('ended', function () { vo.done = true; vo.want = false; });
    // Paused from outside the page (the browser's media controls, a headset's button, a headset unplugged,
    // a call): play pauses too, or the next frame would start the voice again. Play resumes it.
    audio.addEventListener('pause', function () {
      if (vo.want && audio.paused && !audio.ended && st.playing && vo.cur === st.stop) pause();
    });
    audio.addEventListener('error', function () { if (vo.cur >= 0 && audio.getAttribute('src')) fail(vo.cur); });
  }
  /**
   * Some browsers (Safari) play sound only from an element first played inside a press. On the first
   * press of Play, the element is played and paused at once, muted, so the voice can start later on its own.
   */
  function prime() {
    if (vo.primed || !hasVoice || !vo.sound) return;
    vo.primed = true;
    var n = st.stop >= 0 && voiceOf(st.stop) ? st.stop : -1;
    for (var j = 0; n < 0 && j < voices.length; j++) if (voiceOf(j)) n = j;
    if (n < 0) return;
    load(n);
    audio.muted = true;
    var p;
    try { p = audio.play(); } catch (e) { p = null; }
    audio.pause();
    audio.muted = false;
    if (p && p.then) p.then(null, function () {});
  }
  function renderSound() {
    if (!soundBtn) return;
    var on = vo.sound && !vo.blocked;
    soundBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    soundBtn.textContent = on ? 'Sound: on' : 'Sound: off';
  }
  /** The Sound control: off, the captions carry the tour on the voice's beats; on, the voice picks up there. */
  function setSound(on) {
    vo.sound = !!on;
    if (vo.sound) { vo.blocked = false; if (noteEl && /would not play/.test(noteEl.textContent)) note(''); }
    else hush();
    renderSound();
    st.last = 0;
    kick();
    return api;
  }

  function render() {
    region.classList.toggle('on', st.on);
    var b = st.stop >= 0 ? tl(st.stop).beats : [];
    var text = st.on && b.length ? b[beatAt(b, st.t)].text : '';
    if (cap.textContent !== text) cap.textContent = text;
    if (shown !== st.playing) {    // only on a change, so a press is never swallowed mid-click
      shown = st.playing;
      btn.textContent = st.playing ? '\\u275a\\u275a Pause' : '\\u25b6 Play';
      btn.setAttribute('aria-label', st.playing ? 'Pause' : 'Play');
      region.classList.toggle('playing', st.playing);
    }
  }

  // The clock: one frame at a time, only while playing, on screen and in a visible tab.
  function kick() {
    if (st.playing && !st.raf && st.inView && !document.hidden) { st.last = 0; st.raf = requestAnimationFrame(frame); }
  }
  function halt() { if (st.raf) cancelAnimationFrame(st.raf); st.raf = 0; }
  function frame(now) {
    st.raf = 0;
    if (!st.playing || !st.inView || document.hidden) { hush(); return; }
    // a move held by name (go(n, {motion: 'held'})) has no clock: while play runs, it rests, so the stop plays on
    var hm = window.__tourMotion, hc = hm && hm.current ? hm.current() : null;
    if (hc && hc.held) tour().seek();
    var d = tl(st.stop).duration;
    // T-72: a stop with a voice playing runs on the voice's clock
    if (speaking(st.stop)) follow(d);
    // one frame's step is at most 0.1 s (the kit's rule): a stalled or throttled page holds its
    // place instead of jumping beats, so below 10 frames a second play runs slower than real time.
    // A clip recorder never meets this: it seeks to each t.
    else if (st.last) st.t = Math.min(d, st.t + Math.min(0.1, (now - st.last) / 1000) * (api.rate > 0 ? api.rate : 1));
    st.last = now;
    // a stop ends when its words have been read and its move has come to rest
    if (st.t >= d && !tour().moving()) {
      if (st.stop >= data.length - 1) { hush(); st.playing = false; st.t = d; }   // rests on the end
      else go(st.stop + 1, true);
    }
    render();
    if (st.playing && !st.raf) st.raf = requestAnimationFrame(frame);
  }
  function go(n, motion) {
    // the tour says where it went (tour:stop, below), which is what play follows
    // go() rejects only for a stop that is not there; then play has nothing to play
    tour().go(n, { motion: motion }).then(null, function () { if (st.playing) pause(); });
  }

  // Every move the tour makes, whoever asked for it (play, Back, Next, a chapter, End tour).
  document.addEventListener('tour:stop', function (e) {
    var n = e.detail ? e.detail.index : -1;
    if (!seeking) held = -1;   // any other move leaves the clip's move behind
    hush();   // the voice of the stop play is leaving stops here; the next stop's starts once its move rests
    if (vo.noted >= 0 && n !== vo.noted) { vo.noted = -1; note(''); }   // that note was about the stop left
    if (n < 0) { st.on = false; st.playing = false; st.stop = -1; st.t = 0; pendingT = null; halt(); note(''); render(); return; }
    st.stop = n;
    st.t = pendingT === null ? 0 : clampT(n, pendingT);
    pendingT = null;
    st.last = 0;
    render();
    kick();
  });

  function play() {
    if (!data.length) return api;
    var hm = window.__tourMotion, hc = hm && hm.current ? hm.current() : null;
    if (hc && hc.held) tour().seek();   // a move held for a clip has no clock: it rests, and the stop plays on
    st.on = true;
    st.playing = true;
    var idx = tour().index();
    if (idx < 0 || atEnd()) { st.stop = -1; render(); go(0, true); return api; }   // from the start
    if (st.stop !== idx) { st.stop = idx; st.t = 0; }
    render();
    kick();
    return api;
  }
  function pause() { hush(); st.playing = false; halt(); render(); return api; }
  /**
   * A jump to stop n at t seconds into it, with no motion. Playing or paused stays as it was.
   * Returns a promise of play's state, resolved once the page has settled on that stop and beat:
   * the tour's own go(n, {motion: false}) promise, then the caption set. A clip recorder seeks
   * frame by frame and awaits each one. No stop n rejects with a RangeError, as go() does.
   * T-80: seek(n, t, { motion: true }) instead shows the move into stop n from stop n-1, set to t (seekMove,
   * below); stop 0, or play while playing, still jumps.
   */
  function seek(n, t, opts) {
    if (typeof n !== 'number' || n % 1 !== 0 || n < 0 || n >= data.length) return Promise.reject(new RangeError('no stop ' + n));
    st.on = true;
    var m = window.__tourMotion;
    if (opts && opts.motion === true && n > 0 && !st.playing && m && typeof m.at === 'function') return seekMove(m, n, t);
    held = -1;
    if (n === tour().index() && n === st.stop) {
      tour().seek();
      hush();   // the voice is cued again from t on the next frame
      st.t = clampT(n, t); st.last = 0; render(); kick();
      return Promise.resolve(api.state());
    }
    pendingT = t;
    return tour().go(n, { motion: false }).then(function () { render(); return api.state(); });
  }

  /**
   * T-80: stop n at t seconds, with the move into it from stop n-1 set to t (the clip's frames). The page first
   * rests on stop n-1 (a jump), then holds the move into n at t: so the frame depends on n and t alone, whatever
   * was shown before. A seek within the same move only sets its time. Resolves at once: nothing waits on a clock.
   */
  function seekMove(m, n, t) {
    t = clampT(n, t);
    var ms = t * 1000, c = m.current();
    // a move that rested by something other than a seek (a citation re-marking the pane, the reader's scroll)
    // left another frame behind: it is built again
    var on = held === n && tour().index() === n && st.stop === n &&
      (c ? c.held && c.index === n : ms >= heldLen && restSig !== null && paneSig() === restSig);
    if (!on) {
      seeking = true;
      pendingT = null;
      tour().go(n - 1, { motion: false });
      pendingT = t;
      tour().go(n, { motion: 'held' });
      seeking = false;
      c = m.current();
      held = n; heldLen = c ? c.length : 0; restSig = null;
    }
    if (m.current()) m.at(ms);
    if (!m.current() && restSig === null) restSig = paneSig();
    hush();
    st.t = t; st.last = 0; render();
    return Promise.resolve(api.state());
  }

  /** What the pane shows at rest: its scroll, file and marked lines, and the diagram's lit parts. */
  function paneSig() {
    var code = document.getElementById('code'), arch = document.getElementById('archpanel');
    var hits = code ? Array.prototype.map.call(code.querySelectorAll('tr.hit'), function (tr) { return tr.id; }).join(',') : '';
    var lit = Array.prototype.map.call(document.querySelectorAll('.archsvg .node.on'), function (g) {
      return g.getAttribute('data-part');
    }).join(',');
    var file = window.__repo && window.__repo.current ? window.__repo.current() : '';
    return [code ? code.scrollTop : -1, file, hits, arch && arch.classList.contains('on') ? 1 : 0, lit].join('|');
  }

  btn.addEventListener('click', function () { if (st.playing) pause(); else { prime(); play(); } });
  if (soundBtn) soundBtn.addEventListener('click', function () { setSound(!(vo.sound && !vo.blocked)); });

  // A reader who starts to write (a note, a question) pauses play, so the stop under the note or
  // the question stays the one they are writing about. It resumes only when Play is pressed.
  // Focus is not enough: in Safari and in Firefox on macOS, a click on Play leaves the focus in
  // the text box, so typing on after pressing Play pauses play too.
  function writing(el) {
    if (!el || !el.tagName || region.contains(el)) return false;
    var tag = el.tagName;
    return tag === 'TEXTAREA' || !!el.isContentEditable ||
      (tag === 'INPUT' && /^(text|search|email|url|tel|number|password)$/i.test(el.type || 'text'));
  }
  function onWrite(e) { if (st.playing && writing(e.target)) pause(); }
  document.addEventListener('focusin', onWrite);
  document.addEventListener('beforeinput', onWrite, true);
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Alt' && e.key !== 'Meta' && e.key !== 'Tab') onWrite(e);
  }, true);

  // A hidden tab pauses play; it resumes only when Play is pressed.
  document.addEventListener('visibilitychange', function () { if (document.hidden && st.playing) pause(); });
  // Off screen, the clock holds; back on screen, it runs on.
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver(function (es) {
      for (var k = 0; k < es.length; k++) st.inView = es[k].isIntersecting;
      if (!st.inView) hush();
      kick();
    }).observe(region);
  }

  var api = window.__tourPlay = {
    play: play, pause: pause, seek: seek,
    /** T-72: the sound on or off; with it off, the captions carry the tour. */
    sound: function (on) { return setSound(on === undefined ? true : on); },
    /** The clock's speed: 1 is real time. For checks and clips only. */
    rate: 1,
    state: function () {
      var b = st.stop >= 0 ? tl(st.stop).beats : [];
      return { on: st.on, playing: st.playing, stop: st.stop, t: st.t, beat: b.length ? beatAt(b, st.t) : -1,
        caption: cap.textContent, duration: st.stop >= 0 ? tl(st.stop).duration : 0, inView: st.inView, running: !!st.raf,
        // T-72: the voice. voiced: this stop plays by its voice. audioT and sounding are the <audio> element's own.
        sound: vo.sound && !vo.blocked, voiced: st.stop >= 0 && speaking(st.stop),
        audioT: audio ? audio.currentTime : 0, sounding: !!audio && !audio.paused && !audio.ended,
        note: noteEl ? noteEl.textContent : '' };
    },
    timeline: function () { return data; }
  };
  renderSound();
  render();
})();
`;
