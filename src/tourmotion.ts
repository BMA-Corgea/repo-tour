/**
 * T-70 — the tour moves between stops.
 *
 * Before this, Next swapped the panel and jumped the scroll. Now the move from one stop to
 * the next shows the change, one thing at a time, and then rests on exactly the frame the
 * page showed before motion existed:
 *
 *   - the code GLIDES: the code pane's own scroll eases to the stop's lines (never the page);
 *   - the highlight SWEEPS in: a marker grows left to right across each line of the range;
 *   - on a diagram stop, the stop's PART LIGHTS: the rest dims and the part comes up, eased.
 *
 * How it keeps the end frame honest (FLIP). The tour's own code runs first and puts the page
 * in its resting state, untouched. This module only remembers the frame before that and plays
 * from it to the resting state: a scroll tween, and Web Animations with no fill-forward. When
 * the move ends, or is cut short, the animations are cancelled and the resting state, which
 * was there all along, is what shows. No class or style of this module survives the move.
 *
 * Rules it follows (the motion kit's, via the ticket): animate only change; one thing moves at
 * a time; ease-in-out; every move is seekable to its end; nothing runs in a hidden tab; under
 * `prefers-reduced-motion: reduce`, every step jumps and nothing animates.
 *
 * The seam play mode (T-71) builds on is `window.__tour`, wired in repoview.ts:
 * `go(n, { motion })` resolves `{ index, seeked, superseded }` at rest, `seek()` finishes the
 * running move, `moving()`, `count()`, and a `tour:rest` event on `document` with the same detail.
 * Every move ends exactly once, so every go() resolves and fires one `tour:rest`. `superseded`
 * says something else cut the move short (the next move, leaving the tour, a citation re-marking the code pane on a code stop), so the
 * page may no longer be at that stop. Motion runs only in what is on screen.
 *
 * Plain browser JavaScript as a string, inlined into the one offline page: no library.
 */

/** Styles the motion needs. Only reduced-motion and jump rules: the moves themselves are scripted. */
export const TOUR_MOTION_CSS = `
/* T-70: what already moved on this page (the progress bar, a diagram box's stroke) jumps too
   under reduced motion, and on a move asked to jump. */
@media (prefers-reduced-motion: reduce) {
  .progress i, .archsvg .node rect { transition: none !important; }
}
.tm-still .progress i, .tm-still .archsvg .node rect { transition: none !important; }
/* While a part lights, the box's own stroke transition stands aside for the scripted one. */
.archsvg.tm-light .node rect { transition: none !important; }
`;

