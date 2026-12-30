# repo-tour — CURRENT WORK

Present tense only. Updated at EVERY handoff (see the handoff procedure).
Target size: ~2 pages. The live edge is never pruned; the recent past keeps
~15 items or ~30 days, one line each with the WHY; anything older is dropped
here and found via the reference table below.

## Live edge

<!-- What is in motion right now: one line per active ticket/effort —
     what, why, where it stands, what is next. Never pruned while live. -->

- **Foreman runs 2026-12-29 (narrowed by the owner to T-119):** main went public at `787078b` on the owner's yes (GA-32),
  and again the same evening with **T-119** (merge `75d2685`, GA-33: the merge and one push). `repo-tour run` made python-dotenv
  1.1.0 or later take the recorder for a debugger, so a program could load a different `.env` than it does on its own. Now it
  loads the same one. Python 3.12 and later record through `sys.monitoring`; 3.9 to 3.11 keep `sys.settrace` and hide it from
  a program that only looks. Recording takes 1.3 to 1.7 times as long as it did, and the README says so. Full suite on the
  merged main: 1434 passed, 2 skipped, 0 failed. A first run, on a busy machine, failed `tour-play`'s "writing a note or a
  question pauses play" in both motion modes: it plays at 12 times speed, so a slow click lands after the stop has ended. That
  file passed alone three times and in the clean run. It is the same fault as **T-117**'s. **T-118** and **T-120** have approved
  specs (GA-31) and are not built. Filed: **T-121**, T-119's small leftovers.
- **Foreman run 2026-12-23 (the audience lane; GA-30 for T-114 and T-115, GA-28 for T-100):** **T-114** (`43d24b9`) and
  **T-115** (`83824ac`) are on main, public since 2026-12-29, and wait at uat for the owner's accept. `repo-tour short`
  makes one voiced phone clip (1080x1920) of one real function, read from git at a pinned commit, with the license checked.
  `repo-tour run` records a Python command and tours only the calls that ran. The full suite on T-115's first landing: 1400
  passed, 0 failed, 2 skipped. Two fixes followed (`fix/T-115-before-push`, `f46b135`): Play on a phone goes on following
  after a small nudge of the page, and a clip's stop that shows another function's lines is refused, because it could
  say they didn't run when they did. **T-100** is on `feat/T-100-clip-stage-window` at `4f9679c`, at its merge gate with two renders to go: a clip's code panel grows as far as H.264 level 4.2
  allows and is never under 420 px. Filed: **T-116**, **T-117**, **T-118**.
- **Foreman run 2026-12-09 (the tour lane):** **T-104** is built, reviewed twice and voiced on a branch, and not
  landed: `fix/T-104-env-heard-as-end` at `d8a7ccd`, pushed. When the ear mishears a short file word said right after
  its own folder ("the picks engine's env", from `picks/env.py`), the voice says it as letters ("E N V") and the screen
  keeps `env`. On that build autoSQL's tour speaks 33 of its 33 stops, and repo-tour's own speaks 30 of 30. It waits
  on the owner's spec_ready and merge. **T-59, T-63 and T-67 are complete** (accepted 2026-11-17, GA-24; their
  release and monitor stages passed this run).
