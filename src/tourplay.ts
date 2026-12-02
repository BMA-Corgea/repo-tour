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
 * Captions are this module's whole voice: no sound of any kind.
 *
 * THE BEAT SHAPE (what the narration ticket, T-72, re-times):
 *   window.__PLAY__ = [{ duration, beats: [{ t, text }] }]   one entry per stop, in tour order
 * `t` is the beat's start, in seconds from the moment the stop's move starts; the first beat is
 * at 0. `duration` is the stop's length on the clock. The kit's narration timings map onto it one
 * to one: `t` = the voice's beats[i].start minus the stop's start, `duration` = the voice's
 * length.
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
 * with a moment to look up), never less than 2.2 s and never more than 7 s. A beat is about 120
 * characters at most (two short subtitle lines), and a stop has 1 to 6 beats.
 */
export const BEAT_TIMING = { baseS: 1.2, perWordS: 0.3, floorS: 2.2, ceilingS: 7, maxChars: 120, maxBeats: 6 } as const;

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;

/** How long a beat is held on screen, in seconds. */
export function holdFor(text: string): number {
  const { baseS, perWordS, floorS, ceilingS } = BEAT_TIMING;
  return Math.min(ceilingS, Math.max(floorS, baseS + perWordS * words(text)));
}

/** Splits a piece at the clause break nearest its middle, until each part fits. */
function splitLong(s: string, max: number): string[] {
  if (s.length <= max) return [s];
  const breaks: number[] = [];
  const re = /(?:[,;:]|\s[—–-])\s/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) breaks.push(m.index + m[0].length);
  if (!breaks.length) return [s];
  const mid = s.length / 2;
  const at = breaks.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a));
  const head = s.slice(0, at).trim(), tail = s.slice(at).trim();
  if (!head || !tail) return [s];
  return [...splitLong(head, max), ...splitLong(tail, max)];
}

