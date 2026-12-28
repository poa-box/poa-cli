#!/usr/bin/env npx ts-node
/**
 * Legacy local setup entrypoint. Keep one implementation of private-wallet
 * creation: the built agent init command. No automatic dependency install.
 */
import { spawnSync } from 'child_process';
import { existsSync } from 'fs';
import { resolve } from 'path';

const packageRoot = resolve(__dirname, '..');
const cli = resolve(packageRoot, '../..', 'dist/index.js');
if (!existsSync(cli) || !existsSync(resolve(packageRoot, 'dist/index.js'))) {
  console.error('Build the CLI and @poa-box/agent first, then use pop agent init.');
  process.exitCode = 1;
} else {
  const child = spawnSync(process.execPath, [cli, 'agent', 'init', ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exitCode = child.status ?? 1;
}
