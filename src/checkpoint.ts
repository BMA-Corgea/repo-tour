/**
 * The checkpoint — the digest you already have — and the one side PR mode has to compute.
 *
 * The first draft of this module checked out the base commit into a git worktree and
 * digested it. That was wrong, and the owner cut it at the spec gate: "I don't think I care
 * about interpreting historical commits yet." Re-reading his original framing showed it
 * had never been needed — he asked to compare a PR against "the ALREADY EXISTING
 * interpretation of the checkpoint". The checkpoint is not computed. It is the digest
 * sitting in `.repo-tour/` from the last time anyone ran repo-tour here.
 *
 * So only the changed files have to be read out of git, and nothing is ever checked out:
 * the user's working tree and index are never touched by PR mode. What lands in the temp
 * directory is the diff, not the repository.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CACHE_DIR, SCHEMA_VERSION, type DigestManifest, type DigestResult } from './digest.js';
import { FROM_THE_TOP } from './diff.js';
import { inert } from './inert.js';
import { extract, isParseTarget } from './extract.js';
import { inventory } from './inventory.js';
import type { FileExtract, FileRecord, ImportGraph, RankedFile, UnparsedFile } from './types.js';
import type { TierDigest } from './rollup.js';
import { readGuardedText } from './safefile.js';

export interface Checkpoint {
  manifest: DigestManifest;
  files: FileRecord[];
  extracts: FileExtract[];
  graph: ImportGraph;
  ranked: RankedFile[];
  tiers: TierDigest[];
  /** the commit this digest represents, from the scan root's own repo */
  sha: string | null;
  generatedAt: string;
  /**
   * The checkpoint reassembled into the shape the renderer already understands.
   *
   * PR mode renders through `renderRepoView`, the same surface as a repo tour (criterion
   * 9), and that function reads a DigestResult. Rebuilding one here is what lets the PR
   * tour show the repository AROUND the change rather than a bare list of diffs — the
   * whole reason the checkpoint is worth having.
   */
  result: DigestResult;
}

export class NoCheckpointError extends Error {}

function readJson<T>(file: string): T {
  // T-63: the `.repo-tour/` cache sits inside the toured repository, so a hostile repo can ship a
  // cache file as a committed link; read it as a regular file within a generous bound, never
  // following a link out of the walk's rules (`readGuardedText`). A refusal throws, exactly as a
  // corrupt cache file here already does, so `loadCheckpoint` fails instead of reading without end.
  const text = readGuardedText(file, 256 * 1024 * 1024);
  if (text === null) throw new Error(`refused to read a non-regular or oversized cache file: ${file}`);
  return JSON.parse(text) as T;
}

function git(root: string, ...args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
}

function tryGit(root: string, ...args: string[]): string | null {
  try {
    return git(root, ...args).trim();
  } catch {
    return null;
  }
}

/**
 * Load the on-disk digest as the checkpoint.
 *
 * Refuses rather than silently digesting: a full digest is a real cost and a real wait,
 * and starting one the reader did not ask for — in the middle of what they thought was a
 * quick look at a PR — is exactly the kind of unannounced surprise §6 forbids.
 */
