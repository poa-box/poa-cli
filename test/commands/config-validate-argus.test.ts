import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const state = vi.hoisted(() => ({ network: vi.fn(), block: vi.fn(), balance: vi.fn(), endpoint: vi.fn(), query: vi.fn(), json: vi.fn() }));
vi.mock('ethers', async original => {
  const mod: any = await original();
  const ethers = mod.ethers;
  class Provider {
    constructor(url: string, chain: number) { state.endpoint(url, chain); }
    getNetwork = state.network;
    getBlockNumber = state.block;
    getBalance = state.balance;
  }
  return { ...mod, ethers: { ...ethers, providers: { ...ethers.providers, JsonRpcProvider: Provider } } };
});
vi.mock('../../src/lib/subgraph', () => ({
  query: state.query, getTransportStatus: () => ({ activeTier: 'studio', summary: 'fixture' }),
}));
vi.mock('../../src/lib/output', () => ({ isJsonMode: () => true, json: state.json }));
import { ethers } from 'ethers';
import { validateHandler } from '../../src/commands/config/validate';

let env: NodeJS.ProcessEnv;
let exitCode: number | string | undefined;
const key = '0x' + '11'.repeat(32);
const address = new ethers.Wallet(key).address;
const infra = { poaManagerContracts: [{ orgDeployerProxy: '0x' + '22'.repeat(20), globalAccountRegistryProxy: '0x' + '33'.repeat(20) }], orgRegistryContracts: [{ totalOrgs: '1' }] };
beforeEach(() => {
  env = process.env; process.env = {};
  exitCode = process.exitCode; process.exitCode = undefined;
  state.network.mockReset().mockResolvedValue({ chainId: 100 });
  state.block.mockReset().mockResolvedValue(42);
  state.balance.mockReset().mockResolvedValue(ethers.utils.parseEther('1'));
  state.query.mockReset().mockResolvedValue(infra);
  state.json.mockClear();
});
afterEach(() => { process.env = env; process.exitCode = exitCode; });
describe('strict actor preflight', () => {
  it('checks an explicit endpoint, matching signer and indexed infrastructure', async () => {
    process.env.POP_PRIVATE_KEY = key;
    process.env.POP_ADDRESS = address;
    await validateHandler.handler({ chain: 100, rpc: 'http://rpc.invalid', strict: true, expectedAddress: address, requireSigner: true } as any);
    expect(process.exitCode).toBeUndefined();
    expect(state.endpoint).toHaveBeenCalledWith('http://rpc.invalid', 100);
    expect(state.json.mock.calls[0][0]).toContainEqual({ check: 'Identity', status: 'OK', detail: address });
    expect(JSON.stringify(state.json.mock.calls)).not.toContain(key);
  });
  it('fails nonzero when RPC chain or infrastructure differs', async () => {
    state.network.mockResolvedValue({ chainId: 42161 });
    state.query.mockResolvedValue({});
    await validateHandler.handler({ chain: 100, strict: true } as any);
    expect(process.exitCode).toBe(1);
    expect(state.json.mock.calls[0][0]).toEqual(expect.arrayContaining([
      expect.objectContaining({ check: 'RPC', status: 'FAIL' }), expect.objectContaining({ check: 'Subgraph', status: 'FAIL' })
    ]));
  });
  it('does not mistake a public observer for a signing actor', async () => {
    process.env.POP_ADDRESS = address;
    await validateHandler.handler({ chain: 100, strict: true, expectedAddress: address, requireSigner: true } as any);
    expect(process.exitCode).toBe(1);
  });
});
