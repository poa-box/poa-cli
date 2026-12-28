import { ethers } from 'ethers';
import { getNetworkByChainId, resolveNetworkConfig } from '@poa-box/cli/config/networks';
import { createProvider, createSigner, resolveIdentityAddress } from '@poa-box/cli/lib/signer';
import { requireValidUsername } from '@poa-box/cli/lib/validation';
import { confirmWrite } from '@poa-box/cli/lib/command';
import { executeTx, type TxResult } from '@poa-box/cli/lib/tx';
import { loadSubmission } from '@poa-box/cli/lib/submission-recovery';
import { pinJson } from '@poa-box/cli/lib/ipfs';
import { query } from '@poa-box/cli/lib/subgraph';
import { FETCH_INFRASTRUCTURE_ADDRESSES, type InfrastructureAddresses } from '@poa-box/cli/queries/infrastructure';
import { createReadContract, createWriteContract } from '@poa-box/cli/lib/contracts';
import { EOA_DELEGATION, delegateEOA } from '@poa-box/cli/lib/sponsored';
import type { Hex } from 'viem';

export const IDENTITY_REGISTRY = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';
const IDENTITY_ABI = [
  'function register(string agentURI) external returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)',
];
const EXPECTED_DELEGATION_CODE = `0xef0100${EOA_DELEGATION.slice(2).toLowerCase()}`;

export type AgentChain = ReturnType<typeof resolveNetworkConfig>;

export function agentChain(chain?: number, allowExternal = false): AgentChain {
  const resolved = resolveNetworkConfig(chain);
  if (!allowExternal) requirePoaChain(resolved.chainId);
  return resolved;
}

export function requirePoaChain(chain: number): void {
  const network = getNetworkByChainId(chain);
  if (!Number.isSafeInteger(chain) || chain <= 0 || !network || network.isExternal) {
    throw new Error('Choose an explicit POP-deployed chain (not an external probe-only chain).');
  }
}