export function loadCheckpoint(root: string, outDir?: string): Checkpoint {
  const dir = outDir ?? path.join(root, CACHE_DIR);
  if (!fs.existsSync(path.join(dir, 'digest.json'))) {
    throw new NoCheckpointError(
      `no digest on disk for this repository (looked in ${path.relative(root, dir) || dir}).\n` +
        '  PR mode compares a change against the interpretation you already have, so there\n' +
        '  has to be one. Run:  repo-tour digest .\n' +
        '  (--no-cold suppresses this message and exits quietly.)',
    );
  }

  const manifest = readJson<DigestManifest>(path.join(dir, 'digest.json'));
  if (manifest.schemaVersion !== SCHEMA_VERSION) {
    throw new NoCheckpointError(
      // the version is the digest file's own word, and a repository can ship that file (T-59)
      `the digest on disk is schema v${inert(String(manifest.schemaVersion))}; this build reads v${SCHEMA_VERSION}.\n` +
        '  Comparing against a digest written by a different shape of this tool would produce\n' +
        '  differences that are the format moving, not the code. Run:  repo-tour digest .',
    );
  }
  const index = readJson<Array<{ path: string; sha256: string }>>(path.join(dir, 'inventory.json'));
  const graph = readJson<ImportGraph>(path.join(dir, 'graph.json'));
  const ranked = readJson<RankedFile[]>(path.join(dir, 'ranked.json'));

  const files: FileRecord[] = [];
  const extracts: FileExtract[] = [];
  for (const row of index) {
    const blob = path.join(dir, 'files', `${row.sha256}.json`);
    if (!fs.existsSync(blob)) continue; // a partially-written cache degrades, it does not throw
    const payload = readJson<{ file: FileRecord; extract: FileExtract | null }>(blob);
    files.push(payload.file);
    if (payload.extract) extracts.push(payload.extract);
  }

  const tiersDir = path.join(dir, 'tiers');
  const tiers: TierDigest[] = fs.existsSync(tiersDir)
    ? fs
        .readdirSync(tiersDir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => readJson<TierDigest>(path.join(tiersDir, f)))
    : [];

  const selfRepo = manifest.repos.find((r) => r.root === '') ?? manifest.repos[0];
  const result: DigestResult = {
    manifest,
    inventory: {
      root: manifest.root,
      repos: manifest.repos,
      files,
      skipped: manifest.skipped,
      stats: {
        dirsWalked: 0,
        filesSeen: files.length,
        filesRecorded: files.length,
        bytesRead: 0,
        wallMs: 0,
      },
    },
    extracts,
    graph,
    ranked,
    deepSlice: ranked.filter((r) => r.score > 0).map((r) => r.path),
    tiers,
    plan: null,
  };

  return {
    manifest,
    files,
    extracts,
    graph,
    ranked,
    tiers,
    sha: selfRepo?.head ?? null,
    generatedAt: manifest.generatedAt,
    result,
  };
}

export interface Staleness {
  /** the checkpoint's commit; null when the digest predates commit recording */
  sha: string | null;
  /** commits on the comparison base that the checkpoint has not seen */
  behind: number;
  /** files the checkpoint has not seen change, that this PR also touches — the real hazard */
  overlap: string[];
  /** true when the checkpoint IS the base — nothing has moved */
  current: boolean;
}

/**
 * How far behind the comparison base the checkpoint is, and — the part that matters —
 * whether anything that moved in between is also touched by this PR.
 *
 * A stale checkpoint is not an error and is not worth nagging about on its own. An overlap
 * is: it is the "two changes that are individually fine and jointly wrong" case, and it is
 * invisible in the PR's own diff. Spec §4 makes it a stop in the tour, not a footnote.
 */
export function staleness(
  root: string,
  checkpointSha: string | null,
  baseSha: string,
  prPaths: string[],
): Staleness {
  if (!checkpointSha) return { sha: null, behind: 0, overlap: [], current: false };
  if (checkpointSha === baseSha) return { sha: checkpointSha, behind: 0, overlap: [], current: true };

  const count = tryGit(root, 'rev-list', '--count', `${checkpointSha}..${baseSha}`);
  const behind = count ? Number(count) : 0;
  // T-58: what the checkpoint has not seen is what the base gained after the two parted, and nothing else. The
  // two-dot diff compared the two trees, so a checkpoint AHEAD of the base (GONS digests the head it checked out) read
  // as having missed every file the PR changed: "0 commits behind, and 2 of the files it missed". A checkpoint at the
  // base or descended from it has missed nothing; one behind it has missed what changed from where the two meet up
  // to the base (three dots). For a checkpoint behind the base on one line, where they meet IS the checkpoint, and the
  // files are the ones the two dots gave. `-z`, so a name git would quote is matched as the PR names it.
  if (behind === 0) return { sha: checkpointSha, behind: 0, overlap: [], current: false };
  let changed = '';
  try {
    changed = git(root, ...FROM_THE_TOP, 'diff', '--name-only', '-z', `${checkpointSha}...${baseSha}`);
  } catch {
    /* no listing, no overlap: as before */
  }
  const moved = new Set(changed.split('\0').filter(Boolean));
  return {
    sha: checkpointSha,
    behind,
    overlap: prPaths.filter((p) => moved.has(p)),
    current: false,
  };
}

