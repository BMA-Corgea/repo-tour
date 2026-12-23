/**
 * T-115: the page of a recorded run. One self-contained file: the question, then a stop for each recorded call, its
 * lines that ran lit and the rest dim, moved by the tour's own motion (`tourmotion.ts`) and played by its own Play
 * (`tourplay.ts`).
 *
 * Every text here comes from a stranger's program. It is written by the script as text (`textContent`), embedded as
 * data (`embedJson`), or escaped; control and direction characters are made visible first (`inert`).
 */
import { embedJson } from './embed.js';
import { inert } from './inert.js';
import { escapeHtml, HIGHLIGHTER } from './repoview.js';
import type { RunCounts, RunStop } from './runplan.js';
import { outsideName } from './runplan.js';
import { alternateCss, baseCss, skinPicker, skinScript } from './skins.js';
import { TOUR_MOTION_CSS, TOUR_MOTION_SCRIPT } from './tourmotion.js';
import { playTimeline, TOUR_PLAY_CSS, TOUR_PLAY_HTML, TOUR_PLAY_SCRIPT } from './tourplay.js';

export interface RunPage {
  question: string;
  repo: string;
  /** as the page shows it: see `startOfCommand` and `shownCommand` */
  command: string;
  /** how many of its arguments are not shown */
  hidden: number;
  exitCode: number;
  commit: string | null;
  /** the toured files hold changes that are not in the commit */
  dirty: boolean;
  /** when the command started */
  recordedAt: Date;
  python: string;
  /** false when the run was recorded without values */
  values: boolean;
  stops: RunStop[];
  rule: string;
  counts: RunCounts;
  /** the source of each file a stop is in, as it was when it ran, and the lines of it that hold code */
  files: { path: string; text: string; changed: boolean }[];
  /** the lines that hold code, for each stop: a long stretch without any is folded */
  code: number[][];
  /** sentences about what the recording lacks */
  notes: string[];
}

