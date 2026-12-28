/** Actual candidate POP rehearsal. Only invoke as a child of POP's
 * script/e2e/argus-local.sh with --confirm-disposable-local. No live RPC,
 * key files or network other than the wrapper's literal loopback test server. */
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import { getAbi } from '../packages/core/src/contracts';
import { executeContractTx } from '../packages/core/src/execute/ethers';
import { buildGovernanceProposal } from '../packages/core/src/tx/governance';
import type { ExecutionCall } from '../packages/core/src/tx/governance';
import { decodeAuthorityCreation, resolveAuthorityCreationCall, subjectReturnHash } from '../packages/core/src/governance/checked-authority';
import { readRoleContinuation } from '../packages/core/src/governance/role-continuation';
import type { SourceRef } from '../packages/core/src/data/facts';

async function main() {
  if (process.argv.length !== 3 || process.argv[2] !== '--confirm-disposable-local' || !process.env.ARGUS_LOCAL_MANIFEST) throw new Error('Use the disposable POP fixture wrapper.');
  const fixture = JSON.parse(readFileSync(process.env.ARGUS_LOCAL_MANIFEST, 'utf8'));
  assert.equal(fixture.version, 1); assert.equal(fixture.chainId, 31337);
  assert.match(fixture.rpc, /^http:\/\/127\.0\.0\.1:8545\/$/);
  const p = new ethers.providers.JsonRpcProvider(fixture.rpc, 31337); p.pollingInterval = 100;
  assert.match(String(await p.send('web3_clientVersion', [])), /anvil/i);
  assert.equal(await p.send('eth_chainId', []), '0x7a69');
  assert.equal((await p.getBlock(0)).hash, fixture.genesisHash);
  const { authority: AUTH, executor: EXEC, voting: HV } = fixture.modules;
  const actors = [fixture.actors.argus_researcher, fixture.actors.argus_critic, fixture.actors.argus_steward].map(ethers.utils.getAddress);
  const testActors = ['0x70997970C51812dc3A010C7d01b50e0d17dc79C8','0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC','0x90F79bf6EB2c4f870365E785982E1f101E93b906'];
  assert.deepEqual(actors, testActors); assert.equal(new Set([AUTH, EXEC, HV].map(x => ethers.utils.getAddress(x))).size, 3);
  const a = new ethers.Contract(AUTH, getAbi('MembershipAuthority'), p), h = new ethers.Contract(HV, getAbi('HybridVotingNew'), p);
  const e = new ethers.Contract(EXEC, getAbi('Executor'), p);
  const scope = { membershipAuthority: AUTH, executor: EXEC, hybridVoting: HV };
  assert.equal(ethers.utils.getAddress(await a.executor()), ethers.utils.getAddress(EXEC));
  assert.equal(ethers.utils.getAddress(await h.executor()), ethers.utils.getAddress(EXEC));
  assert.equal(ethers.utils.getAddress(await e.owner()), ethers.constants.AddressZero);
  assert.equal(await a.orgId(), fixture.orgId);
  assert.equal((await a.subjectCount()).toString(), '2'); assert.equal((await h.proposalsCount()).toString(), '0');
  const logs = (receipt: ethers.providers.TransactionReceipt, contract: ethers.Contract, name: string) =>
    receipt.logs.filter(log => log.address.toLowerCase() === contract.address.toLowerCase() && log.topics[0] === contract.interface.getEventTopic(name))
      .map(log => contract.interface.parseLog(log).args);
  const send = async (contract: ethers.Contract, name: string, args: unknown[], actor = actors[0]) => {
    const result = await contract.connect(p.getSigner(actor))[name](...args, { gasLimit: 3_000_000 });
    const receipt = await result.wait(); assert.equal(receipt.status, 1); return receipt as ethers.providers.TransactionReceipt;
  };
  const counts = async () => String(await a.subjectCount());
  const raw = (kind: 'Role' | 'Group', name: string, members: string[] = []): ExecutionCall =>
    ({ target: AUTH, value: '0', calldata: a.interface.encodeFunctionData(kind === 'Role' ? 'createRole' : 'createGroup',
      [name, ethers.constants.HashZero, '', kind === 'Role' ? 5 : members]) });
  const preview = async (call: ExecutionCall) => {
    const block = await p.getBlock('latest');
    const result = await resolveAuthorityCreationCall(p, scope, call, block.number);
    assert.equal(ethers.utils.getAddress(result.target), ethers.utils.getAddress(EXEC));
    const create = decodeAuthorityCreation(result, scope);
    const returned = await p.call({ from: EXEC, to: AUTH, data: call.calldata }, block.number);
    const actualId = a.interface.decodeFunctionResult(create.create.name, returned)[0].toString();
    assert.equal(create.expectedReturnHash, subjectReturnHash(actualId));
    assert.equal((await p.getBlock(block.number)).hash, block.hash);
    return { call: result, actualId };
  };
  const propose = async (call: ExecutionCall, name: string) => {
    const timing = await h.bindingTiming();
    const duration = Math.max(10, Number(await h.MIN_DURATION()), Number(timing[0]));
    assert(duration <= 1440);
    const intent = buildGovernanceProposal({ votingAddress: HV, votingAbiName: 'HybridVotingNew', title: name,
      descriptionHash: ethers.constants.HashZero, durationMinutes: duration, numOptions: 2, batches: [[call], []], hatIds: [] });
    const receipt = await send(h, intent.method, intent.args);
    const [newProposal] = logs(receipt, h, 'NewProposal'); assert(newProposal);
    const id = newProposal.id.toString();
    await send(h, 'vote', [id, [0], [100]], actors[0]);
    await send(h, 'vote', [id, [0], [100]], actors[1]);
    return { id, receipt, call };
  };
  const execute = async (proposal: Awaited<ReturnType<typeof propose>>, shouldSucceed: boolean) => {
    const [, delay] = await h.bindingTiming(), end = Number(await h.proposalEndTimestamp(proposal.id));
    const now = (await p.getBlock('latest')).timestamp, shift = Math.max(0, end + Number(delay) + 1 - now);
    assert(shift <= 172800); if (shift) { await p.send('evm_increaseTime', [shift]); await p.send('evm_mine', []); }
    const estimate = await h.connect(p.getSigner(actors[2])).estimateGas.announceWinner(proposal.id);
    let bufferedOutcome: boolean | undefined;
    if (shouldSucceed) {
      // Compare actual CLI 120% estimate to explicit gas cap on identical local
      // state. Snapshot/revert is strictly inside the disposable fixture.
      const snapshot = await p.send('evm_snapshot', []);
      try {
        const tx = await h.connect(p.getSigner(actors[2])).announceWinner(proposal.id, { gasLimit: estimate.mul(120).div(100) });
        const bufferedReceipt = await tx.wait();
        bufferedOutcome = logs(bufferedReceipt, h, 'ProposalExecuted').length === 1;
      } finally { assert(await p.send('evm_revert', [snapshot])); }
    }
    // Revert changes block/receipt identity. Use fresh provider caches for
    // the final dispatch, as a real direct CLI invocation would.
    const fresh = new ethers.providers.JsonRpcProvider(fixture.rpc, 31337); fresh.pollingInterval = 100;
    const final = await executeContractTx(h.connect(fresh.getSigner(actors[2])), 'announceWinner', [proposal.id], { gasLimit: 3_000_000 });
    assert(final.success && final.receipt, final.error);
    const receipt = final.receipt;
    console.log(JSON.stringify({ proposal: proposal.id, estimatedGas: estimate.toString(), actualGas: receipt.gasUsed.toString(), cliBufferSucceeded: bufferedOutcome }));
    if (shouldSucceed && logs(receipt, h, 'ProposalExecutionFailed').length) console.error('Unexpected proposal execution failure', logs(receipt, h, 'ProposalExecutionFailed'));
    assert.equal(logs(receipt, h, 'ProposalExecuted').length, shouldSucceed ? 1 : 0);
    assert.equal(logs(receipt, h, 'ProposalExecutionFailed').length, shouldSucceed ? 0 : 1);
    assert.equal(logs(receipt, a, 'SubjectCreated').length, shouldSucceed ? 1 : 0);
    return receipt;
  };
  // Independent canonical RPC receipts, with only a synthetic indexed view from
  // actual readback. This is not a subgraph integration test.
  async function continueRole(proposal: Awaited<ReturnType<typeof propose>>, receipt: ethers.providers.TransactionReceipt, subjectId: string, kind: 'Role' | 'Group') {
    const [created] = logs(receipt, a, 'SubjectCreated');
    assert.equal(created.subjectId.toString(), subjectId); assert.equal(created.kind, kind === 'Role' ? 0 : 1);
    assert.equal(ethers.utils.getAddress(logs(receipt, e, 'CallExecuted')[0].target), ethers.utils.getAddress(EXEC));
    const subject = await a.getSubject(subjectId); assert.equal(subject.exists, true);
    const block = await p.getBlock('latest');
    const sc = { chainId: 31337, orgId: fixture.orgId, contract: AUTH, account: actors[0], contracts: scope };
    const source: SourceRef = { ...sc, endpoint: 'fixture://index', method: 'local-continuation', indexed: true, snapshot: 'pinned',
      block: { number: String(block.number), hash: block.hash }, observedAt: block.timestamp };
    const indexed = { _meta: { block: { number: block.number, hash: block.hash } }, organization: { id: fixture.orgId,
      membershipAuthority: { id: AUTH }, hybridVoting: { id: HV }, executorContract: { id: EXEC } },
      proposals: [{ id: HV.toLowerCase() + '-' + proposal.id, proposalId: proposal.id, transactionHash: proposal.receipt.transactionHash,
        createdAtBlock: String(proposal.receipt.blockNumber), wasExecuted: true, executionFailed: false, isValid: true, winningOption: '0',
        status: 'Executed', hybridVoting: { id: HV, organization: { id: fixture.orgId } },
        batchExecutions: [{ proposalId: proposal.id, callCount: '1', transactionHash: receipt.transactionHash,
          executedAtBlock: String(receipt.blockNumber), executor: { id: EXEC } }] }] };
    const outcome = await readRoleContinuation({ scope: sc, source, rpcSource: { ...source, endpoint: fixture.rpc, indexed: false },
      query: async () => indexed, provider: p, creationTransactionHash: proposal.receipt.transactionHash, proposalId: proposal.id,
      creationCall: proposal.call, subjects: { source, coverage: { status: 'complete', receivedKeys: [], missingIds: [], failedIds: [], issues: [] },
        data: [{ subjectId: created.subjectId.toString(), kind }] }, freshness: { now: block.timestamp, maxAgeSeconds: 0 } });
    assert.equal(outcome.state, 'created');
    if (outcome.state === 'created') assert.equal(outcome.subjectId, subjectId);
    console.log(JSON.stringify({ test: kind, subjectId, proposal: proposal.id, creationTx: proposal.receipt.transactionHash, execTx: receipt.transactionHash, continuation: outcome.state }));
  }

  const bad = await propose(raw('Role', 'Raw role must revert'), 'Raw control');
  await execute(bad, false); assert.equal(await counts(), '2');
  console.log('PASS legacy raw return fails atomically on v7');
  const role = await preview(raw('Role', 'Research fellows'));
  const roleProposal = await propose(role.call, 'Create checked role');
  const roleReceipt = await execute(roleProposal, true); assert.equal(await counts(), '3');
  await continueRole(roleProposal, roleReceipt, role.actualId, 'Role');
  console.log('Checking concurrent allocation race...');
  const stale = await preview(raw('Role', 'Outdated expected ID'));
  const group = await preview(raw('Group', 'Review circle', [role.actualId]));
  assert.equal(stale.actualId, group.actualId);
  console.log('Submitting two separately reviewed local ballots...');
  const staleProposal = await propose(stale.call, 'Stale checked role');
  const groupProposal = await propose(group.call, 'Create checked group');
  const groupReceipt = await execute(groupProposal, true); assert.equal(await counts(), '4');
  await continueRole(groupProposal, groupReceipt, group.actualId, 'Group');
  assert.deepEqual((await a.groupMemberRoles(group.actualId)).map(String), [role.actualId]);
  await execute(staleProposal, false); assert.equal(await counts(), '4');
  const revised = await preview(raw('Role', 'Outdated expected ID'));
  assert.notEqual(revised.actualId, stale.actualId);
  console.log('PASS competing subject allocation invalidates exact checked return without side effects');
  console.log('PASS 4 actual proposals; 2 created subjects, 2 atomic execution failures, 2 exact continuations');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
