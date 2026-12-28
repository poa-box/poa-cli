/**
 * pop project propose — create a project via a governance vote.
 *
 * Wraps TaskManager.createProject(BootstrapProjectConfig) in a HybridVoting
 * proposal; Executor v7 checkedCall verifies the returned project ID. Use `pop project create`
 * for the direct creator-hat/executor path.
 */

import type { Argv, ArgumentsCamelCase } from 'yargs';
import { ethers } from 'ethers';
import { createWriteContract } from '../../lib/contracts';
import { executeTx } from '../../lib/tx';
import { pinJson } from '../../lib/ipfs';
import { ipfsCidToBytes32, formatAddress } from '../../lib/encoding';
import { getWriteContext, confirmWrite, finishWrite } from '../../lib/command';
import { runPreflight, checkGasBalance } from '../../lib/preflight';
import { requireModule } from '../../lib/resolve';
import { CliError } from '../../lib/errors';
import { EXIT } from '../../lib/exit-codes';
import * as output from '../../lib/output';
import { buildProposeProject, resolveCheckedProjectId } from '@poa-box/core/tx/project';
import { buildProjectMetadata, serializeProjectMetadata } from '@poa-box/core/metadata/task';
import { buildProposalMetadata, serializeProposalMetadata } from '@poa-box/core/metadata/proposal';

interface ProposeArgs {
  org: string;
  name: string;
  description?: string;
  cap: string | number;
  managers?: string;
  duration: number;
  'expected-project-id'?: string;
  chain?: number;
  rpc?: string;
  'private-key'?: string;
  'dry-run'?: boolean;
  yes?: boolean;
  preflight?: boolean;
}

function parseBigNumberList(val?: string): ethers.BigNumber[] {
  if (!val) return [];
  return val.split(',').map(s => ethers.BigNumber.from(s.trim()));
}

export const proposeHandler = {
  builder: (yargs: Argv) => yargs
    .option('name', { type: 'string', demandOption: true, describe: 'Project name' })
    .option('managers', { type: 'string', describe: 'Comma-separated project manager addresses' })
    .option('description', { type: 'string', describe: 'Project description' })
    .option('cap', { type: 'string', default: '0', describe: 'PT budget cap (0 = unlimited after governance budget approval)' })
    .option('expected-project-id', { type: 'string', describe: 'Optional exact decimal ID expected from createProject (otherwise read-only simulated). Concurrent project creation makes the old proposal revert safely.' })
    .option('duration', { type: 'number', default: 1440, describe: 'Vote duration in minutes (default 24h)' })
    .example('pop project propose --name "Research" --cap 1000', 'Propose a 1000 PT project (24h vote)')
    .epilogue('Configure project permissions with pop task perms set after creation. On Executor v7+, the projected ID is simulated and checked atomically at execution.'),

  handler: async (argv: ArgumentsCamelCase<ProposeArgs>) => {
    const spin = output.spinner('Creating project proposal...');
    spin.start();

    try {
      const ctx = await getWriteContext(argv);
      const taskManagerAddr = requireModule(ctx.modules, 'taskManagerAddress');
      const hybridVotingAddr = ctx.modules.hybridVotingAddress;
      if (!hybridVotingAddr) {
        throw new CliError('No HybridVoting found for this org', EXIT.PRECONDITION, 'This org cannot run governance proposals.');
      }

      const executorAddress = requireModule(ctx.modules, 'executorAddress');
      const projectArgs = {
        taskManagerAddress: taskManagerAddr, hybridVotingAddress: hybridVotingAddr,
        name: argv.name, cap: String(argv.cap), managers: (argv.managers ?? '').split(',').map(address => address.trim()).filter(Boolean),
        durationMinutes: argv.duration, orgId: ctx.orgId,
      };
      const expectedProjectId = await resolveCheckedProjectId(ctx.provider, executorAddress, {
        ...projectArgs, expectedProjectId: argv.expectedProjectId, metadataHash: ethers.constants.HashZero, descriptionHash: ethers.constants.HashZero,
      });
      const makeIntent = (metadataHash: string, descriptionHash: string) => buildProposeProject({
        ...projectArgs, executorAddress: expectedProjectId === undefined ? undefined : executorAddress,
        expectedProjectId, metadataHash, descriptionHash,
      });

      // Build proposal metadata
      const proposalMeta = buildProposalMetadata({
        description: `Create project "${argv.name}"${argv.description ? ': ' + argv.description : ''}. PT cap: ${argv.cap || 'unlimited'}. If this proposal passes, the project will be created automatically via execution call.`,
        optionNames: [`Create "${argv.name}"`, 'Do not create'],
        createdAt: Date.now(),
      });

      // ── Pre-flight (skippable with --no-preflight) ────────────────────
      await runPreflight(ctx.provider, [checkGasBalance(ctx.address)], { skip: !argv.preflight });
      spin.stop();

      await confirmWrite(argv, {
        project: argv.name,
        cap: Number(argv.cap) ? `${argv.cap} PT` : 'unlimited after approval',
        expectedProjectId,
        target: `TaskManager ${formatAddress(taskManagerAddr)}`,
        via: `HybridVoting proposal (${argv.duration} min vote)`,
        org: argv.org,
        chain: ctx.networkName,
      }, { actionLabel: 'Propose project creation' });

      let projectHash = ethers.constants.HashZero;
      if (argv.description && !argv.dryRun) {
        const cid = await pinJson(serializeProjectMetadata(buildProjectMetadata(argv.description)));
        projectHash = ipfsCidToBytes32(cid);
      }
      const txSpin = output.spinner('Pinning metadata + creating proposal...');
      txSpin.start();
      const proposalCid = argv.dryRun ? undefined : await pinJson(serializeProposalMetadata(proposalMeta));
      const intent = makeIntent(projectHash, proposalCid ? ipfsCidToBytes32(proposalCid) : ethers.constants.HashZero);
      const contract = createWriteContract(hybridVotingAddr, 'HybridVotingNew', ctx.signer);
      const result = await executeTx(contract, intent.method, intent.args, { dryRun: argv.dryRun });
      txSpin.stop();

      const proposalEvent = result.logs?.find(l => l.name === 'NewProposal' || l.name === 'NewHatProposal');
      const proposalId = proposalEvent?.args?.id?.toString();

      finishWrite(result, {
        successMsg: proposalId !== undefined
          ? `Project proposal #${proposalId} created — needs a vote to take effect`
          : 'Project proposal created — needs a vote to take effect',
        fields: {
          proposalId,
          project: argv.name,
          cap: argv.cap ? `${argv.cap} PT` : 'unlimited',
          voteDuration: `${argv.duration} minutes`,
          ipfsCid: proposalCid,
          expectedProjectId,
          nextStep: `pop vote cast --type hybrid --proposal ${proposalId ?? '<id>'} --options 0 --weights 100`,
        },
      });
    } catch (err: any) {
      spin.stop();
      if (err instanceof CliError) {
        output.error(err.message, { suggestion: err.suggestion });
        process.exit(err.code);
      }
      output.error(err?.message || String(err));
      process.exit(EXIT.USAGE);
    }
  },
};
