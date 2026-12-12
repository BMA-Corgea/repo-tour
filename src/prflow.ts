/**
 * The PR flow, in one place, callable from anywhere.
 *
 * T-5 built this inside the CLI handler, where it did resolve → checkpoint → both sides →
 * adjudicate → build the tour → **write a file and print a table**. That last step is the
 * only part the app does not want, and having it welded on is why the served page's
 * "Pull requests" tab could not reach any of it.
 *
 * So the middle is here and the callers keep their endings: the CLI prints, the server
 * serves. No behaviour moved in the extraction — the same functions run in the same order.
 *
 * `onProgress` exists because a PR tour spends model calls and is not instant. The app
 * already has a building page that shows live lines for repo tours; this is what feeds it
 * the same way, so a person clicking a PR sees work happening rather than a hung tab.
 */

import fs from 'node:fs';
import path from 'node:path';

import { CACHE_DIR } from './digest.js';
import { renderPrView } from './prview.js';
import { diffCounts, diffIndex, parseUnified, readDiff, type FileDiff } from './diff.js';
import { interpretStops, type StopMeaning } from './interpret.js';
import type { runLlm } from './llm.js';
import { resolvePr, diffSet, lineCounts, hunks, type Hunk, type PrRefs } from './pr.js';
import { loadCheckpoint, sideAt, staleness, type Checkpoint, type Side, type Staleness } from './checkpoint.js';
import { buildArchitecture, architectureBrief } from './architecture.js';
import { interpretArchitecture } from './interpret.js';
import {
  fileDelta, ripple, orderByMeaning, unreadOf, type FileDelta, type RippleResult, type SideState, type UnreadSides,
} from './delta.js';
import { buildPrTour, band } from './prtour.js';
import { adjudicate, type Adjudication } from './adjudicate.js';
import { isParseTarget } from './extract.js';
import type { FileExtract, FileRecord } from './types.js';

export interface PrFlowOptions {
  pr?: number;
  base?: string;
  head?: string;
  /** T-107: refs the caller already resolved (from `resolvePr`), in place of `pr`/`base`/`head` */
  refs?: PrRefs;
  /** spend tokens interpreting and adjudicating; false scores on structure alone */
  interpret?: boolean;
  model?: string;
  provider?: string;
  onProgress?: (line: string) => void;
  /**
   * T-107: where a call may write, for a caller that names its folders (the `prplan` export). Each is left out by the
   * CLI and the server, which keep the folders they always had: the system's temp folder for the two sides' trees,
   * `<root>/.repo-tour` for the digest, and this package's `.cache` for paid answers.
   */
  tmpDir?: string;
  checkpointDir?: string;
  interpretCacheDir?: string;
  adjudicateCacheDir?: string;
  /** T-107: the function that asks the model, for interpretation and verdicts both; the real one when not given */
  runner?: typeof runLlm;
  /**
   * T-107: false skips the page, and with it the cached repo overview only the page shows (its lookup makes this
   * package's interpretation folder). `html` is then ''.
   */
  render?: boolean;
}

export interface PrFlowResult {
  refs: PrRefs;
  /** the literal change per file, for the page to render */
  diffs: Map<string, FileDiff>;
  checkpoint: Checkpoint;
  staleness: Staleness;
  deltas: FileDelta[];
  ripple: RippleResult;
  /** the rendered page — the same surface a repo tour renders into */
  html: string;
  stops: number;
  /** null when the two commits are identical; the caller decides what to say about it */
  empty: boolean;
  /** T-107: the head side's changed line ranges, per file, from `git diff -U0` */
  hunksByFile: Map<string, Hunk[]>;
  /** T-107: what the head side's extraction found in each changed file it read */
  headExtracts: FileExtract[];
  /** T-107: the model's verdict per file, when it was asked */
  verdicts: Map<string, Adjudication>;
  /** T-107: a renamed file's old path, keyed by its new one */
  renamedFrom: Map<string, string>;
}