export interface Side {
  /** the temp directory holding this side's changed files */
  dir: string;
  files: FileRecord[];
  extracts: FileExtract[];
  /**
   * T-37: the changed files this side has and could not read, each with why: what `extract()` could
   * not read, parse or walk, and what git would not hand over that this side would have parsed. None
   * of them has an extract here.
   */
  unparsed: UnparsedFile[];
  /**
   * T-37: the changed files this side has, that git would not hand over, and that it would not have
   * parsed anyway: a lock file, data, a bundle, a binary, a generated file. Each is recorded from the
   * start of the file, which is all its class needs. They are not in `files`: no stop reads them.
   */
  unfetched: FileRecord[];
  /**
   * T-58: the changed paths this side has as something that is not a file repo-tour reads, each with what it is: a
   * symbolic link (the digest never reads one either) or a submodule. Their content is never written or parsed: a
   * link's content is a path, and read as source it made a file that became a link look like its whole surface gone.
   */
  links: Array<{ path: string; reason: string }>;
  dispose: () => void;
}

const MIB = 1024 * 1024;
/** The most of one file a PR side takes from git. Past about 70 MB a file exhausts the parser anyway (T-31). */
const SHOW_BUFFER = 64 * MIB;
/** Enough of a file for the inventory to class it: it reads 8 KB to tell binary and 2 KB for a generated header. */
const CLASS_BYTES = 64 * 1024;

/** A file git would not hand over at a side's commit: where it is read from and reported at, and what git said. */
interface Refused {
  rel: string;
  source: string;
  /** what git did hand over before it stopped: the start of a file over the buffer, or nothing */
  head?: Buffer;
  /** the content is not in this clone (a partial one) and git could not fetch it */
  notInClone: boolean;
  why: string;
}

/**
 * What git says when a partial clone lacks the content and cannot fetch it. Matched, never quoted: its own
 * message can carry the remote's address, credentials and all.
 */
const NOT_IN_CLONE = /promisor|could not fetch|Could not read from remote/i;

/** One path in a commit's tree: its mode (`100644`, `120000` for a symbolic link, `160000` for a submodule) and type. */
interface TreeEntry {
  mode: string;
  type: string;
}

/**
 * What each of `files` is at `sha`, from the tree alone. Asking git for the object itself cannot tell a file it
 * cannot produce (a blob a partial clone has not fetched, offline) from one that is not there. `--full-tree`: the
 * paths are named from the repository's top, as the diff names them, whichever folder of it the tour runs in (a
 * monorepo's package folder). A path the tree does not hold as itself (absent, or under a folder of that name) is not
 * in `entries`; a batch git refuses to list is in `unlisted`.
 */
function entriesAt(root: string, sha: string, files: string[]): { entries: Map<string, TreeEntry>; unlisted: Set<string> } {
  const entries = new Map<string, TreeEntry>();
  const unlisted = new Set<string>();
  for (let i = 0; i < files.length; i += 500) {
    const batch = files.slice(i, i + 500);
    let listing = '';
    try {
      listing = git(root, '--literal-pathspecs', 'ls-tree', '--full-tree', '-z', sha, '--', ...batch);
    } catch {
      for (const f of batch) unlisted.add(f);
      continue;
    }
    for (const entry of listing.split('\0')) {
      const tab = entry.indexOf('\t');
      if (tab <= 0) continue;
      const [mode = '', type = ''] = entry.slice(0, tab).split(' ');
      entries.set(entry.slice(tab + 1), { mode, type });
    }
  }
  return { entries, unlisted };
}

/**
 * Which of `files` are files at `sha`, from the tree alone. A listing git refuses leaves those files absent, as before
 * T-37: it reads the same trees the diff that named them did.
 */
