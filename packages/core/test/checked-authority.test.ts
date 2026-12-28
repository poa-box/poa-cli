import { describe, expect, it, vi } from 'vitest';
import { ethers } from 'ethers';
import { getAbi } from '../src/contracts';
import { composeSubjectId } from '../src/authority/ids';
import { resolveAuthorityCreationCall, decodeAuthorityCreation, subjectReturnHash } from '../src/governance/checked-authority';
import { resolveRoleCreationPlan } from '../src/governance/role-planning';

const AUTH = '0x' + '11'.repeat(20), EXEC = '0x' + '22'.repeat(20), HV = '0x' + '33'.repeat(20);
const scope = { membershipAuthority: AUTH, executor: EXEC, hybridVoting: HV };
const a = new ethers.utils.Interface(getAbi('MembershipAuthority')), e = new ethers.utils.Interface(getAbi('Executor'));
const id = composeSubjectId(AUTH, 2), raw = (method: 'createRole' | 'createGroup' = 'createRole') =>
  ({ target: AUTH, value: '0', calldata: a.encodeFunctionData(method, ['New subject', ethers.constants.HashZero, '', method === 'createRole' ? 0 : []]) });
function fixture(checked = true) {
  let returned = ethers.utils.defaultAbiCoder.encode(['uint256'], [id]), target = EXEC, self = '0x';
  const provider: any = {
    getCode: vi.fn(async () => checked ? '0x63' + e.getSighash('checkedCall').slice(2) : '0x6000'),
    getStorageAt: vi.fn(async () => ethers.constants.HashZero),
    call: vi.fn(async (tx: any, block: number) => {
      expect(block).toBe(100);
      if (tx.to === EXEC) { expect(tx.from).toBe(EXEC); return self; }
      if (tx.data === a.getSighash('executor')) return ethers.utils.defaultAbiCoder.encode(['address'], [target]);
      expect(tx.from).toBe(EXEC); return returned;
    }),
  };
  return { provider, returnValue: (value: string) => returned = value, bind: (address: string) => target = address, wrappedResult: (value: string) => self = value };
}
describe('exact read-only Executor-compatible authority proposals', () => {
  it.each(['createRole', 'createGroup'] as const)('commits exact %s native ID at the same pinned block', async method => {
    const f = fixture(), call = await resolveAuthorityCreationCall(f.provider, scope, raw(method), 100);
    expect(call.target).toBe(EXEC); expect(decodeAuthorityCreation(call, scope)).toMatchObject({ expectedReturnHash: subjectReturnHash(id), data: raw(method).calldata });
    expect(f.provider.getStorageAt.mock.calls.every((c: any[]) => c[2] === 100)).toBe(true);
    expect(f.provider.getCode).toHaveBeenCalledWith(EXEC, 100);
    expect(f.provider.call).toHaveBeenCalledTimes(4);
  });
  it('requires one explicit pinned numeric block and makes no RPC calls for latest/pending/invalid input', async () => {
    const f = fixture();
    for (const tag of [undefined,'latest','pending', NaN, Infinity, -1, 100.25]) {
      await expect(resolveAuthorityCreationCall(f.provider, scope, raw(), tag as any)).rejects.toThrow('ROLE_PINNED_BLOCK_REQUIRED');
    }
    expect(f.provider.call).not.toHaveBeenCalled(); expect(f.provider.getStorageAt).not.toHaveBeenCalled();
  });
  it('retains old raw encoding only on observed older implementation', async () => {
    const f = fixture(false), call = raw();
    expect(await resolveAuthorityCreationCall(f.provider, scope, call, 100)).toBe(call);
    expect(f.provider.call).toHaveBeenCalledTimes(2);
    f.provider.getCode.mockResolvedValue('0x');
    await expect(resolveAuthorityCreationCall(f.provider, scope, call, 100)).rejects.toThrow('ROLE_EXECUTOR_IMPLEMENTATION_UNAVAILABLE');
  });
  it('rejects wrong bindings, malformed return bytes, false checked success and stale compound prediction', async () => {
    const f = fixture();
    f.bind(HV);
    await expect(resolveAuthorityCreationCall(f.provider, scope, raw(), 100)).rejects.toThrow('ROLE_EXECUTOR_BINDING_MISMATCH');
    f.bind(EXEC); f.returnValue(ethers.utils.defaultAbiCoder.encode(['uint256'], [id]) + '00');
    await expect(resolveAuthorityCreationCall(f.provider, scope, raw(), 100)).rejects.toThrow('INVALID_SIMULATED_SUBJECT_ID');
    f.returnValue(ethers.utils.defaultAbiCoder.encode(['uint256'], [composeSubjectId(HV, 2)]));
    await expect(resolveAuthorityCreationCall(f.provider, scope, raw(), 100)).rejects.toThrow('INVALID_SIMULATED_SUBJECT_ID');
    f.returnValue(ethers.utils.defaultAbiCoder.encode(['uint256'], [id]));
    await expect(resolveAuthorityCreationCall(f.provider, scope, raw(), 100, composeSubjectId(AUTH, 3))).rejects.toThrow('SUBJECT_CREATION_RACE');
    f.wrappedResult('0x1234');
    await expect(resolveAuthorityCreationCall(f.provider, scope, raw(), 100)).rejects.toThrow('CHECKED_ROLE_CREATION_SIMULATION_FAILED');
  });
  it('does not wrap arbitrary authority methods or ambiguous targets', async () => {
    const f = fixture();
    await expect(resolveAuthorityCreationCall(f.provider, scope, { ...raw(), calldata: a.encodeFunctionData('setPaused',[true]) }, 100)).rejects.toThrow();
    await expect(resolveAuthorityCreationCall(f.provider, scope, { ...raw(), target: HV }, 100)).rejects.toThrow();
    expect(f.provider.call).not.toHaveBeenCalled();
  });
  it('the reviewed fingerprint changes for checked calldata and not legacy calldata', async () => {
    const input = { status: 'ready' as const, data: { batch: [raw()], fingerprint: 'original', createsSubject: true }, consequences: [] };
    const scoped = { chainId: 100, contract: AUTH, contracts: scope };
    expect(await resolveRoleCreationPlan(input, fixture(false).provider, scoped, 100)).toBe(input);
    const actual = await resolveRoleCreationPlan(input, fixture(true).provider, scoped, 100);
    expect(actual.status).toBe('ready');
    if (actual.status === 'ready') expect(actual.data.fingerprint).not.toBe('original');
  });
});