const RUN_CSS = `
.runhead { padding:18px 20px 14px; border-bottom:1px solid var(--line); background:var(--bg); }
.runhead h1 { margin:0 0 10px; font-size:24px; line-height:1.25; font-weight:650; letter-spacing:-0.01em; overflow-wrap:anywhere; text-wrap:balance; }
.runhead .cmd { display:inline-block; max-width:100%; box-sizing:border-box; padding:5px 10px; background:var(--chip); border-radius:6px;
  font:12.5px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; overflow-wrap:anywhere; }
.runhead .cmd::before { content:'$ '; color:var(--muted); }
.runhead .rest { font-size:13px; color:var(--muted); }
.runhead .facts { margin:8px 0 0; font-size:13px; color:var(--muted); line-height:1.5; }
.runhead .facts b { color:var(--ink); font-weight:600; }
.path { max-height:calc(100vh - 170px); overflow:auto; padding:6px 0; }
.path button { display:flex; gap:8px; align-items:baseline; width:100%; box-sizing:border-box; padding:6px 12px 6px 0; border:0; background:none;
  color:var(--ink); text-align:left; cursor:pointer; font:12.5px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; }
.path button:hover { background:var(--chip); }
.path button[aria-current] { background:var(--accent-soft, var(--chip)); box-shadow:inset 3px 0 0 var(--accent); font-weight:600; }
.path .t { flex:1; min-width:0; overflow-wrap:anywhere; }
.path .x { color:var(--muted); font-size:11px; font-weight:400; }
#code tr td.ln { opacity:.34; }
#code tr.fn td.ln { opacity:.55; }
#code tr.hit td.ln { opacity:1; }
#code tr.hit td.gut { box-shadow:inset 3px 0 0 var(--accent); color:var(--ink); }
#code tr.folded { display:none; }
#code tr.fold td { padding:2px 0; }
#code tr.fold button { border:0; background:none; color:var(--muted); font:11px/18px -apple-system,system-ui,sans-serif; cursor:pointer; padding:0 8px; text-decoration:underline dotted; }
.tag { display:inline-block; margin-left:12px; padding:0 7px; border:1px solid var(--accent); border-radius:9px; background:var(--bg); color:var(--accent);
  font:600 11px/16px -apple-system,system-ui,sans-serif; white-space:nowrap; vertical-align:1px; }
button.tag { cursor:pointer; }
button.tag:hover { background:var(--accent-soft, var(--chip)); }
#guide .gpath { margin:0 0 10px; font-size:12px; line-height:1.6; color:var(--muted); overflow-wrap:anywhere; }
#guide .gpath b { color:var(--ink); font-weight:600; }
#guide .changed { margin:0 0 10px; padding:8px 10px; border-left:3px solid var(--accent); background:var(--chip); font-size:13px; line-height:1.45; }
#guide .changed[hidden] { display:none; }
.rows { margin:14px 0 0; font-size:13px; line-height:1.5; }
.rows > div { display:grid; grid-template-columns:84px minmax(0,1fr); gap:10px; padding:7px 0; border-top:1px solid var(--line); }
.rows dt { color:var(--muted); }
.rows dd { margin:0; overflow-wrap:anywhere; }
#gtext code { font:.92em ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; overflow-wrap:anywhere; }
.rows code { font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; }
.rows .v { display:block; }
.rows .v i { font-style:normal; color:var(--muted); }
.about { margin:0 16px 28px; padding:14px 16px; border:1px solid var(--line); border-radius:6px; background:var(--bg); font-size:13px; line-height:1.6; color:var(--muted); }
.about h2 { margin:0 0 6px; font-size:14px; color:var(--ink); }
.about p { margin:0 0 6px; max-width:88ch; }
.ghead { display:contents; }
@media (max-width:900px) {
  #stage { --stage-h:min(54vh, 460px); }
  #side { position:static; }
  .layout .files { display:block; order:3; }
  #guide .gnav { position:fixed; z-index:5; left:0; right:0; bottom:0; margin:0; padding:10px 16px calc(10px + env(safe-area-inset-bottom));
    background:var(--bg); border-top:1px solid var(--line); }
  #guide .gnav .btn { flex:1; min-height:44px; }
  body { padding-bottom:72px; overflow-wrap:anywhere; }
  /* the name of the stop is at the head of its code (the script puts it there), so both are on one screen */
  .topbar { position:static; padding:8px 12px; }
  .repoline .name, .crumb { min-width:0; }
  #codepanel .ghead { display:block; flex:none; padding:5px 14px; border-bottom:1px solid var(--line); }
  #codepanel .ghead h2 { margin:0; font:600 17px/1.3 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; letter-spacing:-0.01em; }
  #codepanel .gstep { line-height:1.4; letter-spacing:0.04em; text-transform:uppercase; color:var(--muted); font-weight:600; }
  #codepanel .filehead { flex:none; padding:6px 14px; gap:0 12px; }
  /* a finger needs 44 px */
  #skinpick, #tplay .btn, #path button, #code tr.fold button { min-height:44px; }
  #skinpick { font-size:16px; }  /* under 16, a phone zooms in on the picker */
  #path button { align-items:center; }
  #code td { vertical-align:baseline; }
  #code td.gut { overflow-wrap:normal; }  /* a line's number stays whole at any size of text */
  #code button.tag { position:relative; isolation:isolate; min-width:44px; min-height:44px; padding:0 10px; border-color:transparent; background:none; }
  #code button.tag::before { content:''; position:absolute; inset:10px 0; z-index:-1; border:1px solid var(--accent); border-radius:12px; background:var(--bg); }
  #code button.tag:hover::before { background:var(--accent-soft, var(--chip)); }
  /* and an eye 13 */
  .repoline .chip, #ghead .gstep, #filemeta, #code table.src, #code .tag, #code tr.fold button, .runhead .cmd, #path button, #path .x,
  #guide .gwhere, #guide .gpath, #gtext code, #rows code, :root .layout .files.panel > h3 { font-size:13px; }
}
@media (max-width:600px) {
  .runhead { padding:14px 12px 12px; }
  .runhead h1 { font-size:20px; }
  .about { margin:0 12px 24px; }
  .tplay:not(.on) .tcap { display:none; }
}
`;

