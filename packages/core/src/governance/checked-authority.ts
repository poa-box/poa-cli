import { ethers } from 'ethers';
import { getAbi } from '../contracts';
import { classifySubjectId, normalizeSubjectId } from '../authority/ids';
import { decodeCanonicalCall } from '../encoding/canonical-call';
import { getImplementation } from '../version';
import type { ExecutionCall } from '../tx/governance';

type Scope = { membershipAuthority: string; executor: string; hybridVoting: string };
export type CheckedCreationProvider = Pick<ethers.providers.Provider, 'call' | 'getStorageAt' | 'getCode'>;
const authority = () => new ethers.utils.Interface(getAbi('MembershipAuthority'));
const executor = () => new ethers.utils.Interface(getAbi('Executor'));
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Only canonical one-level wrappers targeting the bound executor and authority
 * are recognized. No arbitrary self-call or recursively nested action is trusted. */
export function decodeAuthorityCreation(call: ExecutionCall, scope: Pick<Scope, 'membershipAuthority' | 'executor'>) {
  if (!ethers.BigNumber.from(call.value).isZero()) throw new Error('EXACT_ROLE_CREATION_CALL_REQUIRED');
  let data = call.calldata, expectedReturnHash: string | undefined;
  if (same(call.target, scope.executor)) {
    const outer = decodeCanonicalCall(executor(), data);
    if (outer.name !== 'checkedCall' || !same(outer.args[0], scope.membershipAuthority)) throw new Error('EXACT_ROLE_CREATION_CALL_REQUIRED');
    data = outer.args[1]; expectedReturnHash = outer.args[2];
  } else if (!same(call.target, scope.membershipAuthority)) throw new Error('EXACT_ROLE_CREATION_CALL_REQUIRED');
  const create = decodeCanonicalCall(authority(), data);
  if (create.name !== 'createRole' && create.name !== 'createGroup') throw new Error('EXACT_ROLE_CREATION_CALL_REQUIRED');
  return { create, expectedReturnHash, data };
}
export function subjectReturnHash(id: string): string {
  return ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(['uint256'], [normalizeSubjectId(id)]));
}

/** Read-only exact simulation pinned to the same block as a reviewed plan.
 * Never infer an ID from indexed history alone. Older executors lack checkedCall
 * and retain raw encoding; v7 must return a canonical native subject ID and the
 * exact self-call must succeed too. An intervening allocation causes atomic revert. */
export async function resolveAuthorityCreationCall(
  provider: CheckedCreationProvider, scope: Scope, raw: ExecutionCall, blockTag: number,
  expectedSubjectId?: string,
): Promise<ExecutionCall> {
  if (!Number.isSafeInteger(blockTag) || blockTag < 0) throw new Error('ROLE_PINNED_BLOCK_REQUIRED');
  const { create, expectedReturnHash } = decodeAuthorityCreation(raw, scope);
  if (expectedReturnHash !== undefined || !same(raw.target, scope.membershipAuthority)) throw new Error('RAW_ROLE_CREATION_CALL_REQUIRED');
  if (![scope.membershipAuthority, scope.executor, scope.hybridVoting].every(x => ethers.utils.isAddress(x) && BigInt(x) !== 0n)
      || new Set(Object.values(scope).map(x => x.toLowerCase())).size !== 3) throw new Error('ROLE_CREATION_SCOPE_REQUIRED');
  const readExecutor = async (target: string, abiName: string) => {
    const iface = new ethers.utils.Interface(getAbi(abiName));
    const returned = await provider.call({ to: target, data: iface.encodeFunctionData('executor') }, blockTag);
    const [address] = iface.decodeFunctionResult('executor', returned);
    if (!same(returned, iface.encodeFunctionResult('executor', [address])) || !same(address, scope.executor)) throw new Error('ROLE_EXECUTOR_BINDING_MISMATCH');
  };
  const [implementation] = await Promise.all([
    getImplementation(provider, scope.executor, blockTag), readExecutor(scope.membershipAuthority, 'MembershipAuthority'),
    readExecutor(scope.hybridVoting, 'HybridVotingNew'),
  ]);
  const code = await provider.getCode(implementation, blockTag);
  if (!/^0x(?:[\da-f]{2})+$/i.test(code)) throw new Error('ROLE_EXECUTOR_IMPLEMENTATION_UNAVAILABLE');
  const iface = executor();
  if (!code.toLowerCase().includes(iface.getSighash('checkedCall').slice(2).toLowerCase())) return raw;
  const returned = await provider.call({ from: scope.executor, to: raw.target, data: raw.calldata, value: 0 }, blockTag);
  if (!/^0x[0-9a-f]{64}$/i.test(returned)) throw new Error('INVALID_SIMULATED_SUBJECT_ID');
  const [result] = authority().decodeFunctionResult(create.name, returned);
  const id = normalizeSubjectId(result.toString());
  const classification = classifySubjectId(id, scope.membershipAuthority);
  if (classification.namespace !== 'native' || classification.sequence === '0'
    || !same(returned, authority().encodeFunctionResult(create.name, [id]))) throw new Error('INVALID_SIMULATED_SUBJECT_ID');
  if (expectedSubjectId !== undefined && normalizeSubjectId(expectedSubjectId) !== id) throw new Error('SUBJECT_CREATION_RACE');
  const checked: ExecutionCall = { target: scope.executor, value: raw.value,
    calldata: iface.encodeFunctionData('checkedCall', [raw.target, raw.calldata, subjectReturnHash(id)]) };
  const checkedResult = await provider.call({ from: scope.executor, to: checked.target, data: checked.calldata, value: 0 }, blockTag);
  if (checkedResult !== '0x') throw new Error('CHECKED_ROLE_CREATION_SIMULATION_FAILED');
  return checked;
}
