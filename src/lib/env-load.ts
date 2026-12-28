/**
 * Environment File Loading
 * Loads .env files in precedence order. dotenv never overrides variables
 * that are already set, so EARLIER files win:
 *
 *   1. ./.env            (cwd — project-local config wins)
 *   2. ~/.pop/.env       (per-user CLI config)
 *   3. ~/.pop-agent/.env (agent runtime config)
 *
 * This deliberately reverses the pre-Phase-1 behavior where ~/.pop-agent/.env
 * beat the cwd .env: a human running the CLI inside a project directory now
 * gets that project's config, while agents (which run outside project dirs
 * and set HOME to their own agent home) still resolve ~/.pop-agent/.env.
 */

import { config as dotenvConfig, parse as dotenvParse } from 'dotenv';
import { existsSync, readFileSync, lstatSync } from 'fs';
import { dirname, isAbsolute, join, resolve } from 'path';
import { homedir } from 'os';

let loadedFiles: string[] = [];

/**
 * Load every existing env file in precedence order (see module header).
 * Returns the absolute paths that were loaded, first = highest precedence.
 */
export function loadEnvFiles(): { loaded: string[] } {
  // A multi-agent host must never silently inherit another actor's key/org
  // from the working tree or a shared HOME. An explicit profile replaces the
  // legacy dotenv search, but injected non-identity credentials still work.
  const profile = process.env.POP_ENV_FILE;
  if (profile !== undefined) {
    loadedFiles = [];
    if (!isAbsolute(profile)) throw new Error('POP_ENV_FILE must be an absolute file path.');
    let parsed: Record<string, string>;
    try {
      const stat = lstatSync(profile);
      if (!stat.isFile()) throw new Error('Not a regular file');
      parsed = dotenvParse(readFileSync(profile));
      if (parsed.POP_PRIVATE_KEY && process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
        throw new Error('Insecure mode');
      }
    } catch {
      // Do not print raw content or exception data (may contain credentials).
      throw new Error('POP_ENV_FILE must be readable and regular; key-bearing profiles must have owner-only permissions (chmod 600).');
    }
    const identityVars = ['POP_PRIVATE_KEY', 'POP_ADDRESS', 'POP_DEFAULT_CHAIN', 'POP_DEFAULT_ORG', 'POP_ORG_ID', 'POP_HAT_ID', 'POP_SUBJECT_ID', 'POP_AGENT_USERNAME', 'POP_AGENT_HOME', 'POP_BRAIN_HOME'];
    // A profile's writable state cannot be shared accidentally with another
    // actor through defaults pointing at the user's global agent directories.
    parsed.POP_AGENT_HOME ??= dirname(profile);
    parsed.POP_BRAIN_HOME ??= join(parsed.POP_AGENT_HOME, 'brain');
    for (const name of identityVars) {
      const inherited = process.env[name];
      if (inherited && inherited !== parsed[name]) {
        throw new Error(`POP_ENV_FILE conflicts with inherited ${name}; unset it before selecting the agent profile.`);
      }
    }
    // Validate conflicts before mutating any variables. In particular an
    // observer profile without a key cannot acquire one from the shell.
    for (const [name, value] of Object.entries(parsed)) {
      if (name !== 'POP_ENV_FILE' && (process.env[name] === undefined || identityVars.includes(name))) process.env[name] = value;
    }
    loadedFiles = [profile];
    return { loaded: [...loadedFiles] };
  }
  const candidates = [
    resolve(process.cwd(), '.env'),
    join(homedir(), '.pop', '.env'),
    join(homedir(), '.pop-agent', '.env'),
  ];

  const loaded: string[] = [];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    dotenvConfig({ path }); // does not override already-set vars — earlier files win
    loaded.push(path);
  }

  loadedFiles = loaded;
  return { loaded };
}

/** Paths loaded by the last loadEnvFiles() call (for diagnostics, e.g. pop config show). */
export function getLoadedEnvFiles(): string[] {
  return [...loadedFiles];
}