/**
 * T-37: why a side has a file but no extract of it, when nothing failed: its class, which is what
 * `extract()` skips. Only content can make it differ between two sides of a change (a binary file, a
 * generated-file header): the language comes from the extension, and a rename's base side is read
 * under its new path.
 */
function skippedFor(f: FileRecord): string {
  if (f.binary) return 'treated as binary';
  if (f.classification === 'generated') {
    return f.signals.includes('generated-header')
      ? 'treated as generated (a generated-file header in its first lines)'
      : 'treated as generated';
  }
  if (f.classification === 'vendored') return 'treated as vendored';
  if (!f.language) return 'not in a language repo-tour parses';
  return isParseTarget(f) ? 'it was not parsed' : `there is no parser for ${f.language}`;
}

/**
 * T-37: what one side made of each path: read, failed, skipped for its class (fetched or not), or absent. T-58: a
 * symbolic link or a submodule is skipped for what it is.
 */
function stateOn(side: Side): (p: string) => SideState {
  const extracted = new Set(side.extracts.map((e) => e.path));
  const failed = new Map(side.unparsed.map((u) => [u.path, u.reason] as const));
  const links = new Map(side.links.map((l) => [l.path, l.reason] as const));
  const files = new Map([...side.files, ...side.unfetched].map((f) => [f.path, f] as const));
  return (p) => {
    if (extracted.has(p)) return { kind: 'read' };
    const reason = failed.get(p);
    if (reason !== undefined) return { kind: 'failed', reason };
    const link = links.get(p);
    if (link !== undefined) return { kind: 'skipped', reason: link };
    const f = files.get(p);
    return f ? { kind: 'skipped', reason: skippedFor(f) } : { kind: 'absent' };
  };
}

/**
 * T-58: a type change's sides that are a symbolic link or a submodule, which no side ever reads, added to what
 * `unreadOf` says. That rule names a side skipped for its class only opposite a side that was read or failed, so a
 * file with no parser that became a link (`CLAUDE.md` to `AGENTS.md`), or a submodule, was scored, ranked and called
 * moved, with its link side never named.
 */
function withLinkSides(u: UnreadSides | undefined, base: string | undefined, head: string | undefined): UnreadSides | undefined {
  const out: UnreadSides = { ...(u ?? {}) };
  if (out.base === undefined && base !== undefined) out.base = base;
  if (out.head === undefined && head !== undefined) out.head = head;
  return out.base === undefined && out.head === undefined ? undefined : out;
}

/**
 * Resolve, compare, and render — everything except deciding where the result goes.
 *
 * Throws `PrResolutionError` / `NoCheckpointError` unchanged. Both carry a message written
 * for a person, and both callers show it rather than translating it: an error that says
 * what to run is worth more than an error code.
 */
/**
 * What the digest concluded about this repository as a whole, IF it already knows.
 *
 * AC4 asks every question to carry the repo-level summary, and AC10 asks for that on the pull
 * request page too. The PR flow never computes one — but the checkpoint carries a whole
 * `DigestResult`, so the brief can be rebuilt for free and looked up `cachedOnly`. A repo that
 * has been toured has the answer sitting in the interpretation cache; one that has not gets
 * null, which is honest, and costs no model call either way. A PR tour must never quietly
 * become a paid architecture interpretation.
 */
async function cachedOverview(
  root: string, checkpoint: Checkpoint, writer: { provider?: string; model?: string },
): Promise<string | null> {
  try {
    const arch = buildArchitecture(checkpoint.result);
    const name = path.basename(root) || root;
    const brief = architectureBrief(arch, name, checkpoint.result.inventory.files.length);
    // The WRITER is part of the cache key, so it has to match the one the repo tour used.
    // Without it, anyone who changed the model in the settings UI — a first-class product
    // control — silently got no overview on any PR page, having already paid for one.
    const { meaning } = await interpretArchitecture(root, brief, {
      cachedOnly: true, provider: writer.provider, model: writer.model,
    });
    return meaning?.overview ?? null;
  } catch {
    // An overview is a nicety on this page; failing to find one must never fail the tour.
    return null;
  }
}

