/**
 * T-90: a stop that went silent on a code name speaks, through the kit's names list (app-template fd33c1f).
 *
 * The kit's word check wants the very words written back from Whisper, so a name the ear writes as a sound-alike
 * ("picks" as "pix", "git" as "get") failed every take, and the stop played as captions only. A JSON script may now
 * carry "names": {name: [spellings]}: a listed name may be heard as one of its spellings there, and nowhere else.
 * repo-tour learns each spelling from what the ear wrote in the name's place on a failed take, keeps it only when it
 * sounds like the name, and gives each stop the list for the names it says. A plain word that fails is still a plain
 * word: it gets no list, and goes to the reword step as before.
 *
 * The stand-in narrate (test/fixtures/voice/fake-narrate) checks a list as the kit does; FAKE_NARRATE_EAR makes its
 * ear write a sound-alike.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  voiceStops, knownNames, soundKey, spellingFits, namesList, voiceRecord, savedTourServes, type Reworder, type VoiceResult,
  REWORD_ROUNDS, type Reword, type RewordAsk, speakable, voiceKey, VOICE, SPEED,
} from '../src/voice.js';
import { digest } from '../src/digest.js';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const FAKE = path.join(REPO_ROOT, 'test', 'fixtures', 'voice', 'fake-narrate');
const TSX = pathToFileURL(path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;

let scratch: string;
beforeAll(() => { scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-tour-t90-')); });
afterAll(() => { fs.rmSync(scratch, { recursive: true, force: true }); });
const fresh = (name: string): string => fs.mkdtempSync(path.join(scratch, `${name}-`));

interface Script { voice: string; speed: number; beats: string[]; names?: Record<string, string[]> }
interface Call { argv: string[]; scripts: string[]; docs: (Script | null)[] }
const logged = (log: string): Call[] => (fs.existsSync(log)
  ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Call) : []);
/** Every script that reached narrate, in order. */
const scriptsSent = (log: string): Script[] => logged(log).flatMap((c) => c.docs.filter((d): d is Script => d !== null));

/** Voice one stop through the stand-in, whose ear writes `ear`'s words for the words said. */
async function voiceOne(beats: string[], ear: Record<string, string>, known: Set<string>, cache: string = fresh('cache')) {
  const log = path.join(fresh('log'), 'calls');
  const r = await voiceStops([beats], {
    cacheDir: cache, narrate: FAKE, names: known,
    env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EAR: JSON.stringify(ear) },
  });
  return { r, cache, log, sent: scriptsSent(log) };
}

/** Where the voice cache keeps a name's spellings (src/voice.ts spellingsFile). */
const spellingsPath = (cache: string, squashed: string): string => path.join(cache, 'names',
  `${createHash('sha256').update(JSON.stringify(['repo-tour-names-1', squashed])).digest('hex')}.json`);

/** Every spellings file the voice cache holds, as written. */
const spellingFiles = (cache: string): { name: string; spellings: unknown[] }[] => {
  const dir = path.join(cache, 'names');
  return fs.existsSync(dir)
    ? fs.readdirSync(dir).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { name: string; spellings: unknown[] })
    : [];
};

describe('a stop whose code name the ear writes as a sound-alike', () => {
  it('"picks" heard "pix": the stop is voiced, and the script that reached narrate lists picks as "pix"', async () => {
    const known = knownNames({ toured: ['picks/records.py'], all: ['picks/records.py'], symbols: [] });
    const { r, cache, sent } = await voiceOne(['The picks folder holds the records.'], { picks: 'pix' }, known);
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(sent.at(-1)!.names).toEqual({ picks: ['pix'] });
    // the kit's own record of the spelling it passed on, in the stop's timings.json
    const t = JSON.parse(fs.readFileSync(path.join(cache, r.stops[0]!.key, 'timings.json'), 'utf8'));
    expect(t.names).toEqual({ picks: ['pix'] });
    expect(t.beats[0].spellings).toEqual({ take: [{ name: 'picks', as: 'pix' }] });
  });

  it('"git" heard "get": git is a name in every tour, so the stop is voiced with git listed as "get"', async () => {
    const known = knownNames({ toured: ['src/types.ts'], all: ['src/types.ts'], symbols: [] });
    const { r, sent } = await voiceOne(['It keeps the git head of the repository.'], { git: 'get' }, known);
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(sent.at(-1)!.names).toEqual({ git: ['get'] });
  });

  it('a name said as several words is listed whole: picks/pyrunner, heard "picks pirunner"', async () => {
    const known = knownNames({ toured: ['picks/pyrunner.py'], all: ['picks/pyrunner.py'], symbols: [] });
    const { r, sent } = await voiceOne(['Then picks/pyrunner runs the plan.'], { pyrunner: 'pirunner' }, known);
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(sent.at(-1)!.names).toEqual({ 'picks pyrunner': ['picks pirunner'] });
  });

  it('a name run together by the ear: autoSQL, said "auto SQL", heard "audoscal"', async () => {
    const known = knownNames({ toured: ['autosql/core.py'], all: ['autosql/core.py'], symbols: ['autoSQL'] });
    const { r, sent } = await voiceOne(['autoSQL compiles the query.'], { 'auto SQL': 'audoscal' }, known);
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(sent.at(-1)!.names).toEqual({ 'auto SQL': ['audoscal'] });
  });
});

describe('what never goes in a list', () => {
  it('a plain word heard as another word ("rows" as "rose"): no list, and the stop is still captions only', async () => {
    const known = knownNames({ toured: ['picks/records.py'], all: ['picks/records.py'], symbols: [] });
    const { r, sent } = await voiceOne(['The rows are read in order.'], { rows: 'rose' }, known);
    expect(r.stops[0]).toBeNull();
    expect(r.rejected).toEqual([1]);
    expect(sent.every((s) => s.names === undefined), JSON.stringify(sent)).toBe(true);
  });

  it('a name heard as a word that does not sound like it ("env" as "end"): no list, and no spelling kept', async () => {
    const known = knownNames({ toured: ['env/load.py'], all: ['env/load.py'], symbols: [] });
    const { cache, sent } = await voiceOne(['The env folder loads the settings.'], { env: 'end' }, known);
    // the guard as it held on main; whether the stop speaks is T-104's (below), not this test's
    expect(sent.every((s) => s.names === undefined), JSON.stringify(sent)).toBe(true);
    expect(fs.existsSync(path.join(cache, 'names')) ? fs.readdirSync(path.join(cache, 'names')) : []).toEqual([]);
  });
});

