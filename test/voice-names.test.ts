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
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { voiceStops, knownNames } from '../src/voice.js';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const FAKE = path.join(REPO_ROOT, 'test', 'fixtures', 'voice', 'fake-narrate');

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
async function voiceOne(beats: string[], ear: Record<string, string>, known: Set<string>) {
  const cache = fresh('cache'), log = path.join(fresh('log'), 'calls');
  const r = await voiceStops([beats], {
    cacheDir: cache, narrate: FAKE, names: known,
    env: { FAKE_NARRATE_LOG: log, FAKE_NARRATE_EAR: JSON.stringify(ear) },
  });
  return { r, cache, log, sent: scriptsSent(log) };
}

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
    const { r, cache, sent } = await voiceOne(['The env folder loads the settings.'], { env: 'end' }, known);
    expect(r.stops[0]).toBeNull();
    expect(sent.every((s) => s.names === undefined), JSON.stringify(sent)).toBe(true);
    expect(fs.existsSync(path.join(cache, 'names')) ? fs.readdirSync(path.join(cache, 'names')) : []).toEqual([]);
  });
});