/** The page's own script: it shows a stop, and offers the same `window.__tour` the other tours do. */
const RUN_SCRIPT = `
(function () {
  var data = window.__RUN__, stops = data.stops, files = {};
  data.files.forEach(function (f) { files[f.path] = f; });
  var code = document.getElementById('code'), crumb = document.getElementById('crumb'), meta = document.getElementById('filemeta');
  var motion = window.__tourMotion, i = -1, open = null;
  function $(id) { return document.getElementById(id); }
  function make(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /** A name as text that may break after a dot or an underscore, not inside a word. */
  function name(tag, cls, text) {
    var e = make(tag, cls);
    text.split(/(?<=[._])(?=[^._])/).forEach(function (part, k) {
      if (k) e.appendChild(document.createElement('wbr'));
      e.appendChild(document.createTextNode(part));
    });
    return e;
  }

  function show_file(p) {
    if (open === p) return;
    open = p;
    var lines = highlightLines(files[p].text, 'python'), rows = '';
    for (var n = 0; n < lines.length; n++) {
      rows += '<tr id="L' + (n + 1) + '"><td class="gut">' + (n + 1) + '</td><td class="ln">' + (lines[n] || ' ') + '</td></tr>';
    }
    code.innerHTML = '<table class="src"><tbody>' + rows + '</tbody></table>';
  }
  function clear() {
    code.querySelectorAll('.tag, tr.fold').forEach(function (e) { e.remove(); });
    code.querySelectorAll('tr.hit, tr.fn, tr.folded').forEach(function (e) { e.classList.remove('hit', 'fn', 'folded'); });
  }
  function fold(from, to) {
    var tr = make('tr', 'fold fn'), td = make('td', 'ln'), b = make('button', '', (to - from + 1) + ' lines of notes, no code');
    b.type = 'button';
    b.setAttribute('aria-label', 'Show ' + (to - from + 1) + ' lines of notes that hold no code');
    b.addEventListener('click', function () {
      for (var n = from; n <= to; n++) $('L' + n).classList.remove('folded');
      tr.remove();
    });
    td.appendChild(b); tr.appendChild(make('td', 'gut')); tr.appendChild(td);
    $('L' + from).parentNode.insertBefore(tr, $('L' + from));
    for (var n = from; n <= to; n++) $('L' + n).classList.add('folded');
  }
  function light(s, k) {
    clear();
    var holds = {}, run = 0;
    data.code[k].concat(s.lit).forEach(function (n) { holds[n] = true; });
    for (var n = s.from; n <= s.to; n++) { var tr = $('L' + n); if (tr) tr.classList.add('fn'); }
    s.lit.forEach(function (n) { var tr = $('L' + n); if (tr) tr.classList.add('hit'); });
    // a long docstring would push the code that ran out of the pane: it folds to one line
    var top = s.def + 1;
    while (top <= s.to && !/^\\s*[rRuUbB]*("""|\\'\\'\\')/.test(($('L' + top) || code).textContent.replace(/^\\d+/, ''))) { if (holds[top]) break; top++; }
    for (n = top; n <= s.to + 1; n++) {
      if (n <= s.to && !holds[n] && $('L' + n)) run++;
      else { if (run >= 8) fold(n - run, n - 1); run = 0; }
    }
    var tags = {};
    s.jumps.forEach(function (j) {
      var td = $('L' + j.line) && $('L' + j.line).lastChild, key = j.line + ':' + j.stop;
      if (!td || tags[key]) return;
      tags[key] = true;
      var to = stops[j.stop].title, b = make('button', 'tag', '\\u2192 ' + (/__$/.test(to) ? to : to.split('.').pop()));
      b.type = 'button';
      b.setAttribute('aria-label', 'Go to stop ' + (j.stop + 1) + ', ' + stops[j.stop].title);
      b.addEventListener('click', function () { show(j.stop); });
      td.appendChild(b);
    });
    s.touches.forEach(function (t) {
      var td = $('L' + t.line) && $('L' + t.line).lastChild, key = t.line + t.kind;
      if (!td || tags[key]) return;
      tags[key] = true;
      td.appendChild(make('span', 'tag', { network: 'network', process: 'another program', database: 'database' }[t.kind] + (t.what ? ' \\u00b7 ' + t.what : '')));
    });
    rest(s);
  }

  // On a phone the stop's name moves to the head of its code, and the list goes last in the page as it does on the screen.
  var phone = window.matchMedia('(max-width:900px)'), panel = $('codepanel'), nav = $('gnext').parentNode, wide = window.innerWidth;
  var EDGE = 6;  // px of the page left in sight over and under the panel
  var NUDGE = 48;  // px: a thumb resting on the screen moves the page less than this, and a reader going to the text moves it more
  var stood = 0, away = false;  // where the panel was on the screen when the page last went to a stop, and whether the reader has scrolled since
  function place() {
    var head = $('ghead'), files = $('path').parentNode, layout = files.parentNode, body = nav.parentNode;
    if (phone.matches) { panel.insertBefore(head, code); layout.appendChild(files); }
    else { body.insertBefore(head, body.firstChild); layout.insertBefore(files, layout.firstChild); panel.style.height = ''; }
  }
  /** How much of a phone's screen the code panel may take: all but the buttons, and the captions while they show. */
  function room() {
    var play = $('tplay');
    return window.innerHeight - nav.offsetHeight - (play.classList.contains('on') ? play.offsetHeight + 10 : 0);
  }
  /** What the code panel holds above the stop's name: the line that names the file. */
  function above() { return $('ghead').getBoundingClientRect().top - panel.getBoundingClientRect().top; }
  /** Rest the pane on a stop's lines. */
  function rest(s) {
    var head = $('L' + s.from), hits = code.querySelectorAll('tr.hit'), first = hits[0];
    if (!head) return;
    var y = head.offsetTop - 8;
    if (phone.matches) {
      // from the function's first line to the last that ran: the panel grows for them, as far as the screen goes, and
      // past that by the line that names the file, which bring() then leaves above the screen
      panel.style.height = '';
      var last = hits[hits.length - 1], usual = panel.offsetHeight, around = usual - code.clientHeight, most = Math.max(usual, room() - 2 * EDGE) - around;
      if (first) {
        var end = last.offsetTop + last.offsetHeight + 4, start = first.offsetTop - 4;
        if (end - start > most) most += above();
        if (end - y > most) y = Math.min(start, end - most);
        if (end - y > usual - around) panel.style.height = Math.min(most, end - y) + around + 'px';
      }
    } else if (first && first.offsetTop - y > code.clientHeight * 0.7) {
      // the function's first line at the top, unless what ran would then be out of the pane
      y = first.offsetTop - Math.min(140, code.clientHeight / 3);
    }
    code.scrollTop = Math.max(0, y);
    code.scrollLeft = 0;
  }
  /** On a phone, the page itself goes to the stop when part of it is out of sight: its file, its name and its lines, or
      its name and its lines when they need the whole screen. */
  function bring() {
    var r = panel.getBoundingClientRect(), top = r.top;
    if (r.height > room() - 2 * EDGE + 1) top += above();
    if (top < 0 || r.bottom > room()) window.scrollTo({ top: window.scrollY + top - EDGE, behavior: 'instant' });
    stand();
  }
  /** The page is at its stop. Taken again two frames on, when the browser has made its own small corrections to the scroll. */
  function stand() {
    function take() { stood = panel.getBoundingClientRect().top; away = false; }
    take();
    requestAnimationFrame(function () { requestAnimationFrame(take); });
  }
  if (phone.matches) place();
  window.addEventListener('scroll', function () {
    if (window.innerWidth === wide) away = phone.matches && Math.abs(panel.getBoundingClientRect().top - stood) > NUDGE;
  }, { passive: true });
  // Play shows its captions under the code. This runs after Play's own listener, so they are there to make room for.
  document.addEventListener('click', function (e) {
    if (!phone.matches || !e.target.closest('#tplaybtn') || !$('tplay').classList.contains('playing')) return;
    if (panel.offsetHeight > room() - 2 * EDGE) rest(stops[i]);
    bring();
  });
  // a phone's address bar changes the height as the page scrolls: only a new width is a new layout
  window.addEventListener('resize', function () {
    if (window.innerWidth === wide) return;
    wide = window.innerWidth;
    var was = $('ghead').parentNode === panel;
    if (was !== phone.matches) place();
    if (was || phone.matches) rest(stops[i]);
    if (phone.matches && !away) bring();
  });

  function row(dl, name, fill) {
    var d = make('div'), dd = make('dd');
    d.appendChild(make('dt', '', name)); fill(dd); d.appendChild(dd); dl.appendChild(d);
  }
  function facts(s) {
    var dl = $('rows');
    dl.textContent = '';
    row(dl, s.fromName, function (dd) {
      dd.appendChild(document.createTextNode(s.from_));
      if (s.fromCode) { dd.appendChild(document.createElement('br')); dd.appendChild(make('code', '', s.fromCode)); }
    });
    var quiet = 0, shown = 0;
    if (s.values.length) row(dl, 'Values', function (dd) {
      s.values.forEach(function (v) {
        if (v[1] === 'None' && s.values.length > 4) { quiet++; return; }
        var c = make('code', 'v'); c.appendChild(make('i', '', v[0] + ' = ')); c.appendChild(document.createTextNode(v[1])); dd.appendChild(c); shown++;
      });
      if (quiet) dd.appendChild(make('span', 'v', (shown ? quiet + ' more ' : 'All ' + quiet + ' ') + (quiet === 1 ? 'was' : 'were') + ' None'));
    });
    row(dl, s.endName, function (dd) { dd.appendChild(make(s.endCode ? 'code' : 'span', '', s.end)); });
    if (s.outs.length) row(dl, 'Calls out to', function (dd) {
      s.outs.forEach(function (o) { dd.appendChild(make('code', 'v', o)); });
      if (s.outsMore) dd.appendChild(make('span', 'v', s.outsMore));
    });
  }

  function show(n, opts, asked) {
    if (n < 0 || n >= stops.length) return Promise.resolve({ index: i, seeked: false, superseded: false });
    var before = motion ? motion.capture() : null, s = stops[n], opened = i < 0, under = $('tplay').getBoundingClientRect().top;
    i = n;
    show_file(s.file);
    light(s, n);
    crumb.textContent = '';
    s.file.split('/').forEach(function (part, k, all) {
      if (k) crumb.appendChild(document.createTextNode(' / '));
      crumb.appendChild(make(k === all.length - 1 ? 'b' : 'span', k === all.length - 1 ? '' : 'd', part));
    });
    meta.textContent = (s.part ? 'at least ' : '') + s.lit.length + ' of ' + s.codeLines + (s.codeLines === 1 ? ' line of code ran' : ' lines of code ran');
    $('gstep').textContent = 'Stop ' + (n + 1) + ' of ' + stops.length + ' \\u00b7 ' + s.depthText;
    $('gtitle').textContent = s.title;
    $('gwhere').textContent = s.file + ', lines ' + s.from + ' to ' + s.to;
    var path = $('gpath');
    path.textContent = '';
    s.path.forEach(function (p) { path.appendChild(document.createTextNode(p + ' \\u203a ')); });
    path.appendChild(make('b', '', s.title));
    path.hidden = !s.path.length;
    $('gchanged').hidden = !files[s.file].changed;
    var words = $('gtext');
    words.textContent = '';
    s.lead.split('\\x60').forEach(function (t, i) { if (t) words.appendChild(i % 2 ? make('code', '', t) : document.createTextNode(t)); });
    words.appendChild(document.createTextNode(s.text.slice(s.lead.length)));
    facts(s);
    // the stop's name can take more lines than the last one's did
    if (phone.matches) {
      rest(s);
      if (opened) stand();
      else if (!(asked && away && $('tplay').classList.contains('playing'))) bring();
      // Play goes on by itself, and the reader has scrolled away. What they read under the code stays where it is on the
      // screen when the code above it takes more room or less: Chrome sees to that itself, Safari doesn't.
      else if (panel.getBoundingClientRect().top < 0) window.scrollBy({ top: $('tplay').getBoundingClientRect().top - under, behavior: 'instant' });
    }
    $('gbar').style.width = ((n + 1) / stops.length * 100) + '%';
    $('gback').disabled = n === 0;
    $('gnext').disabled = n === stops.length - 1;
    var list = $('path').children;
    for (var k = 0; k < list.length; k++) {
      if (k === n) list[k].setAttribute('aria-current', 'step'); else list[k].removeAttribute('aria-current');
    }
    var box = $('path'), on = list[n];
    if (on.offsetTop < box.scrollTop) box.scrollTop = on.offsetTop;
    else if (on.offsetTop + on.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = on.offsetTop + on.offsetHeight - box.clientHeight;
    document.dispatchEvent(new CustomEvent('tour:stop', { detail: { index: n } }));
    var how = opts && opts.motion === 'held' ? 'held' : !(opts && opts.motion === false);
    return motion ? motion.run(before, n, how) : Promise.resolve({ index: n, seeked: false, superseded: false });
  }

  stops.forEach(function (s, n) {
    var b = make('button'), t = name('span', 't', s.title);
    b.type = 'button';
    b.style.paddingLeft = (12 + Math.min(s.indent, 9) * 12) + 'px';
    b.appendChild(t);
    if (s.times > 1) b.appendChild(make('span', 'x', 'ran ' + (s.atLeast ? 'at least ' : '') + s.times.toLocaleString('en-US') + ' times'));
    b.addEventListener('click', function () { show(n); });
    $('path').appendChild(b);
  });
  $('gnext').addEventListener('click', function () { show(i + 1); });
  $('gback').addEventListener('click', function () { show(i - 1); });
  document.addEventListener('keydown', function (e) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || /^(SELECT|INPUT|TEXTAREA)$/.test(e.target.tagName || '')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); show(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); show(i - 1); }
  });

  window.__repo = { current: function () { return open; } };
  window.__tour = {
    step: function () { return stops[i]; },
    index: function () { return i; },
    count: function () { return stops.length; },
    go: function (n, opts) {
      if (typeof n !== 'number' || n % 1 !== 0 || n < 0 || n >= stops.length) {
        return Promise.reject(new RangeError('no stop ' + n + ': this tour has ' + stops.length));
      }
      return show(n, opts, true);
    },
    seek: function () { if (motion) motion.seek(); },
    moving: function () { return !!(motion && motion.moving()); }
  };
  show(0, { motion: false });
})();
`;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = (n: number): string => String(n).padStart(2, '0');
const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