describe('each spelling sounds like its name (the sound-alike key)', () => {
  it('the pairs the ear wrote in T-72 and T-80 pass; a word that only shares a letter or two does not', () => {
    const taken: [string, string][] = [
      ['picks', 'pix'], ['picks', 'pics'], ['git', 'get'], ['auto SQL', 'audoscal'], ['picks pyrunner', 'pix pirunner'],
      ['sys', 'sis'], ['SQL', 'sequel'], ['pyrunner', 'pie runner'], ['codetour', 'code to our'], ['cli', 'kly'],
    ];
    for (const [name, sp] of taken) expect(spellingFits(name, sp), `${name} / ${sp}: ${soundKey(name)} ${soundKey(sp)}`).toBe(true);
    const refused: [string, string][] = [
      ['env', 'end'], ['git', 'gate'], ['null', 'know'], ['repo ref', 'repo wrath'], ['picks', 'picks'], ['picks', 'Picks'],
      ['picks', ''], ['picks', 'p1x'], ['picks', '$picks'], ['picks', '50%'], ['git', 'g'], ['a', 'e'],
    ];
    for (const [name, sp] of refused) expect(spellingFits(name, sp), `${name} / ${sp}`).toBe(false);
  });

  it('a spelling that is itself another name the tour knows is not taken', () => {
    const known = knownNames({ toured: ['pics/a.py', 'picks/b.py'], all: [], symbols: [] });
    expect(spellingFits('picks', 'pics', known)).toBe(false);
    expect(spellingFits('picks', 'pix', known)).toBe(true);
  });

  it('the known limit: vowels after the first are not compared, so "packs" passes for "picks"', () => {
    // review.md names this; the report lists every spelling used with its name, for the spot check
    expect(soundKey('packs')).toBe(soundKey('picks'));
  });
});

describe('a list never stops a stop: none reaches narrate that the kit would refuse', () => {
  /** What the stand-in (as the kit's compile_names) says of a list: its exit code. */
  const narrateSays = (names: unknown): number | null => {
    const dir = fresh('bad');
    fs.writeFileSync(path.join(dir, 'script.json'), JSON.stringify({ voice: 'am_michael', speed: 1, beats: ['The picks folder.'], names }));
    return spawnSync(FAKE, [path.join(dir, 'script.json'), path.join(dir, 'out')], { stdio: 'ignore' }).status;
  };

  const cases: [string, [unknown, unknown][]][] = [
    ['two names that squash to one', [['auto SQL', ['audoscal']], ['autoSQL', ['otto sequel']]]],
    ['a name with no words', [['--', ['pix']], ['picks', ['pix']]]],
    ['a spelling with no words', [['picks', ['...', 'pix']]]],
    ['an empty list of spellings', [['picks', []], ['git', ['get']]]],
    ['spellings not a list', [['picks', 'pix'], ['git', ['get']]]],
    ['a spelling not a string', [['picks', [7, 'pix']]]],
  ];
  for (const [what, entries] of cases) {
    it(`${what}: the kit would exit 2 on it as written; namesList() makes a list it takes`, () => {
      expect(narrateSays(Object.fromEntries(entries)), 'the stand-in took a bad list').toBe(2);
      const list = namesList(entries);
      if (list !== undefined) expect(narrateSays(list), JSON.stringify(list)).toBe(0);
    });
  }

  it('the merges and drops, exactly', () => {
    expect(namesList([['auto SQL', ['audoscal']], ['autoSQL', ['otto sequel', 'audo-scal']]]))
      .toEqual({ 'auto SQL': ['audoscal', 'otto sequel'] });
    expect(namesList([['picks', ['picks', 'Picks', 'pix', 'PIX', 'p1x', '$x', '']]])).toEqual({ picks: ['pix'] });
    expect(namesList([['picks', []], ['', ['x']], ['r2d2', ['are']]])).toBeUndefined();
    expect(namesList([])).toBeUndefined();
  });

  it('two forms of one name in a stop ("autoSQL" and "AutoSQL"): one entry, and the stop is voiced', async () => {
    const known = knownNames({ toured: ['autosql/core.py'], all: [], symbols: ['autoSQL', 'AutoSQL'] });
    const cache = fresh('cache');
    const first = await voiceOne(['autoSQL compiles the query.'], { 'auto SQL': 'audoscal' }, known, cache);
    expect(first.r.stops[0]).not.toBeNull();
    const { r, sent } = await voiceOne(['AutoSQL, or autoSQL, reads the query.'], { 'auto SQL': 'audoscal' }, known, cache);
    expect(r.cannot, 'narrate refused the list').toBeNull();
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(Object.keys(sent.at(-1)!.names ?? {})).toHaveLength(1);
  });

  it('a kept spellings file changed by hand: only the spellings that fit reach narrate', async () => {
    const known = knownNames({ toured: ['picks/records.py'], all: [], symbols: [] });
    const cache = fresh('cache');
    fs.mkdirSync(path.join(cache, 'names'));
    fs.writeFileSync(spellingsPath(cache, 'picks'),
      JSON.stringify({ name: 'picks', spellings: ['', '...', 'picks', 'Picks', 'p1x', 7, 'end', 'packs', 'pix'] }));
    fs.writeFileSync(spellingsPath(cache, 'git'), JSON.stringify({ name: 'git', spellings: [] }));
    fs.writeFileSync(spellingsPath(cache, 'records'), JSON.stringify({ name: 'other', spellings: ['records'] }));
    const { r, sent } = await voiceOne(['The picks folder keeps git records.'], { picks: 'pix' }, known, cache);
    expect(r.cannot, 'narrate refused the list').toBeNull();
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    // "packs" fits the key (the known limit), so it stays; the rest are dropped
    expect(sent[0]!.names).toEqual({ picks: ['packs', 'pix'] });
  });
});

