/** Lifecycle regression tests. All provider and write calls are mocked; no chain or IPFS writes. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ethers } from 'ethers';

const mocks = vi.hoisted(() => ({
  provider: vi.fn(), signer: vi.fn(), resolveAddress: vi.fn(), pin: vi.fn(), tx: vi.fn(),
  query: vi.fn(), read: vi.fn(), write: vi.fn(), confirm: vi.fn(), delegate: vi.fn(),
  orgModules: vi.fn(), json: vi.fn(), success: vi.fn(), error: vi.fn(), journal: vi.fn(),
}));
const DELEGATION = '0x776ec88A88E86e38d54a985983377f1A2A25ef8b';
const ADDRESS = '0x' + 'aa'.repeat(20);
const REGISTRY = '0x' + 'bb'.repeat(20);
const AUTHORITY = '0x' + 'cc'.repeat(20);
const KEY = '0x' + '11'.repeat(32);
const ORG_ID = '0x' + 'dd'.repeat(32);
const ZERO = ethers.constants.AddressZero;

vi.mock('@poa-box/cli/lib/signer', () => ({
  createProvider: mocks.provider, createSigner: mocks.signer, resolveIdentityAddress: mocks.resolveAddress,
}));
vi.mock('@poa-box/cli/lib/ipfs', () => ({ pinJson: mocks.pin }));
vi.mock('@poa-box/cli/lib/tx', () => ({ executeTx: mocks.tx }));
vi.mock('@poa-box/cli/lib/submission-recovery', () => ({ loadSubmission: mocks.journal }));
vi.mock('@poa-box/cli/lib/sponsored', () => ({ EOA_DELEGATION: '0x776ec88A88E86e38d54a985983377f1A2A25ef8b', delegateEOA: mocks.delegate }));
vi.mock('@poa-box/cli/lib/subgraph', () => ({ query: mocks.query }));
vi.mock('@poa-box/cli/lib/contracts', () => ({ createReadContract: mocks.read, createWriteContract: mocks.write }));
vi.mock('@poa-box/cli/lib/command', () => ({ confirmWrite: mocks.confirm }));
vi.mock('@poa-box/cli/lib/resolve', () => ({ resolveOrgModules: mocks.orgModules }));
vi.mock('@poa-box/cli/lib/output', () => ({
  spinner: () => ({ start: vi.fn(), stop: vi.fn() }),
  isJsonMode: () => true, json: mocks.json, success: mocks.success, error: mocks.error,
}));

// ERC-8004 contract constructor is only used for mocked lifecycle reads.
const identity = vi.hoisted(() => ({ balanceOf: vi.fn(), connect: vi.fn() }));
vi.mock('ethers', async importOriginal => {
  const real: any = await importOriginal();
  return {
    ...real, ethers: {
      ...real.ethers,
      Contract: class {
        balanceOf = identity.balanceOf;
        connect = identity.connect;
      },
    },
  };
});

import { onboardHandler } from '../../src/commands/agent/onboard';
import { registerHandler } from '../../src/commands/agent/register';
import { delegateHandler } from '../../src/commands/agent/delegate';
import { delegationState, registerIdentity, usernameState } from '../../src/lib/agent-onboarding';

const base = { username: 'probe_agent', org: 'Argus II', chain: 100, privateKey: KEY };
let chainProviders: Record<number, any>;
let registration: any;

function assertNoWrites() {
  expect(mocks.signer).not.toHaveBeenCalled();
  expect(mocks.tx).not.toHaveBeenCalled();
  expect(mocks.delegate).not.toHaveBeenCalled();
  expect(mocks.pin).not.toHaveBeenCalled();
  expect(mocks.confirm).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('POP_READONLY', '');
  vi.stubEnv('POP_ADDRESS', '');
  delete process.env.POP_ADDRESS;
  process.exitCode = undefined;
  mocks.resolveAddress.mockReturnValue(ADDRESS);
  const provider = (chain: number) => ({
    getNetwork: vi.fn().mockResolvedValue({ chainId: chain }),
    getCode: vi.fn().mockImplementation(async (address: string) => address.toLowerCase() === ADDRESS ? '0x' : '0x6000'),
    getBalance: vi.fn().mockResolvedValue(ethers.BigNumber.from(1000)),
  });
  chainProviders = { 100: provider(100), 42161: provider(42161), 11155111: provider(11155111) };
  mocks.provider.mockImplementation((opts: any) => chainProviders[opts.chainId]);
  mocks.signer.mockImplementation((opts: any) => ({ address: ADDRESS, signer: { address: ADDRESS, provider: chainProviders[opts.chainId] } }));
  registration = {
    address: REGISTRY,
    getUsername: vi.fn().mockResolvedValue(''),
    getAddressOfUsername: vi.fn().mockResolvedValue(ZERO),
  };
  mocks.query.mockResolvedValue({ universalAccountRegistries: [{ id: REGISTRY }] });
  mocks.read.mockReturnValue(registration);
  mocks.write.mockReturnValue({ address: REGISTRY });
  mocks.orgModules.mockResolvedValue({ membershipAuthorityAddress: AUTHORITY, orgId: ORG_ID });
  mocks.confirm.mockResolvedValue(undefined);
  mocks.journal.mockReturnValue(undefined);
  mocks.tx.mockImplementation(async (_contract, method) => {
    if (method === 'registerAccount') {
      registration.getUsername.mockResolvedValue(base.username);
      registration.getAddressOfUsername.mockResolvedValue(ADDRESS);
    }
    return { success: true, txHash: 'mocked-tx' };
  });
  mocks.pin.mockResolvedValue('test-cid');
  identity.balanceOf.mockResolvedValue(ethers.BigNumber.from(0));
  identity.connect.mockReturnValue({ address: 'mocked-identity-registry' });
  mocks.delegate.mockImplementation(async () => {
    chainProviders[100].getCode.mockImplementation(async (address: string) => address.toLowerCase() === ADDRESS
      ? '0xef0100' + DELEGATION.slice(2).toLowerCase() : '0x6000');
    return 'mocked-delegation-tx';
  });
});

afterEach(() => {
  process.exitCode = undefined;
  vi.unstubAllEnvs();
});

describe('agent onboard safety and exact chain selection', () => {
  it('provides local unsigned preview in read-only mode without a provider, signer, pin or transaction', async () => {
    vi.stubEnv('POP_READONLY', '1');
    await onboardHandler.handler({ ...base, dryRun: true } as any);
    expect(mocks.provider).not.toHaveBeenCalled();
    assertNoWrites();
    expect(mocks.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'preview', ready: false, usernameChain: 42161, chain: 100 }));
  });
  it('rejects invalid usernames before any network or write work', async () => {
    await onboardHandler.handler({ ...base, username: 'probe; rm -rf /', dryRun: true } as any);
    expect(process.exitCode).not.toBeUndefined();
    expect(mocks.provider).not.toHaveBeenCalled();
    assertNoWrites();
  });
  it('blocks all live onboarding in read-only mode', async () => {
    vi.stubEnv('POP_READONLY', '1');
    await onboardHandler.handler(base as any);
    expect(mocks.provider).not.toHaveBeenCalled();
    assertNoWrites();
    expect(process.exitCode).not.toBeUndefined();
  });
  it('rejects an RPC chain mismatch before any signer, pin or transaction', async () => {
    chainProviders[100].getNetwork.mockResolvedValue({ chainId: 1 });
    await onboardHandler.handler(base as any);
    assertNoWrites();
    expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('RPC_CHAIN_MISMATCH'), undefined);
  });
  it('uses distinct username and organization RPCs; completes only registration, never asserts membership', async () => {
    await onboardHandler.handler({ ...base, rpc: 'http://org.invalid', usernameRpc: 'http://home.invalid', skipIdentity: true, skipDelegation: true } as any);
    expect(mocks.provider).toHaveBeenCalledWith({ chainId: 100, rpcUrl: 'http://org.invalid' });
    expect(mocks.provider).toHaveBeenCalledWith({ chainId: 42161, rpcUrl: 'http://home.invalid' });
    expect(mocks.query).toHaveBeenCalledWith(expect.any(String), {}, 42161);
    expect(mocks.confirm.mock.invocationCallOrder[0]).toBeLessThan(mocks.tx.mock.invocationCallOrder[0]);
    expect(mocks.tx).toHaveBeenCalledTimes(1);
    expect(mocks.tx).toHaveBeenCalledWith(expect.anything(), 'registerAccount', [base.username]);
    expect(mocks.pin).not.toHaveBeenCalled();
    expect(mocks.delegate).not.toHaveBeenCalled();
    expect(mocks.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'registered-awaiting-membership', ready: false }));
    expect(process.exitCode).toBeUndefined();
  });
  it('runs every requested mocked lifecycle step sequentially after consent and confirms the exact mint', async () => {
    mocks.tx.mockImplementation(async (_contract, method) => {
      if (method === 'registerAccount') {
        registration.getUsername.mockResolvedValue(base.username);
        registration.getAddressOfUsername.mockResolvedValue(ADDRESS);
        return { success: true, txHash: 'mocked-username' };
      }
      return { success: true, txHash: 'mocked-identity',
        logs: [{ name: 'Transfer', args: { from: ZERO, to: ADDRESS, tokenId: 42 } }] };
    });
    await onboardHandler.handler(base as any);
    const order = [
      mocks.confirm.mock.invocationCallOrder[0],
      mocks.tx.mock.invocationCallOrder[0],
      mocks.delegate.mock.invocationCallOrder[0],
      mocks.pin.mock.invocationCallOrder[0],
      mocks.tx.mock.invocationCallOrder[1],
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(mocks.json).toHaveBeenCalledWith(expect.objectContaining({
      status: 'registered-awaiting-membership', ready: false,
      steps: expect.arrayContaining([expect.objectContaining({ step: 'identity', state: 'confirmed', agentId: '42' })]),
    }));
    expect(process.exitCode).toBeUndefined();
  });
  it('retains exact username ownership on retry without a duplicate registration', async () => {
    registration.getUsername.mockResolvedValue(base.username);
    registration.getAddressOfUsername.mockResolvedValue(ADDRESS);
    await onboardHandler.handler({ ...base, skipIdentity: true, skipDelegation: true } as any);
    expect(mocks.tx).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.json).toHaveBeenCalledWith(expect.objectContaining({ steps: expect.arrayContaining([expect.objectContaining({ step: 'register', state: 'already_registered' })]) }));
  });
  it('does not mistake a different registered username for success', async () => {
    registration.getUsername.mockResolvedValue('another_name');
    await onboardHandler.handler({ ...base, skipIdentity: true, skipDelegation: true } as any);
    expect(mocks.tx).not.toHaveBeenCalled();
    expect(mocks.pin).not.toHaveBeenCalled();
    expect(mocks.delegate).not.toHaveBeenCalled();
    expect(process.exitCode).not.toBeUndefined();
  });
  it('stops after failed registration, rather than continuing with delegation and identity', async () => {
    mocks.tx.mockResolvedValue({ success: false, error: 'uncertain send', recovery: { account: ADDRESS } });
    await onboardHandler.handler(base as any);
    expect(mocks.tx).toHaveBeenCalledTimes(1);
    expect(mocks.delegate).not.toHaveBeenCalled();
    expect(mocks.pin).not.toHaveBeenCalled();
    expect(mocks.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'incomplete', ready: false, recovery: { account: ADDRESS } }));
    expect(process.exitCode).not.toBeUndefined();
  });
  it('blocks the entire live sequence if the optional requested ERC-8004 registry is absent', async () => {
    chainProviders[100].getCode.mockImplementation(async (address: string) => address.toLowerCase() === AUTHORITY ? '0x6000' : '0x');
    await onboardHandler.handler(base as any);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.tx).not.toHaveBeenCalled();
    expect(mocks.delegate).not.toHaveBeenCalled();
    expect(mocks.pin).not.toHaveBeenCalled();
    expect(process.exitCode).not.toBeUndefined();
  });
  it('does not request delegation outside Gnosis', async () => {
    await onboardHandler.handler({ ...base, chain: 11155111, usernameChain: 11155111, skipIdentity: true } as any);
    expect(mocks.provider).toHaveBeenCalledWith({ chainId: 11155111, rpcUrl: undefined });
    expect(mocks.delegate).not.toHaveBeenCalled();
    expect(mocks.json).toHaveBeenCalledWith(expect.objectContaining({ steps: expect.arrayContaining([expect.objectContaining({ step: 'delegate', state: 'skipped' })]) }));
  });
});

describe('ERC-8004 and EIP-7702 lifecycle hardening', () => {
  it('ERC-8004 standalone preview never pins, signs, or sends even when read-only', async () => {
    vi.stubEnv('POP_READONLY', '1');
    await registerHandler.handler({ name: 'probe_agent', chain: 100, dryRun: true } as any);
    expect(mocks.provider).not.toHaveBeenCalled();
    assertNoWrites();
    expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining('Unsigned registration preview'), expect.objectContaining({ dryRun: true, readinessVerified: false }));
  });
  it('blocks a real standalone identity request under read-only before any provider or signer', async () => {
    vi.stubEnv('POP_READONLY', '1');
    await registerHandler.handler({ name: 'probe_agent', chain: 100, privateKey: KEY } as any);
    expect(mocks.provider).not.toHaveBeenCalled();
    assertNoWrites();
    expect(process.exitCode).not.toBeUndefined();
  });
  it('reports standalone mint log ambiguity as nonzero with the known transaction hash, not a success', async () => {
    mocks.tx.mockResolvedValue({ success: true, txHash: 'mocked-tx', logs: [] });
    await registerHandler.handler({ name: 'probe_agent', chain: 100, privateKey: KEY } as any);
    expect(mocks.pin).toHaveBeenCalledTimes(1);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('exact identity mint event'), expect.objectContaining({ txHash: 'mocked-tx' }));
    expect(process.exitCode).not.toBeUndefined();
  });
  it('standalone delegation preview may inspect code but cannot sign, authorize, or send', async () => {
    vi.stubEnv('POP_READONLY', '1');
    await delegateHandler.handler({ chain: 100, dryRun: true } as any);
    expect(mocks.provider).toHaveBeenCalledTimes(1);
    assertNoWrites();
    expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining('read-only check'), expect.objectContaining({ dryRun: true }));
  });
  it('requires explicit confirmation before pinning metadata', async () => {
    mocks.confirm.mockRejectedValue(new Error('declined'));
    await registerHandler.handler({ name: 'probe_agent', chain: 100, privateKey: KEY } as any);
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.pin).not.toHaveBeenCalled();
    expect(mocks.tx).not.toHaveBeenCalled();
    expect(process.exitCode).not.toBeUndefined();
  });
  it('blocks new public registration pin if an old submission is unresolved', async () => {
    mocks.journal.mockReturnValue({ phase: 'unresolved' });
    await registerHandler.handler({ name: 'probe_agent', chain: 100, privateKey: KEY } as any);
    expect(mocks.pin).not.toHaveBeenCalled();
    expect(mocks.tx).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(process.exitCode).not.toBeUndefined();
  });
  it('standalone registry RPC mismatch prevents all writes', async () => {
    chainProviders[100].getNetwork.mockResolvedValue({ chainId: 1 });
    await registerHandler.handler({ name: 'probe_agent', chain: 100, rpc: 'http://wrong.invalid' } as any);
    assertNoWrites();
  });
  it('does not infer an agent ID from an unrelated Transfer event', async () => {
    const registry = { balanceOf: identity.balanceOf, connect: identity.connect };
    const signer = { address: ADDRESS, provider: chainProviders[100] };
    mocks.tx.mockResolvedValue({
      success: true, txHash: 'mocked-tx',
      logs: [{ name: 'Transfer', args: { from: ZERO, to: REGISTRY, tokenId: 42 } }],
    });
    const out = await registerIdentity(registry as any, signer as any, {} as any);
    expect(out.agentId).toBe('unknown');
    expect(out.identityConfirmed).toBe(false);
  });
  it('accepts only the exact EIP-7702 delegate, not any prefix', async () => {
    const provider = chainProviders[100];
    provider.getCode.mockResolvedValue('0xef0100' + '01'.repeat(20));
    await expect(delegationState(provider, ADDRESS)).rejects.toThrow('UNEXPECTED_ACCOUNT_CODE');
    provider.getCode.mockResolvedValue('0xef0100' + DELEGATION.slice(2).toLowerCase());
    await expect(delegationState(provider, ADDRESS)).resolves.toBe('already_delegated');
    provider.getCode.mockResolvedValue('0x');
    await expect(delegationState(provider, ADDRESS)).resolves.toBe('undelegated');
  });
  it('standalone delegation cannot silently replace another delegate', async () => {
    chainProviders[100].getCode.mockResolvedValue('0xef0100' + '01'.repeat(20));
    await delegateHandler.handler({ chain: 100, privateKey: KEY } as any);
    expect(mocks.delegate).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(process.exitCode).not.toBeUndefined();
  });
  it('checks username owner rather than trusting a nonempty string', async () => {
    registration.getUsername.mockResolvedValue(base.username);
    registration.getAddressOfUsername.mockResolvedValue(REGISTRY);
    await expect(usernameState(registration, ADDRESS, base.username)).rejects.toThrow();
  });
});