- **Foreman run 2026-12-08 (the tour lane; GA-28, the owner's plan form of 2026-12-07, Q7, confirming his Dec 3
  answers):** **T-80 is complete** (accepted for the owner on his "accept T-80", GA-28). Three changes landed and wait
  at uat for the owner's accept. **T-90** (`2670b1b`): a spoken tour keeps each stop's names, so a stop whose name the
  ear mishears no longer goes silent. autoSQL's tour speaks 32 of its 33 stops (30 before), and repo-tour's own still
  speaks 30 of 30. **T-81** (`40e1057`): `--help` and `-h` print a command's usage and run nothing. **T-89**
  (`122cf84`): the repo view uses the one shared embed helper, with no change on screen. **T-100** (the clip's code
  panel at the window's size) waits on the owner's call: at 2x, that panel needs H.264 level 5, above the 4.2 the
  phone clip keeps to. Filed and not built: **T-103** and **T-104** (autoSQL's stop 10 is still silent, because the
  ear hears "env" as "end").
- **Foreman run 2026-12-01 (tokens and motion, the tour lane; GA-25, the owner's form of 2026-12-01):** the tour
  starts to move. **T-70 is complete** (`d162dd9`, accepted for the owner by the foreman after its own check, GA-25):
  Next and Back now move the tour. The code pane glides to the stop's lines and the highlight sweeps in, the page
  itself never scrolls, and reduced motion jumps straight there. **T-69 is complete** (`33eba91`, GA-25): a stop's
  short summary keeps its opening words when its first sentence names a file (autoSQL's "demo" stop read "py compiles
  it to SQL…"). **T-71 is complete** (`6e1bb04`, GA-25): a Play button runs the tour by itself, stop by stop, with
  the stop's words as captions under the code in short beats; Pause holds it, Back and Next work mid-play, and reduced
  motion starts nothing by itself. **T-72 is complete** (`7f3d841`, and its name guard `e6bcbed`, GA-25): Play speaks
  each stop through the shared motion kit's narration step, and the captions change beat when the voice does. A stop
  the voice could not pass plays as captions only. The tour page stays one offline file. A reworded beat keeps every
  name the stop's text has. On main's build, repo-tour's own tour voiced 29 of 30 stops and a cold autoSQL tour 31 of
  33. **T-73 is complete** (`c536e2f`, GA-25): `repo-tour clip` turns a tour, or a range of its stops,
  into an MP4 a phone plays. Michael reads each stop within 0.1 s of its start, with the captions under the code and a
  contact sheet beside it. Stops 4-8 of repo-tour's own tour make a 3.4 MB clip of two minutes. The clip cuts between
  stops. **T-77** (a safeguard on the served page, `ca0a41f`) is complete: the owner accepted it (GA-27). **T-80 is
  complete** (`f529b06`, built under GA-27, accepted for the owner under GA-28): a clip now moves the way the page
  does. The code glides to the new lines, then the highlight sweeps in.
- **Foreman run 2026-11-11 (the owner busy, then away from 5:35 pm Denver; announcements A-20261111-1712-5c46 and
  A-20261111-1731-24c9):** **T-58 is complete** (`c08940d`, signed off for the owner by the foreman after its own check,
  GA-19): a PR tour now tells the truth about the diff itself. A file turned into a folder tours instead of failing, an
  accented name is read and named, a link is named as not read, a rename has its real counts, a diff over 32 MiB keeps
  its counts, GONS's tours lose a false staleness warning, the page shows what the tour's steps say, the model gets
  bounded prompts and no binary bytes, a package folder shows its diffs, and the CLI keeps its columns. Its review
  failed the first build on four blockers, all fixed. **T-63 is landed** (`50d71d5`, from Build Tutorials' T-72 patch,
  on the owner's Nov 10 form, GA-21): a `.gitattributes` or a `.repo-tour/` cache file the repository commits as a
  link, a FIFO or a huge file is no longer read. Two more security fixes, started that night under the owner's
  "security holes only" rule, landed beside it; the owner accepted all three on 2026-11-17 (GA-24):
  **T-67** (`6ba0f11`, GA-23): repo-tour writes its `.repo-tour/` cache only inside the repository it tours; a link the
  repository commits there is replaced or refused, never written through, and a refused cache is said in one line.
  **T-59** (`237dfab`, GA-22): a file, folder or branch name, or a value in a cache the repository ships, prints in the
  terminal as visible escapes, never as escape sequences or forged lines. **T-68** holds every non-security find of
  the 2026-10-16, 2026-10-19 and 2026-11-11 runs as one parked ticket for the owner (it replaces T-57).
- **Foreman run 2026-10-16 (the owner away; GA-16, the away form):** five tickets complete, each signed off for the
  owner by the foreman after its own check (GA-16, GA-18). **T-36** (`cf46d61`): a file name can no longer run script
  on the repo page, the digest view or the Ask panel. **T-45** (`7d30c3b`; filed by the T-34 seat and started at once
  under the owner's "security holes only", GA-17): repo-tour answers only requests sent to its own address. **T-34**
  (`7586769`): only a visit the reader made starts a tour's rebuild, and no page can be framed by another site (it
  took in T-46, now closed). **T-30** (`2dbb759`): the build tutorial's practice files parse; on the owner's
  sql-gauntlet `tools/validate.js` and `server.js` the checker goes from 2 parse errors to 0. **T-38** (`2b9d38f`): a
  file near the parser's limit peaks at 1.7 GB instead of 4.2 GB, and a 29 MiB Python file no longer kills the server;
  the worker idea is parked as **T-55** until its trigger (GA-16 Q4). **T-44** (the signal tests under load) passed review 2 and landed in
  the next run. The owner set this run's meter lines at 30/33/35% of the week, so T-37 (approved, GA-15) started in the
  next run. Non-security finds are kept for ONE combined ticket (the owner's note on GA-16), not fixed.
- **Foreman run 2026-10-14 (GA-14: the owner's sign-off form, then "go ahead and get started on a
  foreman loop"):** the owner accepted **T-14, T-20 and T-16**, now complete. **T-29 is complete**
  (`7d36f02`; the owner accepted it, GA-15): a cached tour page is reused only while the code that made it runs, and
  Rebuild re-renders. It also took in T-32's three cross-site guards (closed done-elsewhere). **T-31 is complete**
  (`062c9b8`; accepted, GA-15): one file never stops a digest, and the repo page says which file was
  not read and why. T-21 is "not now" (the owner, GA-14) and T-19 stays parked. The seats found more that main
  has too; the owner said yes to T-36, T-34, T-44, T-37 and T-38 (GA-15). T-33 is "not now". **All six pieces the owner described on day one are shipped**: the sixth, GONS
  integration, was built on the GUTS side (below), so **T-7 is not needed**.
- **GONS integration: built on the GUTS side, so this repo has nothing to do.** 2026-08-27, on the owner's instruction, GUTS
  ticket **T-55** was filed ("Bring repo-tour's PR tours into the GONS Office PR section")
  with a first-hand brief at `GUTS/.autodev/handoffs/T-55.md`, and the live `guts-bridge`
  session was messaged. Its `spec_ready` was deliberately NOT cleared: how it lands in the
  Office is GUTS's decision. **Update 2026-10-07: GUTS built it, so T-7 is not needed.** GUTS
  closed T-55 on 2026-09-27 and folded it into GUTS **T-212** (slice C3: open a change's
  repo-tour from its ticket page). C3 landed on gons `main` `a518a49` on 2026-10-05 and is
  switched on (`GONS_FOREMAN_ACT`). GONS runs THIS checkout's CLI (`pr <tree> --base <sha>
  --head <sha>`, in a temp dir) and reads `DEFAULT_MODEL` from `dist/interpret.js`
  (`gons/backend/app/foreman_tour.py`). So keep `dist/` built and that CLI shape stable.
  Known gap, logged LOW on GUTS's side: the Ask panel in a GONS-served tour needs this repo's
  own server running.
- **T-19** (bug) — The codex provider still gets a shell: its read-only sandbox is not 'no tools' — intake
- **T-21** (bug) — A Ctrl-C through the ./repo-tour launcher can kill repo-tour before it cleans up (its… — intake
- **T-33** (bug) — After an update every open tour reloads at once, and each waits behind the rebu… — intake
- **T-55** (techdebt) — Parse in a worker that can be stopped (parked until its trigger): give a huge f… — intake
- **T-68** (techdebt) — Follow-ups found in the 2026-10-16, 2026-10-19 and 2026-11-11 runs, kept as one… — intake
- **T-81** (bug) — `repo-tour tour --help` prints the command's usage and runs nothing — landed `40e1057`, at uat; its accept is the owner's
- **T-88** (techdebt) — Follow-ups found in the 2026-12-01 run, kept as one ticket — intake, parked for the owner
- **T-89** (techdebt) — the repo view uses the one shared embed helper (no change on screen) — landed `122cf84`, at uat; its accept is the owner's
- **T-90** (feature) — a spoken tour keeps each stop's names, so a misheard name no longer silences a stop — landed `2670b1b`, at uat; its accept is the owner's
- **T-91** (bug) — An unknown option is dropped silently: repo-tour tour --hlep runs a whole tour — intake
- **T-92** (bug) — repo-tour tour help crashes with a raw file-not-found stack trace — intake
- **T-103** (feature) — A code name's dropped parts may be said aloud: 'slash api slash pick' for /api/pick — intake
- **T-104** (bug) — autoSQL's stop 10 stays silent: the ear hears 'engine's env' as 'engine's end' — built on `fix/T-104-env-heard-as-end` (`d8a7ccd`, pushed), at refine; its spec_ready and merge are the owner's
- **T-105** (bug) — An architecture stop reads 'It is imports demo.': a part that only imports gets… — intake
- **T-106** (feature) — Every symbol carries the shared path::qualname name state-map uses (RT-2, Throu… — uat
- **T-107** (feature) — repo-tour pr --json and a package export: the PR tour plan as data (RT-1, Throu… — uat
- **T-108** (bug) — prPlan: two calls sharing one cacheDir on a root with no digest can race — intake
- **T-109** (bug) — prPlan ranges: a top-of-file removal, a binary diffed as text, a file turned sy… — intake
- **T-110** (feature) — T-107 small follow-ups: interpreted flag, signal handlers in a library caller, … — intake
- **T-111** (bug) — T-67's test calls claude -p live when .cache/interpret is cold — intake
- **T-112** (feature) — T-106 follow-ups: Mocha and node:test naming, grammar versions shared with stat… — intake
- **T-113** (bug) — llm: an uncaught EPIPE when the model program exits before reading its prompt — intake
- **T-115** (feature) — Ask a repo a question and watch the real run answer it: a tour whose stops are … — uat
- **T-114** (feature) — repo-tour short: a phone-shaped voiced clip (1080x1920) of one real function, c… — uat
- **T-116** (feature) — T-114 follow-ups: repo-tour short's leftover edges, and whether main's other gi… — refine
- **T-117** (bug) — tour-voice's Pause and Play test times the machine: read the voice's position i… — intake
- **T-100** (feature) — A clip's code panel takes the window's size again (T-88 item 20) — gate
- **T-119** (bug) — repo-tour run changes which .env a program loads: python-dotenv takes the recor… — uat
- **T-118** (bug) — repo-tour run: small gaps left by T-115's last check (a script folder ending in… — queue
- **T-120** (feature) — A clip can show the results side by side, and a file before and after: the two … — queue
- **T-121** (bug) — repo-tour run: small gaps left by T-119's check (slower after a thread sets a m… — intake

## Waiting on

<!-- Holds: "waiting at <gate> on <keyholder> since <date>, ping sent to
     <channel>" — no session should discover a hold by archaeology (ruling 24). -->

- **T-21** and **T-33** — the owner said "not now" (GA-14, GA-15). **T-19** — parked by the owner (GA-13).
- **T-81**, **T-89** and **T-90** wait at uat on the owner since 2026-12-08 (landed `40e1057`, `122cf84` and
  `2670b1b` under GA-28). Their accepts are his, and each `uat.md` says what to look at. No page was sent, because he
  was away. **T-55**, **T-68** and **T-88** are parked for the owner.
- **T-106** — landed `f75e340` (GA-29); waits at uat for the owner's accept since 2026-12-12. Its spec gate was cleared
  on-behalf, so the tracker's spec_ready line for it was stale.
- **T-107** — landed `7648e90` (GA-29); waits at uat for the owner's accept since 2026-12-12. `.autodev/evidence/T-107/uat.md` says how to see it work
- **T-115** — landed `83824ac` (GA-30), public since 2026-12-29; waits at uat for the owner's accept.
- **T-114** — landed `43d24b9` (GA-30), public since 2026-12-29; waits at uat for the owner's accept.
- **T-119** — landed `75d2685` (GA-33), public since 2026-12-29; waits at uat for the owner's accept.
- **T-118**, **T-120** — specs approved (GA-31), not built; the owner put them off on 2026-12-29.

## Recent past (~15 items / ~30 days)

<!-- One line per completed item, WITH the why. Newest first. Prune from the
     bottom; the permanent record lives in tickets, events.jsonl, and wiki. -->

- 2026-12-12 **Foreman run 2026-12-12 (Throughline phase 1, fm-throughline; GA-29): T-106 and T-107 landed**
  (`f75e340`, `7648e90`, ledger `ce096d9`). Every symbol carries state-map's `path::qualname` id, and `repo-tour pr
  --json` gives the PR tour plan as data. Why: Throughline's PR page is built on both. Built and tested in scratch
  clones only; `dist/` here was not rebuilt and lags the source. Not pushed (the owner's). T-108 to T-113 hold their
  reviews' follow-ups; this repo's `.autodev/` is gitignored, so those tickets live only on this disk. RESUME: `throughline/.autodev/foreman/2026-12-12/RESUME.md`.
- 2026-12-09 **T-59, T-63 and T-67 complete** (merges `237dfab`, `50d71d5`, `6ba0f11`; accepted 2026-11-17, GA-24).
  Why: a repository's names print in the terminal as text, a hostile `.gitattributes` or cache file can't make
  repo-tour read without end, and the `.repo-tour/` cache is never written through a committed link. Their release
  and monitor stages passed with 111 commits on top and nothing reverting them.
- 2026-12-08 **T-90 landed** (`2670b1b`, GA-28). A stop whose code name the ear mishears no longer goes silent, so
  autoSQL's tour speaks 32 of its 33 stops (30 before) and repo-tour's own speaks 30 of 30. Why: a silent stop is a
  gap a buyer hears. It waits at uat.
- 2026-12-08 **T-81 and T-89 landed** (`40e1057`, `122cf84`, GA-28). `--help` prints usage instead of running a
  model-written tour, and the repo view shares one embed helper. Both wait at uat.
- 2026-12-08 **T-80 COMPLETE** (GA-28). A recorded clip glides between stops the way the page does. The owner's Dec 3
  "accept T-80" was confirmed on his Dec 7 plan form.
- 2026-12-08 **T-101 and T-102 CLOSED duplicate** of T-91 and T-92, which were filed on Dec 3.
- 2026-12-02 **T-73 complete** (`c536e2f`, GA-25) — `repo-tour clip` makes a narrated MP4 of a tour or a range of
  its stops, the proof GIMS can show a buyer; after landing it made a 76 s, 2.6 MB clip of autoSQL's tour (monitor).
- 2026-12-02 **T-72 complete** (`7f3d841`, `e6bcbed`, GA-25) — Play speaks each stop in Michael's voice; the rerun
  voiced 29 of 30 stops (bar 27) and a cold autoSQL tour 31 of 33 (bar 90%).
- 2026-12-02 **T-72's name guard landed** (`e6bcbed`) — a reworded caption keeps every name in the stop's text, so a
  beat said another way still says the same thing.
- 2026-12-02 **T-77 complete** (`ca0a41f`) — a safeguard on the served page; the owner accepted it (GA-27).
- 2026-12-02 **T-69, T-70, T-71 complete** (`33eba91`, `d162dd9`, `6e1bb04`) — the tour moves between stops and runs
  itself with captions, the first steps to a tour GIMS can show a buyer.
- 2026-11-17 **T-63, T-59, T-67 accepted** by the owner on the evidence (GA-24); they sit at release.
- 2026-11-11 **T-67, T-59, T-63 landed** (`6ba0f11`, `237dfab`, `50d71d5`) — a repository can no longer steer repo-tour
  through what it commits: no endless read of a planted file, no write through a planted link, no escape sequence or
  forged line in the terminal. Why: repo-tour reads repositories its owner did not write.
- 2026-11-11 **T-57 CLOSED superseded** by T-68 (the same parked list plus two runs' finds: still one ticket);
  **T-60 CLOSED duplicate** of T-67 (T-59's reviewer found the same write on its own).
- 2026-11-11 **T-58 COMPLETE** (signed off for the owner by the foreman, GA-19; landed `c08940d`) — ten wrong answers a
  PR tour gave about the diff itself (T-57's items 18-27), each shown wrong on main and right on the branch at GONS's
  layer; 290 real commit pairs tour as before. Why: a tour that is confidently wrong sends a reviewer the wrong way.
- 2026-10-19 **foreman run** — T-44 and T-37 complete (GA-16); T-58 filed on the owner's form (GA-19) and stopped
  mid-build at the owner's wind-down.
- 2026-10-19 **T-56 CLOSED superseded** by T-57, which holds its 17 items plus the 2026-10-19 run's 13, so the
  owner still has ONE parked ticket of non-security finds (their note on GA-16 Q2).
- 2026-10-19 **T-37 COMPLETE** (signed off for the owner by the foreman, GA-16; landed `3e840c0`) — a file a PR tour
  could not read on one side (a parse failure, a class that differs between the sides, a source file over 64 MiB)
  read as its whole public surface added or removed, ranked first and rippled; now it is not scored, and the page, the
  tour and the CLI say which side and why. Files read on both sides score exactly as before.
- 2026-10-19 **T-44 COMPLETE** (signed off for the owner by the foreman, GA-16; landed `5dece29`) — one signal sent as
  `pr`'s first model call started waited about 1 s at rest and up to 5 s on busy cores, because nothing held Node's
  event loop while V8 compiled the parser in the background; one timer held for the length of `pr` makes it a few
  milliseconds, and T-20's 3 s signal tests pass under load unchanged. T-21's pause part closed with it.
- 2026-10-17 **T-38 COMPLETE** (signed off for the owner by the foreman, GA-16; landed `2b9d38f`) — reading a node's
  child list kept one JS object per child, so a file near the parser's limit peaked at 4.2 GB and a 29 MiB Python file
  killed the server; every walk now reads children from a cursor (8 MiB of `(`: 1.7 GB; the digest's output unchanged).
- 2026-10-17 **T-30 COMPLETE** (signed off for the owner by the foreman, GA-16; landed `2dbb759`) — the build
  tutorial's practice files could fail to parse, so the checker reported errors the learner never made; now every
  JS/TS practice file parses (0 of 98,334 sampled ranges fail; main failed 9,780) and each declaration hides its own body.
- 2026-10-17 **T-46 CLOSED done-elsewhere** (T-34's AC5, `7586769`) — every HTML page now refuses to be shown inside
  another site's frame.
- 2026-10-17 **T-34 COMPLETE** (signed off for the owner by the foreman, GA-16; landed `7586769`) — another site's
  page could start a tour's rebuild, and its model calls, with an image or a background request; now only the reader's
  own visit does (repo-tour's pages, the address bar, or a link the reader clicks, GONS's included).
- 2026-10-16 **T-45 COMPLETE** (signed off for the owner by the foreman, GA-18; landed `7d30c3b`) — the server
  answered any `Host`, so a page whose name pointed at this machine passed every guard; now it answers only
  `127.0.0.1`, `localhost` and `[::1]` on its own port.
- 2026-10-16 **T-36 COMPLETE** (signed off for the owner by the foreman, GA-16; landed `cf46d61`) — the page
  scripts that build an attribute from a file name now escape quotes, so a repo the owner does not control cannot
  run script on the repo page, the digest view or the Ask panel.
- 2026-10-15 **T-31 COMPLETE** — One file with a long expression chain aborts the whole digest: the import walk …
- 2026-10-15 **T-29 COMPLETE** — Cached tour pages outlive the code that made them: the page version hashes 5 of…
- 2026-10-15 **T-32 CLOSED done-elsewhere** (T-29's AC8, `7d36f02`) — `/api/add`, `/api/remove` and
  `/api/llm-set` acted on another site's request; with codex logged in, a page anywhere could switch the
  provider and send a toured repo's source to another vendor. Folded into T-29: same file, same rule.
- 2026-10-14 **T-16 COMPLETE** (accepted by the owner, GA-14; landed `85ef244`) — a top-level
  `const x = (function () {...})()`, and `(function () {...}).call(this)` with its `.apply`/`.bind`
  forms, give up their inner functions as symbols, tour stops and build steps.
- 2026-10-14 **T-20 COMPLETE** (accepted, GA-14; landed `83eba8e`) — each model call stands in its own
  empty folder; and `repo-tour pr`, which GONS stops by signal on timeout, now cleans up and ends by the
  signal (130/143) instead of paying on.
- 2026-10-14 **T-14 COMPLETE** (accepted, GA-14; landed `0a6c5b0`) — the pack test packs a temp copy, so
  it no longer rewrites the `dist/` GONS runs; a wrong asset root fails loudly.
- 2026-10-07 **T-18 COMPLETE** — the tutor, accepted by the owner (GA-12: "it looks good. I approve")
  after a rework from his first test drive: a silent stream Firefox closed on a network change,
  and every model call running as a full agent inside the toured repo. Why two review rounds:
  `--safe-mode` looked like a sandbox and is not; only standing outside the repo closes the class.
- 2026-09-05 **T-17 COMPLETE** — The owner's name leaves the public repo
- 2026-09-05 **T-13 COMPLETE** — Interpret the decisions — alternatives per build step, and Ask context for a st…
- 2026-09-05 **T-15 COMPLETE** — Script-style JS yields no load-bearing ranges: IIFE bodies are invisible to ext…
- 2026-09-05 **T-12 COMPLETE** — The build-order engine — digest → BuildPlan, and the structural check
- 2026-09-04 **T-11 COMPLETE** — Expose the core as a consumable package — for the VS Code front end
- 2026-09-04 **T-10 CLOSED duplicate** — Tutor chat during a tour — context-aware Q&A on the current step
- **2026-08-27** — **T-3 COMPLETE**, the oldest ask on the project: notes carrying which stop
  inspired them, and an assistant that reads them. Why it took until now: it was deferred at
  every gate since the first spec on the reasoning that a tour has to be worth taking notes
  on before notes are worth having. A note records the NARRATIVE that was on screen, not just
  the location — that is what makes it readable a week later.
- **2026-08-27** — The Ask panel follows sql-gauntlet's tutor, which the owner pointed at: a
  persona plus a labelled context block, over the local `claude` CLI. Why labelled: the notes
  are the human's and the meaning is the machine's, and an answer confusing the two would be
  worse than none. Asked about `src/server.ts` from a summary alone, it named "loosen the
  fingerprint check → serve stale pages" as a risk — which is exactly the T-8 defect.

- 2026-08-27 **T-3 COMPLETE** — Notes with provenance on a PR, and an AI that reads them
- **2026-08-27** — **T-9 COMPLETE.** A real PR page: the PR's own files, the diff on screen
  and syntax-highlighted, a link out to GitHub, and narration that says what the PR is doing
  rather than reciting its score. Why the rebuild: the tour had been rendered through
  `renderRepoView`, so it WAS the repo page — one decision that caused five of the six faults
  The owner listed.
- **2026-08-27** — The stop text had been opening with `MEANING MOVED · 0.60 · 2 lines`.
  Why that matters more than the others: it is the same failure as the metrics demo rejected
  on 2026-08-26, whose lesson was already in `kb/wiki/lessons.md`. Now enforced by a test
  that fails if a stop opens with a number — prose in a wiki did not hold.
- **2026-08-27** — The style did not follow through: `prview.ts` invented `--panel`,
  `--hover`, `--fg` with DARK fallbacks, so a light skin got dark panels and grey-on-cream
  text. Rebuilt on house tokens; a test fails if any of the three reappears.
- **2026-08-27** — The building page hung while you watched it. Why: `building()` used one
  argument as heading, polled job key AND destination, so a PR build polled a decorated
  label, never resolved, and would have navigated to the repo tour anyway.

- 2026-08-27 **T-9 COMPLETE** — A real PR view: the diff on screen, and narration about the change not the score
- **2026-08-27** — **T-8 COMPLETE.** The app's "Pull requests" tab was a decorative span and
  PR mode only ran from the CLI, so the owner clicked it and nothing happened. Why it slipped
  through T-5: criterion 9 was verified by checking the PR tour renders through the same
  function, which is not the same as being reachable by a person. Three of the four defects
  found here were invisible to a green suite — a cache in front of the renderer (no test ran
  the server), a two-dot PR diff that reported the base's new files as deletions (every test
  built both sides by hand), and `gh` blocking the event loop (no test made a request).
- **2026-08-27** — The test suite was leaving 20 directories in `/tmp`, each holding a digest
  cache and no source. Why that shape: a test deleted its fixture while a resumed background
  build was still running, and the build wrote the cache back into the deleted path. Zero now.
- **2026-08-27** — **T-5 COMPLETE.** PR mode: a pull request toured by how far its *meaning*
  moved, not how many lines changed. Also two-level narration for both tour kinds — a
  tweet-sized summary by default, full text one press away. Why: every stop was an 80–140
  word paragraph, and skimming thirty to find the two that matter is the overwhelm the owner
  described.
- **2026-08-27** — T-5's central comparison was rebuilt mid-build after it failed on real
  code. Why: diffing two free-prose interpretations scored a pure local-variable rename at
  0.47 "meaning moved" — the model had written a *different essay* about the same code, ~50%
  overlap. Free prose is not stable enough to diff. `adjudicate.ts` asks the model the
  question directly; the same fixture then scored 0.00.
- **2026-08-27** — **T-1 COMPLETE.** Accepted by the owner (GA-3), then release and monitor, both
  recorded honestly rather than faked green: there is no production service, so "released"
  means the tool builds and runs from a clean `main` — verified live.

- **2026-08-26** — Product surface rebuilt on the owner's rejection of the metrics demo. Why it
  went wrong: the ranking signals are how the engine picks what to show, not what a reader
  wants; putting them on screen showed the rubric instead of the repo. Now: repo page with
  real code, tour anchored to line ranges, narration leading with the author's own
  docstrings (7 of 14 stops on autoSQL quote the author directly).
- **2026-08-26** — T-1 completed through verify: stage 5 rollup, incremental re-digest, and
  a generated tour. Why the tour is here and not deferred: the owner asked to see a demo, and a
  tour is a projection of the digest, so it cost a renderer rather than a new subsystem.
- **2026-08-26** — verify found a defect no unit test could: the digest was scanning its own
  `.repo-tour/` cache on a second run, inventing ~100 additions and a false 44% reuse figure.
  Fixed and pinned. The general rule now recorded: a tool that writes into the tree it reads
  must exclude its own output, and one run will never show you the bug.
- **2026-08-26** — Wired to github.com/BMA-Corgea/repo-tour; `main` is the default branch.
- **2026-08-26** — Criterion 8 built: self-contained HTML digest view (`src/view.ts`).
  Why: criteria 1–7 prove the machinery, but only a human reading a page can judge whether
  the digest is any good. Self-containment is enforced by test, not intent.
- **2026-08-26** — auto-review finding fixed, not waived: `inventory()` read whole files
  into memory to hash them. Why it mattered: large repos are the entire target. Now
  chunk-hashed; verified identical output on GUTS.
- **2026-08-26** — Stages 1–3 built (inventory, extract, rank) in Node + TypeScript.
  Why this shape: ordering is the cost-control mechanism — every free, exact stage runs
  first so the paid stage only ever reads what survived.
- **2026-08-26** — Language decided: **Node + TypeScript** with `web-tree-sitter`, by the owner.
  Why: the engine and the tour UI talk constantly; Python would put a serialization seam
  through the middle of the product. Cost accepted: the only non-Python repo in the estate.
- **2026-08-26** — Onboarding closed out (3 of 4 goals; `about` left open by choice).
  Why it looked unstarted: session 1 captured every answer into the transcript but never
  marked the steps, so the board read 0/4 when it was really 3/4.
- **2026-08-25** — T-1 spec approved by the owner (GA-1), `spec_ready` cleared.

## Reference table (where the past lives)

| Looking for... | Where |
| --- | --- |
| Any ticket's full journey | its ticket file (by id/slug) and its handoff in `.autodev/handoffs/` |
| The event-by-event record | `events.jsonl` (append-only, forever) |
| Durable lessons and decisions | `kb/wiki/` |
| What the code looks like now | `kb/CODE-MAP.md` |
| Why the language is Node | `kb/wiki/decision-implementation-language.md` |
| What T-1's build actually proved | `.autodev/reports/T-1-plan.md` (per-criterion status) |