describe('no stale voice', () => {
  const known = knownNames({ toured: ['picks/records.py'], all: [], symbols: [] });
  const beats = ['The picks folder holds the records.'];

  it('a re-run builds the same list, so its voice comes from the cache: no narrate call', async () => {
    const cache = fresh('cache');
    await voiceOne(beats, { picks: 'pix' }, known, cache);
    const again = await voiceOne(beats, { picks: 'pix' }, known, cache);
    expect(again.r.fromCache).toBe(1);
    expect(logged(again.log)).toHaveLength(0);
  });

  it("a stop whose list changed is voiced again, not served a voice made with the old list", async () => {
    const cache = fresh('cache');
    const a = await voiceOne(beats, { picks: 'pix' }, known, cache);
    // the ear wrote it a second way since: the list grows
    const file = spellingsPath(cache, 'picks');
    fs.writeFileSync(file, JSON.stringify({ name: 'picks', spellings: ['pix', 'pics'] }));
    const b = await voiceOne(beats, { picks: 'pix' }, known, cache);
    expect(b.r.fromCache).toBe(0);
    expect(b.sent).toHaveLength(1);
    expect(b.sent[0]!.names).toEqual({ picks: ['pics', 'pix'] });
    expect(b.r.stops[0]!.key).not.toBe(a.r.stops[0]!.key);
  });

  it('a voice folder whose timings.json names another list (or none) does not serve the script', async () => {
    const cache = fresh('cache');
    const a = await voiceOne(beats, { picks: 'pix' }, known, cache);
    const t = path.join(cache, a.r.stops[0]!.key, 'timings.json');
    const doc = JSON.parse(fs.readFileSync(t, 'utf8')) as { names?: unknown };
    delete doc.names;
    fs.writeFileSync(t, JSON.stringify(doc));
    const b = await voiceOne(beats, { picks: 'pix' }, known, cache);
    expect(b.r.fromCache).toBe(0);
    expect(b.sent).toHaveLength(1);
    expect(b.r.stops[0]).not.toBeNull();
  });

  it('a stop with no list keeps the key it had before lists, so a voice cached then still serves', async () => {
    const cache = fresh('cache');
    const plain = await voiceOne(['The records are read in order.'], {}, known, cache);
    expect(plain.sent[0]!.names).toBeUndefined();
    const t = JSON.parse(fs.readFileSync(path.join(cache, plain.r.stops[0]!.key, 'timings.json'), 'utf8')) as object;
    expect('names' in t).toBe(false);
  });

  it('the saved record carries the mark; a record with silent stops and no mark is rebuilt once', () => {
    const r = { stops: [{}, null, {}] } as unknown as VoiceResult;
    expect(voiceRecord(r)).toEqual({ voiced: 2, stops: 3, names: true });
    expect(savedTourServes({ voice: voiceRecord(r) }, true)).toBe(true);
    expect(savedTourServes({ voice: { voiced: 2, stops: 3 } }, true)).toBe(false);
  });
});

describe('the spellings kept', () => {
  it('never hold a spelling that fails the sound-alike key, whatever the ear wrote', async () => {
    const known = knownNames({ toured: ['picks/a.py', 'env/b.py', 'nulls/c.py'], all: [], symbols: ['autoSQL'] });
    const cache = fresh('cache');
    // two that fit, three that do not ("end" for env, "know" for nulls, "gate" for git)
    await voiceOne(['The picks folder and the env folder.'], { picks: 'pix', env: 'end' }, known, cache);
    await voiceOne(['nulls and git and autoSQL.'], { nulls: 'knows', git: 'gate', 'auto SQL': 'audoscal' }, known, cache);
    // and a file changed by hand, then learned into again
    fs.writeFileSync(spellingsPath(cache, 'picks'), JSON.stringify({ name: 'picks', spellings: ['end', 'pix', 'p1cks'] }));
    await voiceOne(['Then picks again.'], { picks: 'pics' }, known, cache);
    const files = spellingFiles(cache);
    expect(files.map((f) => f.name).sort()).toEqual(['auto SQL', 'picks']);
    for (const f of files) {
      for (const sp of f.spellings) {
        expect(typeof sp).toBe('string');
        expect(soundKey(sp as string), `${f.name} / ${String(sp)}`).toBe(soundKey(f.name));
      }
    }
    // the hand-written "end" and "p1cks" are gone once the file is written again
    expect(files.find((f) => f.name === 'picks')!.spellings).toEqual(['pix', 'pics']);
  });
});

describe('a rebuild asks the model for no text it already has', () => {
  it('the second run asks only to reword the beat that fails again: not the name, not the beat reworded before', async () => {
    const known = knownNames({ toured: ['picks/records.py'], all: [], symbols: [] });
    const cache = fresh('cache');
    const asked: string[] = [];
    const reword: Reworder = async (asks) => {
      asked.push(...asks.map((a) => a.caption));
      return asks.map((a) => [{ caption: a.caption.replace(/unsayable/g, 'sayable'), said: a.caption.replace(/unsayable/g, 'sayable') }]);
    };
    const stops = [['The picks folder holds the records.'], ['It doubles the unsayable number.'], ['The rows are read in order.']];
    const run = async (): Promise<{ r: VoiceResult; calls: number }> => {
      const log = path.join(fresh('log'), 'calls');
      const r = await voiceStops(stops, {
        cacheDir: cache, narrate: FAKE, names: known, reword,
        env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EAR: JSON.stringify({ picks: 'pix', rows: 'rose' }) },
      });
      return { r, calls: logged(log).length };
    };
    const first = await run();
    expect(first.r.stops.map(Boolean)).toEqual([true, true, false]);
    const firstAsks = asked.splice(0);
    expect(firstAsks).toContain('It doubles the unsayable number.');
    expect(firstAsks).not.toContain('The picks folder holds the records.');
    const second = await run();
    expect(second.r.stops.map(Boolean)).toEqual([true, true, false]);
    expect(second.r.fromCache).toBe(2);
    // only the plain word that fails again ("rows" heard "rose") is asked about, once a round
    expect(new Set(asked)).toEqual(new Set(['The rows are read in order.']));
  });
});

describe('repo-tour tour --voice: where the spellings go', () => {
  async function cli(args: string[], env: Record<string, string>): Promise<{ code: number | null; out: string }> {
    const child = spawn(process.execPath, ['--import', TSX, path.join(REPO_ROOT, 'src', 'cli.ts'), ...args], {
      cwd: fresh('cwd'), env: { ...process.env, TMPDIR: fresh('tmp'), ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (b: Buffer) => { out += b.toString(); });
    child.stderr.on('data', (b: Buffer) => { out += b.toString(); });
    const code = await new Promise<number | null>((resolve) => child.on('exit', (c) => resolve(c)));
    return { code, out };
  }
  /** Every file under a folder with its bytes, to compare before and after. */
  const snapshot = (dir: string): Record<string, string> => {
    const out: Record<string, string> = {};
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p); else out[path.relative(dir, p)] = fs.readFileSync(p, 'base64');
      }
    };
    walk(dir);
    return out;
  };

  it('beside the voice cache, never into the toured repository', async () => {
    const repo = fresh('repo');
    fs.writeFileSync(path.join(repo, 'helper.ts'), '/** doubles it */\nexport function helper(n: number) { return n * 2; }\n');
    fs.writeFileSync(path.join(repo, 'app.ts'), 'import { helper } from "./helper.js";\nexport function main() { return helper(2); }\n');
    const before = snapshot(repo);
    const cache = fresh('cache');
    const log = path.join(fresh('log'), 'calls');
    const view = path.join(fresh('out'), 'view.html');
    const r = await cli(['tour', repo, '--voice', '--no-write', '--no-interpret', '--view', view], {
      REPO_TOUR_NARRATE: FAKE, REPO_TOUR_VOICE_CACHE: cache, FAKE_NARRATE_LOG: log,
      FAKE_NARRATE_EAR: JSON.stringify({ helper: 'halper' }),
    });
    expect(r.code, r.out).toBe(0);
    expect(r.out, 'a stop is captions only').not.toMatch(/not voiced/);
    expect(scriptsSent(log).some((sc) => JSON.stringify(sc.names ?? {}).includes('halper'))).toBe(true);
    expect(spellingFiles(cache).map((f) => f.name)).toEqual(['helper']);
    expect(snapshot(repo)).toEqual(before);
  }, 90_000);
});