export async function runPrFlow(root: string, opts: PrFlowOptions): Promise<PrFlowResult> {
  const say = opts.onProgress ?? (() => {});

  const refs = opts.refs ?? resolvePr(root, { pr: opts.pr, base: opts.base, head: opts.head });
  say(`head ${refs.headSha.slice(0, 8)} · base ${refs.baseSha.slice(0, 8)}`);

  const checkpoint = loadCheckpoint(root, opts.checkpointDir);
  const render = opts.render !== false;
  say(`checkpoint ${checkpoint.sha?.slice(0, 8) ?? 'unrecorded'}`);

  /**
   * The FILE SET is the branch's own work — three-dot, from the fork point.
   *
   * `git diff base..head` is the wrong diff for a pull request. Once the base moves, a
   * two-dot diff reports everything the BASE gained as though the branch had deleted it,
   * and a two-file PR arrives as eleven files with phantom deletions at the top of the
   * tour. That is not a stale fixture; it is the wrong question.
   *
   * `baseSha` stays the landing point and keeps doing its §4 job — staleness, and the
   * overlap stop that says main touched files this PR also touches. What it must not do is
   * decide which files this PR changed.
   */
  const diffFrom = refs.forkSha ?? refs.baseSha;

  const changes = diffSet(root, diffFrom, refs.headSha).filter(
    (c) => !c.path.startsWith(`${CACHE_DIR}/`),
  );
  const lines = lineCounts(root, diffFrom, refs.headSha);
  const paths = changes.map((c) => c.path);
  const stale = staleness(root, checkpoint.sha, refs.baseSha, paths);

  if (changes.length === 0) {
    const verdicts = new Map<string, Adjudication>();
    void verdicts;
    const plan = buildPrTour({
      refs, deltas: [], ripple: { reinterpret: [], structuralOnly: [], reachable: 0 },
      staleness: stale, hunksByFile: new Map(),
    });
    return {
      refs, checkpoint, staleness: stale, deltas: [], diffs: new Map(),
      ripple: { reinterpret: [], structuralOnly: [], reachable: 0 },
      html: !render ? '' : renderPrView({
        repoPath: root,
        repoOverview: await cachedOverview(root, checkpoint, { provider: opts.provider, model: opts.model }),
        refs, deltas: [], diffs: new Map(), steps: plan.steps,
        ripple: { reinterpret: [], structuralOnly: [], reachable: 0 }, verdicts: new Map(), staleness: stale,
      }),
      stops: plan.steps.length, empty: true,
      hunksByFile: new Map(), headExtracts: [], verdicts: new Map(), renamedFrom: new Map(),
    };
  }

  say(`${changes.length} files changed`);

  const renamedFrom = new Map<string, string>();
  for (const c of changes) if (c.status === 'R' && c.from) renamedFrom.set(c.path, c.from);
  const beforeSide = await sideAt(root, diffFrom, paths, renamedFrom, opts.tmpDir);
  let afterSide: Side;
  try {
    afterSide = await sideAt(root, refs.headSha, paths, new Map(), opts.tmpDir);
  } catch (err) {
    beforeSide.dispose();
    throw err;
  }

  try {
    // Every path the PR names, a rename's old one included, so that no file's diff brings in another's (T-58).
    const named = [...paths, ...renamedFrom.values()];
    const hunksByFile = new Map<string, Hunk[]>();
    for (const p of paths) hunksByFile.set(p, hunks(root, diffFrom, refs.headSha, p, renamedFrom.get(p), named));

    // Who imports what, from the checkpoint's own graph — the reason a change in one file
    // can be felt in another. Half of the context the narrative is written from, and half
    // of what the Ask panel needs to answer a question the page does not literally answer.
    const importersOf = new Map<string, string[]>();
    for (const e of checkpoint.graph.edges) {
      const list = importersOf.get(e.to) ?? [];
      list.push(e.from);
      importersOf.set(e.to, list);
    }

    // The literal change, parsed once. The page renders it and the model reads it — both
    // from the same text, so what the reader sees is what the narrative was written about.
    const diffs = new Map<string, { raw: string; parsed: FileDiff }>();
    // T-58: a file either side calls binary never hands its bytes to the model or to the page. Git says "Binary files
    // … differ" of most; one it was told to diff as text (a `diff` attribute), or one whose first NUL falls between git's
    // 8,000 bytes and the inventory's 8 KB, came back as hunks of its bytes.
    const binary = new Set(
      [...beforeSide.files, ...beforeSide.unfetched, ...afterSide.files, ...afterSide.unfetched].filter((f) => f.binary).map((f) => f.path),
    );
    for (const p of paths) {
      const read = readDiff(root, diffFrom, refs.headSha, p, 6, renamedFrom.get(p), named);
      if (read.tooBig) {
        // T-58: too big to show is said, with git's counts, on the page and to the model: an empty diff read as "no
        // textual change" on the page, and as no change at all to the model.
        const counts = diffCounts(root, diffFrom, refs.headSha, p, renamedFrom.get(p), named);
        diffs.set(p, {
          // git's index line first, as its own diff has it: the verdict is cached on this text
          raw: `${diffIndex(root, diffFrom, refs.headSha, p, renamedFrom.get(p), named)}\n`
            + `(This file's diff is too big to show: it is over 32 MiB of text, with ${counts.added} lines added and `
            + `${counts.removed} removed. Its text is left out.)`,
          parsed: { path: p, hunks: [], ...counts, empty: true, tooBig: true },
        });
        continue;
      }
      const parsed = parseUnified(p, read.text);
      if (binary.has(p) && parsed.hunks.length > 0) {
        diffs.set(p, {
          raw: `${/^index [0-9a-f]+\.\.[0-9a-f]+/m.exec(read.text)?.[0] ?? ''}\n(This is a binary file: its content is not shown.)`,
          parsed: { path: p, hunks: [], added: parsed.added, removed: parsed.removed, empty: true },
        });
        continue;
      }
      diffs.set(p, { raw: read.text, parsed });
    }

    const stopsFor = (side: typeof beforeSide) =>
      side.files.map((f) => {
        const hs = hunksByFile.get(f.path) ?? [];
        const first = hs[0];
        const last = hs[hs.length - 1];
        return {
          file: f.path,
          startLine: first ? Math.max(1, first.start - 3) : 1,
          // past the inventory's read a file's line count is -1: its hunks bound the stop (T-58), not an end of -1
          endLine: Math.min(f.loc < 0 ? Infinity : f.loc || 1, last ? last.end + 3 : 60),
          title: path.basename(f.path),
          text: '',
        };
      });

    let beforeMeanings = new Map<string, StopMeaning>();
    let afterMeanings = new Map<string, StopMeaning>();
    const verdicts = new Map<string, Adjudication>();

    if (opts.interpret !== false) {
      say(`interpreting ${beforeSide.files.length} files, both sides`);
      const b = await interpretStops(beforeSide.dir, stopsFor(beforeSide), beforeSide.files, beforeSide.extracts, [], { model: opts.model, provider: opts.provider, cacheDir: opts.interpretCacheDir, runner: opts.runner });
      const a = await interpretStops(afterSide.dir, stopsFor(afterSide), afterSide.files, afterSide.extracts, [], { model: opts.model, provider: opts.provider, cacheDir: opts.interpretCacheDir, runner: opts.runner });
      beforeMeanings = b.meanings;
      afterMeanings = a.meanings;
      say(`interpreted ${a.cost.interpretedStops + b.cost.interpretedStops} stops, ${a.cost.cachedStops + b.cost.cachedStops} reused`);

      let n = 0;
      for (const c of changes) {
        n++;
        say(`reading ${n}/${changes.length} — ${c.path}`);
        // The checkpoint's own reading of the file: what it already does, before this PR.
        const prior = [...beforeMeanings.entries()].find(([k]) => k.startsWith(`${c.path}:`))?.[1];
        verdicts.set(c.path, await adjudicate(
          c.path,
          diffs.get(c.path)?.raw ?? '',
          { what: prior?.what, why: prior?.why, importers: importersOf.get(c.path) ?? [] },
          { model: opts.model, provider: opts.provider, cwd: root, cacheDir: opts.adjudicateCacheDir, runner: opts.runner },
        ));
      }
    } else {
      say('not interpreting — scores rest on structure alone');
    }

    const beforeExtracts = new Map(beforeSide.extracts.map((e) => [e.path, e] as const));
    const afterExtracts = new Map(afterSide.extracts.map((e) => [e.path, e] as const));
    const before = stateOn(beforeSide);
    const linkBefore = new Map(beforeSide.links.map((l) => [l.path, l.reason] as const));
    const linkAfter = new Map(afterSide.links.map((l) => [l.path, l.reason] as const));
    const after = stateOn(afterSide);

    const deltas: FileDelta[] = changes.map((c) => {
      const collect = (m: Map<string, StopMeaning>, p: string) =>
        [...m.entries()].filter(([k]) => k.startsWith(`${p}:`)).map(([, v]) => v);
      return fileDelta({
        path: c.path, status: c.status, linesChanged: lines.get(c.path) ?? 0,
        before: collect(beforeMeanings, c.path),
        after: collect(afterMeanings, c.path),
        beforeExtract: beforeExtracts.get(c.path),
        afterExtract: afterExtracts.get(c.path),
        adjudication: verdicts.get(c.path),
        unread: c.status === 'T'
          ? withLinkSides(unreadOf(before(c.path), after(c.path)), linkBefore.get(c.path), linkAfter.get(c.path))
          : unreadOf(before(c.path), after(c.path)),
      });
    });

    // A file that was not scored is never moved, whatever a later change does to its number (T-37).
    const moved = deltas.filter((d) => d.basis !== 'unread' && band(d.meaningDelta) === 'moved').map((d) => d.path);
    const rip = ripple(checkpoint.graph, moved);
    const plan = buildPrTour({ refs, deltas, ripple: rip, staleness: stale, hunksByFile });
    say(`${plan.steps.length} stops`);

    return {
      refs, checkpoint, staleness: stale,
      diffs: new Map([...diffs].map(([k, v]) => [k, v.parsed])),
      deltas: orderByMeaning(deltas), ripple: rip,
      html: !render ? '' : renderPrView({
        repoPath: root,
        repoOverview: await cachedOverview(root, checkpoint, { provider: opts.provider, model: opts.model }),
        refs, deltas: orderByMeaning(deltas), diffs: new Map([...diffs].map(([k, v]) => [k, v.parsed])),
        steps: plan.steps, ripple: rip, verdicts, staleness: stale,
        repoName: path.basename(root) || root,
        // What the digest already worked out these files are for, and who leans on them.
        // The Ask panel needs both to answer anything the page does not literally say.
        meanings: new Map(
          [...beforeMeanings.entries()].map(([k, v]) => [k.slice(0, k.lastIndexOf(':')), `${v.what} ${v.why}`.trim()]),
        ),
        importers: importersOf,
      }),
      stops: plan.steps.length, empty: false,
      hunksByFile, headExtracts: afterSide.extracts, verdicts, renamedFrom,
    };
  } finally {
    beforeSide.dispose();
    afterSide.dispose();
  }
}
