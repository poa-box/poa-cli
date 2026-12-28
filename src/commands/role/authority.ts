import type { Argv } from 'yargs';
import { ethers } from 'ethers';
import { buildAuthorityAction, AuthorityMethod } from '@poa-box/core/tx/authority';
import { buildGovernanceProposal } from '@poa-box/core/tx/governance';
import { resolveAuthorityCreationCall } from '@poa-box/core/governance/checked-authority';
import { getWriteContext, confirmWrite, finishWrite } from '../../lib/command';
import { requireModule } from '../../lib/resolve';
import { executeTx } from '../../lib/tx';

export interface AuthorityActionSpec {
  method: AuthorityMethod;
  args: (a: any) => unknown[];
  governance?: boolean;
  allowGovernance?: boolean;
  destructive?: boolean;
  options: Record<string, any>;
}

/** All governance-only verbs are executable proposals; delegates have distinct explicit verbs. */
export function authorityHandler(spec: AuthorityActionSpec) {
  return {
    builder: (y: Argv) => {
      let builder = y.options(spec.options);
      if (spec.allowGovernance) builder = builder.option('governance', { type: 'boolean', default: false,
        describe: 'Propose this action for execution by organization governance' });
      if (spec.governance || spec.allowGovernance) builder = builder.option('duration', { type: 'number', default: 60, describe: 'Governance vote duration in minutes' });
      return builder;
    },
    handler: async (argv: any) => {
      const ctx = await getWriteContext(argv);
      const governance = spec.governance || (spec.allowGovernance && argv.governance);
      const address = requireModule(ctx.modules, 'membershipAuthorityAddress');
      const args = spec.args(argv);
      const action = buildAuthorityAction({ authorityAddress: address, method: spec.method, args, orgId: ctx.orgId });
      const actionArgs = args.map(arg => ethers.BigNumber.isBigNumber(arg) ? arg.toString() : arg);
      const details = JSON.stringify(actionArgs);
      let proposalTitle = `MembershipAuthority: ${spec.method} ${argv.subject ?? argv.name ?? ''}`.trim();
      while (ethers.utils.toUtf8Bytes(proposalTitle).length > 256) proposalTitle = Array.from(proposalTitle).slice(0, -1).join('');
      let intent = action;
      const raw = { target: address, value: '0', calldata: new ethers.utils.Interface(action.abi).encodeFunctionData(action.method, action.args) };
      const createsSubject = governance && ['createRole', 'createGroup'].includes(spec.method);
      const resolveCreation = async () => {
        const block = await ctx.provider.getBlock('latest');
        if (!block?.hash) throw new Error('LIVE_BLOCK_UNAVAILABLE');
        const resolved = await resolveAuthorityCreationCall(ctx.provider, { membershipAuthority: address,
          executor: requireModule(ctx.modules, 'executorAddress'), hybridVoting: requireModule(ctx.modules, 'hybridVotingAddress') }, raw, block.number);
        if ((await ctx.provider.getBlock(block.number))?.hash !== block.hash) throw new Error('STALE_ROLE_PLAN');
        return resolved;
      };
      const executionCall = createsSubject ? await resolveCreation() : raw;
      if (governance) {
        const votingAddress = requireModule(ctx.modules, 'hybridVotingAddress');
        intent = buildGovernanceProposal({
          votingAddress, votingAbiName: 'HybridVotingNew', orgId: ctx.orgId,
          title: proposalTitle, descriptionHash: ethers.constants.HashZero,
          durationMinutes: argv.duration, numOptions: 2, hatIds: [],
          batches: [[executionCall], []],
          domain: 'role', action: spec.method, summary: { authority: address, args: actionArgs },
        });
      }
      await confirmWrite(argv, { authority: address, action: spec.method, args: details, via: governance ? 'governance proposal' : 'direct authority transaction', ...(createsSubject ? { creationCall: JSON.stringify(executionCall) } : {}) },
        { destructive: spec.destructive, actionLabel: spec.method });
      if (createsSubject && JSON.stringify(await resolveCreation()) !== JSON.stringify(executionCall)) throw new Error('STALE_ROLE_PLAN');
      const contract = new ethers.Contract(intent.to, intent.abi, ctx.signer);
      const result = await executeTx(contract, intent.method, intent.args, { dryRun: argv.dryRun });
      const pending = result.logs?.find(log => log.name === 'PendingActionCreated')?.args;
      const subjectId = argv.subject ?? argv.group ?? result.logs?.find(log => log.name === 'SubjectCreated')?.args?.subjectId?.toString();
      finishWrite(result, { successMsg: governance ? 'Authority governance proposal created' : `Authority ${spec.method} completed`,
        fields: { authority: address, subjectId, hatId: subjectId, method: spec.method,
          pendingId: pending?.pendingId?.toString() ?? argv.pending, activatesAt: pending?.activatesAt?.toString(),
          proposalId: result.logs?.find(l => l.name === 'NewProposal')?.args?.id?.toString(),
          ...(governance && ['createRole', 'createGroup'].includes(spec.method) ? { phase: 'creation', account: ctx.address,
            creationCall: executionCall,
            nextStep: 'After execution, use role continuation with --creation-tx, --account and --creation-calldata to resolve the actual subject ID.' } : {}) } });
    },
  };
}
export const subjectOption = { subject: { type: 'string', demandOption: true, describe: 'Authority subject ID (adopted role IDs keep their historical value)' } };
export const userOption = { user: { type: 'string', demandOption: true, describe: 'Member wallet address' } };
export const metadataOptions = {
  name: { type: 'string', demandOption: true, describe: 'Subject name' },
  'metadata-hash': { type: 'string', default: ethers.constants.HashZero, describe: 'IPFS SHA-256 digest (bytes32)' },
  image: { type: 'string', default: '', describe: 'Image URI' },
};