describe('found in review (evidence/T-90/review.md)', () => {
  it('F1: a longer name listed with a full set of spellings still lets its inner name be heard as before', async () => {
    // "picks pyrunner" is the longest name at its place, so the kit reads it whole there: "pix pyrunner" has to be
    // one of its spellings, or a stop that spoke goes silent once the longer name has its own list
    const known = knownNames({ toured: ['picks/pyrunner.py'], all: ['picks/pyrunner.py'], symbols: [] });
    const cache = fresh('cache');
    fs.mkdirSync(path.join(cache, 'names'));
    const own = ['picks pirunner', 'pics pyrunner', 'pics pirunner', 'picks pie runner', 'pics pie runner', 'pikes pyrunner'];
    fs.writeFileSync(spellingsPath(cache, 'pickspyrunner'), JSON.stringify({ name: 'picks pyrunner', spellings: own }));
    fs.writeFileSync(spellingsPath(cache, 'picks'),
      JSON.stringify({ name: 'picks', spellings: ['pix', 'pics', 'pyx', 'pikes', 'pecks', 'pucks'] }));
    const { r, sent } = await voiceOne(['The picks folder holds picks/pyrunner.'], { picks: 'pix' }, known, cache);
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.names!['picks pyrunner']).toContain('pix pyrunner');
    // made for the script, not kept: the file holds what it held
    expect(JSON.parse(fs.readFileSync(spellingsPath(cache, 'pickspyrunner'), 'utf8')).spellings).toEqual(own);
  });

  it('F2: a rewording kept before git was a name, which drops "git", is still used: no model, the stop speaks', async () => {
    const cache = fresh('cache');
    const caption = 'The git head of the tour is unsayable here.';
    const reword: Reworder = async (asks) => asks.map(() => [{ caption: 'The head of the tour is sayable here.', said: 'The head of the tour is sayable here.' }]);
    // as a run before T-90 kept it: checked with names that did not hold git
    const before = await voiceStops([[caption]], { cacheDir: cache, narrate: FAKE, names: new Set(['picks']), reword });
    expect(before.stops[0]).not.toBeNull();
    const known = knownNames({ toured: ['picks/a.py'], all: [], symbols: [] });
    expect(known.has('git')).toBe(true);
    let asked = 0;
    const after = await voiceStops([[caption]], {
      cacheDir: cache, narrate: FAKE, names: known, reword: async (asks) => { asked += asks.length; return reword(asks); },
    });
    expect(after.stops[0], 'the stop is captions only').not.toBeNull();
    expect(after.fromCache).toBe(1);
    expect(asked).toBe(0);
  });

  it('F4: a spelling with a word the key does not need ("get a" for git) is not taken', () => {
    for (const [name, sp] of [['git', 'get a'], ['git', 'get to'], ['picks', 'picks so'], ['auto SQL', 'auto a sequel']]) {
      expect(spellingFits(name!, sp!), `${name} / ${sp}`).toBe(false);
    }
    // each word carries part of the name's key: still taken
    for (const [name, sp] of [['picks pyrunner', 'pix pirunner'], ['codetour', 'code to our'], ['pyrunner', 'pie runner']]) {
      expect(spellingFits(name!, sp!), `${name} / ${sp}`).toBe(true);
    }
    // the known limit: a split that keeps every code ("pick us") still passes; review.md names it
    expect(spellingFits('picks', 'pick us')).toBe(true);
  });

  it('F7: one beat said in two stops, failing only on its name in one: that stop is voiced again with its list', async () => {
    // "crowded" is heard "crowd it" only in a stop of more than one beat, so the same words fail on a plain word
    // in the second stop; that must not stop the first from being voiced with "pix" listed
    const known = knownNames({ toured: ['picks/a.py'], all: ['picks/a.py'], symbols: [] });
    const log = path.join(fresh('log'), 'calls');
    const r = await voiceStops([['The picks are crowded.'], ['Next.', 'The picks are crowded.']], {
      cacheDir: fresh('cache'), narrate: FAKE, names: known,
      env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EAR: JSON.stringify({ picks: 'pix' }) },
    });
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(r.stops[1]).toBeNull();
  });

  it('F9: learning keeps the spellings another tour kept, though this tour leaves one out as its own name', async () => {
    const cache = fresh('cache');
    fs.mkdirSync(path.join(cache, 'names'));
    fs.writeFileSync(spellingsPath(cache, 'picks'), JSON.stringify({ name: 'picks', spellings: ['pix', 'pics'] }));
    // this tour has a "pics" folder, so "pics" is not a spelling of picks here
    const known = knownNames({ toured: ['picks/a.py'], all: ['picks/a.py', 'pics/b.png'], symbols: [] });
    const { r, sent } = await voiceOne(['The picks folder holds the records.'], { picks: 'pyx' }, known, cache);
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(sent.at(-1)!.names).toEqual({ picks: ['pix', 'pyx'] });
    expect(JSON.parse(fs.readFileSync(spellingsPath(cache, 'picks'), 'utf8')).spellings).toEqual(['pix', 'pics', 'pyx']);
  });

  it('voicing: a beat that failed only on a listed name is not reworded when another beat of its stop is', async () => {
    // the self tour on 8144de7: "git" heard "get" was learned, but the stop also failed on a plain word, and the
    // model was asked for both beats, so the voice said "G, I, T" and the list was never used
    const known = knownNames({ toured: ['picks/records.py'], all: [], symbols: [] });
    const asked: string[] = [];
    const reword: Reworder = async (asks) => {
      asked.push(...asks.map((a) => a.caption));
      return asks.map((a) => [{ caption: a.caption.replace('rows', 'lines'), said: a.caption.replace('rows', 'lines') }]);
    };
    const log = path.join(fresh('log'), 'calls');
    const r = await voiceStops([['The picks folder holds the records.', 'The rows are read in order.']], {
      cacheDir: fresh('cache'), narrate: FAKE, names: known, reword,
      env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EAR: JSON.stringify({ picks: 'pix', rows: 'rose' }) },
    });
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(asked).toEqual(['The rows are read in order.']);
    const last = scriptsSent(log).at(-1)!;
    expect(last.beats).toEqual(['The picks folder holds the records.', 'The lines are read in order.']);
    expect(last.names).toEqual({ picks: ['pix'] });
  });

  it('voicing: when the retry with its list hears the name another way, the stop still speaks (review 2, R1)', async () => {
    // "git" heard "get", then "geet" on the retry: the stop is tried again with both, not left silent
    const known = knownNames({ toured: ['picks/records.py'], all: [], symbols: [] });
    const log = path.join(fresh('log'), 'calls');
    let asked = 0;
    const r = await voiceStops([['It keeps the git head of the repository.']], {
      cacheDir: fresh('cache'), narrate: FAKE, names: known,
      reword: async (asks) => { asked += asks.length; return asks.map(() => []); },
      env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EARS: JSON.stringify([{ git: 'get' }, { git: 'geet' }]) },
    });
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(asked).toBe(0);
    expect(scriptsSent(log).at(-1)!.names).toEqual({ git: ['geet', 'get'] });
  });

  // review 2, R8 and R9: the git beat's list can never pass (the ear writes git a new way that fits its key on every
  // call), and the model's rewording of it passes only on its 4th try, as 8144de7 asked it 4 times
  const restless = ['get', 'geet', 'gitt', 'jit', 'jet', 'jitt', 'gyt', 'jyt', 'gytt', 'jett', 'gett', 'geett']
    .map((g) => ({ git: g, rows: 'rose', top: 'tap' }));
  const GIT_BEAT = 'It keeps the git head of the repository.';
  const ROWS_BEAT = 'The rows are read in order.';
  const gitTakes = (passOn: number) => {
    let n = 0;
    return (): Reword => (++n >= passOn
      ? { caption: GIT_BEAT, said: 'It keeps the G I T head of the repository.' }
      : { caption: 'It keeps the git top of the repository.', said: 'It keeps the G I T top of the repository.' });
  };

  it('voicing: a held name beat is asked the next round, and its stop gets one round more, so it loses no try (review 2, R8)', async () => {
    const known = knownNames({ toured: ['picks/records.py'], all: [], symbols: [] });
    const byRound: string[][] = [];
    const gitTake = gitTakes(4);
    const reword: Reworder = async (asks) => asks.map((a) => {
      byRound.at(-1)!.push(a.caption);
      return a.caption === ROWS_BEAT ? [{ caption: 'The lines are read in order.', said: 'The lines are read in order.' }] : [gitTake()];
    });
    const r = await voiceStops([[GIT_BEAT, ROWS_BEAT]], {
      cacheDir: fresh('cache'), narrate: FAKE, names: known, reword, onRewording: () => { byRound.push([]); },
      env: { FAKE_NARRATE_LOG: path.join(fresh('log'), 'calls'), FAKE_NARRATE_EARS: JSON.stringify(restless) },
    });
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(byRound).toEqual([[ROWS_BEAT], [GIT_BEAT], [GIT_BEAT], [GIT_BEAT], [GIT_BEAT]]);   // held in round 1 only
  });

  it('voicing: the round more is only for a held stop; another stop is asked no more than before (review 2, R8)', async () => {
    const known = knownNames({ toured: ['picks/records.py'], all: [], symbols: [] });
    const asked: string[] = [];
    const gitTake = gitTakes(4);
    const reword: Reworder = async (asks) => asks.map((a) => {
      asked.push(a.caption);
      if (a.caption === ROWS_BEAT) return [{ caption: 'The lines are read in order.', said: 'The lines are read in order.' }];
      return a.caption === GIT_BEAT ? [gitTake()] : [];
    });
    const plain = 'The unsayable word stays.';
    const r = await voiceStops([[GIT_BEAT, ROWS_BEAT], [plain]], {
      cacheDir: fresh('cache'), narrate: FAKE, names: known, reword,
      env: { FAKE_NARRATE_LOG: path.join(fresh('log'), 'calls'), FAKE_NARRATE_EARS: JSON.stringify(restless) },
    });
    expect(r.stops[0], 'the held stop is captions only').not.toBeNull();
    expect(r.stops[1]).toBeNull();
    expect(asked.filter((c) => c === plain)).toHaveLength(REWORD_ROUNDS);
  });

  it('a longer name gets its inner name\'s spellings when another beat of the stop says the inner name (review 2, R2)', async () => {
    const known = knownNames({ toured: ['picks/pyrunner.py'], all: ['picks/pyrunner.py'], symbols: [] });
    const cache = fresh('cache');
    fs.mkdirSync(path.join(cache, 'names'));
    const own = ['picks pirunner', 'pics pyrunner', 'pics pirunner', 'picks pie runner', 'pics pie runner', 'pikes pyrunner'];
    fs.writeFileSync(spellingsPath(cache, 'pickspyrunner'), JSON.stringify({ name: 'picks pyrunner', spellings: own }));
    fs.writeFileSync(spellingsPath(cache, 'picks'),
      JSON.stringify({ name: 'picks', spellings: ['pix', 'pics', 'pyx', 'pikes', 'pecks', 'pucks'] }));
    const { r, sent } = await voiceOne(['The picks folder holds the records.', 'Then picks/pyrunner runs the plan.'],
      { picks: 'pix' }, known, cache);
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(sent[0]!.names!['picks pyrunner']).toContain('pix pyrunner');
  });
});

