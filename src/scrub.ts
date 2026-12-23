/**
 * T-115: a command line as a page may show it. The recorder hides secrets in the values it writes
 * (`assets/py/repo_tour_record.py`); this is the same rule for the one text that comes from the terminal.
 */
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The same rules as the recorder's. Whatever follows a secret's name is hidden to the end of its line.
// Every repeat is bounded, so that a long text cannot make a pattern slow.
const WORDS = '(?:passw|passphrase|passcode|pass(?![a-z])|pwd|(?<![a-z])(?:pw|pin|otp|jwt|creds?)(?![a-z])|secret|token(?!i[sz])|auth(?!or(?!i[sz]))'
  + '|signature|hmac|card[ _-]?number|connection[ _-]?string|webhook|(?:verification|backup)[ _-]?codes?|mnemonic|(?<![a-z])(?:cvv|ssn|psk|dsn|sig|pat|seed)(?![a-z])'
  + '|cookie|session|credential|bearer|(?<!mon)(?<!don)(?<!tur)(?<!sort[ _-])(?<!foreign[ _-])key(?!board|word))';
const SECRET = new RegExp(WORDS, 'i');
const URL_LOGIN = /(\b[a-z][a-z0-9+.-]{0,30}:\/\/)[^\r\n]*@/gi;
const BARE_LOGIN = /((?<![^\s"'([{,=])(?!mailto:)[^\s:"'<>=]{1,64}:)(?!\/\/)[^\s"'<>]{1,200}@(?=\w)(?!sha\d{1,3}:)/gi;   // me:pw@host
const WHOSE = '(?:\\s{1,4}(?:for|of)\\s{1,4}[\\w.@-]{1,60}|\\s{0,4}\\([^()\\r\\n]{0,60}\\))?';   // password for bob, password (bob)
const BETWEEN = '(?:(?:,|\\r?\\n)[^\\r\\n,]{0,120}){0,6}?';   // other fields of the same record
const NAMED = new RegExp(`(${WORDS}(?![\\w.-]{0,60}\\.py\\b)[\\w.-]{0,60}[\\\\"']{0,8}${WHOSE}\\s{0,8}(?:[=:](?!:)|${BETWEEN}(?:,|\\r?\\n)\\s{0,40}[\\\\"']{0,8}(?:value|val|default|content|data)[\\\\"']{0,8}\\s{0,8}:)\\s{0,8})[^\\r\\n]+`, 'gi');
const FLAG = new RegExp(`((?<![\\w-])--?[\\w-]{0,60}?${WORDS}[\\w-]{0,60}["',]{0,4}\\s{1,8})(?!--|-\\w(?:\\s|$))[^\\r\\n]+`, 'gi');
const BEFORE = new RegExp(`((?<!\\w)(?:value|val|default|content|data)[\\\\"']{0,8}\\s{0,8}:\\s{0,8})[^\\r\\n]{1,200}?(?=${BETWEEN}(?:,|\\r?\\n)\\s{0,40}[\\\\"']{0,8}(?:name|key)[\\\\"']{0,8}\\s{0,8}:[\\\\"'\\s]{0,8}[\\w.-]{0,60}?${WORDS})`, 'gi');
const TAGGED = new RegExp(`(<[^<>\\s/]{0,60}?${WORDS}[^<>]{0,100}>)(?:<!\\[CDATA\\[)?[^<\\r\\n]+`, 'gi');
const TOLD = new RegExp(`(${WORDS}\\w{0,40}${WHOSE}\\s{1,8}(?:(?:is|was)\\s{1,8})?["']?)(?:(?=\\S{0,200}\\d)\\S{4,}|\\S{1,200}(?=\\s{1,8}(?:is|was)\\s{1,8}(?:refused|rejected|wrong|invalid|incorrect|denied|not)\\b))`, 'gi');
const LOGIN = /((?<![\w-])(?:-u|--(?:[\w-]{1,60}-)?user(?:name)?)[\s=]{0,8}["']?[^\s:="']{1,200}:)[^\s]+/gi;
const LOGIN_FLAG = /^(?:-u|--(?:[\w-]+-)?user(?:name)?)$/i;
const WRITTEN = new RegExp(`(${WORDS}[\\w.-]{0,60}["']?\\]?\\s{0,8}(?::[^=\\r\\n]{0,200})?[=:,(]\\s{0,8}[rbuf]{0,2})(["']).*`, 'gi');
const HIDDEN = '\u2039hidden\u203a';
const LONGEST = 240;

function scrubShapes(s: string): string {
  return s
    .replace(/\b(bearer|basic|digest|negotiate)\s+[\w.~+/=-]{6,}/gi, `$1 ${HIDDEN}`)
    .replace(/\b(?:sk|pk|rk)[-_][\w-]{12,}|\bgh[pousr]_\w{16,}|\bgithub_pat_\w{16,}|\bxox[a-z]-[\w-]{8,}|\bAKIA[0-9A-Z]{12,}|\beyJ[\w-]{8,}\.[\w-]+(?:\.[\w-]*)?|\bAIza[\w-]{20,}/g, HIDDEN)
    .replace(/\bglpat-[\w-]{10,}|\bnpm_\w{16,}|\bhf_\w{16,}|\bpypi-[\w-]{16,}|\bwhsec_[\w+/=]{10,}|\bSG\.[\w-]{8,}(?:\.[\w-]+)?|\bshp[a-z]{2}_\w{10,}|\bya29\.[\w-]{8,}|\bGOCSPX-[\w-]{8,}|\bASIA[0-9A-Z]{12,}|(?<=hooks\.slack\.com\/)[^\s"'<>]+|(?<=\/api\/webhooks\/)[^\s"'<>]+/g, HIDDEN);
}

/** Hide what looks like a secret inside one piece of text. */
export function scrubText(s: string): string {
  const bare = s.replace(URL_LOGIN, `$1${HIDDEN}@`).replace(BARE_LOGIN, (all: string, me: string) => (all.includes(HIDDEN) ? all : `${me}${HIDDEN}@`));
  return scrubShapes([TAGGED, BEFORE, NAMED, FLAG, LOGIN, TOLD].reduce((t, p) => t.replace(p, `$1${HIDDEN}`), bare));
}

/** A line of source: only text written into it can be a secret, so `token = read()` stays as it is. */
export function scrubSource(line: string): string {
  return scrubShapes(line.slice(0, 2000).replace(/(\b[a-z][a-z0-9+.-]{0,30}:\/\/)[^\s"'<>]*@/gi, `$1${HIDDEN}@`).replace(WRITTEN, `$1$2${HIDDEN}$2`));
}

/** Programs that start the program named after them. */
const STARTERS = /^(?:env|nice|nohup|time|timeout|uv|poetry|pipenv|hatch|pdm|rye)$/;
const PYTHON = /^(?:python|pypy)[\d.]*(?:\.exe)?$/;

/** The command up to its script or module, and how many arguments are not shown: any of them may be private, and no list of names can tell which. */
export function startOfCommand(command: string[], root: string, home: string = os.homedir()): { text: string; hidden: number } {
  const name = (s: string): string => s.split(/[\\/]/).pop()!;
  const at = STARTERS.test(name(command[0]!)) ? command.findIndex((a, i) => i > 0 && PYTHON.test(name(a))) : 0;
  const roots = rootsOf(root);
  const show = (parts: string[], shown: number): { text: string; hidden: number } => ({ text: parts.map((p, i) => shownWord(p, i === 0, roots, home)).join(' '), hidden: command.length - shown });
  if (at < 0) return show([command[0]!], 1);
  const parts = at ? [name(command[0]!), '\u2026', name(command[at]!)] : [command[0]!];
  let shown = at ? 2 : 1;
  if (!PYTHON.test(name(command[at]!))) return show(parts, shown);
  // Python's own options, up to what it runs. The code after -c is not a name, so it is one of the hidden.
  for (let i = at + 1; i < command.length; i++) {
    const a = command[i]!;
    if (!a.startsWith('-') || a === '-') return show([...parts, a], shown + 1);
    if (a.startsWith('--')) { parts.push(a.split('=')[0]!); shown++; if (a === '--check-hash-based-pycs') i++; continue; }
    const own = /^-([A-Za-z]*?)([cmWX])(.*)$/s.exec(a);
    if (!own) { parts.push(a); shown++; continue; }
    const [, flags, what, joined] = own;
    parts.push(`-${flags}${what}`);
    if (what === 'c') return show(parts, joined ? shown : shown + 1);
    if (!joined) shown++;
    const v = joined || command[++i];
    if (v === undefined) break;
    shown++;
    parts.push(v);
    if (what === 'm') return show(parts, shown);
  }
  return show(parts, shown);
}

/** The command as a person would type it: the program by its name, folders short, secrets hidden as far as they can be told. */
export function shownCommand(command: string[], root: string, home: string = os.homedir()): string {
  const roots = rootsOf(root);
  let hideNext = false;
  let login = false;
  return command.map((arg, i) => {
    if (hideNext && !/^-(?:-|\w$)/.test(arg)) { hideNext = false; return HIDDEN; }
    const mine = login && arg.includes(':');
    login = LOGIN_FLAG.test(arg);
    const [, set] = i > 0 && /^(?:.*\/)?env$/.test(command[0]!) ? /^([A-Za-z_]\w*=)./s.exec(arg) ?? [] : [];
    if (set) return `${set}${HIDDEN}`;
    if (i > 0 && /^-p./.test(arg)) return `-p${HIDDEN}`;
    if (mine) return `${scrubText(arg.slice(0, arg.indexOf(':')))}:${HIDDEN}`;
    hideNext = /^--?[A-Za-z][\w-]*$/.test(arg) && SECRET.test(arg) || (i > 0 && arg === '-p');
    return shownWord(arg, i === 0, roots, home);
  }).join(' ');
}

const rootsOf = (root: string): string[] => [...new Set([root, realpathOr(root)])];

function shownWord(arg: string, first: boolean, roots: string[], home: string): string {
  let s = first && path.isAbsolute(arg) ? path.basename(arg) : arg;
  for (const r of roots) s = s.split(r + path.sep).join('');
  if (home.length > 1) s = s.split(home + path.sep).join('~/');
  s = scrubText(s);
  if (s.length > LONGEST) s = `${s.slice(0, LONGEST)}\u2026`;
  return /^[\w@%+=:,./~\u2039\u203a\u2026-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

function realpathOr(p: string): string {
  try { return realpathSync(p); } catch { return p; }
}
