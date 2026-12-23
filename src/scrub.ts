/**
 * T-115: a command line as a page may show it. The recorder hides secrets in the values it writes
 * (`assets/py/repo_tour_record.py`); this is the same rule for the one text that comes from the terminal.
 */
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The same rules as the recorder's. Whatever follows a secret's name is hidden to the end of its line.
const WORDS = '(?:passw|passphrase|passcode|pass(?![a-z])|pwd|(?<![a-z])(?:pw|pin|otp|jwt|creds?)(?![a-z])|secret|token|key|auth|cookie|session|credential|bearer)';
const SECRET = new RegExp(WORDS, 'i');
const NAMED = new RegExp(`([\\w.-]*${WORDS}[\\w.-]*["']?\\s*[=:]\\s*)[^\\r\\n]+`, 'gi');
const FLAG = new RegExp(`((?<![\\w-])--?[\\w-]*${WORDS}[\\w-]*["',]*\\s+)(?!-)[^\\r\\n]+`, 'gi');
const TOLD = new RegExp(`(${WORDS}\\w*\\s+(?:(?:is|was)\\s+)?["']?)(?=\\S*\\d)\\S{4,}`, 'gi');
const LOGIN = /((?<![\w-])(?:-u|--(?:[\w-]+-)?user(?:name)?)[\s=]*["']?[^\s:="']+:)[^\s]+/gi;
const LOGIN_FLAG = /^(?:-u|--(?:[\w-]+-)?user(?:name)?)$/i;
const WRITTEN = new RegExp(`([\\w.-]*${WORDS}[\\w.-]*["']?\\]?\\s*(?::[^=\\r\\n]*)?[=:,(]\\s*[rbuf]{0,2})(["']).*`, 'gi');
const HIDDEN = '\u2039hidden\u203a';
const LONGEST = 240;

function scrubShapes(s: string): string {
  return s
    .replace(/\b(bearer|basic|digest|negotiate)\s+[\w.~+/=-]{6,}/gi, `$1 ${HIDDEN}`)
    .replace(/\b(?:sk|pk|rk)[-_][\w-]{12,}|\bgh[pousr]_\w{16,}|\bgithub_pat_\w{16,}|\bxox[a-z]-[\w-]{8,}|\bAKIA[0-9A-Z]{12,}|\beyJ[\w-]{8,}\.[\w-]+(?:\.[\w-]*)?|\bAIza[\w-]{20,}/g, HIDDEN);
}

/** Hide what looks like a secret inside one piece of text. */
export function scrubText(s: string): string {
  return scrubShapes(s.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\r\n]*@/gi, `$1${HIDDEN}@`).replace(NAMED, `$1${HIDDEN}`).replace(FLAG, `$1${HIDDEN}`).replace(LOGIN, `$1${HIDDEN}`).replace(TOLD, `$1${HIDDEN}`));
}

/** A line of source: only text written into it can be a secret, so `token = read()` stays as it is. */
export function scrubSource(line: string): string {
  return scrubShapes(line.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s"'<>]*@/gi, `$1${HIDDEN}@`).replace(WRITTEN, `$1$2${HIDDEN}$2`));
}

/** The command as a person would type it: the program by its name, folders short, secrets hidden. */
export function shownCommand(command: string[], root: string, home: string = os.homedir()): string {
  const roots = [...new Set([root, realpathOr(root)])];
  let hideNext = false;
  let login = false;
  return command.map((arg, i) => {
    if (hideNext && !arg.startsWith('-')) { hideNext = false; return HIDDEN; }
    const mine = login && arg.includes(':');
    login = LOGIN_FLAG.test(arg);
    if (mine) return `${scrubText(arg.slice(0, arg.indexOf(':')))}:${HIDDEN}`;
    hideNext = /^--?[A-Za-z][\w-]*$/.test(arg) && SECRET.test(arg);
    let s = i === 0 && path.isAbsolute(arg) ? path.basename(arg) : arg;
    for (const r of roots) s = s.split(r + path.sep).join('');
    if (home.length > 1) s = s.split(home + path.sep).join('~/');
    s = scrubText(s);
    if (s.length > LONGEST) s = `${s.slice(0, LONGEST)}\u2026`;
    return /^[\w@%+=:,./~\u2039\u203a\u2026-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
  }).join(' ');
}

function realpathOr(p: string): string {
  try { return realpathSync(p); } catch { return p; }
}