/** A stop's text cut into caption pieces: sentences, long ones cut at a clause, short ones joined. */
export function captionTexts(text: string): string[] {
  const { maxChars, maxBeats } = BEAT_TIMING;
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return [];
  const sentences = flat.split(/(?<=[.!?…]["'”’)\]]*)\s+(?=["'“‘(\[`<&*_]?[A-Z0-9])/);
  const pieces = sentences.flatMap((s) => splitLong(s, maxChars));
  // join a short piece to its neighbour while the two still make one short beat
  const joined: string[] = [];
  for (const p of pieces) {
    const last = joined[joined.length - 1];
    if (last !== undefined && last.length + 1 + p.length <= maxChars && (last.length < 50 || p.length < 50)) {
      joined[joined.length - 1] = `${last} ${p}`;
    } else joined.push(p);
  }
  // at most maxBeats: merge the neighbouring pair that makes the shortest beat
  while (joined.length > maxBeats) {
    const pair = (i: number): number => (joined[i] ?? '').length + (joined[i + 1] ?? '').length;
    let best = 0;
    for (let i = 1; i < joined.length - 1; i++) if (pair(i) < pair(best)) best = i;
    joined.splice(best, 2, `${joined[best] ?? ''} ${joined[best + 1] ?? ''}`);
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

/** Play's clock for a whole tour: each stop's short text (`summary`, else `text`) as beats. */
export function playTimeline(steps: ReadonlyArray<{ title?: string; text?: string; summary?: string }>): StopTimeline[] {
  return steps.map((s) => captionBeats(s.summary || s.text || '', s.title || ''));
}

/** The play region: under the stage, and stuck to the bottom of the window when the stage is taller. */
export const TOUR_PLAY_CSS = `
.tplay { position:sticky; bottom:0; z-index:3; display:flex; align-items:flex-start; gap:12px;
  margin-top:10px; padding:10px 12px; background:var(--bg); border:1px solid var(--line); border-radius:6px; }
.tplay .btn { flex:none; min-width:92px; }
.tplay .tcap { margin:0; flex:1; min-width:0; font-size:16px; line-height:1.45; color:var(--ink);
  white-space:pre-wrap; overflow-wrap:anywhere; }
.tplay .tcap:empty { display:none; }
.tplay .thint { margin:0; align-self:center; color:var(--muted); font-size:13px; }
.tplay.on .thint { display:none; }
@media (prefers-reduced-motion: reduce) { .tplay .btn { transition:none; } }
`;

/** The play region's markup. Fixed text only: the captions are written by the script, as text. */
export const TOUR_PLAY_HTML = `<div class="tplay" id="tplay">
    <button class="btn primary" id="tplaybtn" type="button" aria-label="Play">▶ Play</button>
    <p class="tcap" id="tcap" aria-live="polite"></p>
    <p class="thint" id="thint">Play runs the tour by itself, with captions. Pause, Back and Next work while it plays.</p>
  </div>`;

/** The timeline. Defines `window.__tourPlay`; reads `window.__PLAY__` and drives `window.__tour`. */
export const TOUR_PLAY_SCRIPT = `
(function () {
  var data = window.__PLAY__ || [];
  var region = document.getElementById('tplay');
  var btn = document.getElementById('tplaybtn');
  var cap = document.getElementById('tcap');
  if (!region || !btn || !cap) return;

  // on: play has been started in this visit to the tour, so captions show. t: seconds into the stop.
  var st = { on: false, playing: false, stop: -1, t: 0, raf: 0, last: 0, inView: true };
  var pendingT = null;   // a seek's t, taken up when its stop shows
  var shown = null;
  function tour() { return window.__tour; }
  function tl(n) { return data[n] || { duration: 0, beats: [] }; }
  function beatAt(beats, t) { var i = 0; for (var j = 0; j < beats.length; j++) if (t >= beats[j].t) i = j; return i; }
  function clampT(n, t) { var d = tl(n).duration; t = +t || 0; return t < 0 ? 0 : (t > d ? d : t); }
  function atEnd() { return st.stop === data.length - 1 && st.t >= tl(st.stop).duration; }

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
    if (!st.playing || !st.inView || document.hidden) return;
    var d = tl(st.stop).duration;
    if (st.last) st.t = Math.min(d, st.t + Math.min(0.1, (now - st.last) / 1000) * (api.rate > 0 ? api.rate : 1));
    st.last = now;
    // a stop ends when its words have been read and its move has come to rest
    if (st.t >= d && !tour().moving()) {
      if (st.stop >= data.length - 1) { st.playing = false; st.t = d; }   // rests on the end
      else go(st.stop + 1, true);
    }
    render();
    if (st.playing && !st.raf) st.raf = requestAnimationFrame(frame);
  }
  function go(n, motion) {
    // the tour says where it went (tour:stop, below), which is what play follows
    tour().go(n, { motion: motion }).then(null, function () {});
  }

  // Every move the tour makes, whoever asked for it (play, Back, Next, a chapter, End tour).
  document.addEventListener('tour:stop', function (e) {
    var n = e.detail ? e.detail.index : -1;
    if (n < 0) { st.on = false; st.playing = false; st.stop = -1; st.t = 0; pendingT = null; halt(); render(); return; }
    st.stop = n;
    st.t = pendingT === null ? 0 : clampT(n, pendingT);
    pendingT = null;
    st.last = 0;
    render();
    kick();
  });

  function play() {
    st.on = true;
    st.playing = true;
    var idx = tour().index();
    if (idx < 0 || atEnd()) { st.stop = -1; render(); go(0, true); return api; }   // from the start
    if (st.stop !== idx) { st.stop = idx; st.t = 0; }
    render();
    kick();
    return api;
  }
  function pause() { st.playing = false; halt(); render(); return api; }
  /**
   * A jump to stop n at t seconds into it, with no motion. Playing or paused stays as it was.
   * Returns a promise of play's state, resolved once the page has settled on that stop and beat:
   * the tour's own go(n, {motion: false}) promise, then the caption set. A clip recorder seeks
   * frame by frame and awaits each one. No stop n rejects with a RangeError, as go() does.
   */
  function seek(n, t) {
    if (typeof n !== 'number' || n % 1 !== 0 || n < 0 || n >= data.length) return Promise.reject(new RangeError('no stop ' + n));
    st.on = true;
    if (n === tour().index() && n === st.stop) {
      tour().seek();
      st.t = clampT(n, t); st.last = 0; render(); kick();
      return Promise.resolve(api.state());
    }
    pendingT = t;
    return tour().go(n, { motion: false }).then(function () { render(); return api.state(); });
  }

  btn.addEventListener('click', function () { st.playing ? pause() : play(); });

  // A hidden tab pauses play; it resumes only when Play is pressed.
  document.addEventListener('visibilitychange', function () { if (document.hidden && st.playing) pause(); });
  // Off screen, the clock holds; back on screen, it runs on.
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver(function (es) {
      for (var k = 0; k < es.length; k++) st.inView = es[k].isIntersecting;
      kick();
    }).observe(region);
  }

  var api = window.__tourPlay = {
    play: play, pause: pause, seek: seek,
    /** The clock's speed: 1 is real time. For checks and clips only. */
    rate: 1,
    state: function () {
      var b = st.stop >= 0 ? tl(st.stop).beats : [];
      return { on: st.on, playing: st.playing, stop: st.stop, t: st.t, beat: b.length ? beatAt(b, st.t) : -1,
        caption: cap.textContent, duration: st.stop >= 0 ? tl(st.stop).duration : 0, inView: st.inView, running: !!st.raf };
    },
    timeline: function () { return data; }
  };
  render();
})();
`;
