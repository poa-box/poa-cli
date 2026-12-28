import type { Argv, ArgumentsCamelCase } from 'yargs';
import { EOA_DELEGATION } from '@poa-box/cli/lib/sponsored';
import { EXIT } from '@poa-box/cli/lib/exit-codes';
import * as output from '@poa-box/cli/lib/output';
import {
  agentChain, assertCanWrite, checkedProvider, confirmLifecycle, delegateAgent,
  delegationState, previewAddress, safeFailure, signingIdentity,
} from '../../lib/agent-onboarding';

interface DelegateArgs {
  chain?: number;
  rpc?: string;
  'private-key'?: string;
  'dry-run'?: boolean;
}

export const delegateHandler = {
  builder: (yargs: Argv) => yargs,

  handler: async (argv: ArgumentsCamelCase<DelegateArgs>) => {
    const spin = output.spinner('Preparing EIP-7702 delegation...');
    spin.start();
    try {
      const network = agentChain(argv.chain);
      if (network.chainId !== 100) throw new Error('Agent EIP-7702 delegation currently supports Gnosis only.');
      assertCanWrite(Boolean(argv.dryRun));
      const address = previewAddress(argv);
      if (!address) throw new Error('Specify an agent address or configure its isolated key.');
      const provider = await checkedProvider(network, argv.rpc);
      const state = await delegationState(provider, address);
      if (state === 'already_delegated') {
        spin.stop();
        output.success('Exact EOADelegation already installed', { status: state, address, delegate: EOA_DELEGATION });
        return;
      }
      if (argv.dryRun) {
        spin.stop();
        output.success('Delegation ready (read-only check; no signature or broadcast)', {
          dryRun: true, address, delegate: EOA_DELEGATION, note: 'Would authorize EIP-7702 on Gnosis after explicit approval',
        });
        return;
      }
      const actor = signingIdentity(argv, network, argv.rpc);
      if (actor.address.toLowerCase() !== address.toLowerCase()) throw new Error('AGENT_ADDRESS_MISMATCH');
      spin.stop();
      await confirmLifecycle(argv, { account: actor.address, delegate: EOA_DELEGATION, chain: network.chainId });
      spin.start();
      const txHash = await delegateAgent(actor.key, provider, actor.address, argv.rpc || network.resolvedRpc);
      spin.stop();
      output.success('EOA delegated to exact EOADelegation', {
        address, delegate: EOA_DELEGATION, txHash,
        explorerUrl: `https://gnosisscan.io/tx/${txHash}`,
        note: 'Sponsorship requires independent org authorization and funding.',
      });
    } catch (err: any) {
      spin.stop();
      output.error(safeFailure(err), err.result ? { code: err.result.errorCode, txHash: err.result.txHash, recovery: err.result.recovery, suggestion: err.result.suggestion } : undefined);
      process.exitCode = typeof err.code === 'number' ? err.code : EXIT.USAGE;
    }
  },
};