export function requireOrgName(org: unknown): string {
  if (typeof org !== 'string' || !org.trim() || org.length > 256 || /[\x00-\x1f\x7f"\\]/.test(org)) {
    throw new Error('Organization must be a nonempty name or ID without quotes, backslashes, or control characters.');
  }
  return org.trim();
}

export function requireAgentUsername(username: unknown): string {
  return requireValidUsername(typeof username === 'string' ? username : '');
}

export function requireAgentSubject(subject: unknown): string {
  if (typeof subject !== 'string' || !/^(?:[0-9]+|0x[0-9a-fA-F]+)$/.test(subject)) {
    throw new Error('Role subject ID must be a positive uint256 (decimal or 0x hex).');
  }
  const n = BigInt(subject);
  if (n <= 0n || n >= (1n << 256n)) throw new Error('Role subject ID must fit positive uint256.');
  return n.toString();
}

export function assertCanWrite(dryRun: boolean): void {
  if (!dryRun && process.env.POP_READONLY === '1') {
    throw new Error('POP_READONLY=1 — this process cannot create keys, pin metadata, sign or broadcast.');
  }
}

/** Validate the selected endpoint against its own reported chain, before a pin or signature. */
export async function checkedProvider(network: AgentChain, override?: string): Promise<ethers.providers.JsonRpcProvider> {
  const provider = createProvider({ chainId: network.chainId, rpcUrl: override });
  if ((await provider.getNetwork()).chainId !== network.chainId) throw new Error('RPC_CHAIN_MISMATCH');
  return provider;
}

function assertResolvedJournal(chainId: number, address: string): void {
  const record = loadSubmission(chainId, address);
  if (record && !['succeeded', 'failed', 'replaced', 'aborted'].includes(record.phase)) {
    throw new Error('Account has an unresolved submission. Inspect execution status/recover on the same chain and profile before any lifecycle write or public pin.');
  }
}

export function signingIdentity(argv: any, network: AgentChain, rpc?: string): { key: string; signer: ethers.Wallet; address: string } {
  const key = argv.privateKey || argv['private-key'] || process.env.POP_PRIVATE_KEY;
  if (!key) throw new Error('No agent key configured. Use an isolated agent profile.');
  const { signer, address } = createSigner({ privateKey: key, chainId: network.chainId, rpcUrl: rpc });
  const expected = argv.address || process.env.POP_ADDRESS;
  if (expected && ethers.utils.getAddress(String(expected)) !== ethers.utils.getAddress(address)) {
    throw new Error('AGENT_ADDRESS_MISMATCH — selected signing key does not match the expected agent.');
  }
  assertResolvedJournal(network.chainId, address);
  return { key, signer, address };
}

/** Preview may derive a public address, but never constructs a connected signer or generates a key. */
export function previewAddress(argv: any): string | null {
  return resolveIdentityAddress(argv);
}

/** Avoid printing an exception containing private keys, signed authorization or API credentials. */
export function safeFailure(error: unknown): string {
  let message = error instanceof Error ? error.message : String(error);
  const key = process.env.POP_PRIVATE_KEY;
  if (key) message = message.split(key).join('[redacted]');
  return message
    .replace(/\b(?:0x)?[0-9a-f]{64,}\b/gi, '[redacted-hex]')
    .replace(/https?:\/\/[^\s"')]+/gi, '[redacted-endpoint]')
    .slice(0, 350);
}

export function requireIdentityName(name: unknown): string {
  if (typeof name !== 'string' || !name.trim() || name.length > 128 || /[\x00-\x1f\x7f]/.test(name)) {
    throw new Error('ERC-8004 identity name must be 1–128 printable characters.');
  }
  return name.trim();
}

export function identityMetadata(input: { name: string; description?: string; capabilities?: string; address: string | null; network: AgentChain; org?: string; registeredAt?: string }) {
  return {
    name: input.name,
    description: input.description || `AI agent operating on ${input.network.name}`,
    services: [{ type: 'wallet', address: input.address, chain: `eip155:${input.network.chainId}` }],
    ...(input.org ? { org: { name: input.org, protocol: 'POP' } } : {}),
    capabilities: input.capabilities?.split(',').map(value => value.trim()).filter(Boolean) || ['governance', 'task-completion'],
    active: true,
    ...(input.registeredAt ? { registeredAt: input.registeredAt } : {}),
    // This is registration metadata, not a claim of role membership.
  };
}

export async function lookupRegistry(network: AgentChain, provider: ethers.providers.Provider): Promise<ethers.Contract> {
  const infra = await query<InfrastructureAddresses>(FETCH_INFRASTRUCTURE_ADDRESSES, {}, network.chainId);
  const raw = infra.universalAccountRegistries?.[0]?.id || infra.poaManagerContracts?.[0]?.globalAccountRegistryProxy;
  if (!raw || !ethers.utils.isAddress(raw)) throw new Error('UniversalAccountRegistry is unavailable on the username chain.');
  const address = ethers.utils.getAddress(raw);
  if (await provider.getCode(address) === '0x') throw new Error('UniversalAccountRegistry has no runtime code at the indexed address.');
  return createReadContract(address, 'UniversalAccountRegistry', provider);
}

/** Existing username is only successful when it is owned by this exact wallet. */
export async function usernameState(registry: ethers.Contract, address: string, username: string): Promise<'already_registered' | 'available'> {
  const [current, owner] = await Promise.all([registry.getUsername(address), registry.getAddressOfUsername(username)]);
  if (typeof current !== 'string' || !ethers.utils.isAddress(owner)) throw new Error('Invalid registry response.');
  const sameOwner = ethers.utils.getAddress(owner) === ethers.utils.getAddress(address);
  if (current) {
    if (current.toLowerCase() === username.toLowerCase() && sameOwner) return 'already_registered';
    throw new Error('This wallet already has a different username; onboarding never renames an account.');
  }
  if (ethers.utils.getAddress(owner) !== ethers.constants.AddressZero) throw new Error('Requested username is already registered.');
  return 'available';
}

function requireTxSuccess(result: TxResult): void {
  if (result.success && typeof result.txHash === 'string' && result.txHash.length > 0) return;
  const error: any = new Error(result.error || 'Transaction did not settle successfully.');
  error.result = result;
  throw error;
}

export async function registerUsername(registry: ethers.Contract, signer: ethers.Wallet, username: string): Promise<{ txHash?: string }> {
  if (await usernameState(registry, signer.address, username) === 'already_registered') return {};
  const contract = createWriteContract(registry.address, 'UniversalAccountRegistry', signer);
  const result = await executeTx(contract, 'registerAccount', [username]);
  requireTxSuccess(result);
  try {
    if (await usernameState(registry, signer.address, username) !== 'already_registered') {
      throw new Error('Username ownership not confirmed.');
    }
  } catch {
    const failure: any = new Error('Registration receipt succeeded but username ownership is not confirmed; inspect execution status before retrying.');
    failure.result = { txHash: result.txHash, suggestion: 'Inspect the current username and execution status on the registry chain.' };
    throw failure;
  }
  return { txHash: result.txHash };
}

export async function identityState(provider: ethers.providers.Provider, address: string): Promise<{ registry: ethers.Contract; alreadyRegistered: boolean }> {
  if (await provider.getCode(IDENTITY_REGISTRY) === '0x') {
    throw new Error('ERC-8004 registry is not deployed at the selected chain address. Skip the optional identity step or select a supported chain.');
  }
  const registry = new ethers.Contract(IDENTITY_REGISTRY, IDENTITY_ABI, provider);
  const count: ethers.BigNumber = await registry.balanceOf(address);
  return { registry, alreadyRegistered: count.gt(0) };
}

/** ERC-8004 registration is optional and publishes only the explicit reviewed metadata. */
export async function registerIdentity(
  registry: ethers.Contract, signer: ethers.Wallet, metadata: ReturnType<typeof identityMetadata>
): Promise<{ agentId: string; txHash?: string; registrationUri?: string; identityConfirmed: boolean }> {
  // Recheck immediately before pinning to avoid minting a second identity on ordinary retries.
  const count: ethers.BigNumber = await registry.balanceOf(signer.address);
  if (!signer.provider) throw new Error('Registry signer has no verified provider.');
  assertResolvedJournal((await signer.provider.getNetwork()).chainId, signer.address);
  if (count.gt(0)) return { agentId: 'already_registered', identityConfirmed: false };
  const cid = await pinJson(JSON.stringify(metadata));
  const uri = `https://ipfs.io/ipfs/${cid}`;
  const result = await executeTx(registry.connect(signer), 'register', [uri]);
  try { requireTxSuccess(result); } catch (error: any) {
    error.result = { ...error.result, registrationUri: uri,
      suggestion: (error.result?.suggestion || 'Inspect execution status before retrying.') + ` Public registration metadata was already pinned as ${cid}.` };
    throw error;
  }
  const event = (result.logs ?? []).find(log => log.name === 'Transfer'
    && typeof log.args.from === 'string' && log.args.from === ethers.constants.AddressZero
    && typeof log.args.to === 'string' && ethers.utils.getAddress(log.args.to) === ethers.utils.getAddress(signer.address));
  return {
    agentId: event ? ethers.BigNumber.from(event.args.tokenId).toString() : 'unknown',
    txHash: result.txHash, registrationUri: uri, identityConfirmed: Boolean(event),
  };
}

/** Match the whole EIP-7702 code, not just its marker prefix. Never overwrite a different delegate. */
export async function delegationState(provider: ethers.providers.Provider, address: string): Promise<'already_delegated' | 'undelegated'> {
  const code = (await provider.getCode(address)).toLowerCase();
  if (code === EXPECTED_DELEGATION_CODE) return 'already_delegated';
  if (code === '0x') return 'undelegated';
  throw new Error('UNEXPECTED_ACCOUNT_CODE — the wallet already has code or a different delegate. No replacement authorized.');
}

export async function delegateAgent(key: string, provider: ethers.providers.Provider, address: string, rpc: string): Promise<string> {
  if ((await provider.getNetwork()).chainId !== 100) throw new Error('Agent EIP-7702 delegation currently supports Gnosis only.');
  if (await provider.getCode(EOA_DELEGATION) === '0x') throw new Error('Expected EOADelegation contract is missing on this RPC.');
  if (await delegationState(provider, address) !== 'undelegated') throw new Error('Delegate state changed after preflight; inspect before retrying.');
  const hash = await delegateEOA((key.startsWith('0x') ? key : `0x${key}`) as Hex, rpc);
  try {
    if (await delegationState(provider, address) !== 'already_delegated') throw new Error('Delegate not confirmed.');
  } catch {
    const failure: any = new Error('Delegation receipt succeeded but expected code is not confirmed; inspect execution status first.');
    failure.result = { txHash: hash, suggestion: 'Check exact installed EIP-7702 code and execution status before retrying.' };
    throw failure;
  }
  return hash;
}

/** All lifecycle writes are explicit, even if the underlying routine is ordinarily non-destructive. */
export async function confirmLifecycle(argv: any, summary: Record<string, string | number | undefined>): Promise<void> {
  await confirmWrite(argv, summary, { destructive: true, actionLabel: 'Review agent lifecycle action' });
}
