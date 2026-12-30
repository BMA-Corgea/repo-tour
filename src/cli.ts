#!/usr/bin/env node
/**
 * repo-tour CLI.
 *
 *   repo-tour digest <path> [--top N] [--no-write] [--json]
 *
 * Stages 1-3 only for now; the report says so out loud rather than implying a
 * complete digest.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, CACHE_DIR } from './digest.js';
import { ensureSafeDir, writeFileSafely, CacheWriteRefused } from './safefile.js';
import { renderView } from './view.js';
import { buildTourSteps } from './tour.js';
import { buildCodeTour, buildArchitectureSteps } from './codetour.js';
import { buildArchitecture, architectureBrief } from './architecture.js';
import { renderRepoView } from './repoview.js';
import { interpretStops, applyMeanings, interpretArchitecture, DEFAULT_MODEL } from './interpret.js';
import { saveTour, listTours, findTour, newestFor, renderLibrary } from './library.js';
import { RepoTourServer } from './server.js';
import { surveyProviders, killLlmChildren, runLlm, resolveChoice } from './llm.js';
import { execFileSync } from 'node:child_process';
import type { RankedFile } from './types.js';
import { PrResolutionError } from './pr.js';
import { NoCheckpointError } from './checkpoint.js';

import { band } from './prtour.js';

/**
 * Write a CLI output file. When it lands inside the toured repository's `.repo-tour/` cache (the default
 * for `pr`, the build plan and the `tour` view), go through the write guard (T-67) so a committed link
 * at a cache file's name or folder cannot redirect the write out of the repository; an explicit `--view`
 * path the user gave is written as given. Returns false (after one plain line) when a cache write was
 * refused, so the caller skips what depended on the file.
 */
/** The toured repository's `.repo-tour/` cache root when `out` is inside it, else null. */
function cacheRootFor(out: string, repoRoot: string): string | null {
  const cacheRoot = path.join(repoRoot, CACHE_DIR);
  const rel = path.relative(cacheRoot, out);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel) ? cacheRoot : null;
}

function writeOutput(out: string, repoRoot: string, content: string): boolean {
  const cacheRoot = path.join(repoRoot, CACHE_DIR);
  if (cacheRootFor(out, repoRoot)) {
    try {
      ensureSafeDir(cacheRoot, path.dirname(out));
      writeFileSafely(path.dirname(out), path.basename(out), content);
      return true;
    } catch (err) {
      if (!(err instanceof CacheWriteRefused)) throw err;
      process.stderr.write(`repo-tour: did not write ${path.basename(out)} — ${err.message}\n`);
      return false;
    }
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, content);
  return true;
}
import { notReadOn } from './delta.js';
import { runPrFlow } from './prflow.js';
import { buildPrPlan } from './prplan.js';
import { runCommand } from './runcmd.js';
import { buildPlan, interpretPlan, type BuildPlan } from './build/index.js';
import type { InterpretCost } from './interpret.js';
import { inert, inertLines } from './inert.js';
import { prepareClip, repoOfPage, spoken, findRecorder, runClip, outDir, ClipRefusal } from './clip.js';
import { narrate as narrateStop } from './narrate.js';
import { claimOut, prepareShort, voiceShort, shortPage, recordShort, stillStretches, SHORT_FPS, SHORT_MAX_S, SHORT_STILL_S } from './short.js';
import {
  voiceStops, voiceLine, knownNames, defaultNarrate, voiceCacheDir, rewordPrompt, parseRewords, REWORD_TIMEOUT_MS, savedTourServes, voiceRecord, pageVoices, voiceFolderFor, writeVoiceBeside, INLINE_BUDGET,
  type VoiceResult, type BesideFile, type PageVoice,
} from './voice.js';
import { playTimeline } from './tourplay.js';

interface Args {
  command: string;
  target: string;
  top: number;
  write: boolean;
  json: boolean;
  view: string | null;
  maxRows: number;
  interpret: boolean;
  model: string;
  port: number;
  /** rebuild even when a tour for this exact commit already exists */
  fresh: boolean;
  /** `clip` only (T-73): the stops, 1-based and inclusive ("3-7"); null is the whole tour */
  stops: string | null;
  /** `clip` only: the folder the clip goes in; null is ~/Videos/repo-tour/<repo>-stops-<a>-<b>/ */
  out: string | null;
  /** `clip` only: frames a second, and the page's width in CSS px (recorded at 2x) */
  fps: number;
  width: number;
  /** `tour` only (T-72): read each stop aloud with the motion kit's narrate; off unless asked for */
  voice: boolean;
  /** which LLM writes the explanations; null uses the stored choice */
  provider: string | null;
  /**
   * Where the app keeps its list of loaded repositories.
   *
   * Overridable because it must be: a throwaway server started for a test used to write to
   * the real list, and clearing that list between test runs quietly wiped the repositories
   * someone had actually loaded. A test server points this somewhere disposable.
   */
  state: string | null;
  /** PR mode: the GitHub pull request number */
  pr: number | null;
  /** PR mode: explicit refs, the path that needs no network */
  base: string | null;
  head: string | null;
  /** PR mode: refuse to proceed when there is no checkpoint, rather than explaining how to make one */
  noCold: boolean;
  /**
   * `plan` only: run T-13's interpret pass over the plan. Off by default — unlike `tour`'s
   * `interpret` above, `plan` without this flag stays exactly as free and deterministic as
   * T-12 shipped it (refinement notes, 2026-09-04).
   */
  planInterpret: boolean;
  /** `plan --interpret` only: skip the model entirely and only fold in what is already cached */
  cachedOnly: boolean;
  /** T-81: `--help` or `-h` among the options; the command prints its usage and does nothing else */
  help: boolean;
}

/** The options that ask for help (T-81); `-help` too, the spelling Go and Java tools use. */
const HELP_FLAGS = new Set(['--help', '-h', '-help']);
/** The words that ask for the full usage when they come first. */
const HELP_WORDS = new Set(['help', ...HELP_FLAGS]);

/**
 * Parse the command line.
 *
 * `--help`, `-h` and `-help` before a `--` mean help wherever they stand, even where a flag's value would go
 * (`tour --view -h`): a person reaching for help must never start a tour instead (T-81). `--` ends the options, so
 * every token after it is an argument (`open -- --help` looks for a tour named `--help`).
 */
