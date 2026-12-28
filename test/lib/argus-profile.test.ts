import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { chmodSync, mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadEnvFiles } from '../../src/lib/env-load';
import { writeEnvFile } from '../../src/lib/envfile';

let dir: string;
let saved: NodeJS.ProcessEnv;
beforeEach(() => {
  saved = process.env;
  process.env = {};
  dir = mkdtempSync(join(tmpdir(), 'pop-profile-'));
});
afterEach(() => {
  process.env = saved;
  rmSync(dir, { recursive: true, force: true });
});
describe('explicit isolated actor profiles', () => {
  it('loads only the explicit profile and derives separate state homes', () => {
    const profile = join(dir, 'actor.env');
    writeEnvFile(profile, { POP_DEFAULT_CHAIN: '100', POP_ADDRESS: 'actor' });
    process.env.POP_ENV_FILE = profile;
    expect(loadEnvFiles().loaded).toEqual([profile]);
    expect(process.env.POP_AGENT_HOME).toBe(dir);
    expect(process.env.POP_BRAIN_HOME).toBe(join(dir, 'brain'));
    expect(process.env.POP_PRIVATE_KEY).toBeUndefined();
  });
  it('fails closed before inheriting a signer into an observer', () => {
    const profile = join(dir, 'observer.env');
    writeEnvFile(profile, { POP_DEFAULT_CHAIN: '100' });
    process.env.POP_PRIVATE_KEY = 'not-a-real-key';
    process.env.POP_ENV_FILE = profile;
    expect(() => loadEnvFiles()).toThrow('conflicts with inherited POP_PRIVATE_KEY');
    expect(process.env.POP_DEFAULT_CHAIN).toBeUndefined();
  });
  it('rejects conflicting actor state homes and selectors', () => {
    const profile = join(dir, 'actor.env');
    writeEnvFile(profile, { POP_DEFAULT_CHAIN: '100' });
    process.env.POP_ENV_FILE = profile;
    process.env.POP_AGENT_HOME = '/other-actor';
    expect(() => loadEnvFiles()).toThrow('conflicts with inherited POP_AGENT_HOME');
    delete process.env.POP_AGENT_HOME;
    process.env.POP_SUBJECT_ID = '23';
    expect(() => loadEnvFiles()).toThrow('conflicts with inherited POP_SUBJECT_ID');
  });
  it('rejects missing, relative, symlink and insecure key-bearing profiles', () => {
    const profile = join(dir, 'actor.env');
    process.env.POP_ENV_FILE = profile;
    expect(() => loadEnvFiles()).toThrow('readable and regular');
    process.env.POP_ENV_FILE = './relative.env';
    expect(() => loadEnvFiles()).toThrow('absolute');
    writeFileSync(profile, 'POP_PRIVATE_KEY=synthetic', { mode: 0o600 });
    // A restrictive umask can strip the read bits this negative test needs.
    chmodSync(profile, 0o644);
    process.env.POP_ENV_FILE = profile;
    expect(() => loadEnvFiles()).toThrow('owner-only');
    const link = join(dir, 'link.env');
    symlinkSync(profile, link);
    process.env.POP_ENV_FILE = link;
    expect(() => loadEnvFiles()).toThrow('readable and regular');
  });
});

describe('profile-bound signers', () => {
  it('refuses signer-key and chain overrides and mismatching observer identity', async () => {
    const { createSigner } = await import('../../src/lib/signer');
    const synthetic = '0x' + '11'.repeat(32);
    process.env.POP_ENV_FILE = join(dir, 'profile.env');
    process.env.POP_PRIVATE_KEY = synthetic;
    process.env.POP_DEFAULT_CHAIN = '100';
    expect(() => createSigner({ privateKey: 'synthetic' })).toThrow('different signing key');
    expect(() => createSigner({ chainId: 42161 })).toThrow('different chain');
    process.env.POP_ADDRESS = '0x' + '22'.repeat(20);
    expect(() => createSigner({ chainId: 100 })).toThrow('does not match');
  });
});
