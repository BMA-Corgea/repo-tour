/**
 * The pull-request page's plan, as data (T-107, Throughline's RT-1).
 *
 * `repo-tour pr` reads a change and draws a page. Throughline draws its own page from the same reading, so it needs
 * what the page shows, in the page's order, without the page: each stop's file, the head-side lines it covers, the
 * names defined there (with D-1's shared `path::qualname` id, which is how a test's function is placed on a stop), how
 * far the meaning moved, and why the author said they made the change, or that they said nothing.
 *
 * The stops are the PAGE's stops, not the tour's steps. The page lists every changed file, uncapped, in the order
 * `orderByMeaning` gives, between an optional description stop and an optional ripple stop; the tour (`buildPrTour`)
 * keeps twelve moved files and adds stops of its own. "Same stops, same order" is checked against the page's HTML on
 * the T-58 corpus, read there on its own (evidence/T-107/corpus).
 *
 * `prPlan` is the export (`repo-tour/prplan`). It writes nothing outside the `root` it is given and the `cacheDir` it is
 * told: the two sides' trees, a digest when the root has none, and any model answers all go under `cacheDir`. It asks
 * no model unless `interpret: true`. The CLI's `pr --json` builds the same plan with the CLI's own folders.
 */

import fs from 'node:fs';
import path from 'node:path';

import { CACHE_DIR, digest, SCHEMA_VERSION } from './digest.js';
import { runPrFlow, type PrFlowResult } from './prflow.js';
import { resolvePr } from './pr.js';
import { band, whyFor, whySentence, CHAPTERS } from './prtour.js';
import { stopText } from './prview.js';
import { notReadOn, type FileDelta } from './delta.js';
import type { runLlm } from './llm.js';
import type { SymbolKind } from './types.js';

export { NoCheckpointError } from './checkpoint.js';
export { PrResolutionError } from './pr.js';

/** The plan's own version. A change that breaks a reader of the plan raises it. */
export const PR_PLAN_VERSION = 1;

/** The most of one line of the PR author's own words the page shows; the plan cuts where the page does. */
const AUTHOR_LINE_MAX = 300;

export type PrPlanChapterKey = 'pr-what' | 'pr-moved' | 'pr-quiet' | 'pr-unread' | 'pr-ripple';

export interface PrPlanRange {
  /** first head-side line, 1-based */
  start: number;
  /** last head-side line, inclusive */
  end: number;
  /**
   * lines added here; 0 when lines were only removed: after line `start`, or above line 1 when the removal was at the
   * top of the file (git gives `+0,0`; `start` is then clamped to 1, as the page's tour does)
   */
  added: number;
  removed: number;
}

export interface PrPlanSymbol {
  /** D-1's shared name: `<file>::<qualname>` */
  id: string;
  qualname: string;
  name: string;
  kind: SymbolKind;
  line: number;
  endLine: number;
  exported: boolean;
  /** its lines meet one of the stop's ranges */
  touched: boolean;
}

export interface PrPlanWhy {
  /** the author's words, whole */
  text: string;
  /** where they came from: `commit <sha8>` or `the pull request description` */
  source: string;
}

export interface PrPlanDescriptionStop {
  kind: 'description';
  /** the description's first lines, each cut as the page cuts it */
  lines: string[];
}

export interface PrPlanFileStop {
  kind: 'file';
  file: string;
  /** a rename's old path */
  from: string | null;
  status: FileDelta['status'];
  /** null when the file was not scored (a side not read) */
  band: 'moved' | 'shifted' | 'steady' | null;
  meaningDelta: number | null;
  /** its place among the scored files, from 1; null when not scored */
  rank: number | null;
  basis: FileDelta['basis'];
  interpreted: boolean;
  linesChanged: number;
  added: number;
  removed: number;
  /** the head side's changed lines, from `git diff -U0`; empty for a deleted file */
  ranges: PrPlanRange[];
  /** the names the head side's extraction found in the file, in file order */
  symbols: PrPlanSymbol[];
  surface: { added: string[]; removed: string[]; changed: string[] };
  /** what the stop says, as the page says it */
  narrative: string;
  /** the cited why, or null when none was recorded */
  why: PrPlanWhy | null;
  /** the page's sentence for it: the cited why, or that none was recorded */
  whyLine: string;
  /** a side not read, and why */
  unread: { base?: string; head?: string } | null;
}

export interface PrPlanRippleStop {
  kind: 'ripple';
  /** files that import something this change moved, one hop out */
  reinterpret: string[];
  /** files further out, not re-read */
  structuralOnly: string[];
  reachable: number;
}

export type PrPlanStop = PrPlanDescriptionStop | PrPlanFileStop | PrPlanRippleStop;