describe('a possessive name the ear hears as its stem (evidence/T-90/cause.md, fix 1: autoSQL stop 31)', () => {
  // autoSQL stop 31 says "delegating to GIMS's own GimsIcon", spoken "gims's", and the ear wrote "GIMS'": a name-only
  // failure, but "GIMS'" squashes to gims, and GIMS is a name the tour knows, so no spelling was kept and the beat
  // went to the model
  const known = new Set(['GIMS', "gims's"]);
  const BEAT = "The icon is drawn by delegating to GIMS's own.";

  it('"GIMS\'" is kept for "gims\'s" though GIMS is a known name, and the stop\'s script lists it', async () => {
    expect(spellingFits("gims's", "GIMS'", known)).toBe(true);
    expect(spellingFits("gims's", 'gims', known)).toBe(true);
    const { r, cache, sent } = await voiceOne([BEAT], { "gims's": "GIMS'" }, known);
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    // kept as the kit reads it: "GIMS'" is the words "gims"
    expect(spellingFiles(cache)).toEqual([{ name: "gims's", spellings: ['gims'] }]);
    expect(sent.at(-1)!.names).toEqual({ "gims's": ['gims'] });
  });

  it('the guard: a spelling that is some other known name is still refused', () => {
    // the case cause.md names; the sound key refuses it too (F against JMS), so the next lines are the real guard
    expect(spellingFits("gims's", 'foo', new Set(['GIMS', 'Foo']))).toBe(false);
    // one that fits the key, so only the known-name rule refuses it: "jims" sounds like gims's, and Jims is a name
    expect(soundKey('jims')).toBe(soundKey("gims's"));
    expect(spellingFits("gims's", 'jims')).toBe(true);
    expect(spellingFits("gims's", 'jims', new Set(['GIMS', 'Jims']))).toBe(false);
    // the stem is let through only for a possessive: "gims" for a name "gimss" is still the known name GIMS
    expect(spellingFits('gimss', 'gims', new Set(['GIMS']))).toBe(false);
  });

  it('the stem itself still has to fit the sound key and carry no extra word (review 4, finding 3)', () => {
    expect(spellingFits("gimas's", 'gimas', new Set(['gimas']))).toBe(true);
    expect(spellingFits("icon's", 'icon', new Set(['icon'])), 'IKNS against IKN').toBe(false);
    expect(spellingFits("gimas's", 'gim a s', new Set(['gimas'])), 'an extra word').toBe(false);
  });

  it('a kept possessive spelling is read back on the next run: its first narrate call already lists it (finding 4)', async () => {
    const first = await voiceOne([BEAT], { "gims's": "GIMS'" }, known);
    expect(first.r.stops[0], 'the stop is captions only').not.toBeNull();
    const again = await voiceOne(['It is delegating to GIMS\'s own icon.'], { "gims's": "GIMS'" }, known, first.cache);
    expect(again.r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(again.sent[0]!.names).toEqual({ "gims's": ['gims'] });
  });

  it("the backtick form, `GIMS`'s: said \"GIMS 's\", one name of two words, heard \"GIMS'\", listed and voiced (finding 4)", async () => {
    const { r, sent } = await voiceOne(['The icon is drawn by delegating to `GIMS`\'s own.'], { "GIMS 's": "GIMS'" }, known);
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(sent.at(-1)!.names).toEqual({ "GIMS 's": ['gims'] });
  });

  it('a name that squashes like a possessive but is not one does not borrow its stem spelling (finding 1)', async () => {
    // "GIMSS" and "gims's" share one squash, gimss; "gims" fits the possessive only. Stop 1 fails on a plain word as
    // well, so it is voiced again after stop 2 learned "gims": its list must not carry the possessive's spelling.
    const log = path.join(fresh('log'), 'calls');
    const r = await voiceStops([['The GIMSS table is unsayable here.'], [BEAT]], {
      cacheDir: fresh('cache'), narrate: FAKE, names: known,
      reword: async (asks) => asks.map((a) => [{ caption: a.caption.replace('unsayable', 'sayable'), said: a.caption.replace('unsayable', 'sayable') }]),
      env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EAR: JSON.stringify({ "gims's": "GIMS'", GIMSS: 'GIMS' }) },
    });
    expect(r.stops[1], 'the possessive stop is captions only').not.toBeNull();
    expect(r.stops[0], 'the GIMSS stop passed on the other name GIMS').toBeNull();
    for (const s of scriptsSent(log)) if (s.beats.some((b) => /gimss/i.test(b))) expect(s.names?.GIMSS).toBeUndefined();
  });

  it('voicing: the ear hears "GIMS\' own", then takes the listed spelling: the stop speaks, no reword asked', async () => {
    const log = path.join(fresh('log'), 'calls');
    const asks: string[] = [];
    const r = await voiceStops([[BEAT]], {
      cacheDir: fresh('cache'), narrate: FAKE, names: known,
      reword: async (a) => { asks.push(...a.map((x) => x.caption)); return a.map(() => []); },
      env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EARS: JSON.stringify([{ "gims's": "GIMS'" }, { "gims's": "GIMS'" }]) },
    });
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(asks.length).toBe(0);
    const calls = logged(log);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.docs[0]!.names).toBeUndefined();
    expect(calls[1]!.docs[0]!.names).toEqual({ "gims's": ['gims'] });
  });
});

