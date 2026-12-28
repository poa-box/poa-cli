import { describe, it, expect, beforeEach, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ resolve: vi.fn(), signer: vi.fn() }));
vi.mock('../../src/lib/resolve', () => ({ resolveOrgModules: mocks.resolve }));
vi.mock('../../src/lib/signer', () => ({ createSigner: mocks.signer }));
import { getWriteContext, _clearWriteContextCacheForTest } from '../../src/lib/command';
beforeEach(() => {
  _clearWriteContextCacheForTest();
  mocks.resolve.mockReset().mockResolvedValue({ orgId: 'org' });
  mocks.signer.mockReset().mockImplementation((a) => ({ ...a, address: a.privateKey, provider: a.rpcUrl }));
});
describe('write context isolation', () => {
  it('never reuses another wallet or RPC for the same org', async () => {
    const argv = { org: 'org', chain: 100, privateKey: 'synthetic-A', rpc: 'http://first.invalid' };
    const a = await getWriteContext(argv);
    const same = await getWriteContext({ ...argv });
    const b = await getWriteContext({ ...argv, privateKey: 'synthetic-B' });
    const c = await getWriteContext({ ...argv, rpc: 'http://second.invalid' });
    expect(a).toBe(same);
    expect(b.address).not.toBe(a.address);
    expect(c.provider).not.toBe(a.provider);
    expect(mocks.signer).toHaveBeenCalledTimes(3);
  });
});