function parseArgs(argv: string[]): Args {
  const args: Args = {
    command: argv[0] ?? 'help', target: '.', top: 25, write: true, json: false,
    view: null, maxRows: 750, interpret: true, model: DEFAULT_MODEL, fresh: false, voice: false, stops: null, out: null, fps: 15, width: 960, port: 7788, state: null, provider: null,
    pr: null, base: null, head: null, noCold: false, planInterpret: false, cachedOnly: false, help: false,
  };
  const rest = argv.slice(1);
  const dashes = rest.indexOf('--');
  args.help = (dashes === -1 ? rest : rest.slice(0, dashes)).some((a) => HELP_FLAGS.has(a));
  let options = true;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (!options) {
      if (args.command === 'pr' && args.pr === null && /^\d+$/.test(a)) args.pr = Number(a);
      else args.target = a;
    }
    else if (a === '--') { options = false; }
    else if (HELP_FLAGS.has(a)) { args.help = true; }
    else if (a === '--top') { args.top = Number(rest[++i] ?? 25); }
    else if (a === '--no-write') { args.write = false; }
    else if (a === '--json') { args.json = true; }
    else if (a === '--view') { args.view = rest[++i] ?? ''; }
    else if (a === '--max-rows') { args.maxRows = Number(rest[++i] ?? 750); }
    else if (a === '--no-interpret') { args.interpret = false; }
    else if (a === '--interpret') { args.planInterpret = true; }
    else if (a === '--cached-only') { args.cachedOnly = true; }
    else if (a === '--fresh') { args.fresh = true; }
    else if (a === '--stops') { args.stops = rest[++i] ?? ''; }
    else if (a === '--out') { args.out = rest[++i] ?? ''; }
    else if (a === '--fps') { args.fps = Number(rest[++i] ?? NaN); }
    else if (a === '--width') { args.width = Number(rest[++i] ?? NaN); }
    else if (a === '--voice') { args.voice = true; }
    else if (a === '--port') { args.port = Number(rest[++i] ?? 7788); }
    else if (a === '--state') { args.state = rest[++i] ?? null; }
    else if (a === '--model') { args.model = rest[++i] ?? DEFAULT_MODEL; }
    else if (a === '--provider') { args.provider = rest[++i] ?? null; }
    else if (a === '--base') { args.base = rest[++i] ?? null; }
    else if (a === '--head') { args.head = rest[++i] ?? null; }
    else if (a === '--no-cold') { args.noCold = true; }
    else if (a === '--pr') { args.pr = Number(rest[++i] ?? NaN); }
    else if (args.command === 'pr' && args.pr === null && /^\d+$/.test(a)) { args.pr = Number(a); }
    else if (!a.startsWith('-')) { args.target = a; }
  }
  return args;
}

/**
 * Each command's usage (T-81). `line` is its entry in the full usage, continuation lines indented as they print;
 * `usage` and `more` are what `repo-tour <command> --help` prints. A command's own help names no other
 * command as `repo-tour <command>`, so it never reads as the full usage.
 */
interface CommandUsage { names: string[]; usage: string; line: string[]; more: string[] }

const PROVIDER_FLAGS = [
  '  --provider ID       which model provider writes the explanations (the providers command lists them)',
  `  --model NAME        which model (default for claude: ${DEFAULT_MODEL})`,
];

const USAGE: CommandUsage[] = [
  {
    names: ['digest'],
    usage: 'repo-tour digest [path] [options]',
    line: ['repo-tour digest <path> [--top N] [--view FILE] [--max-rows N] [--no-write] [--json]'],
    more: [
      'Read a repository and rank its files. No model is asked. Writes the digest and a metrics page into',
      '<path>/.repo-tour/ unless --no-write.',
      '',
      '  <path>              the repository (default: the current folder)',
      '  --top N             how many ranked files to print (default 25)',
      '  --view FILE         write the metrics page to FILE',
      '  --max-rows N        rows in the metrics page (default 750)',
      '  --no-write          write neither the digest nor the page into the repository',
      '  --json              print the digest\'s manifest as JSON, instead of the report and the page',
    ],
  },
  {
    names: ['tour'],
    usage: 'repo-tour tour [path] [options]',
    line: [
      'repo-tour tour <path> [--view FILE] [--no-write]        the repo page + a tour of the code',
      '       [--voice]                                        read each stop aloud (needs the voice lab; the model rewords a beat the voice check rejects)',
    ],
    more: [
      'The repo page and a tour of its code. A model writes each stop\'s explanation, so a tour spends model',
      'calls; an explanation already written for an unchanged file is reused. Writes the page into',
      '<path>/.repo-tour/ and records the tour in your library.',
      '',
      '  <path>              the repository (default: the current folder)',
      '  --view FILE         write the page to FILE',
      '  --no-write          write neither the digest nor the page into the repository',
      '  --fresh             rebuild even when this commit already has a tour',
      '  --voice             read each stop aloud',
      '  --no-interpret      ask no model; use only explanations already written',
      ...PROVIDER_FLAGS,
      '  --top N             how many ranked files to print (default 25)',
    ],
  },
  {
    names: ['run'],
    usage: 'repo-tour run [path] [--ask QUESTION] [options] -- COMMAND ...',
    line: ['repo-tour run <path> [--ask QUESTION] -- COMMAND ...     run a Python command, then tour only the code that ran'],
    more: [
      'Run a command and tour only what ran. A recorder notes the calls made in the repository while the command',
      'runs; the page stops at up to 14 of them, with the lines that ran lit and the rest dim. Python programs only',
      '(3.9 or later). A model is asked only with --ask, to choose the stops from what ran. The command\'s output',
      'and exit code are passed on as they are. Nothing is written into the repository: the page goes into',
      'repo-tour\'s own .cache/runs/ folder.',
      '',
      '  <path>              the repository (default: the current folder)',
      '  --ask QUESTION      the page\'s title. A function it names, such as requests.get, is where the tour starts',
      '  --view FILE         write the page to FILE',
      '  --values            show the values that were passed and returned, error messages and the whole command.',
      '                      What looks like a secret is hidden, but this may miss some: look before you share it',
      '  --no-values         show none of them (the default)',
      '  --no-interpret      with --ask, do not ask a model; a fixed rule chooses the stops',
      '  --provider ID       which model provider chooses (the providers command lists them)',
      '  --model NAME        which of its models',
      '  -- COMMAND ...      the command, run where you are; it needs the repository installed in its Python',
    ],
  },
  {
    names: ['plan'],
    usage: 'repo-tour plan [path] [options]',
    line: ['repo-tour plan <path> [--json] [--interpret [--cached-only]]   digest -> BuildPlan: the ordered decision list'],
    more: [
      'The digest turned into a BuildPlan: the ordered decisions that rebuild the repository. No model is asked',
      'unless --interpret. Writes <path>/.repo-tour/build/plan.json.',
      '',
      '  <path>              the repository (default: the current folder)',
      '  --json              print the whole plan as JSON',
      '  --interpret         have a model explain each step (this spends model calls)',
      '  --cached-only       with --interpret: ask no model; use only explanations already written',
      ...PROVIDER_FLAGS,
    ],
  },
  {
    names: ['inspect'],
    usage: 'repo-tour inspect [path] [options]',
    line: ['repo-tour inspect <path> [--view FILE] [--top N]        the digest quality view (scores, signals)'],
    more: [
      'The digest\'s quality view: the scores and signals behind the ranking, as a page. No model is asked.',
      'Writes the page into <path>/.repo-tour/ unless --no-write.',
      '',
      '  <path>              the repository (default: the current folder)',
      '  --view FILE         write the page to FILE',
      '  --top N             how many ranked files to print (default 25)',
      '  --max-rows N        rows in the page (default 750)',
      '  --no-write          write neither the digest nor the page into the repository',
      '  --json              print the digest\'s manifest as JSON, instead of the report and the page',
    ],
  },
  {
    names: ['pr'],
    usage: 'repo-tour pr [path] (<number> | --pr N | --base REF --head REF) [options]',
    line: ['repo-tour pr [path] <number> | --base REF --head REF    a tour of a pull request, against the digest on disk'],
    more: [
      'A tour of a pull request. Only the changed files are read and explained, against the digest already on',
      'disk (run the digest command on the repository first). Writes the page into <path>/.repo-tour/ unless',
      '--view.',
      '',
      '  <path>              the repository (default: the current folder)',
      '  <number>, --pr N    the GitHub pull request (needs gh)',
      '  --base REF --head REF   two commits instead; needs no network',
      '  --view FILE         write the page to FILE',
      '  --json              print the page\'s plan as JSON (its stops, in order), instead of the page and the table',
      '  --out FILE          with --json, write the plan to FILE instead',
      '  --no-interpret      ask no model; use only explanations already written',
      '  --no-cold           when there is no digest, exit 3 without explaining how to make one',
      ...PROVIDER_FLAGS,
      '',
      'Exits 2 when the pull request or its commits cannot be found, 3 when there is no digest.',
    ],
  },
  {
    names: ['serve', 'app'],
    usage: 'repo-tour serve [options]',
    line: ['repo-tour serve [--port N] [--state FILE]               THE APP: load repos, refresh to see changes'],
    more: [
      'The app: a server on 127.0.0.1 where you load repositories. They stay loaded, and refreshing a tour',
      're-reads its repository. Also run as: repo-tour app',
      '',
      '  --port N            the port to listen on (default 7788)',
      '  --state FILE        where the app keeps its list of loaded repositories',
      '                      (default: .cache/loaded.json in this copy of repo-tour)',
      '  --no-interpret      ask no model; use only explanations already written',
      ...PROVIDER_FLAGS,
    ],
  },
  {
    names: ['providers'],
    usage: 'repo-tour providers',
    line: ['repo-tour providers                                     which LLMs can write explanations here'],
    more: ['Which model providers can write explanations on this machine, and their models. It starts each',
      'provider\'s program to check it is there.'],
  },
  {
    names: ['list'],
    usage: 'repo-tour list',
    line: ['repo-tour list                                          every tour you have made'],
    more: ['Every tour this copy of repo-tour has made, newest first, with the path of its page.'],
  },
  {
    names: ['open'],
    usage: 'repo-tour open [id]',
    line: ['repo-tour open [id]                                     print the path of a saved tour'],
    more: ['Print the path of a saved tour\'s page: the tour with that id (or the start of one), or with no id,',
      'the newest tour of the current folder.'],
  },
  {
    names: ['clip'],
    usage: 'repo-tour clip [tour] [options]',
    line: [
      'repo-tour clip <tour> [--stops A-B] [--out DIR]         a stretch of the tour as an MP4, with its voice',
      '       [--fps N] [--width PX]                           (default: every stop, 15 fps, 960 px wide)',
    ],
    more: [
      'A stretch of a tour as an MP4 a phone plays, with its voice when the tour has one. Needs the motion',
      'kit\'s clip.mjs (or its path in REPO_TOUR_CLIP).',
      '',
      '  <tour>              a tour\'s page, a folder holding one, or a saved tour\'s id',
      '                      (default: the newest tour of the current folder)',
      '  --stops A-B         stops A to B, counted from 1 (default: every stop)',
      '  --out DIR           the folder for the clip, under your home folder',
      '                      (default: ~/Videos/repo-tour/<repo>-stops-A-B/)',
      '  --fps N             frames a second (default 15)',
      '  --width PX          the page\'s width in CSS pixels, recorded at twice that (default 960)',
    ],
  },
  {
    names: ['short'],
    usage: 'repo-tour short <plan.json> --out DIR',
    line: ['repo-tour short <plan.json> --out DIR                   a plan as one voiced, captioned phone clip'],
    more: [
      'One phone clip from a plan: 1080 x 1920, 30 fps, under a minute, voiced, with captions. The code on',
      'screen is read from git at the commit the plan names, and a plan whose lines, version or license differ',
      'from what is there is refused. Needs the motion kit\'s narrate and clip.mjs (or their paths in REPO_TOUR_NARRATE and',
      'REPO_TOUR_CLIP). A clip whose picture stands still for over 1.5 s before its end card is kept, and',
      'the command says where and exits 1.',
      '',
      '  <plan.json>         the plan: the repository and commit, the lines, the words and the pictures',
      '  --out DIR           the folder for the clip, its contact sheet and its voice, under your home folder',
    ],
  },
  {
    names: ['library'],
    usage: 'repo-tour library',
    line: ['repo-tour library                                       rebuild and print the index of all tours'],
    more: ['Rebuild the index page of every tour this copy of repo-tour has made, and print its path.'],
  },
];

