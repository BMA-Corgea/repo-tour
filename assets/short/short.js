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
  const CODE = { px: 19, cw: 11.4, lh: 27, cols: 39, x: 66 };
  /** the lines as rows of the card, wrapped; `level` drops the indent they all share */
  const rowsOf = (code, level = false) => { const cut = level ? Math.min(...code.flat().filter((l) => l.text.trim()).map((l) => /^\s*/.exec(l.text)[0].length)) : 0; return code.flatMap((range, i) => [
    ...(i ? [{ gap: true }] : []),
    ...range.flatMap(({ n, text: whole }) => {
      const rows = [], text = whole.slice(cut), comment = /^\s*(\/\/|\/?\*|#)/.test(whole);
      for (let at = 0; at < text.length || !rows.length;) {
        let end = Math.min(text.length, at + CODE.cols);
        const space = text.lastIndexOf(' ', end);
        if (end < text.length) {                                     // wrap at a space, or after a mark: not inside a name when it can be helped
          const mark = /^.*[^\w\s](?=\w)/.exec(text.slice(at, end + 1))?.[0].length ?? 0;
          if (space > at + CODE.cols / 2) end = space + 1; else if (mark > CODE.cols / 2) end = at + mark;
        }
        rows.push({ n: rows.length ? null : n, line: n, at: at + cut, comment, text: text.slice(at, end) });
        at = Math.max(end, at + 1);
      }
      return rows;
    }),
  ]); };
  const heightOf = (rows) => rows.reduce((h, r) => h + (r.gap ? 16 : CODE.lh), 24);
  const ROWS = rowsOf(D.code), CARD_H = heightOf(ROWS);
  /**
   * `lit(line, column)`: a colour for that character, or null. With `run`, a recorded call's code: `run.ran(line)` is how
   * far that line has lit, 0 to 1, and a line at 0 is dim; `run.now` is the line the reader's place is on.
   */
  function codeCard(y, a, lit = () => null, rows = ROWS, run = null) {
    if (a <= 0.004) return;
    box(16, y, W - 32, heightOf(rows), 14, { fill: C.card, stroke: C.line, a });
    let ty = y + 12;
    for (const r of rows) {
      if (r.gap) {                                                   // lines left out: a visible break
        for (let x = 30; x < W - 30; x += 12) box(x, ty + 7, 6, 2, 1, { fill: C.dim, a });
        ty += 16; continue;
      }
      const on = run ? run.ran(r.line) : 1;
      if (run && on > 0) {
        box(18, ty, (W - 36) * on, CODE.lh, 0, { fill: '#2a2410', a }); box(18, ty, 4, CODE.lh, 0, { fill: C.gold, a: a * on });
        if (run.now === r.line) box(18, ty, W - 36, CODE.lh, 0, { fill: C.gold, a: a * 0.16 });
      }
      if (r.n !== null) say(String(r.n), 52, ty + 20, { px: 14, fam: MONO, fill: run && on > 0.5 ? C.soft : C.dim, a, align: 'right', small: true });
      for (let i = 0; i < r.text.length;) {                          // runs of one colour
        const col = lit(r.line, r.at + i); let j = i + 1;
        while (j < r.text.length && lit(r.line, r.at + j) === col) j++;
        say(r.text.slice(i, j), CODE.x + i * CODE.cw, ty + 20, { px: CODE.px, fam: MONO, wt: col ? 700 : 400, fill: col ?? (run && on < 0.5 ? C.dim : r.comment ? C.comment : C.text), a, code: true });
        i = j;
      }
      ty += CODE.lh;
    }
  }

  // ---------------------------------------------------------------- always on: what this is, and how far in
  const cut = (p, fits) => { while (!fits(p) && /[/]/.test(p.replace(/^…[/]/, ''))) p = `…/${p.replace(/^…[/]/, '').replace(/^[^/]*[/]/, '')}`; return p; };
  const placeOf = (file, code) => {
    const lineList = code.map((r) => (r.length > 1 ? `${r[0].n}-${r[r.length - 1].n}` : r[0].n)).join(', ');
    // a path too long for the line loses its first folders, and says so
    const room = Math.floor((W - 40) / 8.4) - `:${lineList} @ 1234567`.length;
    return `${cut(file, (p) => p.length <= room)}:${lineList}`;
  };
  const PLACE = placeOf(D.file, D.code);
  function credit(t, place) {
    const w = say(D.version ? `${D.name} ${D.version}` : D.name, 20, 86, { px: 17, fill: C.text });
    g.font = font(15);
    const terms = D.license ? `${D.license} license` : `license: see ${cut(D.licenseFile, (p) => 20 + w + 12 + g.measureText(`license: see ${p}`).width <= W - 20)}`;
    say(terms, 20 + w + 12, 86, { px: 15, fill: C.soft, small: true });
    say(`${place} @ ${D.commit.slice(0, 7)}`, 20, 107, { px: 14, fam: MONO, fill: C.soft, small: true });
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
      // "the order makes no difference": the characters go through orders that were really tried, then slide into theirs
      const settle = cue(b0 + 2, 'arranged') - 0.15, hops = Math.max(1, Math.round((settle - 0.1 - B[2]) / 0.5)), step = (settle - B[2]) / hops;
      const slotIn = Array.from({ length: hops }, (_, h) => [...str].map((ch) => act.orders[h].indexOf(ch)));
      const place = (i, t) => {
        const own = rows[i];
        if (t <= B[2] || t >= settle + 1.2) return own;
        const h = Math.min(hops, Math.floor((t - B[2]) / step)), a = h ? rows[slotIn[h - 1][i]] : own;
        const b = h < hops ? rows[slotIn[h][i]] : own, k = h < hops ? ramp(t, B[2] + h * step, step * 0.86) : ramp(t, settle + own.c * 0.018, 0.75);
        return { r: lerp(a.r, b.r, k), c: lerp(a.c, b.c, k), moving: k > 0 && k < 1 };
      };
      // once a word is on screen it takes its turn, one after another, for as long as the voice stays with them
      const turn = (t, from, to, k, each) => { const at = (t - from) / each; return t < from || t > to || Math.floor(at) % words.length !== k ? 0 : Math.sin(Math.PI * (at % 1)); };
      const landedAll = B[3] + 1.7 + (words.length - 1) * 0.22, pointed = B[4] + 0.6 + (words.length - 1) * 0.17;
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
          const { r, c } = rows[i], k = wordAt(i), now = place(i, t);
          const hookOn = k >= 0 ? ramp(t, sweep(r, c), 0.28) * (1 - quiet) : 0, sayOn = k >= 0 ? ramp(t, said[k] + (i - words[k].i) * 0.015, 0.2) * again : 0;
          const on = Math.max(hookOn, sayOn), glint = flash(t, sweep(r, c), 0.08, 0.02, 0.35);
          let x = 20 + now.c * CW, y = lerp(238 + now.r * 88, 386 + now.r * 46, small), px = PX, a = 1;
          if (k >= 0) y -= 13 * turn(t, 1.62, B[1] - 0.05, k, 0.37);
          y -= (hookOn * 8 + flash(t, k >= 0 ? said[k] : -9, 0.15, 0.1, 0.35) * 7) * (1 - list);
          const hit = t >= B[1] && t < B[2] ? Math.max(0, ...picks.map((p, n) => (p === i ? flash(t, pickAt(n), 0.06, 0.06, 0.3) : 0))) : 0;
          if (list > 0) {
            if (k < 0) a = 1 - ramp(t, B[3] - 0.15, 0.35);
            else {
              const j = i - words[k].i, fold = point(k);
              x = lerp(lerp(x, 22 + j * 15, list), 30, fold); y = lerp(y, entryY(k), list); px = lerp(PX, 25, list); a = 1 - fold;
            }
          }
          const base = t < B[1] ? C.soft : k < 0 && t > settle + 1 ? C.dim : C.text;
          if (hit > 0) box(x - 1, y - 32, CW + 2, 42, 6, { fill: C.sky, a: hit });
          say(str[i], x, y, { px, fam: MONO, wt: on > 0.5 || hit > 0.3 ? 700 : 400, fill: hit > 0.3 ? C.ink : on > 0.5 || (list > 0 && k >= 0) ? hue(k) : glint > 0.4 ? '#fff' : base, a, passing: now.moving || list > 0 && list < 1 || a < 1 });
        }
        if (list <= 0) return;
        // brotli's dictionary: three real entries around each word, rolling to it
        const mine = ramp(t, cue(b0 + 3, 'browser') - 0.35, 0.6), LX = 246;
        box(LX - 14, 136, W - LX - 2, 456, 16, { fill: C.card, stroke: C.line, a: list });
        box(LX - 14, 136, W - LX - 2, 456, 16, { stroke: C.sky, a: mine, lw: 2.5 });
        say(act.dictionary, LX, 162, { px: 19, a: list });
        const nw = say(`${num(act.entries)} entries`, LX, 183, { px: 16, fill: C.soft, a: list, small: true });
        say('in your browser', LX + nw + 10, 183, { px: 16, fill: C.sky, a: list * mine, small: true });
        // your browser has the copy: the light goes down the whole dictionary
        const own = cue(b0 + 3, 'browser') - 0.1, down = clamp((t - own) / 1.1);
        if (down > 0 && down < 1) { g.save(); g.beginPath(); g.roundRect(LX - 14, 136, W - LX - 2, 456, 16); g.clip(); box(LX - 14, lerp(60, 600, down), W - LX - 2, 90, 0, { fill: C.sky, a: 0.22 }); g.restore(); }
        words.forEach((w, k) => {
          const near = act.near[w.entry], to = near.around.indexOf(w.entry), y = entryY(k);
          const roll = lerp(near.around.length - 1, to, ramp(t, B[3] + 0.2 + k * 0.22, 1.5, out)), landed = ramp(t, B[3] + 1.4 + k * 0.22, 0.3), hot = point(k);
          // the word and its entry, matched: both light together, word after word, and later the entry its arrow reaches
          const match = turn(t, landedAll, B[4], k, 0.5), reached = turn(t, pointed, Infinity, k, 0.42);
          if (match > 0) box(16, y - 26, w.text.length * 15 + 12, 37, 8, { stroke: hue(k), a: match, lw: 2.5 });
          if (match + reached > 0) box(LX - 8, y - 21, w.entry.length * 11.4 + 14, 29, 7, { fill: hue(k), a: 0.42 * Math.max(match, reached) });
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
      // every random order that was tried, one mark each, by the size it came to
      const tally = Object.entries(act.sizes).map(([size, n]) => [Number(size), n]).sort((x, y) => x[0] - y[0]).flatMap(([size, n]) => Array(n).fill(size));
      const spans = act.words.map((w) => ({ i: str.indexOf(w), n: w.length }));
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
        const marked = clamp((t - cue(b0, 'nearly') - 0.7) / (B[1] - 0.35 - cue(b0, 'nearly') - 0.7)) * tally.length, gone = 1 - ramp(t, B[1] - 0.35, 0.25);
        if (gone > 0) for (let i = 0; i < Math.floor(marked); i++) box(X0 + (i % 50) * 8.5, 458 + Math.floor(i / 50) * 7, 6.5, 5, 1, { fill: tally[i] === act.others ? C.rose : C.sky, a: gone * a });
        if (theirs <= 0) return;
        const dy = (1 - theirs) * 26;
        // the words in their order take turns: as the size is said, and again on "spelling"
        spans.forEach((w, k) => {
          const from = t < B[2] ? cue(b0 + 1, 'one') - 0.1 : cue(b0 + 2, 'basically') + 0.1, at = (t - from) / 0.36;
          if (at < 0 || Math.floor(at) % spans.length !== k) return;
          for (let i = w.i; i < w.i + w.n;) {                        // a word can run over the end of a row
            const n = Math.min(w.i + w.n - i, 32 - (i % 32));
            box(X0 + (i % 32) * CW - 2, 417 + (i > 31 ? 28 : 0), n * CW + 4, 26, 5, { fill: k % 2 ? C.gold : C.coral, a: 0.5 * Math.sin(Math.PI * (at % 1)) });
            i += n;
          }
        });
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
          // the bytes saved, one block each, dropping into the gap
          const n = act.others - act.theirs, gx = X0 + act.theirs * SCALE + 4, cols = 5, per = (n * SCALE - 4) / cols, high = 58 / Math.ceil(n / cols), last = T.beats[b0 + 2].end - 0.45;
          for (let i = 0; i < n; i++) {
            const k = ramp(t, lerp(cue(b0 + 2, 'twenty') - 0.1, last, i / n), 0.22, out);
            box(gx + (i % cols) * per, 486 + Math.floor(i / cols) * high - (1 - k) * 30, per - 2, high - 2, 2.5, { fill: C.sky, a: k });
          }
          say(`${act.others - act.theirs} bytes saved`, X0 + 424, 578, { px: 27, fam: BIG, fill: C.sky, a: saved, align: 'right' });
        }
        say(act.measured, X0, 606, { px: 14, fill: C.soft, a: theirs, small: true });
      };
    },

    /**
     * A counter that goes up by chance, from a real run: hits against one byte, the roll each hit makes, the run as a
     * curve, and keys told apart by their counters. Six beats. Only values the run took are ever shown.
     */
    'lucky-counter'(act, b0) {
      const B = T.beats.slice(b0, b0 + 7).map((b) => b.start), steps = act.steps, full = act.fullAt, L = 20, WIDE = 424;
      const after = (hit) => { let c = act.start; for (const [h, v] of steps) { if (h > hit) break; c = v; } return c; };
      const odds = (c) => 1 / (Math.max(0, c - act.start) * act.factor + 1);
      const lines = act.lines;
      const byte = (y, c, a, hot) => { for (let i = 0; i < 8; i++) {
        const on = (c >> (7 - i)) & 1, x = L + i * 54;
        box(x, y, 48, 58, 8, { fill: on ? C.gold : C.card, stroke: on ? C.gold : C.line, a });
        say(on ? '1' : '0', x + 24, y + 41, { px: 32, fam: MONO, wt: 700, fill: on ? C.ink : C.dim, a, align: 'center' });
      } if (hot > 0) box(L - 5, y - 5, 436, 68, 12, { stroke: C.coral, a: hot, lw: 3 }); };
      // beat 3 plays the run's first rolls one at a time, up to the first lucky one; beat 4 goes on through the rest, faster
      const lucky = act.rolls.findIndex((r, i) => i > 0 && r[1] > act.rolls[i - 1][1]), t3 = B[2] + 0.35, t4 = cue(b0 + 2, 'low') - 0.1;
      const rollAt = (i) => (i <= lucky ? lerp(t3, t4, i / lucky) : lerp(B[3] + 0.1, B[4] - 0.7, (i - lucky) / (act.rolls.length - lucky)));
      return (t) => {
        const codeA = Math.min(ramp(t, B[2] - 0.15, 0.4), 1 - ramp(t, B[4] - 0.2, 0.35));
        // ---- beats 1 and 2: every hit of the run against the byte
        const open = 1 - ramp(t, B[2] - 0.25, 0.25);
        if (open > 0) {
          const hit = Math.round(t < B[1] ? full * clamp((t + 0.25) / (B[1] - 0.1)) : lerp(full, act.hits, clamp((t - B[1] + 0.1) / (B[2] - B[1])))), c = after(hit);
          say('hits', L, 190, { px: 28, fam: BIG, fill: C.soft, a: open });
          say(num(hit), L, 272, { px: 84, fam: BIG, a: open });
          say('one byte', L, 356, { px: 28, fam: BIG, fill: C.soft, a: open });
          const pin = c === 255 ? 0.5 + 0.5 * Math.sin((t - B[1]) * 7) : 0;
          byte(376, c, open, pin);
          say(`= ${c}`, L, 528, { px: 70, fam: BIG, fill: C.gold, a: open });
          box(L, 556, WIDE, 34, 8, { fill: C.card, stroke: C.line, a: open }); box(L, 556, WIDE * c / 255, 34, 8, { fill: C.gold, a: open });
          say(c === 255 ? 'full' : '', L + WIDE - 12, 580, { px: 20, fill: C.ink, a: open, align: 'right' });
        }
        // ---- beats 3 and 4: the code, and the rolls it makes
        const chance = cue(b0 + 3, 'smaller') - 0.1;
        if (codeA > 0) {
          codeCard(132, codeA, (line) => (line === lines.roll && t >= B[2] && t < cue(b0 + 2, 'only') ? C.sky : line === lines.up && t >= cue(b0 + 2, 'only') && t < B[3] ? C.gold : line === lines.chance && t >= B[3] ? C.coral : null));
          let i = -1; while (i + 1 < act.rolls.length && rollAt(i + 1) <= t) i++;
          const y = 132 + CARD_H, now = act.rolls[Math.max(0, i)], was = i > 0 ? act.rolls[i - 1][1] : act.start, up = i >= 0 && now[1] > was;
          const c = i < 0 ? act.start : now[1], since = i < 0 ? 0 : t - rollAt(i);
          say('hit', L, y + 42, { px: 24, fam: BIG, fill: C.soft, a: codeA }); say(String(i < 0 ? 1 : now[0]), L + 46, y + 42, { px: 34, fam: BIG, a: codeA });
          say('counter', L + 178, y + 42, { px: 24, fam: BIG, fill: C.soft, a: codeA });
          say(String(c), L + 290, y + 42 - (up ? Math.sin(Math.PI * clamp(since / 0.35)) * 12 : 0), { px: 34, fam: BIG, fill: C.gold, a: codeA });
          // the roll: it lands somewhere from 0 to 1, and only the gold part, as wide as the odds, counts
          const p = odds(was), ry = y + 62, tall = 62;
          box(L, ry, WIDE, tall, 10, { fill: C.card, stroke: C.line, a: codeA });
          box(L, ry, Math.max(3, WIDE * p), tall, Math.min(10, WIDE * p / 2), { fill: C.gold, a: codeA * (up ? 1 : 0.75) });
          for (let j = Math.max(0, i - 5); j <= i; j++) {
            const r = act.rolls[j][2], age = (i - j) + clamp(since / 0.3), won = act.rolls[j][1] > (j ? act.rolls[j - 1][1] : act.start), drop = j === i ? out(clamp(since / 0.16)) : 1;
            const x = clamp(L + WIDE * r, L + 13, L + WIDE - 13);
            g.globalAlpha = codeA * clamp(1.05 - age * 0.2); g.fillStyle = won ? C.coral : C.sky; g.beginPath(); g.arc(x, ry + tall / 2 - (1 - drop) * 40, j === i ? 13 : 10, 0, 7); g.fill(); g.globalAlpha = 1;
          }
          const later = t < chance ? 0 : 1;
          if (!later) say(`the gold part is the chance of going up: 1 in ${num(Math.round(1 / p))}`, L, ry + tall + 28, { px: 18, fill: C.soft, a: codeA });
          else act.climb.forEach(([v, n], k) => {
            const a = ramp(t, chance + k * 0.45, 0.35), x = L + k * 143;
            box(x, ry + tall + 14, 135, 62, 10, { fill: C.card, stroke: C.coral, a: a * codeA, lw: 2 });
            say(`at ${v}`, x + 12, ry + tall + 38, { px: 18, fill: C.soft, a: a * codeA });
            say(`1 in ${num(n)}`, x + 12, ry + tall + 64, { px: 22, fam: BIG, fill: C.coral, a: a * codeA });
          });
        }
        // ---- beat 5: the whole run, drawn hit by hit
        const curve = Math.min(ramp(t, B[4] - 0.05, 0.35), 1 - ramp(t, B[5] - 0.25, 0.25));
        if (curve > 0) {
          const X = 32, Y = 520, tall = 300, max = full * 1.04, px = (h) => X + (WIDE + 40) * h / max, py = (c) => Y - tall * c / 255;
          // it reaches a hundred thousand hits as the voice says it, and fills up as the voice says so
          const mark = act.mark[0], tm = cue(b0 + 4, 'hundred') + 0.2, tf = cue(b0 + 4, 'full') + 0.2;
          const hit = Math.round(t < tm ? mark * clamp((t - B[4]) / (tm - B[4])) : t < tf ? lerp(mark, full, (t - tm) / (tf - tm)) : full), c = after(hit);
          say('one byte', X, 160, { px: 22, fam: BIG, fill: C.soft, a: curve }); say(`= ${c}`, X + 98, 160, { px: 34, fam: BIG, fill: C.gold, a: curve });
          say(`${num(hit)} hits`, 508, 160, { px: 26, fam: BIG, a: curve, align: 'right' });
          box(X, py(255), WIDE + 58, 2, 1, { fill: C.dim, a: curve }); say('255', X + 6, py(255) + 24, { px: 18, fam: MONO, fill: C.soft, a: curve });
          box(X, Y, WIDE + 58, 2, 1, { fill: C.dim, a: curve });
          g.save(); g.globalAlpha = curve; g.beginPath(); g.moveTo(px(0), Y);
          let last = act.start; for (const [h, v] of steps) { if (h > hit) break; g.lineTo(px(h), py(last)); g.lineTo(px(h), py(v)); last = v; }
          g.lineTo(px(hit), py(last)); g.strokeStyle = C.gold; g.lineWidth = 5; g.lineJoin = 'round'; g.stroke();
          g.lineTo(px(hit), Y); g.lineTo(px(0), Y); g.fillStyle = C.gold; g.globalAlpha = curve * 0.22; g.fill(); g.restore();
          g.globalAlpha = curve; g.fillStyle = '#fff'; g.beginPath(); g.arc(px(hit), py(c), 8 + 2 * Math.sin(t * 9), 0, 7); g.fill(); g.globalAlpha = 1;
          const m = ramp(t, tm, 0.3) * curve, f = ramp(t, tf, 0.3) * curve;
          box(px(mark) - 1, py(act.mark[1]), 2, Y - py(act.mark[1]), 1, { fill: C.sky, a: m }); say(String(act.mark[1]), px(mark) + 10, py(act.mark[1]) + 34, { px: 34, fam: BIG, fill: C.sky, a: m });
          say(`${num(mark)} hits`, px(mark) + 10, py(act.mark[1]) + 58, { px: 18, fill: C.soft, a: m });
          // full: the light runs along the top
          if (t > tf) box(X, py(255) - 6, (WIDE + 58) * ((t - tf) * 0.8 % 1), 14, 5, { fill: C.coral, a: f * 0.9 });
          say(act.note, X, 556, { px: 17, fill: C.soft, a: curve }); say(act.leftOut, X, 580, { px: 17, fill: C.soft, a: curve });
        }
        // ---- beat 6: what it's for: keys with more hits have higher counters, and the lowest goes first
        const keys = ramp(t, B[5] - 0.05, 0.35);
        if (keys > 0) {
          const drop = cue(b0 + 5, 'throw') - 0.1, scan = cue(b0 + 5, 'uses') - 0.1;
          say(act.each, L, 160, { px: 19, fill: C.soft, a: keys });
          act.keys.forEach(([hits, c], k) => {
            const y = 184 + k * 82, grow = ramp(t, B[5] + 0.1 + k * 0.3, 0.8), low = k === act.keys.length - 1, go = low ? ramp(t, drop, 0.8) : 0;
            const looked = t > scan && t < drop ? Math.max(0, 1 - Math.abs((t - scan) / 0.38 % act.keys.length - k - 0.5) * 2) : 0, dx = -go * 560;
            box(L + dx, y, WIDE, 70, 12, { fill: low && t > drop ? '#3a1a26' : C.card, stroke: low && t > drop ? C.rose : looked > 0 ? C.sky : C.line, a: keys, lw: looked > 0 ? 3 : 1.5 });
            box(L + dx, y, WIDE, 70, 12, { fill: C.sky, a: looked * 0.25 });
            say(`${num(hits)} hits`, L + 14 + dx, y + 28, { px: 22, fam: BIG, a: keys, passing: go > 0 });
            box(L + 14 + dx, y + 42, Math.max(6, 300 * c / 255 * grow), 16, 5, { fill: low && t > drop ? C.rose : C.gold, a: keys });
            if (grow > 0.8) say(String(c), L + WIDE - 14 + dx, y + 48, { px: 38, fam: BIG, fill: low && t > drop ? C.rose : C.gold, a: keys * clamp((grow - 0.8) * 5), align: 'right', passing: go > 0 });
          });
          say('dropped first', L, 184 + 3 * 82 + 44, { px: 26, fam: BIG, fill: C.rose, a: ramp(t, drop + 0.55, 0.35) });
          say(act.when, L, 560, { px: 17, fill: C.soft, a: keys });
          say(act.leftOut, L, 584, { px: 17, fill: C.soft, a: keys });
        }
      };
    },

    /**
     * A long job cut into slices, from measured runs: each slice is [from, to, pieces] in ms. The slices going by, the
     * job in one go, the clock check, the whole job in slices, a click's wait both ways, and a piece that runs long. Six beats.
     */
    'time-slices'(act, b0) {
      const B = T.beats.slice(b0, b0 + 7).map((b) => b.start), L = 20, WIDE = 424, one = act.one[0][1], job = act.sliced[act.sliced.length - 1][1];
      const ms = (x) => `${x.toFixed(1)} ms`;
      const click = (x, y, a, down = 0) => {                           // a pointer, and the ring of its press
        g.save(); g.globalAlpha = clamp(a); g.translate(x, y); g.scale(1.5, 1.5); g.beginPath();
        [[0, 0], [0, 17], [4, 13.2], [7, 19.6], [9.8, 18.3], [6.9, 12.2], [12.4, 12]].forEach(([u, v], i) => (i ? g.lineTo(u, v) : g.moveTo(u, v)));
        g.closePath(); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = C.ink; g.lineWidth = 1.2; g.stroke(); g.restore();
        if (down > 0 && down < 1) { g.globalAlpha = clamp(a) * (1 - down); g.strokeStyle = C.sky; g.lineWidth = 4; g.beginPath(); g.arc(x, y, 8 + down * 34, 0, 7); g.stroke(); g.globalAlpha = 1; }
      };
      const shown = act.sliced.slice(4, 4 + 14), longAt = act.long.reduce((m, r, i) => (r[1] - r[0] > act.long[m][1] - act.long[m][0] ? i : m), 0), nearLong = act.long.slice(longAt - 2, longAt + 3);
      return (t) => {
        // ---- beat 1: slices of the run going by, each with the time it took; between two, the browser's turn
        const a1 = 1 - ramp(t, B[1] - 0.25, 0.25);
        if (a1 > 0) {
          const each = 0.62, at = (t + 0.5) / each, step = 218;
          say('React', L, 188, { px: 40, fam: BIG, fill: C.coral, a: a1 }); say('your browser', L, 520, { px: 40, fam: BIG, fill: C.sky, a: a1 });
          shown.forEach((r, i) => {
            const x = 150 + (i - at) * step, turn = clamp(1 - Math.abs(at - 0.35 - i) * 3);
            box(x, 214, 176, 118, 14, { fill: C.coral, a: a1 });
            if (x > 10 && x + 176 < W - 10) say(ms(r[1] - r[0]), x + 88, 287, { px: 42, fam: BIG, fill: C.ink, a: a1, align: 'center' });
            box(x + 182, 350, 30, 118, 8, { fill: C.sky, a: a1 * (0.55 + 0.45 * turn) });
            box(x + 176, 331, 42, 3, 1.5, { fill: C.dim, a: a1 });
          });
          say(act.gapNote, L, 580, { px: 17, fill: C.soft, a: a1 });
        }
        // ---- beat 2: the same job in one go; the click lands, and waits for the end of it
        const a2 = Math.min(ramp(t, B[1] - 0.05, 0.3), 1 - ramp(t, B[2] - 0.25, 0.25));
        if (a2 > 0) {
          const from = B[1] + 0.2, to = B[2] - 0.55, k = clamp((t - from) / (to - from)), pressed = 1 - act.wait.one / one, tp = lerp(from, to, pressed);
          say('one long job', L, 190, { px: 34, fam: BIG, a: a2 });
          box(L, 220, WIDE + 76, 130, 14, { fill: C.card, stroke: C.line, a: a2 }); box(L, 220, (WIDE + 76) * k, 130, 14, { fill: C.coral, a: a2 });
          if (k === 1) say(`${Math.round(one)} ms`, L + 484, 302, { px: 46, fam: BIG, fill: C.ink, a: a2 * ramp(t, to, 0.2), align: 'right' });
          const x = L + (WIDE + 76) * pressed, w = Math.max(0, (WIDE + 76) * k - (x - L));
          if (t > tp) box(x, 376, w, 56, 10, { fill: C.sky, a: a2 * 0.9 });
          click(x, lerp(520, 372, ramp(t, tp - 0.5, 0.5)), a2 * ramp(t, tp - 0.5, 0.2), (t - tp) / 0.6);
          say('your click, waiting', L, 480, { px: 27, fam: BIG, fill: C.sky, a: a2 * ramp(t, tp + 0.1, 0.3) });
        }
        // ---- beat 3: the check, on a real slice: pieces pile up, and past the limit it stops
        const a3 = Math.min(ramp(t, B[2] - 0.1, 0.35), 1 - ramp(t, B[3] - 0.25, 0.25));
        if (a3 > 0) {
          const ask = cue(b0 + 2, 'checks') - 0.1, stop = cue(b0 + 2, 'stops') - 0.1, y = 132 + CARD_H;
          codeCard(132, a3, (line) => (act.lines.ask.includes(line) && t > ask && t < stop ? C.sky : act.lines.stop.includes(line) && t >= stop ? C.coral : null));
          const each = 1.5, n = Math.floor((t - B[2] + 0.1) / each), r = act.sliced[5 + Math.max(0, n)], long = r[1] - r[0], k = clamp(((t - B[2] + 0.1) / each - n) / 0.72), full = 7, px = (v) => L + WIDE * v / full;
          const done = Math.floor(k * r[2] + 1e-6), over = k === 1;
          say('this slice', L, y + 38, { px: 24, fam: BIG, a: a3 }); if (over) say(`${ms(long)}, so it stops`, L + WIDE, y + 38, { px: 24, fam: BIG, fill: C.coral, a: a3, align: 'right' });
          box(L, y + 54, WIDE, 74, 10, { fill: C.card, stroke: C.line, a: a3 });
          for (let i = 0; i < done; i++) box(px(long * i / r[2]) + 1.5, y + 58, WIDE * long / r[2] / full - 3, 66, 4, { fill: over ? C.coral : i === done - 1 ? '#fff' : C.gold, a: a3 });
          box(px(act.limit) - 1.5, y + 46, 3, 92, 1.5, { fill: C.sky, a: a3 });
          say(`${act.limit} ms`, px(act.limit), y + 160, { px: 22, fam: BIG, fill: C.sky, a: a3, align: 'center' });
          say(act.limitNote, L, y + 186, { px: 17, fill: C.soft, a: a3 });
        }
        // ---- beat 4: the whole job, slice by slice
        const a4 = Math.min(ramp(t, B[3] - 0.05, 0.3), 1 - ramp(t, B[4] - 0.25, 0.25));
        if (a4 > 0) {
          const rowsN = 5, per = Math.ceil(job / rowsN / 10) * 10, k = clamp((t - B[3] - 0.1) / (B[4] - B[3] - 0.75)), now = job * k;
          say('the same job, in slices', L, 176, { px: 31, fam: BIG, a: a4 });
          act.sliced.forEach(([p, q], i) => {
            if (p > now) return;
            const row = Math.min(rowsN - 1, Math.floor(p / per)), x = L + (WIDE + 76) * (p - row * per) / per, w = (WIDE + 76) * (Math.min(q, now) - p) / per;
            box(x, 200 + row * 55, Math.min(w - 5, W - 20 - x), 46, 6, { fill: i === act.sliced.length - 1 || q > now ? '#fff' : C.coral, a: a4 });
          });
          const c = act.sliced.filter(([, q]) => q <= now).length;
          say(`${c} ${c === 1 ? 'slice' : 'slices'}`, L, 552, { px: 54, fam: BIG, fill: C.gold, a: a4 });
        }
        // ---- beat 5: a real click in the middle, both ways: how long it waited
        const a5 = Math.min(ramp(t, B[4] - 0.05, 0.3), 1 - ramp(t, B[5] - 0.25, 0.25));
        if (a5 > 0) {
          const t1 = cue(b0 + 4, 'waited') - 0.1, t2 = cue(b0 + 4, 'instead') - 1.1, full = act.wait.one, w = (WIDE + 60) * act.wait.sliced / full;
          say('a click in the middle waited', L, 176, { px: 27, fam: BIG, a: a5 });
          say('in slices', L, 232, { px: 24, fill: C.soft, a: a5 }); say('in one go', L, 374, { px: 24, fill: C.soft, a: a5 });
          const g1 = ramp(t, t1, 0.5), g2 = clamp((t - t2) / Math.max(0.6, B[5] - 0.5 - t2));
          box(L, 248, WIDE + 60, 84, 12, { stroke: C.line, fill: C.card, a: a5 }); box(L, 248, Math.max(5, w) * g1, 84, 3, { fill: C.gold, a: a5 });
          say(ms(act.wait.sliced), L + 26, 306, { px: 48, fam: BIG, fill: C.gold, a: a5 * g1 });
          box(L, 390, WIDE + 60, 84, 12, { stroke: C.line, fill: C.card, a: a5 }); box(L, 390, (WIDE + 60) * g2, 84, 12, { fill: C.rose, a: a5 });
          say(ms(act.wait.one), L + 26, 448, { px: 48, fam: BIG, fill: C.ink, a: a5 * clamp((g2 - 0.5) * 8) });
          click(L + 380, 526 - 24 * Math.abs(Math.sin((t - B[4]) * 3)), t < t1 ? a5 : a5 * 0.9, ((t - B[4]) * 0.95) % 1);
          say(act.waitNote, L, 560, { px: 17, fill: C.soft, a: a5 });
        }
        // ---- beat 6: the slice with a long piece in it: the check only comes between pieces
        const a6 = ramp(t, B[5] - 0.05, 0.3);
        if (a6 > 0) {
          const p0 = nearLong[0][0], span = nearLong[nearLong.length - 1][1] - p0, k = clamp((t - B[5] - 0.2) / (T.beats[b0 + 5].end - B[5] - 0.4)), now = span * k, px = (v) => L + (WIDE + 76) * (v - p0) / span, big = nearLong[2];
          say('one piece that takes', L, 180, { px: 31, fam: BIG, a: a6 }); say(`${act.piece} ms`, L, 226, { px: 42, fam: BIG, fill: C.rose, a: a6 });
          box(L, 262, WIDE + 76, 120, 12, { fill: C.card, stroke: C.line, a: a6 });
          nearLong.forEach((r) => { if (r[0] - p0 < now) box(px(r[0]) + 1.5, 266, (WIDE + 76) * (Math.min(r[1] - p0, now) - (r[0] - p0)) / span - 3, 112, 6, { fill: r === big ? C.rose : C.coral, a: a6 }); });
          const lim = big[0] + act.limit, passed = now > lim - p0;
          if (passed) {
            box(px(lim) - 1.5, 250, 3, 160, 1.5, { fill: C.sky, a: a6 }); say(`${act.limit} ms is up here`, px(lim), 436, { px: 24, fam: BIG, fill: C.sky, a: a6 });
          }
          if (now >= big[1] - p0) say(ms(big[1] - big[0]), (px(big[0]) + px(big[1])) / 2, 338, { px: 46, fam: BIG, fill: C.ink, a: a6, align: 'center' });
          say('and the next check is here', px(big[1]) - 6, 492, { px: 24, fam: BIG, fill: C.rose, a: now >= big[1] - p0 ? a6 : 0, align: 'right' });
          if (now >= big[1] - p0) box(px(big[1]) - 1.5, 250, 3, 218, 1.5, { fill: C.rose, a: a6 });
        }
      };
    },

    /**
     * A recorded run (T-115): the calls add up, then each stop's code with the lines that ran lit and the rest dim, then
     * the way down through all of them. Seven beats. The code is git's; the calls, the lines that ran, who called whom
     * and the network address are the recording's.
     */
    ran(act, b0) {
      const { calls, way, stops, network } = act, B = T.beats.slice(b0, b0 + 7).map((b) => b.start), n = calls.length;
      const END = T.beats[b0 + 7]?.start ?? DUR, COLS = 18, PITCH = Math.min(23.5, 188 / Math.ceil(n / COLS));
      const fit = (s, px, room) => { const k = Math.floor(room / (px * 0.6)); return s.length > k ? s.slice(0, k - 1) + '…' : s; };
      const pop = (t, a, b) => ramp(t, a, 0.3) * (1 - ramp(t, b - 0.2, 0.2));
      /** every recorded call is one square, in the order they ran */
      const squares = (y, shown, a, gold = () => 0) => calls.forEach((_, i) => {
        if (i >= shown) return;
        const k = gold(i), x = 20 + (i % COLS) * PITCH, r = y + Math.floor(i / COLS) * PITCH, s = PITCH - 4;
        box(x - k, r - k, s + 2 * k, s + 2 * k, 4, { fill: k > 0.5 ? C.gold : i >= shown - 1 ? C.sky : '#2c4272', a });
      });
      const ran0 = cue(b0 + 1, 'instead') - 0.1, count0 = cue(b0, 'makes') - 0.1, first = rowsOf(D.code, true);
      const at = stops.map((s) => (s.word ? cue(s.beat - 1, s.word) : T.beats[s.beat - 1].start) - 0.15);
      at.forEach((a, i) => { if (i && a <= at[i - 1]) throw new Error(`short: stop ${i + 1} of the run comes in no later than the one before it`); });
      const cards = stops.map((s, i) => {
        const rows = rowsOf(s.code, true), ran = new Set(s.ran), lit = [...new Set(rows.filter((r) => !r.gap && ran.has(r.line)).map((r) => r.line))];
        const to = at[i + 1] ?? B[6] - 0.15, step = Math.min(0.32, (to - at[i] - 0.6) / (lit.length + 1));
        return { ...s, rows, lit, from: at[i], to, on: (line) => { const k = lit.indexOf(line); return k < 0 ? null : at[i] + 0.35 + k * step; }, done: at[i] + 0.35 + lit.length * step, h: heightOf(rows), called: s.from };
      });

      const hook = (t) => {
        const a = 1 - ramp(t, B[1] - 0.2, 0.2), y = 134, h = heightOf(first);
        codeCard(y, a, () => C.gold, first);
        const k = clamp((t - count0) / (B[1] - 0.25 - count0)), shown = t < count0 ? 0 : Math.max(1, Math.round(k * n));
        if (!shown) return void box(66, y + h - 12, 400 * clamp((t + 0.2) / (count0 + 0.2)), 3, 1.5, { fill: C.gold, a });
        const w = say(num(shown), 20, y + h + 84, { px: 88, fam: BIG, a });
        say(shown === 1 ? 'call' : 'calls', 34 + w, y + h + 84, { px: 34, fam: BIG, fill: C.soft, a });
        say(fit(calls[shown - 1].name, 18, 430), 20, y + h + 124, { px: 18, fam: MONO, fill: C.sky, a });
        squares(y + h + 146, shown, a);
      };
      const guess = (t) => {                                          // reading: every way on is a guess
        const a = pop(t, B[1] - 0.05, ran0 + 0.2); if (a <= 0) return;
        box(150, 140, 180, 44, 10, { fill: C.card, stroke: C.gold, a }); say(cards[0].path[0], 240, 169, { px: 21, fam: MONO, a, align: 'center' });
        for (let r = 0; r < 3; r++) for (let c = 0; c <= r + 1; c++) {
          const k = ramp(t, B[1] + 0.25 + r * 0.45 + c * 0.1, 0.35), x = 240 + (c - (r + 1) / 2) * 104, y = 236 + r * 100, sway = Math.sin(t * 3 + r * 2 + c) * 4;
          box(x - 34, y + sway, 68, 48, 10, { stroke: C.dim, a: a * k, dash: [6, 6] });
          say('?', x, y + 34 + sway, { px: 28, fam: BIG, fill: C.soft, a: a * k, align: 'center' });
        }
      };
      const wrote = (t) => {                                          // running: each call is written down
        const a = pop(t, ran0, B[2] - 0.15); if (a <= 0) return;
        box(16, 132, W - 32, 52, 10, { fill: '#060a16', stroke: C.line, a });
        const typed = act.command.slice(0, Math.ceil(act.command.length * clamp((t - ran0) / 0.6)));
        say(`$ ${typed}`, 32, 165, { px: 21, fam: MONO, wt: 700, fill: C.gold, a });
        const list0 = ran0 + 0.75, LH = 26, room = 15, upto = Math.max(0, (t - list0) / Math.max(0.5, B[2] - 0.35 - list0)) * n, whole = Math.min(n, Math.floor(upto));
        const slide = whole >= room && whole < n ? upto - whole : 0;
        for (let i = Math.max(0, whole - room); i < whole; i++) {
          const row = i - Math.max(0, whole - room), y = 216 + (row - slide) * LH, x = 32 + Math.min(8, calls[i].depth - calls[0].depth) * 16;
          const edge = whole > room && !row ? 1 - slide : 1;
          say(fit(calls[i].name, 17, RAIL - x), x, y, { px: 17, fam: MONO, fill: i === whole - 1 ? C.sky : way.includes(i) ? C.gold : C.text, a: a * edge });
        }
      };
      const stop = (c, i, t) => {
        const a = pop(t, c.from, c.to), y = 198, name = c.path.at(-1), up = c.path.at(-2);
        if (a <= 0) return;
        say(name, 20, 154, { px: 27, fam: MONO, wt: 700, fill: C.gold, a });
        say(up ? `called by ${up}, line ${c.called.line}` : `called from ${c.called.file}, line ${c.called.line}`, 20, 182, { px: 17, fill: C.soft, a });
        const shade = (line) => { const on = c.on(line); return on === null ? 0 : ramp(t, on, 0.3, out); };
        // the reader's place goes down the lines that ran, over and over, and never rests on one that didn't;
        // where the call goes out to the network, it stays on that line
        const leaves = network && c.lit.includes(network.line), pass = 1.3, now = t < c.done ? null : leaves ? network.line : c.lit[Math.floor(clamp(((t - c.done) % pass) / pass, 0, 0.999) * c.lit.length)];
        codeCard(y, a, () => null, c.rows, { ran: shade, now });
        const foot = y + c.h + 26, dims = c.rows.some((r) => !r.gap && r.text.trim() && c.on(r.line) === null);
        box(20, foot - 13, 15, 15, 3, { fill: C.gold, a }); say('ran', 42, foot, { px: 17, a });
        if (dims) { box(92, foot - 13, 15, 15, 3, { fill: C.dim, a }); say("didn't run", 114, foot, { px: 17, fill: C.soft, a }); }
        if (network && c.ran.includes(network.line) && c.code.flat().some((l) => l.n === network.line)) {
          const k = ramp(t, c.done, 0.5) * a, ny = foot + 26, run = ((t - c.done) % 1.2) / 1.2;
          for (let d = 0; d < 6; d++) box(24 + ((d / 6 + run) % 1) * 120, ny + 22, 8, 8, 4, { fill: C.sky, a: k });
          box(162, ny, 288, 52, 10, { fill: '#0d2436', stroke: C.sky, a: k });
          say(network.what, 306, ny + 33, { px: 20, fam: MONO, wt: 700, fill: C.sky, a: k, align: 'center' });
          return;
        }
        c.path.forEach((p, d) => say(fit(p, 17, RAIL - 20 - d * 16), 20 + d * 16, foot + 34 + d * 25, { px: 17, fam: MONO, wt: d === c.path.length - 1 ? 700 : 400, fill: d === c.path.length - 1 ? C.gold : C.soft, a: a * ramp(t, c.from + 0.1 + d * 0.06, 0.25) }));
      };
      const total = (t) => {
        const a = pop(t, B[6] - 0.05, END - 0.15), down = cue(b0 + 6, 'way') - 0.1; if (a <= 0) return;
        const w = say(num(n), 20, 196, { px: 78, fam: BIG, a }); say('calls', 34 + w, 196, { px: 32, fam: BIG, fill: C.soft, a });
        const lit = (k) => ramp(t, down + k * 0.28, 0.3), glide = t < down + way.length * 0.28 + 0.3 ? -1 : ((t - down) % 1.4) / 1.4 * way.length;
        squares(216, Math.ceil(n * clamp((t - B[6] + 0.1) / Math.max(0.5, down - B[6]))), a, (i) => { const k = way.indexOf(i); return k < 0 ? 0 : lit(k) * (Math.floor(glide) === k ? 3 : 1); });
        way.forEach((i, k) => {
          const y = 446 + k * 34, on = Math.floor(glide) === k;
          box(20, y - 16, 20, 20, 4, { fill: C.gold, a: a * lit(k) });
          say(calls[i].name, 52 + k * 14 + (on ? 4 : 0), y, { px: 20, fam: MONO, wt: 700, fill: on ? C.gold : C.text, a: a * lit(k) });
        });
      };
      const draw = (t) => {
        if (t < B[1]) return hook(t);
        if (t < B[2] - 0.15) { guess(t); wrote(t); return; }
        const i = cards.findIndex((c) => t >= c.from && t < c.to);
        if (i >= 0) stop(cards[i], i, t); else if (t >= B[6] - 0.15) total(t);
      };
      const credits = cards.map((c) => placeOf(c.file, c.code));
      draw.place = (t) => { const i = cards.findIndex((c) => t >= c.from && t < c.to); return i < 0 ? null : credits[i]; };
      return draw;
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
    credit(t, acts.find((act) => t >= act.from && t < act.to)?.draw.place?.(t) ?? PLACE);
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
