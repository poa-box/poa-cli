/**
 * pop project create — create a project directly on the TaskManager.
 *
 * Gate — VERIFIED against contracts origin/main src/TaskManager.sol:
 * createProject(BootstrapProjectConfig) calls _requireCreator(), so a
 * creator subject member or the executor can send this as a direct tx (no
 * governance needed; use `pop project propose` for the governance path).
 * Permissions are not pre-checked — masks are not readable per-wearer
 * on-chain, so a decoded Unauthorized revert is the authority.
 */

import type { Argv, ArgumentsCamelCase } from 'yargs';
import { ethers } from 'ethers';
import { createWriteContract } from '../../lib/contracts';
import { executeTx } from '../../lib/tx';
import { pinJson } from '../../lib/ipfs';
import { stringToBytes, ipfsCidToBytes32 } from '../../lib/encoding';
import { getWriteContext, confirmWrite, finishWrite } from '../../lib/command';
import { runPreflight, checkGasBalance } from '../../lib/preflight';
import { requireModule } from '../../lib/resolve';
import { CliError } from '../../lib/errors';
import { EXIT } from '../../lib/exit-codes';
import * as output from '../../lib/output';
import { encodeProjectStructRaw } from '@poa-box/core/tx/project';
import { buildProjectMetadata, serializeProjectMetadata } from '@poa-box/core/metadata/task';

interface CreateArgs {
  org: string;
  name: string;
  cap: string | number;
  managers?: string;
  description?: string;
  'bounty-tokens'?: string;
  'bounty-caps'?: string;
  chain?: number;
  rpc?: string;
  'private-key'?: string;
  'dry-run'?: boolean;
  yes?: boolean;
  preflight?: boolean;
}

function parseCommaList(val?: string): string[] {
  if (!val) return [];
  return val.split(',').map(s => s.trim()).filter(Boolean);
}

function parseBigNumberList(val?: string): ethers.BigNumber[] {
  if (!val) return [];
  return val.split(',').map(s => ethers.BigNumber.from(s.trim()));
}

export const createHandler = {
  builder: (yargs: Argv) => yargs
    .option('name', { type: 'string', demandOption: true, describe: 'Project name' })
    .option('cap', { type: 'string', default: '0', describe: 'PT cap (0 = approved unlimited for budget authority, otherwise unfunded)'  })
    .option('managers', { type: 'string', describe: 'Comma-separated project manager addresses' })
    .option('description', { type: 'string', describe: 'Project description' })
    .option('bounty-tokens', { type: 'string', describe: 'Comma-separated bounty token addresses' })
    .option('bounty-caps', { type: 'string', describe: 'Comma-separated bounty caps (wei)' })
    .example('pop project create --name "Protocol Work" --cap 500', 'Create a project with a 500 PT budget cap')
    .epilogue('Configure project permissions with pop task perms set after creation.'),

  handler: async (argv: ArgumentsCamelCase<CreateArgs>) => {
    const spin = output.spinner('Preparing project...');
    spin.start();

    try {
      const ctx = await getWriteContext(argv);
      const taskManagerAddress = requireModule(ctx.modules, 'taskManagerAddress');

      const managers = parseCommaList(argv.managers);
      const projectStruct = encodeProjectStructRaw({ taskManagerAddress, name: argv.name,
        capRaw: ethers.utils.parseUnits(String(argv.cap), 18).toString(), managers,
        bountyTokens: parseCommaList(argv.bountyTokens as string),
        bountyCapsRaw: parseBigNumberList(argv.bountyCaps as string).map(cap => cap.toString()) });
      let metaCid: string | undefined;

      // ── Pre-flight (skippable with --no-preflight) ────────────────────
      await runPreflight(ctx.provider, [checkGasBalance(ctx.address)], { skip: !argv.preflight });
      spin.stop();

      await confirmWrite(argv, {
        project: argv.name,
        cap: Number(argv.cap) ? `${argv.cap} PT` : 'zero (unlimited only after budget approval)',
        managers: managers.length ? managers.join(', ') : undefined,
        org: argv.org,
        chain: ctx.networkName,
      }, { actionLabel: 'About to create project' });

      if (argv.description && !argv.dryRun) {
        metaCid = await pinJson(serializeProjectMetadata(buildProjectMetadata(argv.description)));
        projectStruct[1] = ipfsCidToBytes32(metaCid);
      }
      const txSpin = output.spinner('Creating project...');
      txSpin.start();
      const contract = createWriteContract(taskManagerAddress, 'TaskManagerNew', ctx.signer);
      const result = await executeTx(contract, 'createProject', [projectStruct], { dryRun: argv.dryRun });
      txSpin.stop();

      const projectEvent = result.logs?.find(l => l.name === 'ProjectCreated');
      const projectId = projectEvent?.args?.id?.toString();
      finishWrite(result, {
        successMsg: 'Project created',
        fields: {
          projectId,
          project: argv.name,
          cap: Number(argv.cap) ? `${argv.cap} PT` : 'zero (unlimited only after budget approval)',
          ipfsCid: metaCid,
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