/** The full usage: every command's entry, the first after `usage: `, then how to ask one command for its options. */
function fullUsage(): string[] {
  const lines = [...USAGE.flatMap((u) => u.line), `${'repo-tour <command> --help'.padEnd(56)}that command's options and what it writes`];
  return lines.map((l, i) => `${i === 0 ? 'usage: ' : '       '}${l}`);
}

/** One command's usage, or null when the word names no command. */
function commandUsage(command: string): string[] | null {
  const u = USAGE.find((c) => c.names.includes(command));
  return u ? [`usage: ${u.usage}`, '', ...u.more] : null;
}

/**
 * What a help request prints and its exit code, or null when the command line asks for no help (T-81).
 * `repo-tour`, `help`, `--help` and `-h` print the full usage; `help <command>` and `<command> --help` print that
 * command's. Help for a word that names no command is the full usage and exit 1, as an unknown command is.
 */
function helpRequest(args: Args, argv: string[]): { lines: string[]; code: number } | null {
  if (HELP_WORDS.has(args.command)) {
    // the command after the help word, if one comes next (`help tour`); an option there (`help --json`) is no topic
    const topic = argv[1];
    if (topic === undefined || topic.startsWith('-')) return { lines: fullUsage(), code: 0 };
    const own = commandUsage(topic);
    return own ? { lines: own, code: 0 } : { lines: fullUsage(), code: 1 };
  }
  if (!args.help) return null;
  const own = commandUsage(args.command);
  return own ? { lines: own, code: 0 } : { lines: fullUsage(), code: 1 };
}

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

function padStart(s: string, n: number): string {
  return s.length >= n ? s : ' '.repeat(n - s.length) + s;
}

function ms(n: number): string {
  return n < 1000 ? `${n}ms` : `${(n / 1000).toFixed(2)}s`;
}

function printRanked(ranked: RankedFile[], top: number): void {
  console.log(`\n  ${pad('#', 4)}${pad('score', 8)}${pad('churn', 7)}${pad('in', 5)}${pad('loc', 8)}${pad('class', 12)}path`);
  console.log(`  ${'-'.repeat(78)}`);
  ranked.slice(0, top).forEach((r, i) => {
    console.log(
      `  ${pad(String(i + 1), 4)}${pad(r.score.toFixed(3), 8)}${padStart(String(r.churn), 5)}  ` +
      `${padStart(String(r.inDegree), 3)}  ${padStart(String(r.loc), 6)}  ${pad(r.classification, 12)}${inert(r.path)}`,
    );
  });
}