/** The motion engine. Defines `window.__tourMotion`; the tour's own script calls it. */
export const TOUR_MOTION_SCRIPT = `
(function () {
  var GLIDE_MS = 450, SWEEP_MS = 350, LIGHT_MS = 380, STAGGER_MS = 150, MAX_SWEPT = 120;
  var EASE = 'cubic-bezier(.65,0,.35,1)';
  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  var codeEl = document.getElementById('code');
  var codePanel = document.getElementById('codepanel');
  var archPanel = document.getElementById('archpanel');
  var svg = document.querySelector('.archsvg');
  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var cur = null;

  function reduced() { return !!(mq && mq.matches); }
  function table() { return codeEl ? codeEl.querySelector('table.src') : null; }
  function shown(el) { return !!el && el.getClientRects().length > 0; }
  // on screen now: motion in a pane the reader cannot see (a narrow layout scrolled to the guide) is skipped
  function inView(el) {
    if (!shown(el)) return false;
    var r = el.getBoundingClientRect();
    return r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
  }
  function hitKey() {
    if (!codeEl) return '';
    var h = codeEl.querySelectorAll('tr.hit'), ids = [];
    for (var k = 0; k < h.length; k++) ids.push(h[k].id);
    return ids.join(',');
  }

  // The diagram's lightable look, element by element.
  function svgEls() { return svg ? svg.querySelectorAll('.node, .node rect, .edge') : []; }
  function look(el) {
    var cs = getComputedStyle(el);
    if (el.tagName.toLowerCase() === 'rect') return { stroke: cs.stroke, strokeWidth: cs.strokeWidth };
    if (el.classList.contains('edge')) return { opacity: cs.opacity, color: cs.color };
    return { opacity: cs.opacity };
  }
  function same(a, b) { for (var k in a) if (a[k] !== b[k]) return false; return true; }

  /** The frame before a move. A move still running is cut short first. */
  function capture() {
    cut();
    var b = {
      table: table(), top: codeEl ? codeEl.scrollTop : 0, code: shown(codePanel), hits: hitKey(),
      arch: shown(archPanel), looks: null
    };
    if (b.arch && svg) {
      b.looks = new Map();
      var els = svgEls();
      for (var k = 0; k < els.length; k++) b.looks.set(els[k], look(els[k]));
    }
    return b;
  }

  // seeked: the move was finished early. superseded: it was cut short by something else (the next
  // move, leaving the tour, a citation re-marking the pane), so the page may no longer be at its stop.
  function rest(move, seeked, superseded) {
    if (move.done) return;
    move.done = true;
    if (cur === move) cur = null;
    cancelAnimationFrame(move.raf);
    if (move.watch) move.watch.disconnect();
    // the glide's end is the scroll the tour already set: put it back if the glide was cut off
    // mid-way, unless anything else (the reader, a citation, another file) has moved the pane since
    var g = move.glide;
    if (g && !g.dropped && table() === move.table && Math.abs(codeEl.scrollTop - g.last) <= 2) codeEl.scrollTop = g.to;
    for (var k = 0; k < move.anims.length; k++) { try { move.anims[k].cancel(); } catch (e) { /* gone */ } }
    if (svg) svg.classList.remove('tm-light');
    var detail = { index: move.index, seeked: !!seeked, superseded: !!superseded };
    move.resolve(detail);
    document.dispatchEvent(new CustomEvent('tour:rest', { detail: detail }));
  }

  /** Finish the running move now: its resting frame shows at once. */
  function seek() { if (cur) rest(cur, true, false); }
  /** End the running move because something else takes over (its promise says superseded). */
  function cut() { if (cur) rest(cur, true, true); }

  /** A jump: the resting frame, with every transition on the page held still for it. */
  function jump(move) {
    var root = document.documentElement;
    root.classList.add('tm-still');
    getComputedStyle(root).color;
    if (svg) svg.querySelectorAll('rect').forEach(function (r) { getComputedStyle(r).stroke; });
    var bar = document.getElementById('gbar');
    if (bar) getComputedStyle(bar).width;
    root.classList.remove('tm-still');
    rest(move, false, false);
  }

  /**
   * Play from the frame \`before\` (from capture()) to the page as it stands now, which is the
   * stop's resting frame. Resolves { index, seeked } when the page is at rest.
   */
  function run(before, index, motion) {
    var move = { index: index, done: false, raf: 0, anims: [], glide: null, table: table(), resolve: null, watch: null };
    var p = new Promise(function (res) { move.resolve = res; });
    cur = move;
    if (motion === false || reduced() || document.hidden || !before) { jump(move); return p; }

    var waits = [];
    var codeNow = shown(codePanel) && inView(codeEl);

    // 1. the glide: the pane's own scroll, from where it was toward the stop's lines
    if (codeNow && move.table) {
      var to = codeEl.scrollTop, h = codeEl.clientHeight;
      var fresh = !before.code || before.table !== move.table;
      var origin = fresh ? 0 : before.top;
      var dist = to - origin;
      var cap = fresh ? 0.6 * h : 2 * h;
      var from = to - (dist < 0 ? -1 : 1) * Math.min(Math.abs(dist), cap);
      from = Math.max(0, Math.min(from, codeEl.scrollHeight - h));
      if (Math.abs(from - to) > 2) {
        codeEl.scrollTop = from;
        move.glide = { from: codeEl.scrollTop, to: to, t0: 0, last: codeEl.scrollTop, dropped: false };
        waits.push(new Promise(function (done) {
          function tick(now) {
            var g = move.glide;
            if (move.done) return done();
            // anything else moving the pane (the reader, a citation, another file) wins
            if (table() !== move.table || Math.abs(codeEl.scrollTop - g.last) > 2) { g.dropped = true; return done(); }
            if (!g.t0) g.t0 = now;
            var t = Math.min(1, (now - g.t0) / GLIDE_MS);
            codeEl.scrollTop = Math.round(g.from + (g.to - g.from) * ease(t));
            g.last = codeEl.scrollTop;
            if (t < 1) move.raf = requestAnimationFrame(tick); else done();
          }
          move.raf = requestAnimationFrame(tick);
        }));
      }
    }

    // 2. the sweep, after the glide: each newly highlighted line's marker grows left to right
    var hits = codeNow ? hitKey() : '';
    if (hits && (hits !== before.hits || before.table !== move.table || !before.code)) {
      var rows = codeEl.querySelectorAll('tr.hit td.ln');
      var n = Math.min(rows.length, MAX_SWEPT);
      var step = n > 1 ? Math.min(30, STAGGER_MS / (n - 1)) : 0;
      var delay0 = move.glide ? GLIDE_MS : 0;
      for (var r = 0; r < n; r++) {
        var c = getComputedStyle(rows[r]).backgroundColor;
        var paint = { backgroundColor: 'rgba(0, 0, 0, 0)', backgroundImage: 'linear-gradient(' + c + ', ' + c + ')', backgroundRepeat: 'no-repeat' };
        var a = rows[r].animate([
          Object.assign({ backgroundSize: '0% 100%' }, paint),
          Object.assign({ backgroundSize: '100% 100%' }, paint)
        ], { duration: SWEEP_MS, delay: delay0 + r * step, easing: EASE, fill: 'backwards' });
        move.anims.push(a);
      }
    }

    // 3. the light, on a diagram stop: each part, box and arrow eases from how it looked to how it rests
    if (shown(archPanel) && svg && inView(svg)) {
      svg.classList.add('tm-light');
      var els = svgEls(), dim = {};
      if (!before.arch) {
        // the diagram just appeared: what lights comes up from the look of what does not
        for (var d = 0; d < els.length; d++) {
          var kind = els[d].tagName.toLowerCase() === 'rect' ? 'rect' : (els[d].classList.contains('edge') ? 'edge' : 'node');
          var lit = (kind === 'rect' ? els[d].parentNode : els[d]).classList.contains('on');
          if (!lit && !dim[kind]) dim[kind] = look(els[d]);
        }
      }
      for (var e = 0; e < els.length; e++) {
        var el = els[e], end = look(el), start = null;
        if (before.arch && before.looks) start = before.looks.get(el) || null;
        else {
          var k2 = el.tagName.toLowerCase() === 'rect' ? 'rect' : (el.classList.contains('edge') ? 'edge' : 'node');
          var on = (k2 === 'rect' ? el.parentNode : el).classList.contains('on');
          if (on && dim[k2]) start = dim[k2];
        }
        if (!start || same(start, end)) continue;
        move.anims.push(el.animate([start, end], { duration: LIGHT_MS, easing: EASE }));
      }
    }

    // 4. the progress bar's own width transition (base.css) belongs to the move: a seek ends it too
    var gbar = document.getElementById('gbar');
    if (gbar && gbar.getAnimations) {
      var ga = gbar.getAnimations();
      for (var q = 0; q < ga.length; q++) move.anims.push(ga[q]);
    }

    // anything else re-marking or re-opening the pane mid-move (a citation, the Ask panel) ends it
    if (codeNow && (move.glide || move.anims.length) && window.MutationObserver) {
      move.watch = new MutationObserver(function () {
        if (table() !== move.table || hitKey() !== hits) rest(move, true, true);
      });
      move.watch.observe(codeEl, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    }

    if (!waits.length && !move.anims.length) { rest(move, false, false); return p; }
    for (var w = 0; w < move.anims.length; w++) {
      waits.push(move.anims[w].finished.then(function () {}, function () {}));
    }
    Promise.all(waits).then(function () { rest(move, false, false); });
    return p;
  }

  // a move never runs in a hidden tab: hiding it finishes the move
  document.addEventListener('visibilitychange', function () { if (document.hidden) seek(); });

  window.__tourMotion = {
    capture: capture,
    run: run,
    seek: seek,
    cut: cut,
    moving: function () { return !!cur; },
    reduced: reduced
  };
})();
`;
