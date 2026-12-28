/**
 * .env File Read/Write Helpers
 * Pure fs helpers for creating and upserting KEY=value lines in dotenv-style
 * files. Used by `pop init` (and available to any command that needs to
 * persist config). Deliberately NOT a dotenv wrapper — env-load.ts owns
 * LOADING; this module owns WRITING.
 *
 * Format contract:
 *   - one `KEY=value` per line, values written verbatim (no quoting) so a
 *     round-trip through readEnvFile is byte-stable for simple values
 *   - files are chmod 0600 by default (they hold private keys); the parent
 *     directory is created if missing
 *   - updateEnvVar preserves every other line INCLUDING comments and blanks,
 *     touching only the target key (or appending it when absent)
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, mkdtempSync, unlinkSync, renameSync, linkSync, rmdirSync, lstatSync } from 'fs';
import { dirname, join } from 'path';

/** Default permission for env files — they routinely hold POP_PRIVATE_KEY. */
const DEFAULT_MODE = 0o600;

/**
 * Write `vars` as KEY=value lines to `filePath`, creating the parent directory
 * if needed and chmod-ing the file to `opts.mode` (default 0600). Overwrites
 * any existing file — callers that must not clobber should check existence
 * first (see `pop init`'s --force gate).
 */
export function writeEnvFile(
  filePath: string,
  vars: Record<string, string>,
  opts?: { mode?: number; overwrite?: boolean }
): void {
  const mode = opts?.mode ?? DEFAULT_MODE;
  const dir = dirname(filePath);
  if (dir && !existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const body = Object.entries(vars).map(([key, value]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || /[\r\n\0]/.test(value)) {
      throw new Error('Invalid environment key or multiline value.');
    }
    // dotenv treats # as a comment. Never silently truncate an org name or
    // endpoint; quote when necessary. Double quotes in values are rejected
    // here if a literal single-quoted representation is also impossible.
    if (/[#'"\s]/.test(value)) {
      if (!value.includes("'")) return `${key}='${value}'`;
      if (!value.includes('"') && !value.includes('\\n') && !value.includes('\\r')) return `${key}="${value}"`;
      throw new Error('Environment value cannot be represented safely as a single line.');
    }
    return `${key}=${value}`;
  }).join('\n') + '\n';
  // Never truncate a pre-existing file before its permissions are tightened.
  // Publish from a private sibling temp directory, atomically. A hard link
  // provides an atomic no-clobber gate even when another init races us.
  const tempDir = mkdtempSync(join(dir, '.pop-env-'));
  const tempFile = join(tempDir, 'profile');
  try {
    writeFileSync(tempFile, body, { mode, flag: 'wx' });
    chmodSync(tempFile, mode);
    if (opts?.overwrite !== false) {
      try { if (lstatSync(filePath).isSymbolicLink()) throw new Error('Refusing to overwrite a symlink.'); }
      catch (err: any) { if (err.code !== 'ENOENT') throw err; }
      renameSync(tempFile, filePath);
    } else {
      linkSync(tempFile, filePath);
    }
  } finally {
    if (existsSync(tempFile)) unlinkSync(tempFile);
    rmdirSync(tempDir);
  }
}

/**
 * Upsert a single `key=value` pair in `filePath`, preserving every other line
 * (comments and blanks included). Creates the file (chmod 0600) with just this
 * one line when it does not exist. Only the FIRST occurrence of the key is
 * rewritten; the value is written verbatim.
 */
export function updateEnvVar(filePath: string, key: string, value: string): void {
  const newLine = `${key}=${value}`;

  if (!existsSync(filePath)) {
    writeEnvFile(filePath, { [key]: value });
    return;
  }

  const raw = readFileSync(filePath, 'utf8');
  // Preserve the file's original trailing-newline shape: split on \n and, if
  // the file ended with a newline, the final split element is '' — we rebuild
  // with the same join so we don't gratuitously add/remove a blank line.
  const lines = raw.split('\n');
  const keyPrefix = `${key}=`;
  let replaced = false;
  for (let i = 0; i < lines.length; i++) {
    // Match "KEY=" at the start of the line, ignoring leading whitespace but
    // NOT commented-out lines (a leading # means it's not the active setting).
    const line = lines[i];
    const trimmedStart = line.replace(/^\s+/, '');
    if (!trimmedStart.startsWith('#') && trimmedStart.startsWith(keyPrefix)) {
      lines[i] = newLine;
      replaced = true;
      break;
    }
  }

  if (!replaced) {
    // Append after the last non-empty line so we don't leave a dangling blank
    // between existing content and the new key.
    if (lines.length > 0 && lines[lines.length - 1] === '') {
      lines[lines.length - 1] = newLine;
      lines.push('');
    } else {
      lines.push(newLine);
    }
  }

  writeFileSync(filePath, lines.join('\n'));
}

/**
 * Parse `filePath` into a plain object of KEY→value. Blank lines and comment
 * lines (leading #) are skipped; the value is everything after the first `=`,
 * with a single layer of surrounding single/double quotes stripped so files
 * written by other tools still read cleanly. Returns {} when the file is
 * absent.
 */
export function readEnvFile(filePath: string): Record<string, string> {
  if (!existsSync(filePath)) return {};
  const raw = readFileSync(filePath, 'utf8');
  const out: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    if (key === '') continue;
    let value = trimmed.slice(eq + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}
