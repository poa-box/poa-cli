'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { spawnSync } = require('node:child_process');
const packageRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(packageRoot, '../..');
const cli = path.join(repoRoot, 'dist/index.js');

function fail(message) {
  console.error(message);
  process.exit(1);
}
if (!fs.existsSync(cli) || !fs.existsSync(path.join(packageRoot, 'dist/index.js'))) {
  fail('Build the CLI and @poa-box/agent first.');
}
const requireFromRepo = createRequire(path.join(repoRoot, 'package.json'));
const { ethers } = requireFromRepo('ethers');
const dotenv = requireFromRepo('dotenv');
const args = process.argv.slice(2);
let home = process.env.POP_AGENT_HOME || path.join(process.env.HOME || '', '.pop-agent');
let username = '';
const flags = [];
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  const [name, inline] = arg.split(/=(.*)/s, 2);
  if (name === '--help' || name === '-h') {
    console.log('Usage: yarn apply --username <name> [--home <profile>] [--username-chain <id>] [--username-rpc <url>] [--dry-run] [--skip-identity] [--skip-delegation] [--yes]');
    process.exit(0);
  }
  if (name === '--home' || name === '--username') {
    const value = inline !== undefined ? inline : args[++i];
    if (!value || value.startsWith('--')) fail(`Missing value for ${name}.`);
    if (name === '--home') home = value;
    else username = value;
    continue;
  }
  if (['--private-key', '--privateKey', '--address', '--chain', '--org', '--env-file', '--envFile'].includes(name)) {
    fail(`Do not override profile identity with ${name}; choose the correct --home.`);
  }
  flags.push(arg);
}
const profile = path.resolve(home, '.env');
let config;
try {
  const directory = fs.lstatSync(path.dirname(profile));
  if (!directory.isDirectory() || directory.isSymbolicLink() || (directory.mode & 0o077) !== 0) {
    fail('Agent profile must be a private real directory (0700). Check the selected home and restrict old profile permissions before continuing.');
  }
  const stat = fs.lstatSync(profile);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0) {
    fail('Agent .env must be a private regular file (0600 or stricter), not a symlink.');
  }
  config = dotenv.parse(fs.readFileSync(profile));
} catch {
  fail('Cannot read the isolated agent profile. Initialize a new one or check its permissions.');
}

const identityKeys = ['POP_PRIVATE_KEY', 'POP_ADDRESS', 'POP_DEFAULT_ORG', 'POP_DEFAULT_CHAIN', 'POP_AGENT_USERNAME', 'POP_SUBJECT_ID', 'POP_HAT_ID', 'POP_ORG_ID'];
for (const k of identityKeys) {
  if (process.env[k] !== undefined && process.env[k] !== config[k]) {
    fail(`Inherited ${k} does not match the isolated profile; use a clean shell.`);
  }
}
if (process.env.POP_ENV_FILE && path.resolve(process.env.POP_ENV_FILE) !== profile) fail('POP_ENV_FILE conflicts with the selected agent home.');
if (!config.POP_PRIVATE_KEY || !config.POP_DEFAULT_ORG || !config.POP_DEFAULT_CHAIN) fail('Incomplete agent profile.');
username ||= config.POP_AGENT_USERNAME || '';
if (!/^[a-zA-Z0-9_]{3,32}$/.test(username)) fail('Supply a valid --username (3–32 letters, digits, underscores).');
if (config.POP_AGENT_USERNAME && username !== config.POP_AGENT_USERNAME) fail('Username differs from the profile. Do not change an existing agent identity by accident.');

let expectedAddress;
try { expectedAddress = new ethers.Wallet(config.POP_PRIVATE_KEY).address; }
catch { fail('Invalid private key in agent profile. No secret printed.'); }
if (config.POP_ADDRESS && config.POP_ADDRESS.toLowerCase() !== expectedAddress.toLowerCase()) fail('Profile address does not match its key.');

// The key remains in the process environment rather than argv. The selected
// profile directory is the working directory even on pre-POP_ENV_FILE CLI builds.
const agentHome = path.dirname(profile);
const brainHome = path.join(agentHome, 'brain');
for (const [name, expected] of Object.entries({ POP_AGENT_HOME: agentHome, POP_BRAIN_HOME: brainHome })) {
  if (process.env[name] && path.resolve(process.env[name]) !== expected) fail(`Inherited ${name} conflicts with the selected agent home.`);
}
const env = {
  ...process.env, ...config, POP_ENV_FILE: profile, POP_AGENT_MODE: '1',
  POP_AGENT_HOME: agentHome, POP_BRAIN_HOME: brainHome,
  // Canonical runtime layout also isolates legacy paths keyed by homedir().
  ...(path.basename(agentHome) === '.pop-agent' ? { HOME: path.dirname(agentHome) } : {}),
};
if (process.env.POP_READONLY === '1' || config.POP_READONLY === '1') env.POP_READONLY = '1';
const child = spawnSync(process.execPath, [
  cli, 'agent', 'onboard',
  '--username', username, '--org', config.POP_DEFAULT_ORG, '--chain', config.POP_DEFAULT_CHAIN,
  '--address', expectedAddress, ...flags,
], { cwd: path.dirname(profile), env, stdio: 'inherit' });
process.exitCode = child.status ?? 1;
