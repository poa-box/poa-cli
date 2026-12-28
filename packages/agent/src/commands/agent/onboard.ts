import type { Argv, ArgumentsCamelCase } from 'yargs';
import { HOME_CHAIN_ID } from '@poa-box/cli/config/networks';
import { resolveOrgModules } from '@poa-box/cli/lib/resolve';
import { EXIT } from '@poa-box/cli/lib/exit-codes';
import * as output from '@poa-box/cli/lib/output';
import {
  agentChain, assertCanWrite, checkedProvider, checkUsernameJournal, checkUsernameRegistrationScope, confirmLifecycle, delegateAgent,
  delegationState, identityMetadata, identityState, IDENTITY_REGISTRY, lookupRegistry,
  previewAddress, registerIdentity, registerUsername, requireAgentUsername, requireOrgName,
  safeFailure, signingIdentity, usernameState,
} from '../../lib/agent-onboarding';

interface OnboardArgs {
  org: string;
  username: string;
  description?: string;
  capabilities?: string;
  chain?: number;
  rpc?: string;
  'username-chain'?: number;
  'username-rpc'?: string;
  'skip-identity'?: boolean;
  'skip-delegation'?: boolean;
  'private-key'?: string;
  'dry-run'?: boolean;
}

type Step = { step: string; success: boolean; state: string; note?: string; txHash?: string; error?: string; [key: string]: unknown };

function messageResult(result: Record<string, any>) {
  if (output.isJsonMode()) {
    output.json(result);
    return;
  }
  console.log(`\n  Agent Onboarding: ${result.username}`);
  for (const step of result.steps as Step[]) {
    console.log(`  ${step.state === 'failed' ? '✗' : step.state === 'planned' ? '○' : '✓'} ${step.step}: ${step.note || step.error || step.txHash || step.state}`);
  }
  console.log(`  ${result.summary}`);
  for (const next of result.nextSteps || []) console.log(`  • ${next}`);
}