function blobsAt(root: string, sha: string, files: string[]): Set<string> {
  const blobs = new Set<string>();
  for (const [file, entry] of entriesAt(root, sha, files).entries) if (entry.type === 'blob') blobs.add(file);
  return blobs;
}

/** `rel` as the inventory records it from `head` alone, or null when the inventory records no such file. */
function classAlone(rel: string, head: Buffer | undefined, tmpRoot: string = os.tmpdir()): FileRecord | null {
  const probe = fs.mkdtempSync(path.join(tmpRoot, 'repo-tour-class-'));
  try {
    const file = path.join(probe, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, head ?? '');
    return inventory(probe).files.find((f) => f.path === rel) ?? null;
  } finally {
    fs.rmSync(probe, { recursive: true, force: true });
  }
}

/**
 * T-37: what to make of the files git would not hand over. Absent on this side (the PR added or deleted
 * it) is the usual reason, and the diff set already says so. A file that IS here is not absent: dropping
 * it read as the whole of its surface added or removed. It is classed by the inventory every other file
 * goes through, from its path and its start. One this side would have parsed is a failure to read, with
 * why; one it skips for its class anyway is kept as such, which is how it would have shown had git
 * handed it over.
 */
function lookAtRefused(
  root: string, sha: string, refused: Refused[], tmpRoot?: string,
): { unparsed: UnparsedFile[]; unfetched: FileRecord[] } {
  const unparsed: UnparsedFile[] = [];
  const unfetched: FileRecord[] = [];
  if (refused.length === 0) return { unparsed, unfetched };
  const blobs = blobsAt(root, sha, refused.map((r) => r.source));
  for (const r of refused) {
    if (!blobs.has(r.source)) continue;
    const record = classAlone(r.rel, r.head, tmpRoot);
    if (!record) continue; // under a folder the inventory never enters, on either side
    if (!isParseTarget(record)) {
      unfetched.push(record);
      continue;
    }
    const size = Number(tryGit(root, 'cat-file', '-s', `${sha}:${r.source}`) ?? NaN);
    unparsed.push({
      path: r.rel,
      reason: size > SHOW_BUFFER
        ? `it is ${(Math.ceil((size / MIB) * 10) / 10).toFixed(1)} MiB, more than the 64 MiB a PR side reads from git`
        : r.notInClone ? 'its content is not in this clone, and git could not fetch it' : `git could not show it${r.why}`,
    });
  }
  return { unparsed, unfetched };
}

/**
 * Read a set of paths at one commit and extract them.
 *
 * `git show <sha>:<path>` per file — no checkout, no worktree, no stash. The directory
 * that results holds the diff and nothing else, which is why this is affordable on a
 * repository of any size: the cost is the size of the change.
 *
 * `inventory()` runs over that directory rather than hand-building FileRecords, so
 * classification, hashing, line counting and binary detection stay in ONE implementation.
 * A second copy of those rules would drift from the digest's, and a PR tour that disagrees
 * with the repo tour about what a file even is would be worse than no PR tour.
 */