function dateOf(d: Date): string {
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Every string of a value made inert, for the page's data. */
function inertAll<T>(v: T): T {
  if (typeof v === 'string') return inert(v) as T;
  if (Array.isArray(v)) return v.map(inertAll) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, inertAll(x)])) as T;
  return v;
}

/** Said where the list of calls into other packages is cut. */
const moreOuts = (n: number, unkept: boolean): string => (unkept ? `and ${n > 0 ? `at least ${n}` : 'maybe'} more` : n > 0 ? `and ${n} more` : '');

function pageStop(s: RunStop, all: RunStop[], kept: boolean): Record<string, unknown> {
  const byCall = new Map(all.map((x, n) => [x.call, n]));
  const v = s.outcome.value;
  const least = Math.min(...all.map((x) => x.depth));
  return {
    title: s.title, file: s.file, from: s.from, def: s.def, to: s.to, lit: s.lit, codeLines: s.codeLines, times: s.times, atLeast: s.atLeast, part: s.part && s.lit.length < s.codeLines, fromName: s.lazy ? 'Started from' : 'Called from', indent: s.depth - least,
    depthText: `${count(s.depth, 'call')} deep`, path: s.path, lead: s.lead, text: s.text, values: s.values, touches: s.touches,
    from_: s.caller
      ? s.via ? `${outsideName(s.via)}, below ${s.caller.name} (${s.caller.file}, line ${s.caller.line})` : `${s.caller.name}, ${s.caller.file} line ${s.caller.line}`
      : s.via ? `${outsideName(s.via)}, line ${s.via.line}, outside this repository` : 'the command itself',
    fromCode: s.caller?.code ?? null,
    endName: s.outcome.how === 'returned' ? 'Returned' : s.outcome.how === 'raised' ? 'Raised' : 'Ended',
    end: s.outcome.how === 'returned' ? v ?? (kept ? 'a value that was not kept (only a function\'s first 500 calls keep theirs)' : 'a value, not shown') : s.outcome.how === 'raised' ? v ?? 'an exception'
      : s.outcome.how === 'closed' ? 'closed part-way' : s.outcome.how === 'unknown' ? 'at Python\'s recursion limit' : s.lazy || s.part ? 'with no ending recorded' : 'still open when the recording ended',
    endCode: v !== null,
    outs: [...new Set(s.outs.map((o) => `${o.module}.${o.name}, from line ${o.line}`))].slice(0, 6),
    outsMore: moreOuts(new Set(s.outs.map((o) => `${o.module}.${o.name} ${o.line}`)).size - 6, s.moreOuts),
    jumps: all.flatMap((x) => (x.parent !== null && x.parent === s.call && x.caller?.line ? [{ line: x.caller.line, stop: byCall.get(x.call)! }] : [])),
  };
}

