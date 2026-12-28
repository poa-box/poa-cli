import type { Argv, ArgumentsCamelCase } from 'yargs';
import * as output from '@poa-box/cli/lib/output';
import { EXIT } from '@poa-box/cli/lib/exit-codes';
import {
  agentChain, assertCanWrite, checkedProvider, confirmLifecycle, identityMetadata,
  identityState, IDENTITY_REGISTRY, previewAddress, registerIdentity,
  requireIdentityName, safeFailure, signingIdentity,
} from '../../lib/agent-onboarding';

interface RegisterArgs {
  name: string;
  description?: string;
  capabilities?: string;
  chain?: number;
  rpc?: string;
  'private-key'?: string;
  'dry-run'?: boolean;
}

export const registerHandler = {
  builder: (yargs: Argv) => yargs
    .option('name', { type: 'string', demandOption: true, describe: 'Agent name' })
    .option('description', { type: 'string', default: '', describe: 'Public agent description' })
    .option('capabilities', { type: 'string', describe: 'Comma-separated public capabilities (e.g. "governance,code-review")' }),

  handler: async (argv: ArgumentsCamelCase<RegisterArgs>) => {
    const spin = output.spinner('Preparing agent ERC-8004 registration...');
    spin.start();
    try {
      const name = requireIdentityName(argv.name);
      const network = agentChain(argv.chain, true);
      assertCanWrite(Boolean(argv.dryRun));
      if (argv.dryRun) {
        const address = previewAddress(argv);
        const metadata = identityMetadata({ name, description: argv.description, capabilities: argv.capabilities, address, network, registeredAt: new Date().toISOString() });
        spin.stop();
        output.success('Unsigned registration preview (no IPFS pin, signature, or transaction)', {
          dryRun: true, address, chain: network.chainId, registry: IDENTITY_REGISTRY, metadata, cid: null, uri: null, readinessVerified: false,
        });
        return;
      }
      const provider = await checkedProvider(network, argv.rpc);
      const { signer, address } = signingIdentity(argv, network, argv.rpc);
      const { registry, alreadyRegistered } = await identityState(provider, address);
      if (alreadyRegistered) {
        spin.stop();
        output.success('Wallet already owns an ERC-8004 identity; no duplicate minted', {
          address, chain: network.chainId, registry: IDENTITY_REGISTRY, identityConfirmed: false,
          note: 'Existing identity token and metadata were not inspected.',
        });
        return;
      }
      const metadata = identityMetadata({ name, description: argv.description, capabilities: argv.capabilities, address, network, registeredAt: new Date().toISOString() });
      spin.stop();
      await confirmLifecycle(argv, {
        address, chain: network.chainId, registry: IDENTITY_REGISTRY, publicMetadata: JSON.stringify(metadata),
        effect: 'Pin registration metadata to public IPFS and submit a real on-chain transaction',
      });
      spin.start();
      const result = await registerIdentity(registry, signer, metadata);
      spin.stop();
      if (!result.identityConfirmed && result.agentId !== 'already_registered') {
        output.error('ERC-8004 transaction settled but exact identity mint event was not confirmed; inspect execution status and the registry before retrying.', {
          txHash: result.txHash, suggestion: 'Do not resend an unresolved identity registration.',
        });
        process.exitCode = EXIT.PRECONDITION;
        return;
      }
      output.success(result.identityConfirmed ? `Agent registered as #${result.agentId}` : 'Wallet already owns a registry identity; exact token and metadata not verified', {
        ...result,
        address, chain: network.chainId, registry: IDENTITY_REGISTRY,
        explorerUrl: result.txHash && network.blockExplorer ? `${network.blockExplorer}/tx/${result.txHash}` : undefined,
      });
    } catch (err: any) {
      spin.stop();
      output.error(safeFailure(err), err.result ? {
        code: err.result.errorCode, txHash: err.result.txHash, userOpHash: err.result.userOpHash,
        recovery: err.result.recovery, suggestion: err.result.suggestion,
      } : undefined);
      process.exitCode = typeof err.code === 'number' ? err.code : EXIT.USAGE;
    }
  },
};