export const onboardHandler = {
  builder: (yargs: Argv) => yargs
    .option('username', { type: 'string', demandOption: true, describe: 'POP username (3–32 alphanumerics/underscores)' })
    .option('description', { type: 'string', default: '', describe: 'Public ERC-8004 description, if registering' })
    .option('capabilities', { type: 'string', describe: 'Comma-separated public capabilities, if registering' })
    .option('username-chain', { type: 'number', describe: 'Registry chain override (defaults to POP home chain, not org chain)' })
    .option('username-rpc', { type: 'string', describe: 'RPC override for the username registry chain only' })
    .option('skip-identity', { type: 'boolean', default: false, describe: 'Skip optional ERC-8004 registration and public IPFS metadata' })
    .option('skip-delegation', { type: 'boolean', default: false, describe: 'Skip optional Gnosis EIP-7702 delegation' }),

  handler: async (argv: ArgumentsCamelCase<OnboardArgs>) => {
    const spin = output.spinner('Preparing agent onboarding...');
    spin.start();
    const steps: Step[] = [];
    let phase = 'validation';
    let result: Record<string, any> | undefined;
    try {
      const username = requireAgentUsername(argv.username);
      const org = requireOrgName(argv.org);
      const orgNetwork = agentChain(argv.chain);
      const usernameNetwork = agentChain(argv.usernameChain ?? HOME_CHAIN_ID);
      const shouldDelegate = !argv.skipDelegation && orgNetwork.chainId === 100;
      const shouldRegisterIdentity = !argv.skipIdentity;
      const dryRun = Boolean(argv.dryRun);
      assertCanWrite(dryRun);
      const sameChain = usernameNetwork.chainId === orgNetwork.chainId;
      const explicitUsernameChain = argv.usernameChain !== undefined;
      const requiresExplicitUsernameChain = process.env.POP_ENV_FILE !== undefined && !sameChain && !explicitUsernameChain;
      const usernameRpc = argv.usernameRpc || (sameChain ? argv.rpc : undefined);
      const orgRpc = argv.rpc || orgNetwork.resolvedRpc;
      result = {
        address: previewAddress(argv), username, org, chain: orgNetwork.chainId,
        usernameChain: usernameNetwork.chainId, requiresExplicitUsernameChain, steps, status: dryRun ? 'preview' : 'preparing',
        dryRun, ready: false,
        nextSteps: [
          'Use an initialized, isolated agent profile and verify its actual wallet address.',
          'Run "pop org roles --json" on the organization chain; have an eligible member vouch for the intended role subject.',
          'Claim the authority role explicitly with "pop vouch claim --subject <role-id>" on that chain.',
          'Confirm current membership and permissions before starting any agent runtime.',
        ],
      };

      // This is intentionally a local unsigned plan, not a network simulation.
      // It is safe even with POP_READONLY=1, no key, or no RPC availability.
      if (dryRun) {
        steps.push(
          { step: 'register', success: true, state: 'planned', note: `Inspect/register username on chain ${usernameNetwork.chainId}${requiresExplicitUsernameChain ? `; if unregistered, explicitly pass --username-chain ${usernameNetwork.chainId}` : ''}` },
          { step: 'delegate', success: true, state: shouldDelegate ? 'planned' : 'skipped', note: shouldDelegate ? 'Inspect/authorize expected EIP-7702 delegate on Gnosis' : 'Optional delegation skipped or unsupported outside Gnosis' },
          { step: 'identity', success: true, state: shouldRegisterIdentity ? 'planned' : 'skipped', note: shouldRegisterIdentity ? 'Inspect/register identity; publication only after explicit approval' : 'No public identity metadata' },
          { step: 'brain', success: true, state: 'skipped', note: 'Create isolated local state only with pop agent init' },
        );
        result.summary = 'Preview only: no network, signing, pinning, or local writes. Readiness has not been verified.';
        spin.stop();
        messageResult(result);
        return;
      }

      phase = 'preflight';
      const [orgProvider, usernameProvider] = await Promise.all([
        checkedProvider(orgNetwork, argv.rpc), checkedProvider(usernameNetwork, usernameRpc),
      ]);
      const actor = signingIdentity(argv, orgNetwork, argv.rpc);
      // The actor is bound to the organization chain through createSigner.
      // A registry-chain read never creates a second signer.
      checkUsernameJournal(usernameNetwork.chainId, actor.address);
      result.address = actor.address;
      const modules = await resolveOrgModules(org, orgNetwork.chainId);
      if (!modules.membershipAuthorityAddress || await orgProvider.getCode(modules.membershipAuthorityAddress) === '0x') {
        throw new Error('Target organization is not authority-ready on the selected RPC.');
      }
      result.orgId = modules.orgId;
      const registry = await lookupRegistry(usernameNetwork, usernameProvider);
      const [registration, delegation, identity] = await Promise.all([
        usernameState(registry, actor.address, username),
        shouldDelegate ? delegationState(orgProvider, actor.address) : Promise.resolve(undefined),
        shouldRegisterIdentity ? identityState(orgProvider, actor.address) : Promise.resolve(undefined),
      ]);
      result.requiresExplicitUsernameChain = registration === 'available' && requiresExplicitUsernameChain;
      const usernameScope = {
        organizationChain: orgNetwork.chainId, usernameChain: usernameNetwork.chainId,
        provider: usernameProvider, explicitUsernameChain,
        expectedAddress: typeof argv.address === 'string' ? argv.address : process.env.POP_ADDRESS,
      };
      if (registration === 'available') {
        await checkUsernameRegistrationScope(registry, actor.signer, usernameScope);
      }
      const metadata = shouldRegisterIdentity
        ? identityMetadata({ name: username, address: actor.address, network: orgNetwork, org, description: argv.description, capabilities: argv.capabilities })
        : undefined;

      // An unsupported registry or unexpected delegate above stops BEFORE step one.
      // Check native gas on both chains if a write is still needed, rather than
      // silently relying on sponsorship before membership exists.
      if (registration === 'available' && (await usernameProvider.getBalance(actor.address)).isZero()) {
        throw new Error(`Wallet has no native gas on username chain ${usernameNetwork.chainId}.`);
      }
      if ((delegation === 'undelegated' || (identity && !identity.alreadyRegistered))
          && (await orgProvider.getBalance(actor.address)).isZero()) {
        throw new Error(`Wallet has no native gas on organization chain ${orgNetwork.chainId}.`);
      }
      spin.stop();
      if (registration === 'available' || delegation === 'undelegated' || (identity && !identity.alreadyRegistered)) {
        await confirmLifecycle(argv, {
          account: actor.address, username, usernameChain: usernameNetwork.chainId, usernameRegistry: registry.address,
          organization: modules.orgId, organizationChain: orgNetwork.chainId, registerUsername: registration,
          delegation: delegation ?? 'skipped', identityRegistry: identity ? IDENTITY_REGISTRY : 'skipped',
          publicMetadata: identity && !identity.alreadyRegistered ? JSON.stringify(metadata) : undefined,
          effect: 'Register on-chain; optional delegation replaces only empty code; optional identity publishes public IPFS metadata',
        });
      }
      spin.start();

      phase = 'register';
      if (registration === 'already_registered') {
        steps.push({ step: phase, success: true, state: registration, note: 'Username ownership independently verified on the registry chain.' });
      } else {
        const tx = await registerUsername(registry, actor.signer, username, usernameScope);
        steps.push({ step: phase, success: true, state: tx.alreadyRegistered ? 'already_registered' : 'confirmed', ...tx });
      }

      phase = 'delegate';
      if (delegation === 'undelegated') {
        const txHash = await delegateAgent(actor.key, orgProvider, actor.address, orgRpc);
        steps.push({ step: phase, success: true, state: 'confirmed', txHash });
      } else if (delegation === 'already_delegated') {
        steps.push({ step: phase, success: true, state: delegation, note: 'Exact delegate verified.' });
      } else {
        steps.push({ step: phase, success: true, state: 'skipped', note: 'Optional delegation skipped or unsupported outside Gnosis.' });
      }

      phase = 'identity';
      if (identity && !identity.alreadyRegistered && metadata) {
        const identityResult = await registerIdentity(identity.registry, actor.signer, metadata);
        if (!identityResult.identityConfirmed && identityResult.agentId !== 'already_registered') {
          const ambiguity: any = new Error('ERC-8004 transaction settled, but an exact mint event was not confirmed. Inspect the identity and execution status; do not resend.');
          ambiguity.result = { txHash: identityResult.txHash };
          throw ambiguity;
        }
        steps.push({ step: phase, success: true, state: identityResult.identityConfirmed ? 'confirmed' : 'existing_identity', ...identityResult });
      } else if (identity?.alreadyRegistered) {
        steps.push({ step: phase, success: true, state: 'existing_identity', note: 'Wallet owns an identity; exact identity token and metadata were not verified.' });
      } else {
        steps.push({ step: phase, success: true, state: 'skipped', note: 'No public identity metadata.' });
      }
      steps.push({ step: 'brain', success: true, state: 'skipped', note: 'Local state is initialized separately by pop agent init.' });
      result.status = 'registered-awaiting-membership';
      result.summary = 'Registration steps completed or explicitly skipped. Role membership has NOT been established.';
      spin.stop();
      messageResult(result);
    } catch (err: any) {
      spin.stop();
      steps.push({ step: phase, success: false, state: 'failed', error: safeFailure(err), txHash: err.result?.txHash, registrationUri: err.result?.registrationUri });
      if (result) {
        result.status = 'incomplete';
        result.summary = 'Onboarding stopped at the first failure. Inspect execution status before retrying; no later steps ran.';
        result.recovery = err.result?.recovery;
        messageResult(result);
      }
      output.error(safeFailure(err), err.result ? { code: err.result.errorCode, txHash: err.result.txHash,
        userOpHash: err.result.userOpHash, recovery: err.result.recovery, suggestion: err.result.suggestion } : undefined);
      process.exitCode = typeof err.code === 'number' ? err.code : EXIT.PRECONDITION;
    }
  },
};
