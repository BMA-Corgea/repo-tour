/**
 * T-72: each stop read aloud in the voice lab's Michael voice, through the motion kit's own narrate step.
 *
 * The real narrate needs the voice lab, minutes of CPU and 3 GB; these tests use a stand-in with the same call,
 * the same exit codes and the same files (test/fixtures/voice/fake-narrate). What they pin:
 *   - speakable(): the words Kokoro is given. The T-72 spike (evidence spike/b.log) showed raw code names fail the
 *     kit's word check every take ("builder.py" heard "BuilderPie", "src/repoview.ts" heard "SRC slash RepoView,
 *     TS"); the spoken forms passed (spike/a.log).
 *   - one narrate call for all the stops not in the cache (the kit's batch, models loaded once), each stop cached by
 *     a hash of what is said and the MP3 rate, so an unchanged tour voices nothing new;
 *   - a stop the word check rejects keeps no audio and is named; a machine without the lab gets no voice and one line;
 *   - repository text reaches narrate only as JSON in a file, never through a shell;
 *   - the inline budget: stops are inlined in tour order while they fit, the rest go beside the page.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  speakable, voiceScript, voiceKey, fitBudget, voiceStops, voiceLine, savedTourServes, base64Size, KBPS,
  INLINE_BUDGET, writeVoiceBeside, voiceFolderFor, type VoiceResult,
} from '../src/voice.js';
import { CacheWriteRefused } from '../src/safefile.js';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const FAKE = path.join(REPO_ROOT, 'test', 'fixtures', 'voice', 'fake-narrate');
const TSX = pathToFileURL(path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;

let scratch: string;
beforeAll(() => { scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-tour-t72-')); });
afterAll(() => { fs.rmSync(scratch, { recursive: true, force: true }); });
const fresh = (name: string): string => fs.mkdtempSync(path.join(scratch, `${name}-`));
interface Call { argv: string[]; kbps: number; scripts: string[] }
const logged = (log: string): Call[] => (fs.existsSync(log)
  ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Call) : []);
const calls = (log: string): number => logged(log).length;

describe('speakable: the words the voice is given', () => {
  it("the spike's failing beats become the forms that passed the word check", () => {
    expect(speakable('builder.py assembles picks, and picks_host.py runs the demo.'))
      .toBe('builder assembles picks, and picks host runs the demo.');
    expect(speakable('It imports src/repoview.ts and calls renderRepoView.'))
      .toBe('It imports repoview and calls render repo view.');
  });

  it('a file name says its stem, in words', () => {
    expect(speakable('builder.py')).toBe('builder');
    expect(speakable('__init__.py')).toBe('init');
    expect(speakable('dashboard-steps.jsx')).toBe('dashboard steps');
    expect(speakable('tour-motion.test.ts')).toBe('tour motion test');
    expect(speakable('See README.md first.')).toBe('See readme first.');
    expect(speakable('.gitignore')).toBe('gitignore');
  });

  it('a path says its last part', () => {
    expect(speakable('src/cli.ts')).toBe('cli');
    expect(speakable('handed to demo/server/seed.py,')).toBe('handed to seed,');
    expect(speakable('the src/build/ folder')).toBe('the build folder');
    expect(speakable('read/write access')).toBe('read write access');
  });

  it('an identifier splits at its case and underscores', () => {
    expect(speakable('TOUR_BOOTSTRAP')).toBe('tour bootstrap');
    expect(speakable('calls compress() first')).toBe('calls compress first');
    expect(speakable('an HTMLParser')).toBe('an HTML parser');
    expect(speakable('the TourRecord type')).toBe('the tour record type');
  });

  it('plain words, brand names, acronyms and numbers are left as they are', () => {
    const plain = 'This system compiles dashboard expressions into Postgres SQL and proves that compiler.';
    expect(speakable(plain)).toBe(plain);
    expect(speakable('Written in TypeScript on Node.js, hosted on GitHub.')).toBe('Written in TypeScript on Node.js, hosted on GitHub.');
    expect(speakable('42 code files, 18,269 lines, 636 public symbols.')).toBe('42 code files, 18,269 lines, 636 public symbols.');
  });

  it('abbreviations are said in full, and marks the voice cannot say are dropped', () => {
    expect(speakable('Small files, e.g. config, load first.')).toBe('Small files, for example config, load first.');
    expect(speakable('one owner (i.e. the CLI) writes it')).toBe('one owner that is the CLI writes it');
    expect(speakable('it calls `narrate` — then [stops].')).toBe('it calls narrate, then stops.');
    expect(speakable('in & out')).toBe('in and out');
    expect(speakable('see https://example.com/a/b.html for more')).toBe('see a link for more');
  });

  it('markup in repository text is spoken as words, never kept as markup', () => {
    const s = speakable('<img src=x onerror=alert(1)> "quoted" text');
    expect(s).not.toMatch(/[<>"=]/);
  });
});

describe('the script, its key and the budget', () => {
  it('one kit beat per caption beat, in Michael at speed 1', () => {
    const s = voiceScript(['builder.py starts it.', 'Then it stops.']);
    expect(s).toEqual({ voice: 'am_michael', speed: 1, beats: ['builder starts it.', 'Then it stops.'] });
  });

  it('a beat with nothing to say leaves the stop unvoiced', () => {
    expect(voiceScript(['Fine.', '`{}` []'])).toBeNull();
    expect(voiceScript([])).toBeNull();
  });

  it('the key changes with what is said and with the kit, and nothing else', () => {
    const a = voiceScript(['One.', 'Two.'])!;
    expect(voiceKey(a, 'kit1')).toBe(voiceKey(voiceScript(['One.', 'Two.'])!, 'kit1'));
    expect(voiceKey(a, 'kit1')).not.toBe(voiceKey(voiceScript(['One.', 'Two!'])!, 'kit1'));
    expect(voiceKey(a, 'kit1')).not.toBe(voiceKey(a, 'kit2'));
    // the MP3 rate is part of the key: a take made at 96 kbps is not served for 48
    expect(voiceKey(a, 'kit1')).toBe(voiceKey(a, 'kit1', KBPS));
    expect(voiceKey(a, 'kit1', 48)).not.toBe(voiceKey(a, 'kit1', 96));
    expect(voiceKey(a, 'kit1')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('stops are inlined in tour order while they fit; the rest go beside the page', () => {
    expect(base64Size(3)).toBe(4);
    expect(base64Size(4)).toBe(8);
    const sizes = [3, 3, 3, null, 3, 3];   // bytes of MP3, null for a stop with no voice
    // 4 base64 bytes each; a budget of 12 holds three
    expect(fitBudget(sizes, 12)).toEqual(['inline', 'inline', 'inline', null, 'beside', 'beside']);
    expect(fitBudget(sizes, 100)).toEqual(['inline', 'inline', 'inline', null, 'inline', 'inline']);
    // once one stop spills, every later stop does, so the inlined ones are a run from the start
    expect(fitBudget([3, 30, 3], 12)).toEqual(['inline', 'beside', 'beside']);
  });

  it('at 48 kbps a 30-stop tour fits the inline budget whole; a longer one still spills beside the page', () => {
    expect(KBPS).toBe(48);
    expect(INLINE_BUDGET).toBe(12 * 1024 * 1024);
    const mp3 = (seconds: number, kbps = KBPS): number => (seconds * kbps * 1000) / 8;   // CBR, as narrate writes it
    // a 30-stop tour runs 10 to 11 minutes of speech (the plan's count); 30 s a stop (15 minutes) leaves room.
    // At 96 kbps those 15 minutes are 14.4 MB inlined and would spill; at 48 they are 7.2 MB.
    const thirty = Array<number>(30).fill(mp3(30));
    expect(fitBudget(thirty).every((w) => w === 'inline')).toBe(true);
    expect(fitBudget(Array<number>(30).fill(mp3(30, 96))).includes('beside')).toBe(true);   // why the rate moved
    const ninety = Array<number>(90).fill(mp3(30));
    const placed = fitBudget(ninety);
    expect(placed[0]).toBe('inline');
    expect(placed[89]).toBe('beside');
  });

  it('a saved tour is reused only when it has the voice that was asked for', () => {
    expect(savedTourServes({ voice: undefined }, false)).toBe(true);
    expect(savedTourServes({ voice: undefined }, true)).toBe(false);
    expect(savedTourServes({ voice: { voiced: 0, stops: 5 } }, true)).toBe(false);
    expect(savedTourServes({ voice: { voiced: 4, stops: 5 } }, true)).toBe(true);
    expect(savedTourServes({ voice: { voiced: 4, stops: 5 } }, false)).toBe(true);
  });
});

describe('voiceStops: one batch call for the stops not in the cache, through the kit', () => {
  const stops = [['builder.py starts it.'], ['Then picks_host.py runs.', 'It ends.'], ['A last stop.']];

  it('voices every stop in one call at 48 kbps, then an unchanged tour voices nothing new', async () => {
    const cache = fresh('cache'), log = path.join(fresh('log'), 'calls');
    const env = { FAKE_NARRATE_LOG: log };
    const first = await voiceStops(stops, { cacheDir: cache, narrate: FAKE, env });
    expect(calls(log)).toBe(1);
    const [call] = logged(log);
    expect(call!.argv[0]).toBe('--batch');
    expect(call!.kbps).toBe(48);
    expect(call!.scripts).toHaveLength(3);
    expect(first.made).toBe(3);
    expect(first.fromCache).toBe(0);
    expect(first.stops.every((s) => s !== null)).toBe(true);
    const s1 = first.stops[1]!;
    expect(s1.starts).toHaveLength(2);
    expect(s1.starts[0]).toBeCloseTo(0.3, 3);
    expect(s1.duration).toBeGreaterThan(s1.starts[1]!);
    expect(fs.readFileSync(s1.mp3).length).toBe(fs.readFileSync(path.join(REPO_ROOT, 'test/fixtures/voice/tone.mp3')).length);
    expect(fs.existsSync(s1.wav)).toBe(true);
    // the batch's own folder is gone; only the stops' key folders stay
    expect(fs.readdirSync(cache).sort()).toEqual(first.stops.map((s) => s!.key).sort());

    const again = await voiceStops(stops, { cacheDir: cache, narrate: FAKE, env });
    expect(calls(log)).toBe(1);               // no new call
    expect(again.fromCache).toBe(3);
    expect(again.made).toBe(0);
    expect(again.stops.map((s) => s?.key)).toEqual(first.stops.map((s) => s?.key));

    // one edited stop is voiced again, alone in its batch; the others come from the cache
    const edited = [stops[0]!, ['Then picks_host.py runs.', 'It ends here.'], stops[2]!];
    const third = await voiceStops(edited, { cacheDir: cache, narrate: FAKE, env });
    expect(calls(log)).toBe(2);
    expect(logged(log)[1]!.scripts).toHaveLength(1);
    expect([third.fromCache, third.made]).toEqual([2, 1]);
  });

  it('a stop the word check rejects keeps no audio and is named; the stops before and after it keep their voice', async () => {
    const cache = fresh('cache'), log = path.join(fresh('log'), 'calls');
    const r = await voiceStops(
      [['UNSAYABLE first.'], ['Fine.'], ['This one is unsayable.'], ['Also fine.']],
      { cacheDir: cache, narrate: FAKE, env: { FAKE_NARRATE_LOG: log } },
    );
    expect(calls(log)).toBe(1);
    expect(r.stops.map((s) => s !== null)).toEqual([false, true, false, true]);
    expect(r.rejected).toEqual([1, 3]);
    expect(r.made).toBe(2);
    expect(r.cannot).toBeNull();
    // nothing of a rejected stop is left in the cache to be mistaken for a voice later
    expect(fs.readdirSync(cache).sort()).toEqual([r.stops[1]!.key, r.stops[3]!.key].sort());
    expect(voiceLine(r)).toMatch(/stops 1, 3 not voiced: the word check failed/);
  });

  it('two stops that say the same words are one script in the batch, and both get the voice', async () => {
    const log = path.join(fresh('log'), 'calls');
    const r = await voiceStops([['Same words.'], ['Other words.'], ['Same words.']],
      { cacheDir: fresh('cache'), narrate: FAKE, env: { FAKE_NARRATE_LOG: log } });
    expect(logged(log)[0]!.scripts).toHaveLength(2);
    expect(r.stops.every((s) => s !== null)).toBe(true);
    expect(r.stops[0]!.key).toBe(r.stops[2]!.key);
    expect(r.made).toBe(3);
  });

  it('a machine where narrate cannot run gets no voice and one line, after one call', async () => {
    const log = path.join(fresh('log'), 'calls');
    const r = await voiceStops(stops, { cacheDir: fresh('cache'), narrate: FAKE, env: { FAKE_NARRATE_CANNOT: '1', FAKE_NARRATE_LOG: log } });
    expect(calls(log)).toBe(1);
    expect(r.stops.every((s) => s === null)).toBe(true);
    expect(r.cannot).toMatch(/no voice lab/);
    const line = voiceLine(r);
    expect(line.split('\n')).toHaveLength(1);
    expect(line).toMatch(/^not made/);
  });

  it('a batch that dies part way keeps the stops it finished; the rest are not voiced, and the line says why', async () => {
    const cache = fresh('cache');
    const r = await voiceStops(stops, { cacheDir: cache, narrate: FAKE, env: { FAKE_NARRATE_DIE_AFTER: '1' } });
    expect(r.stops.map((s) => s !== null)).toEqual([true, false, false]);
    expect(r.made).toBe(1);
    expect(r.rejected).toEqual([]);
    expect(r.cannot).toMatch(/ffmpeg failed/);
    expect(fs.readdirSync(cache)).toEqual([r.stops[0]!.key]);
    expect(voiceLine(r)).toMatch(/1 voiced; narrate stopped \(narrate: ffmpeg failed.*\), the rest not voiced$/);
  });

  it('no narrate on this machine at all: no voice and one line', async () => {
    const r = await voiceStops(stops, { cacheDir: fresh('cache'), narrate: path.join(scratch, 'no-such-narrate') });
    expect(r.stops.every((s) => s === null)).toBe(true);
    expect(voiceLine(r)).toMatch(/^not made: the motion kit's narrate is not on this machine/);
  });

  it('repository text reaches narrate only as JSON in a file, never through a shell', async () => {
    const dir = fresh('inject');
    const canary = path.join(dir, 'pwned');
    const hostile = `It runs $(touch ${canary}) and \`touch ${canary}\`; "quoted" '; touch ${canary}; echo '`;
    const r = await voiceStops([[hostile]], { cacheDir: fresh('cache'), narrate: FAKE });
    expect(fs.existsSync(canary)).toBe(false);
    expect(r.stops[0]).not.toBeNull();
    const script = JSON.parse(fs.readFileSync(path.join(path.dirname(r.stops[0]!.mp3), 'script.json'), 'utf8'));
    expect(script.beats).toEqual([speakable(hostile)]);
  });

  it('a stop with nothing to say is not sent to narrate', async () => {
    const log = path.join(fresh('log'), 'calls');
    const r = await voiceStops([['`{}`'], ['Words.']], { cacheDir: fresh('cache'), narrate: FAKE, env: { FAKE_NARRATE_LOG: log } });
    expect(calls(log)).toBe(1);
    expect(logged(log)[0]!.scripts).toHaveLength(1);
    expect(r.stops[0]).toBeNull();
    expect(r.silent).toEqual([1]);
  });

  it('every stop from the cache: narrate is not called at all', async () => {
    const cache = fresh('cache'), log = path.join(fresh('log'), 'calls');
    await voiceStops(stops, { cacheDir: cache, narrate: FAKE });
    const r = await voiceStops(stops, { cacheDir: cache, narrate: FAKE, env: { FAKE_NARRATE_LOG: log } });
    expect(calls(log)).toBe(0);
    expect(r.fromCache).toBe(3);
  });
});

describe('the one voice line', () => {
  const base: VoiceResult = { stops: [], made: 0, fromCache: 0, rejected: [], silent: [], cannot: null, missing: false };
  it('counts what came from the cache, what was voiced and what was not', () => {
    const v = { key: 'k', dir: 'd', mp3: 'm', wav: 'w', duration: 1, starts: [0.3], mp3Bytes: 10 };
    const r: VoiceResult = { ...base, stops: [v, v, v, null], made: 1, fromCache: 2, rejected: [4] };
    expect(voiceLine(r)).toBe('4 stops: 2 from the cache, 1 voiced, stop 4 not voiced: the word check failed');
  });
  it('names stops past the budget and where their voice went', () => {
    const v = { key: 'k', dir: 'd', mp3: 'm', wav: 'w', duration: 1, starts: [0.3], mp3Bytes: 10 };
    const r: VoiceResult = { ...base, stops: [v, v, v], made: 3 };
    expect(voiceLine(r, { beside: [2, 3], folder: 'view.voice' }))
      .toBe('3 stops: 3 voiced; stops 2 to 3 in view.voice/, past the 12 MB inline budget');
  });
});

/** Run the CLI from src through tsx, from an empty folder, and capture every byte it prints. */
async function cli(args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; out: string }> {
  const child = spawn(process.execPath, ['--import', TSX, path.join(REPO_ROOT, 'src', 'cli.ts'), ...args], {
    cwd: fresh('cwd'), env: { ...process.env, TMPDIR: fresh('tmp'), ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (b: Buffer) => { out += b.toString(); });
  child.stderr.on('data', (b: Buffer) => { out += b.toString(); });
  const code = await new Promise<number | null>((resolve) => child.on('exit', (c) => resolve(c)));
  return { code, out };
}

function smallRepo(): string {
  const repo = fresh('repo');
  fs.writeFileSync(path.join(repo, 'app.ts'), 'import { helper } from "./helper.js";\nexport function main() { return helper(2); }\n');
  fs.writeFileSync(path.join(repo, 'helper.ts'), '/** doubles it */\nexport function helper(n: number) { return n * 2; }\n');
  return repo;
}

describe('repo-tour tour --voice', () => {
  it('without --voice: no narrate call, and one line that says no voice was made', async () => {
    const log = path.join(fresh('log'), 'calls');
    const view = path.join(fresh('out'), 'view.html');
    const r = await cli(['tour', smallRepo(), '--no-write', '--no-interpret', '--view', view],
      { REPO_TOUR_NARRATE: FAKE, REPO_TOUR_VOICE_CACHE: fresh('cache'), FAKE_NARRATE_LOG: log });
    expect(r.code, r.out).toBe(0);
    expect(calls(log)).toBe(0);
    const lines = r.out.split('\n').filter((l) => /^\s*voice\s/.test(l));
    expect(lines, r.out).toHaveLength(1);
    expect(lines[0]).toMatch(/none \(add --voice to read each stop aloud\)/);
  }, 60_000);

  it('with --voice: every stop voiced in one narrate call, and a rebuild voices nothing new', async () => {
    const log = path.join(fresh('log'), 'calls');
    const cache = fresh('cache');
    const repo = smallRepo();
    const env = { REPO_TOUR_NARRATE: FAKE, REPO_TOUR_VOICE_CACHE: cache, FAKE_NARRATE_LOG: log };
    const view = path.join(fresh('out'), 'view.html');
    const a = await cli(['tour', repo, '--voice', '--no-write', '--no-interpret', '--view', view], env);
    expect(a.code, a.out).toBe(0);
    expect(calls(log)).toBe(1);
    const made = logged(log)[0]!.scripts.length;
    expect(made).toBeGreaterThan(0);
    expect(a.out).toMatch(new RegExp(`voice\\s+${made} stops: ${made} voiced`));
    const b = await cli(['tour', repo, '--voice', '--no-write', '--no-interpret', '--view', view], env);
    expect(b.code, b.out).toBe(0);
    expect(calls(log)).toBe(1);
    expect(b.out).toMatch(new RegExp(`voice\\s+${made} stops: ${made} from the cache`));
  }, 90_000);

  it('with --voice on a machine without the voice lab: the tour still builds, and one line says so', async () => {
    const view = path.join(fresh('out'), 'view.html');
    const r = await cli(['tour', smallRepo(), '--voice', '--no-write', '--no-interpret', '--view', view],
      { REPO_TOUR_NARRATE: FAKE, REPO_TOUR_VOICE_CACHE: fresh('cache'), FAKE_NARRATE_CANNOT: '1' });
    expect(r.code, r.out).toBe(0);
    expect(fs.existsSync(view)).toBe(true);
    const lines = r.out.split('\n').filter((l) => /^\s*voice\s/.test(l));
    expect(lines, r.out).toHaveLength(1);
    expect(lines[0]).toMatch(/not made: narrate could not run \(narrate: no voice lab venv/);
  }, 60_000);
});

/** A page's embedded value: `window.<name> = <json>;</script>`. */
function embedded(html: string, name: string): any {
  const m = new RegExp(`window\\.${name} = (.*?);</script>`).exec(html);
  if (!m) throw new Error(`no window.${name} in the page`);
  return JSON.parse(m[1]!);
}

describe('repo-tour tour --voice: the page', () => {
  it('each stop is said as the page\'s caption beats, and the page plays it inline, timed by the voice', async () => {
    const cache = fresh('cache');
    const view = path.join(fresh('out'), 'view.html');
    const r = await cli(['tour', smallRepo(), '--voice', '--no-write', '--no-interpret', '--view', view],
      { REPO_TOUR_NARRATE: FAKE, REPO_TOUR_VOICE_CACHE: cache });
    expect(r.code, r.out).toBe(0);
    const html = fs.readFileSync(view, 'utf8');
    const play = embedded(html, '__PLAY__') as { duration: number; beats: { t: number; text: string }[] }[];
    const voice = embedded(html, '__VOICE__') as ({ src: string; key: string } | null)[];
    expect(voice.length).toBe(play.length);
    expect(voice.filter(Boolean).length, 'no stop has a voice in the page').toBe(play.length);
    voice.forEach((v, i) => {
      expect(v!.src.startsWith('data:audio/mpeg;base64,'), `stop ${i + 1} is not inline`).toBe(true);
      const t = JSON.parse(fs.readFileSync(path.join(cache, v!.key, 'timings.json'), 'utf8'));
      // what the voice said is the page's caption beats, one kit beat per caption beat
      expect(t.beats.map((b: { text: string }) => b.text)).toEqual(voiceScript(play[i]!.beats.map((b) => b.text))!.beats);
      // and the page's clock for the stop is the voice's
      expect(play[i]!.duration).toBe(t.duration);
      expect(play[i]!.beats.map((b) => b.t)).toEqual(t.beats.map((b: { start: number }, j: number) => (j === 0 ? 0 : b.start)));
    });
    expect(html).not.toContain('"heard"');
  }, 60_000);

  it('past the inline budget, each stop\'s MP3 goes in a folder named for the page, beside it, and the line says so', async () => {
    const cache = fresh('cache');
    const out = fresh('out');
    const view = path.join(out, "it's my tour (1).html");
    const r = await cli(['tour', smallRepo(), '--voice', '--no-write', '--no-interpret', '--view', view],
      { REPO_TOUR_NARRATE: FAKE, REPO_TOUR_VOICE_CACHE: cache, REPO_TOUR_VOICE_INLINE_BYTES: '1' });
    expect(r.code, r.out).toBe(0);
    const voice = embedded(fs.readFileSync(view, 'utf8'), '__VOICE__') as ({ src: string; key: string } | null)[];
    expect(voice.length).toBeGreaterThan(0);
    voice.forEach((v, i) => {
      const name = `stop-${String(i + 1).padStart(3, '0')}.mp3`;
      expect(v!.src).toBe(`it%27s%20my%20tour%20%281%29.voice/${name}`);
      const beside = path.join(out, "it's my tour (1).voice", name);
      expect(fs.readFileSync(beside).equals(fs.readFileSync(path.join(cache, v!.key, 'narration.mp3')))).toBe(true);
    });
    expect(r.out).toMatch(new RegExp(`voice\\s+${voice.length} stops: ${voice.length} voiced; stops? 1.* in it's my tour \\(1\\)\\.voice/, past the 12 MB inline budget`));
  }, 60_000);

  it('a voice cache that cannot be written: the tour still builds, and one line says why', async () => {
    const blocker = path.join(fresh('cache'), 'a-file');
    fs.writeFileSync(blocker, 'not a folder');
    const view = path.join(fresh('out'), 'view.html');
    const r = await cli(['tour', smallRepo(), '--voice', '--no-write', '--no-interpret', '--view', view],
      { REPO_TOUR_NARRATE: FAKE, REPO_TOUR_VOICE_CACHE: path.join(blocker, 'voice') });
    expect(r.code, r.out).toBe(0);
    expect(fs.existsSync(view)).toBe(true);
    const lines = r.out.split('\n').filter((l) => /^\s*voice\s/.test(l));
    expect(lines, r.out).toHaveLength(1);
    expect(lines[0]).toMatch(/not made: the voice cache .*a-file\/voice cannot be written \(ENOTDIR\)/);
  }, 60_000);
});

describe('the voice folder beside a page', () => {
  it('is named for the page', () => {
    expect(voiceFolderFor('/x/view.html')).toBe('view.voice');
    expect(voiceFolderFor('index.html')).toBe('index.voice');
    expect(voiceFolderFor('/x/my tour.HTM')).toBe('my tour.voice');
  });

  it('inside a toured repository\'s cache, a committed link at the folder is never written through', () => {
    const repo = fresh('repo');
    const away = fresh('away');
    const cacheRoot = path.join(repo, '.repo-tour');
    fs.mkdirSync(cacheRoot);
    fs.symlinkSync(away, path.join(cacheRoot, 'view.voice'));
    const mp3 = path.join(REPO_ROOT, 'test', 'fixtures', 'voice', 'tone.mp3');
    let refused = false;
    try {
      writeVoiceBeside(cacheRoot, 'view.voice', [{ stop: 1, name: 'stop-001.mp3', mp3 }], cacheRoot);
    } catch (err) {
      expect(err).toBeInstanceOf(CacheWriteRefused);
      refused = true;
    }
    expect(fs.readdirSync(away), 'the voice was written through the link').toEqual([]);
    if (!refused) {
      expect(fs.lstatSync(path.join(cacheRoot, 'view.voice')).isDirectory()).toBe(true);
      expect(fs.existsSync(path.join(cacheRoot, 'view.voice', 'stop-001.mp3'))).toBe(true);
    }
  });
});
