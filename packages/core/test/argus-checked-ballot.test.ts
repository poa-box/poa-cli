import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ethers } from 'ethers';
const mocks = vi.hoisted(() => ({ read: vi.fn(), implementation: vi.fn() }));
vi.mock('../src/contracts', async original => ({ ...await original<any>(), createReadContract: mocks.read }));
vi.mock('../src/version', async original => ({ ...await original<any>(), getImplementation: mocks.implementation }));
import { getAbi } from '../src/contracts';
import { buildProposeProject, resolveCheckedProjectId } from '../src/tx/project';
import { buildGovernanceProposal } from '../src/tx/governance';
const TM = '0x' + '11'.repeat(20);
const HV = '0x' + '22'.repeat(20);
const EX = '0x' + '33'.repeat(20);
const project = {
  taskManagerAddress: TM, hybridVotingAddress: HV,
  name: 'Argus research', cap: '100', durationMinutes: 1440,
  descriptionHash: ethers.constants.HashZero,
};
describe('Executor v7 safe binding project initiation', () => {
  it.each(['0', '1', '2', '281474976710655'])('commits exact padded bytes32 returned project ID %s', expectedProjectId => {
    const intent = buildProposeProject({ ...project, executorAddress: EX, expectedProjectId });
    const batches = intent.args[4] as any;
    expect(batches[1]).toEqual([]);
    expect(batches[0][0][0]).toBe(EX);
    const decoded = new ethers.utils.Interface(getAbi('Executor')).decodeFunctionData('checkedCall', batches[0][0][2]);
    expect(decoded.target).toBe(ethers.utils.getAddress(TM));
    expect(decoded.expectedReturnHash).toBe(ethers.utils.keccak256(ethers.utils.hexZeroPad(ethers.BigNumber.from(expectedProjectId).toHexString(), 32)));
    expect(new ethers.utils.Interface(getAbi('TaskManagerNew')).parseTransaction({ data: decoded.data }).name).toBe('createProject');
  });
  it('rejects missing pair and out-of-range ID', () => {
    expect(() => buildProposeProject({ ...project, executorAddress: EX })).toThrow();
    expect(() => buildProposeProject({ ...project, executorAddress: EX, expectedProjectId: '281474976710656' })).toThrow();
  });
  it('rejects a binding vote without unrestricted explicit rejection option', () => {
    const call = { target: TM, value: 0, calldata: '0x1234' };
    const base = { votingAddress: HV, votingAbiName: 'HybridVotingNew' as const, title: 'Binding', descriptionHash: ethers.constants.HashZero, durationMinutes: 60 };
    expect(() => buildGovernanceProposal({ ...base, numOptions: 1, batches: [[call]] })).toThrow('INVALID_BINDING_BALLOT');
    expect(() => buildGovernanceProposal({ ...base, numOptions: 2, batches: [[call], [call]] })).toThrow('INVALID_BINDING_BALLOT');
    expect(() => buildGovernanceProposal({ ...base, numOptions: 2, batches: [[call], []], subjectIds: [1] })).toThrow('INVALID_BINDING_BALLOT');
    expect(() => buildGovernanceProposal({ ...base, numOptions: 2, batches: [[call], []] })).not.toThrow();
  });
});

describe('read-only checked project discovery', () => {
  let provider: any;
  let taskResult = '0x';
  beforeEach(() => {
    mocks.read.mockReset().mockImplementation((address: string) => address === HV
      ? { executor: async () => EX } : { getLensData: async () => ethers.utils.defaultAbiCoder.encode(['address'], [EX]) });
    mocks.implementation.mockReset().mockResolvedValue(EX);
    taskResult = ethers.constants.HashZero;
    provider = {
      getCode: vi.fn().mockResolvedValue(new ethers.utils.Interface(getAbi('Executor')).getSighash('checkedCall')),
      call: vi.fn().mockImplementation(async ({ to }) => to === TM ? taskResult : '0x'),
    };
  });
  it('simulates exact ID zero and the actual checked call, with no transaction', async () => {
    expect(await resolveCheckedProjectId(provider, EX, project)).toBe('0');
    const [raw, checked] = provider.call.mock.calls.map((c: any) => c[0]);
    expect(raw).toMatchObject({ from: EX, to: TM });
    expect(checked).toMatchObject({ from: EX, to: EX });
    expect(new ethers.utils.Interface(getAbi('Executor')).decodeFunctionData('checkedCall', checked.data).expectedReturnHash)
      .toBe(ethers.utils.keccak256(ethers.constants.HashZero));
  });
  it('rejects conflicting expected ID and a returned revert payload', async () => {
    await expect(resolveCheckedProjectId(provider, EX, { ...project, expectedProjectId: '1' })).rejects.toThrow('does not match');
    provider.call.mockImplementation(async ({ to }: any) => to === TM ? taskResult : '0x12345678');
    await expect(resolveCheckedProjectId(provider, EX, project)).rejects.toThrow('simulation failed');
  });
  it('rejects stale indexed Executor and preserves the legacy raw path only when checkedCall absent', async () => {
    await expect(resolveCheckedProjectId(provider, TM, project)).rejects.toThrow('differs');
    provider.getCode.mockResolvedValue('0x6000');
    await expect(resolveCheckedProjectId(provider, EX, project)).resolves.toBeUndefined();
    await expect(resolveCheckedProjectId(provider, EX, { ...project, expectedProjectId: '0' })).rejects.toThrow('lacks checkedCall');
  });
});
