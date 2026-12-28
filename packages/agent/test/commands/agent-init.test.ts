/** Real built-binary smoke checks: disposable local keys, no RPC/chain/IPFS calls. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, existsSync, readFileSync, statSync, symlinkSync, mkdirSync, readdirSync, rmSync, chmodSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { spawnSync } from 'child_process';
import { ethers } from 'ethers';
import { createRequire } from 'module';

const repo = resolve(__dirname, '../../../..');
const cli = join(repo, 'dist/index.js');
const agentScripts = join(repo, 'packages/agent/scripts');
const dotenv = createRequire(join(repo, 'package.json'))('dotenv');
let temp: string;
let env: NodeJS.ProcessEnv;

function cliRun(args: string[], override: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [cli, ...args], { cwd: temp, env: { ...env, ...override }, encoding: 'utf8', timeout: 20_000 });
}

function wrapper(script: string, args: string[], override: NodeJS.ProcessEnv = {}) {
  return spawnSync('bash', [join(agentScripts, script), ...args], { cwd: temp, env: { ...env, ...override }, encoding: 'utf8', timeout: 20_000 });
}

beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), 'poa-agent-init-test-'));
  env = { PATH: process.env.PATH, HOME: temp, LANG: 'C', NODE_ENV: 'test', NO_COLOR: '1' };
});
afterEach(() => rmSync(temp, { recursive: true, force: true }));

function makeProfile(home: string) {
  return cliRun(['agent', 'init', '--org', 'Argus II # demo', '--chain', '100', '--username', 'probe_agent', '--home', home, '--json']);
}

describe('isolated agent init and legacy profile wrappers', () => {
  it('creates only private files, exact distinct identity, and refuses to replace an existing key', () => {
    const home = join(temp, 'a', '.pop-agent');
    const first = makeProfile(home);
    expect(first.status, first.stderr).toBe(0);
    const result = JSON.parse(first.stdout);
    const file = join(home, '.env');
    const original = readFileSync(file, 'utf8');
    const parsed = dotenv.parse(original);
    expect(parsed.POP_DEFAULT_ORG).toBe('Argus II # demo');
    expect(parsed.POP_AGENT_USERNAME).toBe('probe_agent');
    expect(new ethers.Wallet(parsed.POP_PRIVATE_KEY).address).toBe(result.address);
    expect(parsed.POP_ADDRESS).toBe(result.address);
    expect(statSync(home).mode & 0o777).toBe(0o700);
    for (const name of result.files) expect(statSync(name).mode & 0o777).toBe(0o600);
    // Check without putting the secret into a test failure or an assertion diagnostic.
    expect((first.stdout + first.stderr).includes(parsed.POP_PRIVATE_KEY)).toBe(false);
    const other = makeProfile(join(temp, 'b', '.pop-agent'));
    expect(other.status, other.stderr).toBe(0);
    expect(JSON.parse(other.stdout).address).not.toBe(result.address);
    const duplicate = makeProfile(home);
    expect(duplicate.status).not.toBe(0);
    expect(readFileSync(file, 'utf8') === original).toBe(true);
  });

  it('creates an explicit root profile and uses its verified address for cross-chain agent preview', () => {
    const profile=join(temp,'root-actor','actor.env');
    const created=cliRun(['init','--profile-file',profile,'--generate-key','--chain','100','--org','Argus II','--no-show-mnemonic','--json']);
    expect(created.status,created.stderr).toBe(0);
    const result=JSON.parse(created.stdout),config=dotenv.parse(readFileSync(profile,'utf8'));
    expect(config.POP_ADDRESS).toBe(result.wallet);
    expect(new ethers.Wallet(config.POP_PRIVATE_KEY).address).toBe(result.wallet);
    expect(result.mnemonic).toBeNull();
    expect((created.stdout+created.stderr).includes(config.POP_PRIVATE_KEY)).toBe(false);
    const preview=cliRun(['agent','onboard','--username','probe_agent','--org','Argus II','--chain','100','--username-chain','42161',
      '--skip-identity','--skip-delegation','--dry-run','--json'],{POP_ENV_FILE:profile,POP_READONLY:'1'});
    expect(preview.status,preview.stderr).toBe(0);
    expect(JSON.parse(preview.stdout)).toMatchObject({address:result.wallet,usernameChain:42161,chain:100,status:'preview',requiresExplicitUsernameChain:false});
  });

  it('never follows a symlink or injects environment lines', () => {
    const target = join(temp, 'target');
    mkdirSync(target, { mode: 0o700 });
    symlinkSync(target, join(temp, 'link'));
    expect(makeProfile(join(temp, 'link')).status).not.toBe(0);
    expect(readdirSync(target)).toEqual([]);
    const injected = join(temp, 'injected');
    const result = cliRun(['agent', 'init', '--org', 'Bad\nPOP_PRIVATE_KEY=bad', '--chain', '100', '--home', injected, '--json']);
    expect(result.status).not.toBe(0);
    expect(existsSync(injected)).toBe(false);
  });

  it('supports no-write dry-run even in read-only mode and refuses live key creation there', () => {
    const home = join(temp, 'dry');
    const args = ['agent', 'init', '--org', 'Argus II', '--chain', '100', '--home', home, '--json'];
    expect(cliRun(args, { POP_READONLY: '1' }).status).not.toBe(0);
    const preview = cliRun([...args, '--dry-run'], { POP_READONLY: '1' });
    expect(preview.status, preview.stderr).toBe(0);
    expect(JSON.parse(preview.stdout)).toMatchObject({ dryRun: true, address: null, files: [] });
    expect(existsSync(home)).toBe(false);
  });

  it('binds an explicitly expected public organization ID before local key creation', () => {
    const home = join(temp, 'bound');
    const orgId = ethers.utils.id('argus-ii');
    const args = ['agent','init','--org','Argus II','--chain','100','--home',home,'--json'];
    expect(cliRun([...args,'--org-id','0x1234']).status).not.toBe(0);
    expect(cliRun([...args,'--org-id',ethers.constants.HashZero]).status).not.toBe(0);
    const preview=cliRun([...args,'--org-id',orgId,'--dry-run']);
    expect(preview.status,preview.stderr).toBe(0);
    expect(JSON.parse(preview.stdout)).toMatchObject({orgId,dryRun:true,address:null});
    expect(existsSync(home)).toBe(false);
    const real=cliRun([...args,'--org-id',orgId]);
    expect(real.status,real.stderr).toBe(0);
    const config=dotenv.parse(readFileSync(join(home,'.env'),'utf8'));
    expect(JSON.parse(real.stdout)).toMatchObject({orgId,address:config.POP_ADDRESS});
    expect(config.POP_ORG_ID).toBe(orgId);
  });

  it('legacy onboard/apply operate on the selected profile and do not force a write', () => {
    const home = join(temp, 'actor', '.pop-agent');
    const args = ['--username', 'probe_agent', '--org', 'Argus II', '--chain', '100', '--home', home, '--json'];
    const preview = wrapper('onboard.sh', [...args, '--dry-run'], { POP_READONLY: '1' });
    expect(preview.status, preview.stderr).toBe(0);
    expect(existsSync(home)).toBe(false);
    const local = wrapper('onboard.sh', args);
    expect(local.status, local.stderr).toBe(0);
    const address = JSON.parse(local.stdout).address;
    const applyArgs = ['--home', home, '--username', 'probe_agent', '--skip-identity', '--skip-delegation', '--dry-run', '--json'];
    const result = wrapper('apply.sh', applyArgs, { POP_READONLY: '1' });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ address, username: 'probe_agent', usernameChain: 42161, chain: 100, status: 'preview', ready: false, requiresExplicitUsernameChain:true });
    const explicit = wrapper('apply.sh', [...applyArgs, '--username-chain', '42161'], { POP_READONLY:'1' });
    expect(explicit.status, explicit.stderr).toBe(0);
    expect(JSON.parse(explicit.stdout)).toMatchObject({address, chain:100, usernameChain:42161, requiresExplicitUsernameChain:false});
    expect(wrapper('apply.sh', applyArgs, { POP_DEFAULT_ORG: 'Wrong org' }).status).not.toBe(0);
    expect(wrapper('apply.sh', [...applyArgs, '--chain', '42161']).status).not.toBe(0);
    chmodSync(join(home, '.env'), 0o644);
    expect(wrapper('apply.sh', applyArgs).status).not.toBe(0);
  });
});