/** The page. `run.stops` come from `buildStops`, so each one is a recorded call. */
export function renderRunView(run: RunPage): string {
  const t = (s: string): string => escapeHtml(inert(s));
  const c = run.counts;
  const data = {
    stops: run.stops.map((s) => inertAll(pageStop(s, run.stops, run.values))),
    // the source keeps its line breaks, which are the page's rows; every other control character is made visible
    files: run.files.map((f) => ({ path: inert(f.path), changed: f.changed, text: f.text.split(/\r\n|\r|\n/).map((l) => l.split('\t').map(inert).join('\t')).join('\n') })),
    code: run.code,
  };
  const where = run.commit ? `commit <b>${t(run.commit.slice(0, 10))}</b>${run.dirty ? ', with changes that are not committed' : ''}` : 'not in a git commit';
  const unnamed = c.unnamed ? ` ${c.atLeast ? 'At least ' : ''}${count(c.unnamed, 'call')} of lambdas or generator expressions also ran; they have no name, so no stop.` : '';
  const left = c.left === 0 ? (c.atLeast || c.unnamed ? '' : 'None is left out.') : `The other ${c.left === 1 ? 'one is' : `${c.left.toLocaleString('en-US')} are`} left out.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t(run.question)}</title>
<style>${baseCss()}</style>
<style>${alternateCss()}</style>
<style>${TOUR_MOTION_CSS}</style>
<style>${TOUR_PLAY_CSS}</style>
<style>${RUN_CSS}</style>
<script>${skinScript()}</script>
</head>
<body>

<div class="topbar">
  <div class="repoline">
    <span class="name">${t(run.repo)}</span>
    <span class="chip">a recorded run</span>
    <span class="grow"></span>
    ${skinPicker()}
  </div>
</div>

<header class="runhead">
  <h1>${t(run.question)}</h1>
  <code class="cmd">${t(run.command)}</code>${run.hidden ? ` <span class="rest">and ${count(run.hidden, 'argument')}, not shown</span>` : ''}
  <p class="facts">Recorded on <b>${t(dateOf(run.recordedAt))}</b>, ${where}, Python ${t(run.python)}, exit code ${run.exitCode}.
    ${c.atLeast ? 'At least ' : ''}${count(c.calls, 'call')} to ${count(c.functions, 'function')} ran. ${count(c.stops, 'is a stop', 'are stops')} here. ${left}${unnamed}</p>
</header>

<div class="layout">
  <div class="panel files">
    <h3>What ran, in order</h3>
    <div class="path" id="path"></div>
  </div>
  <div id="stage">
  <div class="panel" id="codepanel">
    <div class="filehead">
      <span class="crumb" id="crumb"></span>
      <span class="filemeta" id="filemeta"></span>
    </div>
    <div class="code" id="code" tabindex="0" role="region" aria-label="The code of this stop"></div>
  </div>
  ${TOUR_PLAY_HTML}
  </div>
  <div class="panel" id="side">
  <div id="guide" class="on">
    <div class="gbody">
      <div class="ghead" id="ghead">
        <div class="gstep" id="gstep"></div>
        <h2 id="gtitle"></h2>
      </div>
      <div class="gwhere" id="gwhere"></div>
      <p class="gpath" id="gpath"></p>
      <p class="changed" id="gchanged" hidden>This file has changed since the run. These are its lines as they were when they ran.</p>
      <div class="gtext" id="gtext"></div>
      <div class="progress"><i id="gbar"></i></div>
      <div class="gnav">
        <button class="btn" id="gback" type="button">Back</button>
        <button class="btn primary" id="gnext" type="button">Next</button>
      </div>
      <dl class="rows" id="rows"></dl>
    </div>
  </div>
  </div>
</div>

<section class="about">
  <h2>How this tour was made</h2>
  <p>Every stop is a call that repo-tour recorded while the command ran. Bright lines ran in that call; dim lines did not.${run.stops.some((s) => s.part && s.lit.length < s.codeLines) ? ' Where a stop says "at least", the recording lost sight of the call before it ended, so a dim line may have run too.' : ''}</p>
  <p>${t(run.rule)}</p>
  ${run.notes.map((n) => `<p>${t(n)}</p>`).join('\n  ')}
</section>

<script>${HIGHLIGHTER}</script>
<script>window.__RUN__ = ${embedJson(data)};</script>
<script>window.__PLAY__ = ${embedJson(playTimeline(run.stops.map((s) => ({ title: inert(s.title), text: inert(s.lead.replace(/`/g, '') + s.text.slice(s.lead.length)) }))))};</script>
<script>window.__VOICE__ = [];</script>
<script>${TOUR_MOTION_SCRIPT}</script>
<script>${RUN_SCRIPT}</script>
<script>${TOUR_PLAY_SCRIPT}</script>
</body>
</html>
`;
}