/** The commit a repository is on right now, or null when it has none. */
function headOf(repoPath: string): string | null {
  try {
    return execFileSync('git', ['-C', repoPath, 'rev-parse', 'HEAD'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return null; }
}

/** True when the working tree has changes git would report — a tour cannot pin to a commit then. */
function isDirty(repoPath: string): boolean {
  try {
    return execFileSync('git', ['-C', repoPath, 'status', '--porcelain'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().length > 0;
  } catch { return false; }
}


/**
 * PR mode.
 *
 * The checkpoint is free — it is the digest already on disk. Only the changed files are
 * read out of git and interpreted, so the cost of touring a pull request is the size of
 * the pull request, not the size of the repository.
 */
async function runPrMode(args: Args): Promise<void> {
  const root = path.resolve(args.target);

  if (args.json) {
    await runPrJson(args, root);
    return;
  }

  let result;
  try {
    result = await runPrFlow(root, {
      pr: args.pr ?? undefined,
      base: args.base ?? undefined,
      head: args.head ?? undefined,
      interpret: args.interpret,
      model: args.model,
      provider: args.provider ?? undefined,
      onProgress: (line) => console.log(`  ${inert(line)}`),
    });
  } catch (err) {
    if (err instanceof PrResolutionError) {
      console.error(`\nrepo-tour pr: ${inertLines(err.message)}\n`);
      process.exit(2);
    }
    if (err instanceof NoCheckpointError) {
      if (args.noCold) process.exit(3);
      console.error(`\nrepo-tour pr: ${inertLines(err.message)}\n`);
      process.exit(3);
    }
    throw err;
  }

  const { refs, checkpoint, staleness: stale, deltas, ripple: rip } = result;

  console.log(`\nrepo-tour — pull request`);
  console.log(`  head               ${refs.headSha.slice(0, 12)}  ${inert(refs.headLabel)}`);
  console.log(`  base               ${refs.baseSha.slice(0, 12)}  ${inert(refs.baseLabel)}`);
  if (refs.forkSha) console.log(`  forked at          ${refs.forkSha.slice(0, 12)}  (base has moved ${refs.baseAhead} since)`);
  // The checkpoint is a file in the repository's working tree, which a repository can ship: its words too (T-59).
  console.log(`  checkpoint         ${inert(checkpoint.sha?.slice(0, 12) ?? 'unrecorded')}  taken ${inert(checkpoint.generatedAt.slice(0, 16).replace('T', ' '))}`);

  if (result.empty) {
    console.log('\n  nothing changed between those two commits.\n');
    return;
  }

  console.log(`  changed            ${deltas.length} files`);
  if (stale.overlap.length) {
    console.log(`  ⚠ checkpoint is ${stale.behind} commits behind, and ${stale.overlap.length} of the files it missed are touched here`);
  }
  // T-37: a file with a side repo-tour could not read, which side, and why.
  const unread = deltas.filter((d) => d.unread);
  if (unread.length) {
    console.log(`  not read           ${unread.length} ${unread.length === 1 ? 'file' : 'files'} on a side of this change:`);
    for (const d of unread) {
      console.log(`    ${inert(d.path)}: not read ${notReadOn(d.unread!)}${d.basis === 'unread' ? ' — not scored' : ''}`);
    }
  }

  const out = args.view ?? path.join(root, CACHE_DIR, `pr-${refs.headSha.slice(0, 8)}.html`);
  writeOutput(out, root, result.html);

  // The lines column is its longest count and one space wide, never narrower than it was: a seven-digit count ran into
  // the band (`5679831moved`), and a table of counts up to six digits prints as it always has (T-58).
  const shown = deltas.slice(0, 20);
  const linesWidth = Math.max(7, ...shown.map((d) => String(d.linesChanged).length + 1));
  console.log(`\n  ${pad('meaning', 9)}${pad('lines', linesWidth)}${pad('band', 9)}${pad('basis', 13)}path`);
  console.log(`  ${'-'.repeat(78 + linesWidth - 7)}`);
  for (const d of shown) {
    // A file that was not scored has no score or band to print (T-37).
    const scored = d.basis !== 'unread';
    console.log(`  ${pad(scored ? d.meaningDelta.toFixed(2) : '—', 9)}${pad(String(d.linesChanged), linesWidth)}${pad(scored ? band(d.meaningDelta) : 'not read', 9)}${pad(d.basis, 13)}${inert(d.path)}`);
  }
  console.log(`\n  ripple             ${rip.reinterpret.length} re-interpreted (one hop), ${rip.structuralOnly.length} reachable beyond and NOT re-interpreted`);
  console.log(`  tour               ${result.stops} stops`);
  console.log(`  page               ${out}\n`);
}

/** The refs-not-found and no-digest exits, shared by the page and the plan. */
function prFailed(err: unknown, args: Args): void {
  if (err instanceof PrResolutionError) {
    console.error(`\nrepo-tour pr: ${inertLines(err.message)}\n`);
    process.exit(2);
  }
  if (err instanceof NoCheckpointError) {
    if (args.noCold) process.exit(3);
    console.error(`\nrepo-tour pr: ${inertLines(err.message)}\n`);
    process.exit(3);
  }
}

/**
 * T-107: `pr --json`. The page's plan as data, printed or written to `--out`; no page, no table. Progress goes to
 * stderr so stdout is the JSON alone.
 */
async function runPrJson(args: Args, root: string): Promise<void> {
  if (args.view !== null) { // a bare --view is '' and is refused too
    console.error('repo-tour pr: --json writes the plan, not a page; leave out --view (or use --out FILE for the plan).');
    process.exit(1);
  }
  if (args.out === '') {
    console.error('repo-tour pr: --out needs a file to write the plan to.');
    process.exit(1);
  }
  let plan;
  try {
    plan = await buildPrPlan(root, {
      pr: args.pr ?? undefined,
      base: args.base ?? undefined,
      head: args.head ?? undefined,
      interpret: args.interpret,
      model: args.model,
      provider: args.provider ?? undefined,
      digest: 'never',
      onProgress: (line) => process.stderr.write(`  ${inert(line)}\n`),
    });
  } catch (err) {
    prFailed(err, args);
    throw err;
  }
  const text = JSON.stringify(plan, null, 2) + '\n'; // the plan as JSON, not a page script (T-77 scans for the template form)
  if (args.out) {
    const out = path.resolve(args.out);
    if (!writeOutput(out, root, text)) process.exit(1);
    process.stderr.write(`  plan               ${out}\n`);
    return;
  }
  await new Promise<void>((resolve, reject) => process.stdout.write(text, (e) => (e ? reject(e) : resolve())));
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  // T-81: help first, before any command can start a model, a server or a recording, or write a file.
  const help = helpRequest(args, process.argv.slice(2));
  if (help) {
    for (const l of help.lines) console.log(l);
    process.exit(help.code);
  }

  // `pr` alone gets a signal handler. GONS runs it, and stops it with a signal when it takes too
  // long. Its PR sides already listen for SIGINT and SIGTERM from the moment they exist to the
  // end of the flow, which covers every model call, so `pr` never had Node's instant Ctrl-C
  // there anyway. On a signal it stops its model calls first, so none of them keeps running,
  // and paying, after it has gone, then dies by the signal as it would have with no handler.
  // Whichever listener runs last re-raises: with PR sides alive, that is theirs.
  //
  // Not the other commands. Any listener moves Ctrl-C off Node's instant default and onto the
  // event loop, and `digest`'s extraction runs for seconds without yielding to it. With a
  // listener there, one Ctrl-C did nothing (measured: the digest ran on and exited 0).
  // Narration asks the model one file at a time, so a Ctrl-C mid-`tour` leaves at most that
  // one call's empty directory behind. Before T-20, every run left one.
  if (args.command === 'pr') {
    const interrupted = (signal: NodeJS.Signals): void => {
      killLlmChildren();
      if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
    };
    process.once('SIGINT', interrupted);
    process.once('SIGTERM', interrupted);
  }

  // T-115: run a command, and tour what ran. It reads its own words: everything after `--` is the program's.
  if (args.command === 'run') {
    process.exitCode = await runCommand(process.argv.slice(3));
    return;
  }

  if (args.command === 'pr') {
    // Hold the event loop for the whole run, or a signal can wait seconds for the handler above.
    // When nothing holds the loop, Node waits on the main thread for every background job V8 has
    // started before it goes on. Nothing held it while the grammars loaded (they wait on V8's
    // promises, not on anything of Node's), and the job it then met was TurboFan compiling the
    // parser code the extraction had made hot: at the start of the first model call, a signal
    // waited about 1 s at rest and up to 5 s on loaded cores (T-44). The timer never fires.
    const held = setInterval(() => {}, 2 ** 30);
    try {
      await runPrMode(args);
    } finally {
      clearInterval(held);
    }
    return;
  }

  // ---- the app: repositories stay loaded, and a refresh re-reads them
  if (args.command === 'serve' || args.command === 'app') {
    const server = new RepoTourServer({
      port: args.port, interpret: args.interpret,
      ...(args.state ? { statePath: args.state } : {}),
      ...(args.provider || args.model !== DEFAULT_MODEL
        ? { llm: { ...(args.provider ? { provider: args.provider } : {}), model: args.model } }
        : {}),
    });
    const { port, close } = await server.listen();
    const url = `http://127.0.0.1:${port}`;
    console.log(`\n  repo-tour is running at ${url}`);
    console.log(`  Load a repository there; it stays loaded, and refreshing a tour re-reads it.`);
    console.log(`\n  Ctrl-C to stop.\n`);

    // Shut down when asked, and promptly.
    //
    // Under `tsx watch` the app restarts on every source change, so this runs constantly. A
    // process that ignores the signal gets force-killed after five seconds and nothing comes
    // back listening — which reads as the app being broken rather than as a slow stop.
    let stopping = false;
    const stop = (signal: string): void => {
      if (stopping) { process.exit(0); }   // a second Ctrl-C means now
      stopping = true;
      console.log(`\n  ${signal} — stopping.`);
      void close().then(() => process.exit(0));
      // The last resort, so a wedged handle cannot outlive the request to stop.
      setTimeout(() => process.exit(0), 2500).unref();
    };
    process.on('SIGINT', () => stop('SIGINT'));
    process.on('SIGTERM', () => stop('SIGTERM'));

    return new Promise<void>(() => { /* the listening socket keeps this alive */ });
  }

  // ---- verbs that read the library rather than a repository
  if (args.command === 'providers') {
    const survey = await surveyProviders();
    console.log('');
    for (const p of survey) {
      console.log(`  ${p.availability.ok ? '✓' : '✗'} ${pad(p.id, 10)} ${pad(p.label, 16)} ${p.availability.detail}`);
      console.log(`    ${' '.repeat(10)} ${p.note}`);
      console.log(`    ${' '.repeat(10)} models: ${p.models.join(', ')}`);
    }
    console.log('');
    return;
  }

  if (args.command === 'list' || args.command === 'open' || args.command === 'library') {
    const tours = listTours();

    if (args.command === 'list') {
      if (!tours.length) { console.log('\nNo tours yet. Run: repo-tour tour <path>\n'); return; }
      console.log(`\n${tours.length} tour${tours.length === 1 ? '' : 's'}:\n`);
      for (const t of tours) {
        console.log(`  ${pad(t.id, 12)} ${pad(inert(t.repoName), 18)} ${padStart(String(t.stops), 3)} stops  ${t.generatedAt.slice(0, 16).replace('T', ' ')}`);
        console.log(`  ${' '.repeat(12)} ${inert(t.page)}`);
      }
      console.log('');
      return;
    }

    if (args.command === 'open') {
      const wanted = args.target !== '.' ? findTour(args.target) : newestFor(process.cwd());
      if (!wanted) {
        console.error(args.target !== '.' ? `no tour matching "${args.target}"` : 'no tour for this directory yet — run: repo-tour tour .');
        process.exit(1);
      }
      console.log(wanted.page);
      return;
    }

    // library: regenerate the index over every known tour and print its path
    const heads: Record<string, string | null> = {};
    for (const t of tours) heads[t.repoPath] = headOf(t.repoPath);
    const libPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.cache', 'library.html');
    fs.mkdirSync(path.dirname(libPath), { recursive: true });
    fs.writeFileSync(libPath, renderLibrary(tours, heads, Date.now()));
    console.log(libPath);
    return;
  }

  if (args.command === 'short') {
    // T-114: a plan in, one phone clip out. A plan that can't be shown as it says is one line or three, and exit 2.
    try {
      if (args.target === '.') throw new ClipRefusal('name a plan: repo-tour short <plan.json> --out DIR');
      if (!args.out) throw new ClipRefusal('--out needs a folder');
      const short = prepareShort(args.target);
      const out = outDir({ out: args.out, repoName: short.name, from: 1, to: 1, repoPath: short.repo });
      const recorder = findRecorder();
      console.log(`\nrepo-tour short — ${inert([short.name, short.version].filter(Boolean).join(' '))}`);
      console.log(`  code               ${inert(short.file)} at ${short.commit.slice(0, 7)}: ${short.code.flat().length} lines, read from git, as the plan expects`);
      claimOut(out);
      const voice = await voiceShort(short, out, defaultNarrate());
      const s = voice.timings.duration;
      console.log(`  voice              ${spoken(s)}${voice.reused ? ', from the last run (the script is the same)' : ''}`);
      if (s >= SHORT_MAX_S) throw new ClipRefusal(`the voice runs ${spoken(s)}, and a short stays under ${SHORT_MAX_S} s; say less`);
      const page = path.join(out, 'short.html');
      fs.writeFileSync(page, shortPage(short, voice.timings));
      console.log(`  recording          ${Math.ceil(s * SHORT_FPS) + 1} frames, through the motion kit's clip.mjs; this takes minutes`);
      const run = await recordShort(page, out, voice.dir, recorder);
      if (run.stopped) {
        console.error(`repo-tour short: stopped by ${run.stopped}; the recording was stopped with it`);
        process.kill(process.pid, run.stopped);
        return;
      }
      if (run.code !== 0 || !run.recorded) {
        console.error('repo-tour short: no clip was made; the motion kit\'s clip.mjs said:');
        for (const l of run.said) console.error(`  ${l}`);
        process.exit(run.code === 1 ? 1 : 2);
      }
      console.log(`  clip               ${inert(run.recorded.clip)}`);
      console.log(`  contact sheet      ${inert(run.recorded.sheet)}`);
      console.log(`  recorded           ${run.recorded.frames ?? '?'} frames, ${inert(run.recorded.size ?? '?')}; decoded ${inert(run.recorded.decode ?? '?')}, in ${spoken(run.seconds)}`);
      // the last beat is the end card, which may rest; everything before it has to move
      const still = await stillStretches(run.recorded.clip, voice.timings.beats.at(-1)!.start);
      if (still.length) {
        console.error(`repo-tour short: the clip is made, but its picture stands still for over ${SHORT_STILL_S} s: ${still.map((x) => `${x.from.toFixed(1)} to ${x.to.toFixed(1)} s`).join(', ')}`);
        process.exit(1);
      }
      console.log(`  movement           never still for over ${SHORT_STILL_S} s before the end card\n`);
      return;
    } catch (err) {
      if (!(err instanceof ClipRefusal)) throw err;
      console.error(`repo-tour short: ${err.message}`);
      process.exit(2);
    }
  }

  if (args.command === 'clip') {
    // T-73: a stretch of a tour as a clip. The tour is a page on disk, a folder holding one, or a saved tour by id.
    // Every way it cannot start is one line and exit 2, as the command's other refusals are.
    const t = args.target;
    if (!t) {
      console.error('repo-tour clip: name a tour: its page, a folder holding one, or its id');
      process.exit(2);
    }
    let page: string | null = null;
    let dir: string | null = t === '.' ? process.cwd() : null;
    if (t !== '.' && fs.existsSync(t)) {
      const st = fs.statSync(t);
      if (st.isFile()) page = path.resolve(t);
      else if (st.isDirectory() && fs.existsSync(path.join(t, 'index.html'))) page = path.resolve(t, 'index.html');
      else if (st.isDirectory()) dir = path.resolve(t);
    }
    const rec = page ? listTours().find((r) => path.resolve(r.page) === page) ?? null : (dir ? newestFor(dir) : findTour(t));
    if (!page && rec) page = rec.page;
    if (!page) {
      console.error(`repo-tour clip: ${dir
        ? `no tour for ${t === '.' ? 'this directory' : inert(dir)} yet — run: repo-tour tour ${t === '.' ? '.' : inert(t)}`
        : `no tour matching "${inert(t)}"`}`);
      process.exit(2);
    }
    const repo = rec ? { name: rec.repoName, path: rec.repoPath } : repoOfPage(page);
    let prep: ReturnType<typeof prepareClip>;
    let recorder: string;
    try {
      recorder = findRecorder();
      prep = prepareClip({
        page, stops: args.stops, out: args.out, fps: args.fps, width: args.width, repoName: repo.name, repoPath: repo.path,
        voiceCache: voiceCacheDir(),
      });
    } catch (err) {
      if (!(err instanceof ClipRefusal)) throw err;
      console.error(`repo-tour clip: ${err.message}`);
      process.exit(2);
    }
    console.log(`\nrepo-tour clip — ${inert(prep.page)}`);
    console.log(`  stops              ${prep.from} to ${prep.to} of ${prep.count}, ${spoken(prep.timeline.duration)}`);
    console.log(`  out                ${inert(prep.out)}`);
    console.log(`  clip page          ${inert(prep.clipPage)}`);
    const and = (ns: number[]): string => (ns.length === 1 ? `${ns[0]}` : `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`);
    const whose = (ns: number[], tail: string): string =>
      (ns.length === 1 ? `stop ${ns[0]}’s voice ${tail.replace('$are', 'is')}` : `the voices of stops ${and(ns)} ${tail.replace('$are', 'are')}`);
    const damaged = prep.voiceDamaged.map((d) => d.stop);
    const notes = [
      prep.voiceLost.length ? whose(prep.voiceLost, `$are not in the voice cache (${inert(prep.voiceCache ?? '')})`) : '',
      damaged.length ? whose(damaged, 'in the cache $are damaged') : '',
    ].filter(Boolean).join('; ');
    const range = prep.timeline.stops.map((s) => s.stop);
    console.log(`  voice              ${prep.joined
      ? `${prep.joined.voiced.length} of ${prep.timeline.stops.length} stops voiced`
        + `${prep.joined.silent.length ? `; silent: ${prep.joined.silent.join(', ')}` : ''}${notes ? `; ${notes}` : ''}`
      : notes ? `none: ${notes}, so the clip is captions only`
      : prep.tourVoiced
        ? `none in this range: ${range.length === 1 ? `stop ${range[0]} has` : `stops ${and(range)} have`} no voice, so the clip is captions only`
        : 'none: this tour has no voice, so the clip is captions only'}`);
    for (const d of prep.voiceDamaged) {
      console.log(`                     stop ${d.stop}’s voice ${inert(d.why)}: delete ${inert(d.folder)}, then rebuild the tour with --voice`);
    }
    const frames = Math.ceil(prep.timeline.duration * args.fps - 1e-9) + 1;
    console.log(`  recording          ${frames} frames at ${args.fps} fps, through the motion kit's clip.mjs; this takes minutes`);
    const run = await runClip(prep, { fps: args.fps, width: args.width, recorder });
    if (run.stopped) {
      // stopped by a signal: the recorder was stopped with it; die by that signal, as with no handler
      console.error(`repo-tour clip: stopped by ${run.stopped}; the recording was stopped with it`);
      process.kill(process.pid, run.stopped);
      return;
    }
    if (run.code === 0 && run.recorded) {
      const r = run.recorded;
      console.log(`  clip               ${inert(r.clip)}`);
      console.log(`  contact sheet      ${inert(r.sheet)}`);
      console.log(`  check              ${inert(r.check)}`);
      console.log(`  recorded           ${r.frames ?? '?'} frames, ${inert(r.size ?? '?')}, ${r.videoS === null ? '?' : spoken(r.videoS)}; `
        + `decoded ${inert(r.decode ?? '?')}, in ${spoken(run.seconds)}\n`);
      return;
    }
    const failed = run.code === 1;
    console.error(`repo-tour clip: ${failed
      ? 'the recording failed its check; the motion kit\'s clip.mjs said:'
      : `the recorder could not run${run.code === null ? ' (it was stopped)' : ''}; the motion kit's clip.mjs said:`}`);
    for (const l of run.said) console.error(`  ${l}`);
    process.exit(failed ? 1 : 2);
  }

  if (args.command !== 'digest' && args.command !== 'tour' && args.command !== 'inspect' && args.command !== 'plan') {
    // an unknown command (help itself never reaches here: helpRequest answered it above)
    for (const l of fullUsage()) console.log(l);
    process.exit(1);
  }

  // A tour is pinned to a commit. If one already exists for this exact commit and nothing
  // has changed since, there is nothing to redo — reuse it instead of rebuilding the page.
  if (args.command === 'tour' && !args.fresh && args.view === null) {
    const abs = path.resolve(args.target);
    const head = headOf(abs);
    const existing = newestFor(abs);
    if (head && existing && existing.head === head && !isDirty(abs) && savedTourServes(existing, args.voice)) {
      console.log(`\n  This commit already has a tour, and nothing has changed since.`);
      console.log(`  ${existing.stops} stops · made ${existing.generatedAt.slice(0, 16).replace('T', ' ')}`);
      console.log(`\n  ${inert(existing.page)}`);
      console.log(`\n  Use --fresh to rebuild it anyway.\n`);
      return;
    }
  }

  const result = await digest(args.target, { write: args.write });
  const m = result.manifest;
  const quiet = args.command === 'tour';

  // `plan` is `digest` plus a projection of it, exactly like `tour` — never a separate
  // artifact, and it does not need any of the code-tour/interpret machinery below.
  if (args.command === 'plan') {
    const root = path.resolve(args.target);
    const built = await buildPlan(result, { root });

    // Without --interpret, plan stays exactly as free and deterministic as T-12 shipped
    // it: buildPlan's own zeroed, honestly-unmetered cost, untouched (refinement notes).
    let finalPlan: BuildPlan = built;
    let planCost: InterpretCost | null = null;
    if (args.planInterpret) {
      const interpreted = await interpretPlan(built, result, {
        root,
        model: args.model,
        ...(args.provider ? { provider: args.provider } : {}),
        cachedOnly: args.cachedOnly,
        ...(quiet ? {} : { onProgress: (msg: string) => console.error(`  ${inert(msg)}`) }),
      });
      finalPlan = interpreted.plan;
      planCost = interpreted.cost;
    }

    const outPath = path.join(root, CACHE_DIR, 'build', 'plan.json');
    writeOutput(outPath, root, JSON.stringify(finalPlan, null, 2));

    if (args.json) {
      console.log(JSON.stringify(finalPlan, null, 2));
      return;
    }

    console.log(`\nrepo-tour plan — ${root}`);
    console.log(`  ${finalPlan.chapters.length} chapters · ${finalPlan.steps.length} steps · ${finalPlan.reproduce.length} files to reproduce`);
    if (planCost) {
      console.log(
        `  interpreted        ${planCost.interpretedStops} stops (${planCost.cachedStops} cached) ` +
        `in ${planCost.calls} call(s) on ${planCost.model}`,
      );
      console.log(`  cost               ${planCost.metered ? `$${planCost.usd.toFixed(4)}` : 'this provider does not report usage'}`);
      for (const f of planCost.failures) console.log(`  ! ${inert(f)}`);
    }
    console.log(`\n  plan               ${outPath}\n`);
    return;
  }

  // `tour` is `digest` plus a projection of it — never a separate artifact.
  const isTour = args.command === 'tour';
  const codeTour = isTour ? buildCodeTour(result) : null;

  // Stage 4 — the only stage that spends tokens, and it only ever sees the itinerary.
  let tourSteps: Array<(typeof codeTour extends null ? never : NonNullable<typeof codeTour>['steps'][number]) & { interpreted?: boolean }> = [];
  let interpretCost: Awaited<ReturnType<typeof interpretStops>>['cost'] | null = null;
  const arch = isTour ? buildArchitecture(result) : null;

  if (codeTour) {
    const opts = {
      model: args.model,
      ...(args.provider ? { provider: args.provider } : {}),
      cachedOnly: !args.interpret,
      onProgress: (msg: string) => console.log(`  ${inert(msg)}`),
    };

    // The system first, then the code. Both go through stage 4; the architecture call sees
    // only the parts and the flow between them, never a file's contents.
    const archSteps = arch
      ? buildArchitectureSteps(arch, path.basename(m.root) || m.root, result.inventory.files.length)
      : [];

    if (arch && archSteps.length) {
      const brief = architectureBrief(arch, path.basename(m.root) || m.root, result.inventory.files.length);
      const { meaning, cost } = await interpretArchitecture(m.root, brief, opts);
      if (meaning) {
        arch.overview = meaning.overview;
        for (const sub of arch.subsystems) sub.purpose = meaning.purposes[sub.path] ?? null;
        for (const step of archSteps) {
          const part = step.architecture?.part ?? null;
          const text = part === null ? meaning.overview : meaning.purposes[part];
          if (text) {
            // Keep the hard numbers, lead with the explanation.
            (step as { text: string; interpreted?: boolean }).text = `${text}\n\n${step.text}`;
            (step as { interpreted?: boolean }).interpreted = true;
          }
        }
      }
      interpretCost = cost;
    }

    const interp = await interpretStops(
      m.root, codeTour.steps, result.inventory.files, result.extracts, result.graph.edges, opts,
    );
    if (interpretCost) {
      interpretCost = {
        ...interp.cost,
        calls: interpretCost.calls + interp.cost.calls,
        cachedStops: interpretCost.cachedStops + interp.cost.cachedStops,
        interpretedStops: interpretCost.interpretedStops + interp.cost.interpretedStops,
        inputTokens: interpretCost.inputTokens + interp.cost.inputTokens,
        outputTokens: interpretCost.outputTokens + interp.cost.outputTokens,
        usd: interpretCost.usd + interp.cost.usd,
        failures: [...interpretCost.failures, ...interp.cost.failures],
      };
    } else {
      interpretCost = interp.cost;
    }

    tourSteps = [...archSteps, ...applyMeanings(codeTour.steps, result.inventory.files, interp.meanings)];
  }
  const steps = args.command === 'inspect' ? buildTourSteps(result) : undefined;

  if (args.json) {
    console.log(JSON.stringify(m, null, 2));
    return;
  }

  console.log(`\nrepo-tour digest — ${m.root}`);
  console.log(`stages run: ${m.stagesRun.join(', ')}   not built yet: ${m.stagesNotBuilt.join(', ')}`);

  console.log(`\nREPOSITORIES (${m.repos.length})`);
  for (const repo of m.repos) {
    const label = repo.root === '' ? '. (scan root)' : repo.root;
    const head = repo.head ? repo.head.slice(0, 8) : 'no commits';
    console.log(`  ${pad(inert(label), 46)} ${padStart(String(repo.commitCount), 6)} commits  ${head}${repo.pointer ? '  (worktree/submodule)' : ''}`);
  }

  console.log(`\nINVENTORY`);
  const cls = Object.entries(m.counts.byClassification).sort((a, b) => b[1] - a[1]);
  console.log(`  ${m.counts.files} files`);
  for (const [k, v] of cls) console.log(`    ${pad(k, 12)} ${padStart(String(v), 6)}`);

  console.log(`\nEXTRACTION`);
  console.log(`  parsed          ${padStart(String(m.counts.parsed), 6)} files`);
  console.log(`  symbols         ${padStart(String(m.counts.symbols), 6)}`);
  console.log(`  import edges    ${padStart(String(m.counts.edges), 6)}`);
  const cov = m.graphCoverage;
  const pct = cov.totalImports === 0 ? 0 : Math.round((cov.resolvedInternal / cov.totalImports) * 100);
  console.log(`  coverage        ${padStart(String(pct), 6)}%  (${cov.resolvedInternal}/${cov.totalImports} imports resolved inside the tree, ${cov.leftTheTree} left it)`);
  if (cov.filesWithParseErrors > 0) {
    console.log(`  parse errors    ${padStart(String(cov.filesWithParseErrors), 6)} files had at least one`);
  }
  // T-31: one file never stops a digest; it is named here instead
  const unparsed = m.unparsed ?? [];
  if (unparsed.length > 0) {
    console.log(`  not read        ${padStart(String(unparsed.length), 6)} ${unparsed.length === 1 ? 'file' : 'files'}, left out of the tour:`);
    for (const u of unparsed) console.log(`    ${inert(u.path)}: ${inert(u.reason)}`);
  }
  console.log(`  note: ${cov.note}`);

  printRanked(result.ranked, args.top);

  console.log(`\nCOST`);
  console.log(`  files scanned      ${padStart(String(m.cost.filesScanned), 8)}`);
  console.log(`  files interpreted  ${padStart(String(interpretCost ? interpretCost.calls : 0), 8)}`);
  if (interpretCost) {
    const ic = interpretCost;
    console.log(`  interpreted        ${padStart(String(ic.interpretedStops), 8)} stops in ${ic.calls} call(s) on ${ic.model}`);
    console.log(`  reused (cached)    ${padStart(String(ic.cachedStops), 8)} stops — paid for on an earlier run`);
    console.log(`  tokens in / out    ${padStart(ic.inputTokens + ' / ' + ic.outputTokens, 8)}`);
    console.log(`  cost               ${padStart('$' + ic.usd.toFixed(4), 8)}`);
    for (const f of ic.failures) console.log(`  ! ${inert(f)}`);
  } else {
    console.log(`  tokens fast        ${padStart(String(m.cost.tokens.fast), 8)}`);
    console.log(`  tokens strong      ${padStart(String(m.cost.tokens.strong), 8)}`);
  }
  console.log(`  wall clock         ${padStart(ms(m.cost.wallMs), 8)}   (inventory ${ms(m.cost.inventoryMs)}, extract ${ms(m.cost.extractMs)}, rank ${ms(m.cost.rankMs)})`);
  console.log(`  deep slice         ${padStart(String(m.counts.deepSlice), 8)} files would enter stage 4`);
  console.log(`  sweep eligible     ${padStart(String(m.counts.sweepEligible), 8)} files scored above zero`);
  console.log(`  tiers rolled up    ${padStart(String(m.counts.tiers), 8)}   (rollup ${ms(m.cost.rollupMs)})`);
  if (m.incremental) {
    const inc = m.incremental;
    console.log(`\nINCREMENTAL (vs. the digest already on disk)`);
    console.log(`  reused             ${padStart(String(inc.reused), 8)}   ${inc.reusePercent}% of the tree cost nothing`);
    console.log(`  recomputed         ${padStart(String(inc.recomputed), 8)}`);
    console.log(`  carried (renamed)  ${padStart(String(inc.carried), 8)}`);
    console.log(`  added / deleted    ${padStart(inc.added + ' / ' + inc.deleted, 8)}`);
  }

  // T-72: each stop read aloud, only when asked for. The kit's narrate does the voicing; a machine without the
  // voice lab gets the same page as without --voice, and one line saying so.
  let voice: VoiceResult | null = null;
  // each stop's caption beats, as the page's play mode shows them (T-71): the voice reads exactly these
  const beats = playTimeline(tourSteps.map((s) => ({ ...s, summary: narrateStop(s).summary })))
    .map((t) => t.beats.map((b) => b.text));
  if (codeTour && args.voice) {
    const tty = process.stderr.isTTY;
    // a beat the word check rejects is reworded by the build's model; --no-interpret asks no model, and only a
    // rewording kept from an earlier run is used
    const choice = resolveChoice({ provider: args.provider ?? undefined, model: args.model });
    const root = m.root;
    // a reworded caption keeps every name the tour knows: the files it visits, the top-level folders, the symbols
    // shaped like code (a file it never visits, or a plain lower-case function, would make ordinary words names)
    const names = knownNames({
      toured: tourSteps.map((s) => s.file),
      all: result.inventory.files.map((f) => f.path),
      symbols: result.extracts.flatMap((e) => e.symbols.map((y) => y.name)),
    });
    voice = await voiceStops(beats, {
      cacheDir: voiceCacheDir(),
      narrate: defaultNarrate(),
      onVoicing: (n, of) => {
        if (tty) process.stderr.write(`\r  voicing ${n} of ${of} stops in one narrate call (the models load once)…   `);
      },
      onRewording: (n, round) => {
        if (tty) process.stderr.write(`\r  rewording ${n} beat${n === 1 ? '' : 's'} the word check rejected (round ${round})…   `);
      },
      reword: args.interpret
        ? async (asks) => parseRewords((await runLlm(rewordPrompt(asks), choice, root, REWORD_TIMEOUT_MS)).text, asks, names)
        : null,
      names,
    });
    if (tty) process.stderr.write('\r\x1b[K');
  }

  // Criterion 8: a self-contained HTML view the human can open and browse.
  const viewPath = args.view !== null && args.view !== ''
    ? path.resolve(args.view)
    : args.write
      ? path.join(path.resolve(args.target), CACHE_DIR, 'view.html')
      : null;
  if (viewPath) {
    // T-72: each stop's voice inside the page while the budget lasts; past it, in a folder named for the page
    const voiceFolder = voiceFolderFor(viewPath);
    const budget = Number(process.env.REPO_TOUR_VOICE_INLINE_BYTES) || INLINE_BUDGET;   // a test's small budget
    const placed: { voices: (PageVoice | null)[]; beside: BesideFile[] } | null =
      voice ? pageVoices(voice, beats, voiceFolder, budget) : null;
    const viewHtml = codeTour
      ? renderRepoView(result, {
          steps: tourSteps,
          itinerary: codeTour.itinerary,
          architecture: arch ?? undefined,
          ...(placed ? { voice: placed.voices } : {}),
        })
      : renderView(result, { maxRows: args.maxRows, tour: steps });
    const viewWritten = writeOutput(viewPath, path.resolve(args.target), viewHtml);
    if (viewWritten) {
      const kb = Math.round(Buffer.byteLength(viewHtml, 'utf8') / 1024);
      console.log(`\n  view               ${viewPath}  (${kb} KB, self-contained)`);
    }
    if (viewWritten && placed?.beside.length) {
      try {
        writeVoiceBeside(path.dirname(viewPath), voiceFolder, placed.beside, cacheRootFor(viewPath, path.resolve(args.target)));
      } catch (err) {
        if (!(err instanceof CacheWriteRefused)) throw err;
        process.stderr.write(`repo-tour: did not write the voice beside the page — ${err.message}\n`);
      }
    }
    if (codeTour) {
      const beside = placed?.beside.length ? { beside: placed.beside.map((b) => b.stop), folder: voiceFolder } : undefined;
      console.log(`  voice              ${voice ? voiceLine(voice, beside) : 'none (add --voice to read each stop aloud)'}`);
    }

    // Tours are entities, not loose files: record this one and refresh the library.
    if (codeTour && args.write && viewWritten) {
     try {
      const abs = path.resolve(args.target);
      const dirty = isDirty(abs);
      const repoHead = m.repos.find((x) => x.root === '');
      const record = saveTour(
        abs,
        viewHtml,
        {
          repoName: path.basename(abs) || abs,
          repoPath: abs,
          head: dirty ? null : repoHead?.head ?? null,
          branch: repoHead?.branch ?? null,
          stops: tourSteps.length,
          architectureStops: tourSteps.filter((s) => s.architecture).length,
          files: codeTour.itinerary,
          interpreted: tourSteps.some((s) => s.interpreted),
          ...(voice ? { voice: voiceRecord(voice) } : {}),
        },
        new Date().toISOString(),
        placed?.beside.length ? { folder: voiceFolder, files: placed.beside } : undefined,
      );

      const all = listTours();
      const heads: Record<string, string | null> = {};
      for (const t of all) heads[t.repoPath] = headOf(t.repoPath);
      const libPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.cache', 'library.html');
      fs.mkdirSync(path.dirname(libPath), { recursive: true });
      fs.writeFileSync(libPath, renderLibrary(all, heads, Date.now()));

      console.log(`  saved as           ${record.id}${dirty ? '  (uncommitted tree — not pinned to a commit)' : ''}`);
      console.log(`                     ${inert(record.page)}`);
      console.log(`  all your tours     ${libPath}`);
     } catch (err) {
       // A hostile `.repo-tour/tours/…` (a linked folder, or a directory at a file name) must not crash
       // the tour: the tour is already rendered and shown above; only the library record is lost.
       if (!(err instanceof CacheWriteRefused)) throw err;
       process.stderr.write(`repo-tour: did not save the tour to the library — ${err.message}\n`);
     }
    }
    if (codeTour) {
      const archCount = tourSteps.filter((s) => s.architecture).length;
      console.log(`  tour               ${tourSteps.length} stops — ${archCount} on the system, ${codeTour.steps.length} through ${codeTour.itinerary.length} files:`);
      if (arch) for (const sub of arch.subsystems) console.log(`                       [part] ${inert(sub.path)}`);
      for (const f of codeTour.itinerary) console.log(`                       ${inert(f)}`);
    }
    if (steps) console.log(`  overlay            ${steps.length} steps over the metrics view`);
  }
  console.log('');
}

main().catch((err: unknown) => {
  // T-59: an error's message can quote what a repository planted (a parse error quotes the file it read), so the
  // message is one inert line, its own newlines shown; the frames after it are this program's, each on its line.
  if (err instanceof Error) {
    const head = `${err.name}: ${err.message}`;
    const stack = err.stack ?? '';
    console.error(inert(head) + (stack.startsWith(head) ? inertLines(stack.slice(head.length)) : ''));
  } else {
    console.error(inert(String(err)));
  }
  process.exit(1);
});
