import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ethers } from 'ethers';
import { getAbi } from '@poa-box/core/contracts';
import { composeSubjectId } from '@poa-box/core/authority/ids';
import { decodeAuthorityCreation, subjectReturnHash } from '@poa-box/core/governance/checked-authority';
const mocks = vi.hoisted(() => ({ ctx: vi.fn(), confirm: vi.fn(), finish: vi.fn(), execute: vi.fn() }));
vi.mock('../../src/lib/command', () => ({ getWriteContext: mocks.ctx, confirmWrite: mocks.confirm, finishWrite: mocks.finish }));
vi.mock('../../src/lib/tx', () => ({ executeTx: mocks.execute }));
import { authorityHandler } from '../../src/commands/role/authority';

const AUTH = '0x'+'11'.repeat(20), EXEC = '0x'+'22'.repeat(20), HV = '0x'+'33'.repeat(20), ORG = '0x'+'44'.repeat(32);
const scope = { membershipAuthority: AUTH, executor: EXEC, hybridVoting: HV };
const a = new ethers.utils.Interface(getAbi('MembershipAuthority')), e = new ethers.utils.Interface(getAbi('Executor'));
const methods = ['createRole','createGroup'] as const;
function handler(method: typeof methods[number]) {
  return authorityHandler({ method, governance: true, options: {}, args: () => ['New subject', ethers.constants.HashZero, '', method === 'createRole' ? 2 : []] });
}
let next: string, provider: any;
beforeEach(() => {
  vi.resetAllMocks(); next = composeSubjectId(AUTH, 2);
  provider = {
    getBlock: vi.fn(async () => ({ number: 100, hash: ethers.constants.HashZero })),
    getStorageAt: vi.fn(async () => ethers.constants.HashZero),
    getCode: vi.fn(async () => '0x63' + e.getSighash('checkedCall').slice(2)),
    call: vi.fn(async (tx: any) => tx.to === EXEC ? '0x' : tx.data === a.getSighash('executor')
      ? ethers.utils.defaultAbiCoder.encode(['address'], [EXEC]) : ethers.utils.defaultAbiCoder.encode(['uint256'], [next])),
  };
  const signer = ethers.Wallet.createRandom();
  mocks.ctx.mockResolvedValue({ provider, signer, orgId: ORG, address: signer.address,
    modules: { membershipAuthorityAddress: AUTH, executorAddress: EXEC, hybridVotingAddress: HV } });
  mocks.execute.mockResolvedValue({ success: true, dryRun: true });
});
describe('direct role and group proposal CLI adoption', () => {
  it.each(methods)('proposes the exact checked %s call and retains its outer continuation reference', async method => {
    await handler(method).handler({ duration: 60, dryRun: true });
    const [, create, args, opts] = mocks.execute.mock.calls[0];
    expect(create).toBe('createProposal'); expect(opts).toEqual({ dryRun: true });
    const call = { target: args[4][0][0][0], value: args[4][0][0][1], calldata: args[4][0][0][2] };
    expect(decodeAuthorityCreation(call, scope)).toMatchObject({ expectedReturnHash: subjectReturnHash(next), create: { name: method } });
    expect(mocks.finish.mock.calls[0][1].fields.creationCall.calldata).toBe(call.calldata);
    expect(mocks.finish.mock.calls[0][1].fields.creationCall.target).toBe(EXEC);
  });
  it('refuses a changed allocation after confirmation and broadcasts nothing', async () => {
    mocks.confirm.mockImplementation(async () => { next = composeSubjectId(AUTH,3); });
    await expect(handler('createRole').handler({ duration: 60 })).rejects.toThrow('STALE_ROLE_PLAN');
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it('keeps exact historical raw call on older observed Executor', async () => {
    provider.getCode.mockResolvedValue('0x6000');
    await handler('createRole').handler({ duration: 60, dryRun: true });
    expect(mocks.finish.mock.calls[0][1].fields.creationCall.target).toBe(AUTH);
  });
});
