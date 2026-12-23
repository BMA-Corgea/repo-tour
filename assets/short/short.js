/*
 * T-114: the phone clip, drawn. Every frame is a function of its time: seek(t) draws the whole picture for t and
 * nothing else moves it, so the recorder can ask for any frame in any order.
 *
 * The words on screen follow the phone's rules, and say() throws when one is broken (a page error fails the
 * recording): nothing in the top 7%, nothing in the bottom 17%, nothing in the right-hand 90 px of the lower half,
 * and code at 19 px or more.
 */
(() => {
  'use strict';
  const D = window.__short, W = 540, H = 960, DPR = 2;
  const TOP = Math.ceil(H * 0.07), FOOT = Math.floor(H * 0.83), RAIL = W - 90;
  const C = { bg: '#0a0f1e', card: '#131a2e', line: '#26304d', text: '#f2f5ff', soft: '#a9b4d0', dim: '#66718f', comment: '#8fa3c8', gold: '#ffcb47', coral: '#ff9b6a', sky: '#59d0ff', rose: '#ff7d8b', ink: '#0a0f1e' };
  const MONO = '"JetBrains Mono"', SANS = 'Inter', BIG = '"Inter Display"';
  const host = document.getElementById('short'), cv = host.querySelector('canvas'), cap = host.querySelector('.mk-cap');
  cv.width = W * DPR; cv.height = H * DPR;
  const g = cv.getContext('2d');

  // ---------------------------------------------------------------- time
  const T = D.timings, DUR = T.duration;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, k) => a + (b - a) * k;
  const io = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
  const out = (k) => 1 - (1 - k) ** 3;
  /** 0 to 1 over `d` seconds from time `a`, eased */
  const ramp = (t, a, d = 0.5, e = io) => e(clamp((t - a) / d));
  const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  /** when the voice reaches `word` in beat `b` (from 0); the beat's start when it never does */
  const cue = (b, word, nth = 0) => (T.beats[b].words.filter((w) => plain(w.w).startsWith(plain(word)))[nth] ?? T.beats[b]).start;

  // ---------------------------------------------------------------- drawing
  const font = (px, fam = SANS, wt = 600) => `${wt} ${px}px ${fam}`;
  function say(s, x, y, o = {}) {
    const { px = 20, fam = SANS, wt = fam === MONO ? 400 : fam === BIG ? 700 : 600, fill = C.text, a = 1, align = 'left', small = false, code = false } = o;
    if (a <= 0.004 || !s) return 0;
    g.font = font(px, fam, wt); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    const w = g.measureText(s).width, x0 = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
    if (a > 0.5 && !o.passing) {
      const broken = code && px < 19 ? `code at ${px} px` : !small && px < 17 ? `words at ${px} px` : y - px * 0.75 < TOP ? 'in the top 7%' : y > FOOT ? 'in the bottom 17%'
        : x0 < 8 || x0 + w > W - 8 ? 'off the side' : y > H / 2 && x0 + w > RAIL + 0.5 ? 'under the buttons on the right' : '';
      if (broken) throw new Error(`short: "${s}" is ${broken} (x ${Math.round(x0)} to ${Math.round(x0 + w)}, y ${Math.round(y)})`);
    }
    g.globalAlpha = clamp(a); g.fillStyle = fill; g.fillText(s, x0, y); g.globalAlpha = 1;
    return w;
  }
  function box(x, y, w, h, r, o = {}) {
    const { fill, stroke, a = 1, lw = 1.5, dash } = o;
    if (a <= 0.004 || w <= 0 || h <= 0) return;
    g.globalAlpha = clamp(a); g.beginPath(); g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.setLineDash(dash ?? []); g.stroke(); g.setLineDash([]); }
    g.globalAlpha = 1;
  }
  const num = (n) => Math.round(n).toLocaleString('en-US');

  // ---------------------------------------------------------------- the code card: the lines git gave
  const CODE = { px: 19, cw: 11.4, lh: 27, cols: 38, x: 66 };
  const ROWS = D.code.flatMap((range, i) => [
    ...(i ? [{ gap: true }] : []),
    ...range.flatMap(({ n, text }) => {
      const rows = [];
      for (let at = 0; at < text.length || !rows.length;) {
        let end = Math.min(text.length, at + CODE.cols);
        const space = text.lastIndexOf(' ', end);
        if (end < text.length && space > at + CODE.cols / 2) end = space + 1;      // wrap at a space when there is one
        rows.push({ n: rows.length ? null : n, line: n, at, text: text.slice(at, end) });
        at = Math.max(end, at + 1);
      }
      return rows;
    }),
  ]);
  const CARD_H = ROWS.reduce((h, r) => h + (r.gap ? 16 : CODE.lh), 24);
  /** `lit(line, column)`: a colour for that character, or null */
  function codeCard(y, a, lit = () => null) {
    if (a <= 0.004) return;
    box(16, y, W - 32, CARD_H, 14, { fill: C.card, stroke: C.line, a });
    let ty = y + 12;
    for (const r of ROWS) {
      if (r.gap) {                                                   // lines left out: a visible break
        for (let x = 30; x < W - 30; x += 12) box(x, ty + 7, 6, 2, 1, { fill: C.dim, a });
        ty += 16; continue;
      }
      if (r.n !== null) say(String(r.n), 52, ty + 20, { px: 14, fam: MONO, fill: C.dim, a, align: 'right', small: true });
      const comment = /^\s*(\/\/|\/?\*|#)/.test(D.code.flat().find((l) => l.n === r.line).text);
      for (let i = 0; i < r.text.length;) {                          // runs of one colour
        const col = lit(r.line, r.at + i); let j = i + 1;
        while (j < r.text.length && lit(r.line, r.at + j) === col) j++;
        say(r.text.slice(i, j), CODE.x + i * CODE.cw, ty + 20, { px: CODE.px, fam: MONO, wt: col ? 700 : 400, fill: col ?? (comment ? C.comment : C.text), a, code: true });
        i = j;
      }
      ty += CODE.lh;
    }
  }

  // ---------------------------------------------------------------- always on: what this is, and how far in
  const lineList = D.code.map((r) => (r.length > 1 ? `${r[0].n}-${r[r.length - 1].n}` : r[0].n)).join(', ');
  function credit(t) {
    const w = say(`${D.name} ${D.version}`, 20, 86, { px: 17, fill: C.text });
    say(`${D.license} license`, 20 + w + 12, 86, { px: 15, fill: C.soft, small: true });
    say(`${D.file}:${lineList} @ ${D.commit.slice(0, 7)}`, 20, 107, { px: 14, fam: MONO, fill: C.soft, small: true });
    box(20, 116, W - 40, 3, 1.5, { fill: C.line }); box(20, 116, (W - 40) * clamp(t / DUR), 3, 1.5, { fill: C.gold });
  }

  // ---------------------------------------------------------------- the pictures
  const ACTS = {
    /** Words hidden in a string: it is swept, picked from, spelled out, then matched with a dictionary's entries. Five beats. */
    'hidden-words'(act, b0) {
      const src = D.code.flat().find((l) => l.n === act.line).text, str = /(['"`])(.+)\1/.exec(src)[2], from = src.indexOf(str);
      const rows = []; { let i = 0; act.rows.forEach((n, r) => { for (let c = 0; c < n; c++) rows[i++] = { r, c }; }); }
      const words = act.words.map((w) => ({ ...w, i: str.indexOf(w.text) }));
      const wordAt = (i) => words.findIndex((w) => i >= w.i && i < w.i + w.text.length);
      const hue = (k) => (k % 2 ? C.gold : C.coral);                 // two words side by side never share a colour
      const PX = 38, CW = PX * 0.6, B = T.beats.slice(b0, b0 + 5).map((b) => b.start);
      const flash = (t, at, up = 0.12, hold = 0.25, down = 0.4) => Math.min(ramp(t, at, up), 1 - ramp(t, at + up + hold, down));
      const picks = [...act.example].map((ch) => str.indexOf(ch));
      const pickAt = (k) => lerp(B[1] + 0.55, B[2] - 0.7, k / (picks.length - 1));
      // when each word lights: in the hook as the sweep passes it, then as the voice says it
      const sweep = (r, c) => 0.12 + r * 0.38 + c * 0.018;
      const said = words.map((w) => (w.say ? cue(b0 + 2, w.say) - 0.08 : 0));
      words.forEach((w, k) => { if (!w.say) said[k] = (k ? said[k - 1] : cue(b0 + 2, 'like') - 0.5) + 0.35; });
      const entryY = (k) => 240 + k * 76;
      return (t) => {
        const small = ramp(t, B[1] - 0.1, 0.6), list = ramp(t, B[3] - 0.15, 0.7), point = (k) => ramp(t, B[4] + 0.15 + k * 0.17, 0.45);
        const quiet = ramp(t, B[1], 0.4), again = ramp(t, B[2], 0.3);
        codeCard(lerp(150, 134, small), small * (1 - list), (line, col) => {
          if (line !== act.line) return null;
          const k = wordAt(col - from);
          return k >= 0 && t > said[k] ? hue(k) : null;
        });
        // the picked ID
        const idA = Math.min(ramp(t, B[1] + 0.3, 0.3), 1 - ramp(t, B[2] - 0.15, 0.3));
        picks.forEach((p, k) => {
          const x = 24 + k * 19.6, on = ramp(t, pickAt(k), 0.22, out);
          box(x, 566, 16.6, 34, 4, { fill: C.card, stroke: C.line, a: idA, lw: 1 });
          if (on > 0) {
            const q = rows[p], x1 = 20 + q.c * CW, y1 = 386 + q.r * 46;
            const fly = ramp(t, pickAt(k), 0.34, io);
            say(str[p], lerp(x1, x + 1.6, fly), lerp(y1, 591, fly), { px: lerp(PX, 22, fly), fam: MONO, wt: 700, fill: C.sky, a: idA * on, passing: fly < 1 });
          }
        });
        // the string itself
        for (let i = 0; i < str.length; i++) {
          const { r, c } = rows[i], k = wordAt(i);
          const hookOn = k >= 0 ? ramp(t, sweep(r, c), 0.28) * (1 - quiet) : 0, sayOn = k >= 0 ? ramp(t, said[k] + (i - words[k].i) * 0.015, 0.2) * again : 0;
          const on = Math.max(hookOn, sayOn), glint = flash(t, sweep(r, c), 0.08, 0.02, 0.35);
          let x = 20 + c * CW, y = lerp(238 + r * 88, 386 + r * 46, small), px = PX, a = 1;
          y -= (hookOn * 8 + flash(t, k >= 0 ? said[k] : -9, 0.15, 0.1, 0.35) * 7) * (1 - list);
          const hit = t >= B[1] && t < B[2] ? Math.max(0, ...picks.map((p, n) => (p === i ? flash(t, pickAt(n), 0.06, 0.06, 0.3) : 0))) : 0;
          if (list > 0) {
            if (k < 0) a = 1 - ramp(t, B[3] - 0.15, 0.35);
            else {
              const j = i - words[k].i, fold = point(k);
              x = lerp(lerp(x, 22 + j * 15, list), 30, fold); y = lerp(y, entryY(k), list); px = lerp(PX, 25, list); a = 1 - fold;
            }
          }
          const base = t < B[1] ? C.soft : k < 0 && t > B[2] ? C.dim : C.text;
          say(str[i], x, y, { px, fam: MONO, wt: on > 0.5 || hit > 0.3 ? 700 : 400, fill: hit > 0.3 ? C.sky : on > 0.5 || (list > 0 && k >= 0) ? hue(k) : glint > 0.4 ? '#fff' : base, a, passing: list > 0 && list < 1 || a < 1 });
        }
        if (list <= 0) return;
        // brotli's dictionary: three real entries around each word, rolling to it
        const mine = ramp(t, cue(b0 + 3, 'browser') - 0.35, 0.6), LX = 246;
        box(LX - 14, 136, W - LX - 2, 456, 16, { fill: C.card, stroke: C.line, a: list });
        box(LX - 14, 136, W - LX - 2, 456, 16, { stroke: C.sky, a: mine, lw: 2.5 });
        say(act.dictionary, LX, 162, { px: 19, a: list });
        const nw = say(`${num(act.entries)} entries`, LX, 183, { px: 16, fill: C.soft, a: list, small: true });
        say('in your browser', LX + nw + 10, 183, { px: 16, fill: C.sky, a: list * mine, small: true });
        words.forEach((w, k) => {
          const near = act.near[w.entry], to = near.around.indexOf(w.entry), y = entryY(k);
          const roll = lerp(near.around.length - 1, to, ramp(t, B[3] + 0.2 + k * 0.22, 1.5, out)), landed = ramp(t, B[3] + 1.4 + k * 0.22, 0.3), hot = point(k);
          g.save(); g.beginPath(); g.rect(LX - 12, y - 45, W - LX - 6, 74); g.clip();
          near.around.forEach((e, j) => {
            const yy = y + (j - roll) * 24, me = j === to;
            const off = Math.abs(j - roll);
            if (off < 2) say(e, LX, yy, { px: 19, fam: MONO, wt: me && landed > 0.5 ? 700 : 400, fill: me && landed > 0.5 ? hue(k) : C.dim, a: list * (me ? 1 : 0.75) * clamp(2 - off), code: true, passing: !me || landed < 1 });
          });
          g.restore();
          if (hot > 0) {                                             // the word is gone; an arrow to its entry is left
            const x0 = 30, x1 = lerp(x0, LX - 22, hot), yy = y - 7;
            box(LX - 8, y - 21, w.entry.length * 11.4 + 14, 29, 7, { stroke: hue(k), a: hot, lw: 2 });
            g.strokeStyle = hue(k); g.fillStyle = hue(k); g.lineWidth = 3; g.lineCap = 'round';
            g.beginPath(); g.moveTo(x0, yy); g.lineTo(x1, yy); g.stroke();
            g.beginPath(); g.arc(x0, yy, 6, 0, 7); g.fill();
            g.beginPath(); g.moveTo(x1 + 9, yy); g.lineTo(x1 - 4, yy - 7); g.lineTo(x1 - 4, yy + 7); g.fill();
            const run = ((t - B[4]) * 0.9 + k * 0.23) % 1;
            if (hot === 1) { g.globalAlpha = 0.9; g.fillStyle = '#fff'; g.beginPath(); g.arc(lerp(x0, x1, run), yy, 4, 0, 7); g.fill(); g.globalAlpha = 1; }
          }
        });
      };
    },

    /** The same characters in other orders, and what each order weighs. Three beats: the others, theirs, the difference. */
    'order-sizes'(act, b0) {
      const B = T.beats.slice(b0, b0 + 3).map((b) => b.start), PX = 21, CW = PX * 0.6, X0 = 20, SCALE = 424 / act.others;
      const two = (s, y, o) => { say(s.slice(0, 32), X0, y, { px: PX, fam: MONO, code: true, ...o }); say(s.slice(32), X0, y + 28, { px: PX, fam: MONO, code: true, ...o }); };
      const src = D.code.flat().find((l) => l.n === act.line).text, str = /(['"`])(.+)\1/.exec(src)[2];
      return (t) => {
        const a = ramp(t, B[0] - 0.1, 0.4), grow = ramp(t, cue(b0, 'nearly') - 0.2, 1.1), tried = ramp(t, B[0] + 0.1, cue(b0, 'nearly') - B[0], (k) => k);
        const mid = 96 * (1 - ramp(t, B[1] - 0.35, 0.55)), n = act.tried * tried, theirs = ramp(t, B[1] - 0.15, 0.4), g2 = ramp(t, B[1] + 0.1, 0.7), saved = ramp(t, cue(b0 + 2, 'twenty') - 0.15, 0.45);
        say('random orders', X0, 166 + mid, { px: 25, fam: BIG, a });
        say(num(n), W - 24, 166 + mid, { px: 25, fam: MONO, wt: 700, fill: C.rose, a, align: 'right' });
        two(act.orders[Math.min(act.orders.length - 1, Math.floor(tried * (act.orders.length - 0.01)))], 202 + mid, { fill: C.soft, a });
        box(X0, 252 + mid, act.others * SCALE * grow, 58, 8, { fill: C.rose, a });
        // a bar's number is never seen part way: it comes up whole, as the bar arrives
        if (grow > 0.8) say(`${num(act.others)} bytes`, X0 + act.others * SCALE * grow - 12, 293 + mid, { px: 38, fam: BIG, fill: C.ink, a: a * clamp((grow - 0.8) * 5), align: 'right' });
        say(`${act.same} of the ${num(act.tried)} came to exactly ${act.others}`, X0, 338 + mid, { px: 17, fill: C.soft, a: ramp(t, cue(b0, 'nearly') + 0.9, 0.4) });
        if (theirs <= 0) return;
        const dy = (1 - theirs) * 26;
        say('their order', X0, 400 + dy, { px: 25, fam: BIG, a: theirs });
        // their order, the words in it lit
        for (let i = 0; i < str.length; i++) {
          const lit = act.words.findIndex((w) => i >= str.indexOf(w) && i < str.indexOf(w) + w.length);
          say(str[i], X0 + (i % 32) * CW, 436 + dy + (i > 31 ? 28 : 0), { px: PX, fam: MONO, wt: lit < 0 ? 400 : 700, fill: lit < 0 ? C.soft : lit % 2 ? C.gold : C.coral, a: theirs, code: true });
        }
        const w2 = act.theirs * SCALE * g2;
        box(X0, 486, w2, 58, 8, { fill: C.gold, a: theirs });
        if (g2 > 0.8) say(`${num(act.theirs)} bytes`, X0 + w2 - 12, 527, { px: 38, fam: BIG, fill: C.ink, a: theirs * clamp((g2 - 0.8) * 5), align: 'right' });
        if (saved > 0) {
          const gx = X0 + act.theirs * SCALE, gw = (act.others - act.theirs) * SCALE, beat = 0.5 + 0.5 * Math.sin((t - B[2]) * 5);
          box(gx + 3, 487, (gw - 4) * saved, 56, 8, { stroke: C.sky, a: 0.6 + 0.4 * beat, lw: 2.5, dash: [6, 5] });
          say(`${act.others - act.theirs} bytes saved`, X0 + 424, 578, { px: 27, fam: BIG, fill: C.sky, a: saved, align: 'right' });
        }
        say(act.measured, X0, 606, { px: 14, fill: C.soft, a: theirs, small: true });
      };
    },

    /** The end card: who made it, where it is, and that the voice is synthetic. */
    end(_act, b0) {
      const b = T.beats[b0].start;
      return (t) => {
        const a = ramp(t, b - 0.15, 0.35), k = (d) => ramp(t, b + d, 0.45, out), up = (d) => (1 - k(d)) * 18;
        const name = 'repo-tour', px = 78;
        say('Made with', W / 2, 300 + up(0), { px: 28, fill: C.soft, a, align: 'center' });
        g.font = font(px, BIG, 700); const w = g.measureText(name).width;
        // the tour's own move: the highlight sweeps in behind the line
        box(W / 2 - w / 2 - 18, 322, (w + 36) * ramp(t, b + 0.25, 0.7), 88, 14, { fill: '#2a2410', stroke: C.gold, a, lw: 2 });
        say(name, W / 2, 389, { px, fam: BIG, a: k(0.1), align: 'center' });
        say('free and open source', W / 2, 456 + up(0.35), { px: 28, a: k(0.35), align: 'center' });
        say('github.com/BMA-Corgea/repo-tour', W / 2 - 34, 540 + up(0.55), { px: 21, fam: MONO, wt: 700, fill: C.gold, a: k(0.55), align: 'center' });
        say('synthetic voice', W / 2 - 34, 580, { px: 16, fill: C.soft, a: k(0.7), align: 'center', small: true });
      };
    },
  };

  const acts = D.acts.map((act) => {
    const make = ACTS[act.kind];
    if (!make) throw new Error(`short: no picture is called "${act.kind}" (there are ${Object.keys(ACTS).join(', ')})`);
    const b0 = act.beats[0] - 1, end = act.beats[1];
    return { from: b0 ? T.beats[b0].start - 0.15 : 0, to: end < T.beats.length ? T.beats[end].start - 0.15 : Infinity, draw: make(act, b0) };
  });
  // the first caption is there from the first frame; each other one comes with its first word
  const beats = D.captions.map((c, i) => ({ t: i ? T.beats[c.beat].words[c.word]?.start ?? T.beats[c.beat].start : 0, text: c.text }));

  function draw(t) {
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
    const glow = g.createRadialGradient(W / 2, 330, 40, W / 2, 330, 620);
    glow.addColorStop(0, '#16204a'); glow.addColorStop(1, 'rgba(10,15,30,0)');
    g.fillStyle = glow; g.fillRect(0, 0, W, H);
    // an act leaves in a fifth of a second as the next comes in
    for (const act of acts) {
      if (t < act.from || t >= act.to) continue;
      act.draw(t);
      const veil = act.to === Infinity ? 0 : clamp((t - act.to + 0.18) / 0.18);
      if (veil > 0) { g.globalAlpha = veil; g.fillStyle = '#0e1530'; g.fillRect(0, 120, W, 500); g.globalAlpha = 1; }
    }
    credit(t);
    let i = beats.length - 1;
    while (i > 0 && t < beats[i].t - 0.05) i--;
    cap.textContent = beats[i].text;
    cap.style.opacity = i ? String(lerp(0.2, 1, clamp((t - beats[i].t + 0.05) / 0.12))) : '1';
  }

  const ready = Promise.all([font(20), font(20, BIG, 700), font(20, MONO, 400), font(20, MONO, 700)].map((f) => document.fonts.load(f))).then((got) => {
    if (got.some((f) => !f.length)) throw new Error('short: a font did not load');
    for (const b of beats) {
      cap.textContent = b.text;
      const lines = Math.round(cap.getBoundingClientRect().height / 39);
      if (lines > 3) throw new Error(`short: the caption "${b.text}" is ${lines} lines, and a phone gets 3`);
    }
  });
  const player = {
    duration: DUR, playing: false, scene: { id: 'short', beats, narration: true }, pause() {},
    async seek(t) { await ready; draw(t); },
  };
  window.MotionKit = { ...(window.MotionKit ?? {}), players: { ...(window.MotionKit?.players ?? {}), short: player } };
  ready.then(() => draw(0));
})();