describe('T-104: a short name the ear writes as another word is said as its letters (autoSQL stop 10)', () => {
  // autoSQL stop 10 says "imports the picks engine's env and Records", and the ear wrote "imports the PICS engine's
  // end and records" on every take. "PICS" is a spelling of picks; "end" is another word, which the sound key refuses
  // as a spelling of env (ENT against ENF), so the beat went to the model, whose draws failed. The caption keeps env;
  // the voice now says it "E N V", with no model ask.
  const known = new Set(['picks', 'env', 'Records', 'demo']);
  const BEAT = "Sets up the repo path and imports the picks engine's env and Records so the demo can act as the engine's host,";
  const BEAT2 = 'regardless of which of the 24 importing files runs first.';
  const LETTERED = "Sets up the repo path and imports the picks engine's E N V and Records so the demo can act as the engine's host,";
  const EAR = { picks: 'PICS', env: 'end' };

  async function stop10(cache: string, ear: Record<string, string> = EAR) {
    const log = path.join(fresh('log'), 'calls');
    const asks: RewordAsk[] = [];
    const r = await voiceStops([[BEAT, BEAT2]], {
      cacheDir: cache, narrate: FAKE, names: known,
      reword: async (a) => { asks.push(...a); return a.map(() => []); },
      env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EAR: JSON.stringify(ear) },
    });
    return { r, asks, calls: logged(log), sent: scriptsSent(log) };
  }

  it('an ear that hears env as "end" on every plain take: the stop is voiced, env stays on screen, no reword asked', async () => {
    const cache = fresh('cache');
    const { r, asks, sent } = await stop10(cache);
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(r.stops[0]!.captions).toEqual([BEAT, BEAT2]);                 // the screen shows env, as written
    expect(r.stops[0]!.said).toEqual([LETTERED, BEAT2]);                 // the voice says its letters
    expect(asks).toHaveLength(0);
    // every plain take said env, and failed; the lettered one passed with picks listed as the ear wrote it
    expect(sent[0]!.beats[0]).toBe(BEAT);
    expect(sent.at(-1)!.beats[0]).toBe(LETTERED);
    expect(sent.at(-1)!.names).toEqual({ picks: ['pics'] });                 // kept as the kit reads it
    // the guard holds: end is never a spelling of env, here or in the cache
    expect(spellingFits('env', 'end', known)).toBe(false);
    for (const f of spellingFiles(cache)) expect(f.name.toLowerCase(), JSON.stringify(f)).not.toBe('env');
    expect(sent.every((s) => !s.names || !('env' in s.names)), JSON.stringify(sent)).toBe(true);
  });

  it('kept like a rewording: a re-run says the letters again from the cache, with no narrate call and no ask', async () => {
    const cache = fresh('cache');
    expect((await stop10(cache)).r.stops[0]).not.toBeNull();
    const again = await stop10(cache);
    expect(again.r.stops[0]?.said).toEqual([LETTERED, BEAT2]);
    expect(again.r.fromCache).toBe(1);
    expect(again.calls).toHaveLength(0);
    expect(again.asks).toHaveLength(0);
  });

  it('when the letters are misheard too, the beat goes to the model as before, which is told both takes', async () => {
    const { r, asks } = await stop10(fresh('cache'), { ...EAR, 'E N V': 'E and V' });
    expect(r.stops[0]).toBeNull();
    expect(asks.length).toBeGreaterThan(0);
    expect(asks[0]!.caption).toBe(BEAT);
    expect(asks[0]!.tried.map((t) => t.said)).toEqual([BEAT, LETTERED]);
  });

  it('T-90\'s env folder beat ("env" heard "end") now speaks, env said as its letters', async () => {
    const known = knownNames({ toured: ['env/load.py'], all: ['env/load.py'], symbols: [] });
    const { r } = await voiceOne(['The env folder loads the settings.'], { env: 'end' }, known);
    expect(r.stops[0]?.said).toEqual(['The E N V folder loads the settings.']);
  });

  it('end to end with the known names made as the CLI makes them: env is no name, only a file the stop does not visit', async () => {
    // review 2: autoSQL's tour never visits picks/env.py, so env is not a name it knows (its known set has 3129 names
    // and no env); the tests above hand it one. Here the set is made from a repo shaped like autoSQL's, as cli.ts does.
    const repo = fresh('asql');
    const put = (f: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), text); };
    put('picks/__init__.py', '');
    put('picks/env.py', 'def use(host):\n    return host\n');
    put('picks/records.py', 'class Records:\n    pass\n');
    put('demo/picks_host.py', 'import sys\nfrom picks import env\nfrom picks.records import Records\n\ndef host():\n    return env.use(Records)\n');
    const result = await digest(repo, { write: false });
    const names = knownNames({
      toured: ['demo/picks_host.py', 'picks/records.py'],
      all: result.inventory.files.map((f) => f.path),
      symbols: result.extracts.flatMap((e) => e.symbols.map((y) => y.name)),
    });
    expect(names.has('env'), 'env must not be a name here, as in autoSQL').toBe(false);
    expect(names.has('picks') && names.has('Records')).toBe(true);
    const cache = fresh('cache');
    const log = path.join(fresh('log'), 'calls');
    const asks: RewordAsk[] = [];
    const r = await voiceStops([[BEAT, BEAT2]], {
      cacheDir: cache, narrate: FAKE, names,
      reword: async (a) => { asks.push(...a); return a.map(() => []); },
      env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EAR: JSON.stringify(EAR) },
    });
    expect(r.stops[0], 'the stop is captions only').not.toBeNull();
    expect(r.stops[0]!.captions).toEqual([BEAT, BEAT2]);
    expect(r.stops[0]!.said).toEqual([LETTERED, BEAT2]);
    expect(asks).toHaveLength(0);
    const sent = scriptsSent(log);
    expect(sent.every((s) => !s.names || !('env' in s.names)), JSON.stringify(sent)).toBe(true);
    for (const f of spellingFiles(cache)) expect(f.name.toLowerCase(), JSON.stringify(f)).not.toBe('env');
  });

  // review 2: every short file stem once counted, so "a validation gate" or "an exact diff" was spelled out
  {
    const names = knownNames({
      toured: ['demo/picks_host.py'],
      all: [
        'picks/env.py', 'picks/records.py', 'picks/gate.py', 'picks/times.py', 'start.sh', 'docs/exact.md',
        'picks/pyrunner/order.py', 'demo/vendor/tour/tour.js', 'demo/seed.py', 'picks/time.py', 'picks/box.py',
      ],
      symbols: [],
    });
    const cases: [string, string, Record<string, string>][] = [
      ['a plain word missed too', 'The picks env and the rows are read.', { env: 'end', rows: 'rose' }],
      ['a stem longer than five letters', 'The picks records are read.', { records: 'recorder' }],
      ['a sound-alike of the word', 'The picks gate is checked.', { gate: 'gait' }],
      ['the word said without its folder', 'It is a validation gate against drift.', { gate: 'great' }],
      ['a file at the top of the repo', 'The picks start is slow.', { start: 'stark' }],
      ['its plural heard as its singular', 'The picks times are read.', { times: 'time' }],
      ['a folder the beat does not say', 'The picks engine does an exact diff.', { exact: 'exit' }],
      // review 2, second look: only the file's own folder, said just before the word
      ['only a folder further up is said', 'The picks engine keeps the order of rows.', { order: 'older' }],
      ['the folder is the word itself (tour/tour.js)', 'The tour picked a path through it.', { tour: 'tool' }],
      ['its folder is said far before it', 'The demo server reads the rows it was given from the seed.', { seed: 'sea' }],
      ['its singular heard as its plural', 'The picks time is read.', { time: 'times' }],
      ['its singular heard as its plural in -es', 'The picks box is read.', { box: 'boxes' }],
    ];
    for (const [what, beat, ear] of cases) it(`a file word is for the letters only, said with its folder; not when ${what}: the model is asked, as before`, async () => {
      const asks: string[] = [];
      const cache = fresh('cache');
      const log = path.join(fresh('log'), 'calls');
      const r = await voiceStops([[beat]], {
        cacheDir: cache, narrate: FAKE, names,
        reword: async (a) => { asks.push(...a.map((x) => x.caption)); return a.map(() => []); },
        env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EAR: JSON.stringify(ear) },
      });
      expect(r.stops[0], what).toBeNull();
      expect(asks, what).toContain(beat);
      expect(scriptsSent(log).every((s) => s.beats.every((b) => b === beat)), what).toBe(true);
      // a file word is no name: nothing is ever learned for it (gate heard "gait" sounds like it, and is still not kept)
      const word = Object.keys(ear)[0]!;
      expect(spellingFiles(cache).map((f) => f.name.toLowerCase()), what).not.toContain(word);
      expect(scriptsSent(log).every((s) => !s.names || !(word in s.names)), what).toBe(true);
    });
  }

  it('the same word with its folder said is lettered (picks/gate.py: "the picks gate", gate heard "great")', async () => {
    const names = knownNames({ toured: ['demo/picks_host.py'], all: ['picks/gate.py'], symbols: [] });
    const { r } = await voiceOne(['The picks gate is checked.'], { gate: 'great' }, names);
    expect(r.stops[0]?.said).toEqual(['The picks G A T E is checked.']);
  });

  it('the guard: the sound key and spelling rules are as strict as before', () => {
    expect(soundKey('env')).toBe('ENF');
    expect(soundKey('end')).toBe('ENT');
    expect(spellingFits('env', 'end')).toBe(false);
    expect(spellingFits('env', 'end', known)).toBe(false);
    expect(spellingFits('picks', 'PICS', known)).toBe(true);
  });

  it('not lettered: a plain word missed in the same beat sends the beat to the model, as before', async () => {
    const plain = 'The env folder rows are read in order.';
    const log = path.join(fresh('log'), 'calls');
    const asks: string[] = [];
    const r = await voiceStops([[plain]], {
      cacheDir: fresh('cache'), narrate: FAKE, names: known,
      reword: async (a) => { asks.push(...a.map((x) => x.caption)); return a.map(() => []); },
      env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EAR: JSON.stringify({ env: 'end', rows: 'rose' }) },
    });
    expect(r.stops[0]).toBeNull();
    expect(asks).toContain(plain);
    expect(scriptsSent(log).every((s) => s.beats.every((b) => !/E N V/.test(b)))).toBe(true);
  });

  it('not lettered: a longer name heard as another word ("Records" as "recorder") goes to the model, as before', async () => {
    const beat = 'It reads the Records table.';
    const log = path.join(fresh('log'), 'calls');
    const asks: string[] = [];
    const r = await voiceStops([[beat]], {
      cacheDir: fresh('cache'), narrate: FAKE, names: known,
      reword: async (a) => { asks.push(...a.map((x) => x.caption)); return a.map(() => []); },
      env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EAR: JSON.stringify({ Records: 'recorder' }) },
    });
    expect(r.stops[0]).toBeNull();
    expect(asks).toContain(beat);
    expect(scriptsSent(log).every((s) => s.beats.every((b) => b === beat))).toBe(true);
  });

  it('letters that fail alone cost no round: a stop with another failed beat asks for both in the first round, as before', async () => {
    // review 1: the letters were once kept untested, so the beat waited out of the rounds until its stop was ready
    const envBeat = 'The env folder loads the settings.';
    const rowsBeat = 'The rows are read in order.';
    const log = path.join(fresh('log'), 'calls');
    const rounds: string[][] = [];
    const r = await voiceStops([[envBeat, rowsBeat]], {
      cacheDir: fresh('cache'), narrate: FAKE, names: known,
      onRewording: () => { rounds.push([]); },
      reword: async (a) => { rounds.at(-1)!.push(...a.map((x) => x.caption)); return a.map(() => []); },
      env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EAR: JSON.stringify({ env: 'end', rows: 'rose', 'E N V': 'E and V' }) },
    });
    expect(r.stops[0]).toBeNull();
    expect(rounds[0]?.sort()).toEqual([envBeat, rowsBeat].sort());
    // the letters were heard alone, once, and the model is told
    const sent = scriptsSent(log);
    expect(sent.filter((s) => s.beats.length === 1 && s.beats[0] === 'The E N V folder loads the settings.')).toHaveLength(1);
  });

  it('letters found only on a later take (picks listed first, then env missed) still speak with no ask', async () => {
    const cache = fresh('cache');
    const log = path.join(fresh('log'), 'calls');
    const asks: RewordAsk[] = [];
    const r = await voiceStops([[BEAT, BEAT2]], {
      cacheDir: cache, narrate: FAKE, names: known,
      reword: async (a) => { asks.push(...a); return a.map(() => []); },
      env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EARS: JSON.stringify([{ picks: 'PICS' }, EAR]) },
    });
    expect(r.stops[0]?.said).toEqual([LETTERED, BEAT2]);
    expect(asks).toHaveLength(0);
    const sent = scriptsSent(log);
    expect(sent[0]!.names).toBeUndefined();                                 // the first take, plain
    expect(sent[1]!.beats[0]).toBe(BEAT);                                   // then with picks listed, env missed
    expect(sent.at(-1)!.beats[0]).toBe(LETTERED);
  });

  it('not lettered: a name heard as its own plural or singular ("tests" as "test") goes to the model, as before', async () => {
    const beat = 'The tests folder checks the loader.';
    const log = path.join(fresh('log'), 'calls');
    const asks: string[] = [];
    const r = await voiceStops([[beat]], {
      cacheDir: fresh('cache'), narrate: FAKE, names: new Set([...known, 'tests']),
      reword: async (a) => { asks.push(...a.map((x) => x.caption)); return a.map(() => []); },
      env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EAR: JSON.stringify({ tests: 'test' }) },
    });
    expect(r.stops[0]).toBeNull();
    expect(asks).toContain(beat);
    expect(scriptsSent(log).every((s) => s.beats.every((b) => b === beat))).toBe(true);
  });

  it('a beat that passes on its first take is said and cached exactly as before: one call, the plain key, no rewording kept', async () => {
    const cache = fresh('cache');
    const { r, calls, asks } = await stop10(cache, {});
    expect(r.stops[0]?.said).toEqual([speakable(BEAT), speakable(BEAT2)]);
    expect(calls).toHaveLength(1);
    expect(asks).toHaveLength(0);
    const kit = createHash('sha256').update(fs.readFileSync(FAKE)).digest('hex');
    expect(r.stops[0]!.key).toBe(voiceKey({ voice: VOICE, speed: SPEED, beats: [speakable(BEAT), speakable(BEAT2)] }, kit));
    expect(fs.existsSync(path.join(cache, 'reword'))).toBe(false);
  });
});