export interface PrPlanChapter {
  key: PrPlanChapterKey;
  title: string;
  subtitle: string;
  stops: PrPlanStop[];
}

export interface PrPlan {
  schema: 'repo-tour/pr-plan';
  version: typeof PR_PLAN_VERSION;
  refs: {
    base: string;
    head: string;
    /** where the branch left the base, when the base has moved since */
    fork: string | null;
    baseLabel: string;
    headLabel: string;
    number: number | null;
    url: string | null;
    title: string | null;
  };
  /** the digest the change was compared against: the root's own, or one made under `cacheDir` */
  checkpoint: { sha: string | null; generatedAt: string; where: 'root' | 'cacheDir' };
  /** whether a model was asked */
  interpreted: boolean;
  /** the two commits hold the same tree */
  empty: boolean;
  /** in page order; a chapter with no stops is left out */
  chapters: PrPlanChapter[];
  notices: {
    /** files with a side not read, scored or not */
    unread: Array<{ file: string; status: FileDelta['status']; notRead: string }>;
    /** files the base changed after the digest was taken that this change also changes */
    stale: { sha: string | null; behind: number; overlap: string[] } | null;
  };
}

export interface PrPlanOptions {
  /** two refs, as `repo-tour pr --base --head` takes them */
  base?: string;
  head?: string;
  /** or a GitHub pull request number (needs `gh`) */
  pr?: number;
  /** the one folder outside `root` this call may write; made if missing */
  cacheDir: string;
  /** ask a model to read both sides (default false: nothing is sent to any model) */
  interpret?: boolean;
  provider?: string;
  model?: string;
  /** the function that asks the model, for interpretation and verdicts; the real one when not given */
  runner?: typeof runLlm;
  /**
   * 'if-missing' (the default): when the root has no digest this build can read, digest the root's working tree into
   * `<cacheDir>/digest/` and compare against that. 'never': throw `NoCheckpointError`, as `repo-tour pr` does.
   */
  digest?: 'if-missing' | 'never';
  onProgress?: (line: string) => void;
}

const UNREAD_CHAPTER = {
  key: 'pr-unread', title: 'What this tour could not read', subtitle: 'a side not read, so not ranked by meaning',
} as const;

function chapterOf(d: FileDelta): typeof CHAPTERS.moved | typeof UNREAD_CHAPTER {
  if (d.basis === 'unread') return UNREAD_CHAPTER;
  return band(d.meaningDelta) === 'steady' ? CHAPTERS.quiet : CHAPTERS.moved;
}

function overlaps(line: number, endLine: number, ranges: PrPlanRange[]): boolean {
  return ranges.some((r) => line <= r.end && endLine >= r.start);
}

/**
 * The plan from one run of the PR flow. The flow's `deltas` are already in the page's order; the stops are walked in
 * that order and a chapter starts wherever the key changes, so the chapters read in page order by construction.
 */
