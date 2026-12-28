import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ ctx: vi.fn(), confirm: vi.fn(), finish: vi.fn(), execute: vi.fn(), error: vi.fn(), contract: {} }));
vi.mock('../../src/lib/command', () => ({ getWriteContext: mocks.ctx, confirmWrite: mocks.confirm, finishWrite: mocks.finish, withIdempotency: vi.fn() }));
vi.mock('../../src/lib/tx', () => ({ executeTx: mocks.execute }));
vi.mock('../../src/lib/contracts', () => ({ createWriteContract: () => mocks.contract }));
vi.mock('../../src/lib/subgraph', () => ({ query: async () => ({ proposals: [{ status: 'Ended' }] }) }));
vi.mock('../../src/lib/output', () => ({ spinner: () => ({ start() {}, stop() {} }), error: mocks.error }));
vi.mock('../../src/commands/vote/helpers', async original => ({ ...await original<any>(), resolveProposalId: async () => 3, announceWinnerProbe: async () => ({ ok: true }) }));
import { executeHandler } from '../../src/commands/vote/execute';
import { announceHandler } from '../../src/commands/vote/announce';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.ctx.mockResolvedValue({ modules: { hybridVotingAddress: '0x'+'11'.repeat(20) }, networkName: 'fixture', orgId: 'org' });
  mocks.execute.mockResolvedValue({ success: true, dryRun: true, gasLimit: '3000000' });
});
describe('explicit vote finalization gas cap routing', () => {
  it.each([executeHandler,announceHandler])('uses directOnly and exposes reviewed gas cap for opted-in announcement', async handler => {
    await handler.handler({ org: 'org', proposal:'3', type:'hybrid', dryRun:true, gasLimit:3000000 } as any);
    expect(mocks.confirm).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ gasLimit:3000000, gasTransport: expect.stringContaining('direct EOA') }), expect.anything());
    expect(mocks.execute).toHaveBeenCalledWith(mocks.contract,'announceWinner',[3], { dryRun:true, gasLimit:3000000,directOnly:true });
  });
  it.each([executeHandler,announceHandler])('retains prior sponsor/default gas routing when omitted', async handler => {
    await handler.handler({ org: 'org', proposal:'3', type:'hybrid', dryRun:true } as any);
    expect(mocks.execute).toHaveBeenCalledWith(mocks.contract,'announceWinner',[3], { dryRun:true });
  });
});
