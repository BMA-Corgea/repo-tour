/**
 * T-115: a command line as a page may show it. The recorder hides secrets in the values it writes
 * (`assets/py/repo_tour_record.py`); this is the same rule for the one text that comes from the terminal.
 */
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SECRET = /passw|passphrase|\bpwd\b|pwd|secret|token|key|auth|cookie|session|credential|bearer/i;
const HIDDEN = '\u2039hidden\u203a';
const LONGEST = 240;

/** Hide what looks like a secret inside one piece of text. */
export function scrubText(s: string): string {
  return s
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s"'<>]*@/gi, `$1${HIDDEN}@`)
    .replace(/([\w.-]*(?:passw|passphrase|pwd|secret|token|key|auth|cookie|session|credential)[\w.-]*["']?\s*)(?:(=\s*)[^&\s,;]+|(:\s*)[^\r\n]+)/gi,
      (_m, name: string, eq: string | undefined, colon: string | undefined) => name + (eq ?? colon ?? '') + HIDDEN)
    .replace(/\b(bearer|basic|digest|negotiate)\s+[\w.~+/=-]{6,}/gi, `$1 ${HIDDEN}`)
    .replace(/\b(?:sk|pk|rk)[-_][\w-]{12,}|\bgh[pousr]_\w{16,}|\bgithub_pat_\w{16,}|\bxox[a-z]-[\w-]{8,}|\bAKIA[0-9A-Z]{12,}|\beyJ[\w-]{8,}\.[\w-]+(?:\.[\w-]*)?|\bAIza[\w-]{20,}/g, HIDDEN);
}

/** The command as a person would type it: the program by its name, folders short, secrets hidden. */
export function shownCommand(command: string[], root: string, home: string = os.homedir()): string {
  const roots = [...new Set([root, realpathOr(root)])];
  let hideNext = false;
  return command.map((arg, i) => {
    if (hideNext && !arg.startsWith('-')) { hideNext = false; return HIDDEN; }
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