export function planFromFlow(result: PrFlowResult, opts: { where: 'root' | 'cacheDir'; interpreted: boolean }): PrPlan {
  const { refs, deltas, diffs, verdicts, hunksByFile } = result;
  const chapters: PrPlanChapter[] = [];
  const put = (c: { key: string; title: string; subtitle: string }, stop: PrPlanStop): void => {
    const last = chapters[chapters.length - 1];
    if (last && last.key === c.key) last.stops.push(stop);
    else chapters.push({ key: c.key as PrPlanChapterKey, title: c.title, subtitle: c.subtitle, stops: [stop] });
  };

  if (refs.prose.body) {
    put(CHAPTERS.what, {
      kind: 'description',
      lines: refs.prose.body.split(/\r?\n/).slice(0, 6)
        .map((l) => (l.length > AUTHOR_LINE_MAX ? `${l.slice(0, AUTHOR_LINE_MAX)}…` : l)),
    });
  }

  const extracts = new Map(result.headExtracts.map((e) => [e.path, e] as const));
  let rank = 0;
  for (const d of deltas) {
    const scored = d.basis !== 'unread';
    const ranges: PrPlanRange[] = d.status === 'D'
      ? []
      : (hunksByFile.get(d.path) ?? []).map((h) => ({ start: h.start, end: h.end, added: h.added, removed: h.removed }));
    const symbols: PrPlanSymbol[] = (extracts.get(d.path)?.symbols ?? []).map((s) => ({
      id: s.id, qualname: s.qualname, name: s.name, kind: s.kind, line: s.line, endLine: s.endLine,
      exported: s.exported, touched: overlaps(s.line, s.endLine, ranges),
    }));
    const diff = diffs.get(d.path);
    put(chapterOf(d), {
      kind: 'file',
      file: d.path,
      from: result.renamedFrom.get(d.path) ?? null,
      status: d.status,
      band: scored ? band(d.meaningDelta) : null,
      meaningDelta: scored ? d.meaningDelta : null,
      rank: scored ? ++rank : null,
      basis: d.basis,
      interpreted: d.interpreted,
      linesChanged: d.linesChanged,
      added: diff?.added ?? 0,
      removed: diff?.removed ?? 0,
      ranges,
      symbols,
      surface: { added: [...d.surface.added], removed: [...d.surface.removed], changed: [...d.surface.changed] },
      narrative: stopText(d, verdicts.get(d.path)),
      why: whyFor(refs, d.path),
      whyLine: whySentence(refs, d.path, AUTHOR_LINE_MAX),
      unread: d.unread ? { ...d.unread } : null,
    });
  }

  const rip = result.ripple;
  if (rip.reinterpret.length || rip.structuralOnly.length) {
    put(CHAPTERS.ripple, {
      kind: 'ripple', reinterpret: [...rip.reinterpret], structuralOnly: [...rip.structuralOnly], reachable: rip.reachable,
    });
  }

  const stale = result.staleness;
  return {
    schema: 'repo-tour/pr-plan',
    version: PR_PLAN_VERSION,
    refs: {
      base: refs.baseSha, head: refs.headSha, fork: refs.forkSha, baseLabel: refs.baseLabel, headLabel: refs.headLabel,
      number: refs.number, url: refs.url, title: refs.prose.title,
    },
    checkpoint: { sha: result.checkpoint.sha, generatedAt: result.checkpoint.generatedAt, where: opts.where },
    interpreted: opts.interpreted,
    empty: result.empty,
    chapters,
    notices: {
      unread: deltas.filter((d) => d.unread).map((d) => ({ file: d.path, status: d.status, notRead: notReadOn(d.unread!) })),
      stale: stale.overlap.length ? { sha: stale.sha, behind: stale.behind, overlap: [...stale.overlap] } : null,
    },
  };
}

/** Whether `root` has a digest this build reads, without loading it. */
function rootDigestReadable(root: string): boolean {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, CACHE_DIR, 'digest.json'), 'utf8')) as { schemaVersion?: unknown };
    return manifest.schemaVersion === SCHEMA_VERSION;
  } catch {
    return false;
  }
}

/**
 * The plan, with the folders a caller chose or the CLI's own. With `cacheDir`, everything this call writes goes under
 * it; without, the flow keeps the folders `repo-tour pr` always used (and never digests).
 */
export async function buildPrPlan(root: string, opts: Omit<PrPlanOptions, 'cacheDir'> & { cacheDir?: string }): Promise<PrPlan> {
  const abs = path.resolve(root);
  const interpret = opts.interpret === true;
  // The refs first: a ref that is not there fails here, before anything is digested or written.
  const refs = resolvePr(abs, { pr: opts.pr, base: opts.base, head: opts.head });
  let where: 'root' | 'cacheDir' = 'root';
  let folders: Parameters<typeof runPrFlow>[1] = {};
  if (opts.cacheDir !== undefined) {
    const cache = path.resolve(opts.cacheDir);
    const tmpDir = path.join(cache, 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    let checkpointDir: string | undefined;
    if ((opts.digest ?? 'if-missing') === 'if-missing' && !rootDigestReadable(abs)) {
      checkpointDir = path.join(cache, 'digest');
      fs.rmSync(checkpointDir, { recursive: true, force: true });
      opts.onProgress?.('no digest in the repository: digesting its working tree into the cache folder');
      await digest(abs, { outDir: checkpointDir });
      where = 'cacheDir';
    }
    folders = {
      tmpDir, checkpointDir,
      interpretCacheDir: path.join(cache, 'interpret'),
      adjudicateCacheDir: path.join(cache, 'adjudicate'),
    };
  }
  const result = await runPrFlow(abs, {
    refs, interpret, model: opts.model, provider: opts.provider, runner: opts.runner,
    onProgress: opts.onProgress, render: false, ...folders,
  });
  return planFromFlow(result, { where, interpreted: interpret });
}

/**
 * The PR page's plan for `base`..`head` (or a pull request) in the repository at `root`.
 *
 * Writes only under `root` and `cacheDir`. Asks no model unless `interpret` is true. Throws `PrResolutionError` when
 * the refs cannot be found, and `NoCheckpointError` when there is no digest and `digest` is 'never'.
 */
export async function prPlan(root: string, opts: PrPlanOptions): Promise<PrPlan> {
  if (!opts || typeof opts.cacheDir !== 'string' || opts.cacheDir.trim() === '') {
    throw new TypeError('prPlan needs a cacheDir: the one folder outside the repository it may write');
  }
  return buildPrPlan(root, opts);
}