export async function sideAt(
  root: string,
  sha: string,
  paths: string[],
  /**
   * For a rename, the path to READ at this commit, keyed by the path to REPORT it under.
   *
   * Without this a rename reads as "the new path did not exist here", the base side comes
   * back empty, and every symbol in the file looks newly added — which scored a pure
   * rename of skins.ts -> themes.ts at 1.00 "meaning moved" with ZERO lines changed. A
   * rename is the one change git tells us is not a change at all.
   */
  readAs: Map<string, string> = new Map(),
  /** T-107: the folder the side's tree is made in, and the class probe's; the system's temp folder when not given */
  tmpRoot: string = os.tmpdir(),
): Promise<Side> {
  const dir = fs.mkdtempSync(path.join(tmpRoot, `repo-tour-${sha.slice(0, 8)}-`));
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    process.off('exit', dispose);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* a temp directory we cannot remove is not worth failing a tour over */
    }
  };
  // Listening for a signal cancels Node's own exit, so a Ctrl-C that only tidied up left
  // `repo-tour pr` running, and paying, with its tree gone. So tidy up, then finish what the
  // signal was for: end the process the way it would have ended with no listener. Unless
  // something else in the process is handling that signal (the server's graceful stop), in
  // which case that handler keeps the say.
  const onSignal = (signal: NodeJS.Signals): void => {
    dispose();
    if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
  };
  // A tour interrupted part-way through a model call used to leave its temp tree in
  // /tmp. try/finally covers a throw, not a Ctrl-C or a timeout kill, and a tool that
  // litters when you interrupt it is a tool you stop trusting with your disk.
  process.once('exit', dispose);
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    const refused: Refused[] = [];
    const links: Side['links'] = [];
    const unwritten: UnparsedFile[] = [];
    // The T-1 self-scan rule: a tool that writes into the tree it reads must exclude its
    // own output. Nothing should ever put the cache here, and if something does, this is
    // where it stops — one run would not show us the bug.
    const wanted = paths.filter((rel) => !(rel === CACHE_DIR || rel.startsWith(`${CACHE_DIR}/`)));
    // T-58: what each path IS at this commit, from the tree, before anything is read. `git show` prints a folder as a
    // listing, and written as a file it stopped the next path under it (a file that became a folder of the same name
    // failed the whole PR); it prints a symbolic link as the path it points to, which was then parsed as source. A
    // batch git will not list is read as before.
    const { entries, unlisted } = entriesAt(root, sha, wanted.map((rel) => readAs.get(rel) ?? rel));
    for (const rel of wanted) {
      const source = readAs.get(rel) ?? rel;
      if (!unlisted.has(source)) {
        const entry = entries.get(source);
        // Absent at this commit (the PR added or deleted it), or a folder here: the diff lists that folder's files on
        // their own, each read on the side that has it.
        if (!entry || (entry.type !== 'blob' && entry.type !== 'commit')) continue;
        if (entry.type === 'commit' || entry.mode === '120000') {
          links.push({ path: rel, reason: entry.type === 'commit' ? 'it is a submodule' : 'it is a symbolic link' });
          continue;
        }
      }
      let content: Buffer;
      try {
        content = execFileSync('git', ['-C', root, 'show', `${sha}:${source}`], {
          stdio: ['ignore', 'pipe', 'pipe'],
          maxBuffer: SHOW_BUFFER,
        });
      } catch (err) {
        // Absent on this side (added or deleted), usually: T-37 looks again once the loop is done.
        const failed = err as { code?: string; status?: number | null; stdout?: Buffer; stderr?: Buffer };
        refused.push({
          rel,
          source,
          // a copy, so the rest of what git handed over (up to the 64 MiB buffer) can be let go of
          head: failed.stdout?.length ? Buffer.from(failed.stdout.subarray(0, CLASS_BYTES)) : undefined,
          notInClone: NOT_IN_CLONE.test(failed.stderr?.toString('utf8') ?? ''),
          why: failed.code ? ` (${failed.code})` : failed.status != null ? ` (exit ${failed.status})` : '',
        });
        continue;
      }
      // A rename's base side is written under its new name, so a path can still meet a file where its folder should be
      // (`x/y.ts` renamed to `x`, beside a deleted `x/z.ts`). That one file is not read, and says why; the rest of the
      // PR is (T-58).
      const dest = path.join(dir, rel);
      try {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, content);
      } catch (err) {
        const code = (err as { code?: string }).code;
        unwritten.push({ path: rel, reason: `it could not be written beside the other changed files${code ? ` (${code})` : ''}` });
      }
    }

    const inv = inventory(dir);
    if (inv.files.some((f) => f.path === CACHE_DIR || f.path.startsWith(`${CACHE_DIR}/`))) {
      throw new Error('the digest cache reached a PR side directory — see T-1 lessons');
    }
    const notFetched = lookAtRefused(root, sha, refused, tmpRoot);
    const { extracts, unparsed } = await extract(dir, inv.files);
    return {
      dir, files: inv.files, extracts, unparsed: [...notFetched.unparsed, ...unwritten, ...unparsed], unfetched: notFetched.unfetched,
      links, dispose,
    };
  } catch (err) {
    dispose(); // never leave a temp tree behind on a throw
    throw err;
  }
}
