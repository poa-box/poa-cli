/**
 * EIP-7702 Gas Sponsorship
 *
 * Uses the org PaymasterHub to sponsor agent transaction gas.
 * Flow: Agent EOA → EIP-7702 delegation → UserOp via Pimlico bundler → PaymasterHub pays gas.
 *
 * Based on the poa-frontend EOA7702TransactionManager + userOpBuilder implementation.
 *
 * Prerequisites:
 * - Agent registered in UniversalAccountRegistry
 * - Agent wears a hat in the org
 * - `pimlicoApiKey` or `bundlerUrl` provided via SponsoredSendOptions
 *   (the CLI passes PIMLICO_API_KEY / POP_BUNDLER_URL from env)
 */

import {
  createPublicClient,
  createWalletClient,
  http,
  encodeFunctionData,
  pad,
  type Hex,
  type Address,
  type Abi,
} from 'viem';
import { gnosis } from 'viem/chains';
import { encodeSponsorshipPayload, SUBJECT_TYPE } from '../sponsorship/codec';
import { hashUserOperationV07 } from '../accounts/userop-v07';
import { decodeUserOperationOutcome, OperationReceipt, UserOperationOutcome } from './outcome';
import { SponsoredSubmissionError, SponsoredSubmission } from '../sponsorship-config';
export { SponsoredSubmissionError } from '../sponsorship-config';
export type { SponsoredSubmission } from '../sponsorship-config';
import { privateKeyToAccount } from 'viem/accounts';
import { createPimlicoClient } from 'permissionless/clients/pimlico';
import {
  entryPoint07Abi,
  type EntryPointVersion,
} from 'viem/account-abstraction';

import { EOA_DELEGATION, ENTRY_POINT } from '../accounts/constants';
export { EOA_DELEGATION, ENTRY_POINT } from '../accounts/constants';

// Contract address (Gnosis)
export const PAYMASTER_HUB = '0xdEf1038C297493c0b5f82F0CDB49e929B53B4108' as Address;

const GAS_BUFFER_PERCENT = 10n;
const DUMMY_ECDSA_SIGNATURE = ('0x' + 'ff'.repeat(65)) as Hex;

/**
 * Options for sendSponsored. Bundler routing is injected here — core never
 * reads env. The CLI maps POP_BUNDLER_URL → bundlerUrl and
 * PIMLICO_API_KEY → pimlicoApiKey.
 *
 * Canonical home is sponsorship-config (kept viem-free so the plain-EOA
 * executor's TxOptions can reference it); re-exported here for back-compat.
 */
export type { SponsoredSendOptions } from '../sponsorship-config';
import type { SponsoredSendOptions } from '../sponsorship-config';

/**
 * Encode paymaster data for the PaymasterHub.
 * Format: version(1) | orgId(32) | subjectType=0x01(1) | hatId(32) | ruleId(4) | mailboxCommit(8)
 * Total: 78 bytes (must match frontend encoding exactly)
 */
export function encodePaymasterData(orgId: Hex, hatId: bigint): Hex {
  // The historical wrapper accepts short Hex org IDs. The generic codec remains bytes32-strict.
  if (!/^0x[\da-fA-F]{0,64}$/.test(orgId)) throw new Error('orgId must be Hex of at most 32 bytes');
  return encodeSponsorshipPayload({ orgId: pad(orgId, { size: 32 }), subjectType: SUBJECT_TYPE.HAT, subjectId: hatId }) as Hex;
}

/**
 * Check if an EOA has already delegated to EOADelegation.
 */
export async function isDelegated(address: Address, rpcUrl?: string): Promise<boolean> {
  const client = createPublicClient({
    chain: gnosis,
    transport: http(rpcUrl || 'https://rpc.gnosischain.com'),
  });

  const code = await client.getCode({ address });
  return typeof code === 'string' && code.toLowerCase() === `0xef0100${EOA_DELEGATION.slice(2).toLowerCase()}`;
}

/**
 * Sign EIP-7702 authorization to delegate EOA to EOADelegation contract.
 * This is a one-time setup — after delegation, the EOA can receive UserOps.
 */
export interface DelegationPrepared {
  chainId: number; account: Address; nonce: string; fromBlock: string;
  authorizationList: readonly { chainId: number; address: Address; nonce: number; yParity: number; r: Hex; s: Hex }[];
}
export interface DelegationSendOptions {
  /** Awaited before dispatch. A persistence failure prevents sending. */
  onPrepared?: (prepared: DelegationPrepared) => void | Promise<void>;
  onSubmitted?: (hash: Hex) => void | Promise<void>;
}
export async function delegateEOA(privateKey: Hex, rpcUrl?: string, options?: DelegationSendOptions): Promise<Hex> {
  const account = privateKeyToAccount(privateKey);
  const walletClient = createWalletClient({
    account,
    chain: gnosis,
    transport: http(rpcUrl || 'https://rpc.gnosischain.com'),
  });

  const publicClient = createPublicClient({ chain: gnosis, transport: http(rpcUrl || 'https://rpc.gnosischain.com') });
  const [chainId, nonce, fromBlock] = await Promise.all([
    publicClient.getChainId(), publicClient.getTransactionCount({ address: account.address, blockTag: 'pending' }), publicClient.getBlockNumber(),
  ]);
  if (chainId !== gnosis.id) throw new Error('Delegation RPC chain mismatch');
  if (!Number.isSafeInteger(nonce) || nonce < 0 || !Number.isSafeInteger(nonce + 1)) throw new Error('Exact delegation nonce is unavailable');
  const authorization = await walletClient.signAuthorization({
    contractAddress: EOA_DELEGATION, executor: 'self', chainId, nonce: nonce + 1,
  });
  if (authorization.chainId !== chainId || authorization.nonce !== nonce + 1 || authorization.address.toLowerCase() !== EOA_DELEGATION.toLowerCase()) throw new Error('Delegation authorization does not match the selected chain, delegate and nonce');
  const normalizedAuthorization = { address: authorization.address, chainId: authorization.chainId, nonce: authorization.nonce,
    r: authorization.r, s: authorization.s, yParity: authorization.yParity ?? Number(authorization.v - 27n) };
  await options?.onPrepared?.({ chainId, account: account.address, nonce: String(nonce), fromBlock: fromBlock.toString(), authorizationList: [normalizedAuthorization] });
  const hash = await walletClient.sendTransaction({
    authorizationList: [authorization], nonce, to: account.address, data: '0x' as Hex, value: 0n,
  });
  await options?.onSubmitted?.(hash);

  return hash;
}

function applyBuffer(value: bigint): bigint {
  return (BigInt(value) * (100n + GAS_BUFFER_PERCENT)) / 100n;
}

/**
 * Compute the UserOp hash per EIP-4337 v0.7 (PackedUserOperation) spec.
 * Ported from poa-frontend userOpBuilder.js getUserOpHash().
 */
export function getUserOpHash(userOp: any, entryPoint: Address, chainId: number): Hex {
  return hashUserOperationV07(userOp, entryPoint, chainId);
}

/**
 * Send a sponsored transaction via Pimlico bundler.
 * The PaymasterHub pays for gas — agent pays nothing.
 *
 * Follows the same flow as poa-frontend EOA7702TransactionManager:
 * 1. Encode call in EOADelegation.execute() wrapper
 * 2. Build UserOp with paymaster data and dummy signature
 * 3. Estimate gas via bundler
 * 4. Compute UserOp hash (EIP-4337 v0.7 packed format)
 * 5. Sign with wallet (ECDSA via signMessage — EIP-191 prefix)
 * 6. Submit to bundler and wait for receipt
 */
export async function sendSponsored(
  privateKey: Hex,
  to: Address,
  data: Hex,
  orgId: Hex,
  hatId: bigint,
  options?: SponsoredSendOptions
): Promise<{ txHash: Hex; userOpHash: Hex }> {
  let submission: SponsoredSubmission = { phase: 'pre-submit', entryPoint: ENTRY_POINT, chainId: gnosis.id };
  try {
  // Task #425: bundlerUrl (CLI: POP_BUNDLER_URL) for self-hosted bundler support.
  // When set, uses the local bundler (e.g. Skandha at localhost:14337).
  // When unset, falls back to Pimlico. Zero-downtime migration path.
  const bundlerOverride = options?.bundlerUrl;
  const apiKey = bundlerOverride ? null : options?.pimlicoApiKey;
  if (!bundlerOverride && !apiKey) {
    throw new Error('Set bundlerUrl (env: POP_BUNDLER_URL) for self-hosted bundler or pimlicoApiKey (env: PIMLICO_API_KEY) for Pimlico. See reports/research/self-hosted-bundler-research.md.');
  }

  const rpcUrl = options?.rpcUrl || 'https://rpc.gnosischain.com';
  const account = privateKeyToAccount(privateKey);
  const pimlicoUrl = bundlerOverride || `https://api.pimlico.io/v2/${gnosis.id}/rpc?apikey=${apiKey}`;

  // Check delegation
  const delegated = await isDelegated(account.address, rpcUrl);
  if (!delegated) {
    throw new Error(
      `EOA ${account.address} not delegated to EOADelegation. ` +
      `Run 'pop agent delegate' first to set up EIP-7702 delegation.`
    );
  }

  const walletClient = createWalletClient({
    account,
    chain: gnosis,
    transport: http(rpcUrl),
  });

  const publicClient = createPublicClient({
    chain: gnosis,
    transport: http(rpcUrl),
  });

  const pimlicoClient = createPimlicoClient({
    chain: gnosis,
    transport: http(pimlicoUrl),
    entryPoint: {
      address: ENTRY_POINT,
      version: '0.7' as EntryPointVersion,
    },
  });

  // Encode paymaster data
  const paymasterData = encodePaymasterData(orgId, hatId);

  // EOADelegation.execute(target, value, data) — same ABI as PasskeyAccount.execute
  const executeAbi = [{
    name: 'execute',
    type: 'function',
    inputs: [
      { name: 'target', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'data', type: 'bytes' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  }] as const;

  const callData = encodeFunctionData({
    abi: executeAbi,
    functionName: 'execute',
    args: [to, options?.value || 0n, data],
  });

  // Fetch nonce and gas prices in parallel
  const [nonce, gasPrices] = await Promise.all([
    publicClient.readContract({
      address: ENTRY_POINT,
      abi: entryPoint07Abi,
      functionName: 'getNonce',
      args: [account.address, 0n],
    }),
    pimlicoClient.getUserOperationGasPrice(),
  ]);

  // Sign 7702 authorization (bundler includes it in the type-4 tx)
  const authorization = await walletClient.signAuthorization({
    contractAddress: EOA_DELEGATION,
  });

  // Build UserOp with dummy signature for gas estimation
  // Gas limits must stay within PaymasterHub fee caps (maxCallGas, maxVerificationGas, maxPreVerificationGas)
  const userOp: any = {
    sender: account.address,
    nonce,
    callData,
    callGasLimit: 300_000n,
    verificationGasLimit: 300_000n,
    preVerificationGas: 80_000n,
    maxFeePerGas: gasPrices.fast.maxFeePerGas,
    maxPriorityFeePerGas: gasPrices.fast.maxPriorityFeePerGas,
    paymaster: PAYMASTER_HUB,
    paymasterVerificationGasLimit: 200_000n,
    paymasterPostOpGasLimit: 200_000n,
    paymasterData,
    authorization,
    signature: DUMMY_ECDSA_SIGNATURE,
  };

  // Estimate gas via bundler — catch validateUserOp errors from dummy signature
  try {
    const gasEstimate = await pimlicoClient.estimateUserOperationGas({
      ...userOp,
      entryPointAddress: ENTRY_POINT,
    } as any);

    // Apply gas estimates with buffer
    userOp.callGasLimit = applyBuffer(gasEstimate.callGasLimit);
    userOp.preVerificationGas = applyBuffer(gasEstimate.preVerificationGas);

    // ECDSA verification is cheap (~3k gas), but enforce a minimum
    const estimatedVerification = applyBuffer(gasEstimate.verificationGasLimit);
    userOp.verificationGasLimit = estimatedVerification < 100_000n ? 100_000n : estimatedVerification;

    if (gasEstimate.paymasterVerificationGasLimit) {
      userOp.paymasterVerificationGasLimit = applyBuffer(gasEstimate.paymasterVerificationGasLimit);
    }
    if (gasEstimate.paymasterPostOpGasLimit) {
      userOp.paymasterPostOpGasLimit = applyBuffer(gasEstimate.paymasterPostOpGasLimit);
    }
  } catch (estimateError: any) {
    const msg = estimateError.message || '';
    // Paymaster rejections should propagate — caller needs to know
    if (msg.includes('AA31') || msg.includes('AA32') || msg.includes('AA33')) {
      throw estimateError;
    }
    // validateUserOp fails with dummy sig — use generous defaults
    // (same pattern as poa-frontend estimateGas() fallback)
  }

  // Compute UserOp hash (EIP-4337 v0.7 packed format)
  const computedHash = getUserOpHash(userOp, ENTRY_POINT, gnosis.id);

  // Sign with wallet — EOADelegation validates via toEthSignedMessageHash(userOpHash)
  const signature = await walletClient.signMessage({
    message: { raw: computedHash },
  });
  userOp.signature = signature;

  // Mark ambiguity BEFORE dispatch, including an RPC error with no returned hash.
  submission = { ...submission, phase: 'submitting', computedHash, nonce: nonce.toString() };
  // Persistence belongs to the host. A callback failure is deliberately
  // non-fallback even though dispatch has not occurred: sending directly would
  // bypass the host's durable account fence.
  await options?.onPrepared?.({ ...submission, nonce: nonce.toString(), computedHash });
  const submittedHash = await pimlicoClient.sendUserOperation({ ...userOp, entryPointAddress: ENTRY_POINT } as any);
  if (typeof submittedHash !== 'string' || !/^0x[\da-fA-F]{64}$/.test(submittedHash)) throw new Error('Bundler returned no valid operation hash');
  submission = { ...submission, phase: 'submitted', userOpHash: submittedHash };
  await options?.onSubmitted?.({ ...submission });
  if (submittedHash.toLowerCase() !== computedHash.toLowerCase()) throw new Error('Bundler operation hash does not match computed hash');
  submission = { ...submission, phase: 'receipt' };
  const receipt = await pimlicoClient.waitForUserOperationReceipt({ hash: submittedHash, timeout: 120_000 });
  const txHash = receipt?.receipt?.transactionHash;
  if (typeof txHash !== 'string' || !/^0x[\da-fA-F]{64}$/.test(txHash)) throw new Error('Bundler returned no valid transaction hash');
  return { txHash: txHash as Hex, userOpHash: submittedHash as Hex };
  } catch (error) {
    throw new SponsoredSubmissionError(error instanceof Error ? error.message : 'Sponsored execution failed', submission, error);
  }
}

export interface SponsoredReconciliation {
  submission: SponsoredSubmission;
  outcome: UserOperationOutcome;
  receipt?: OperationReceipt;
}
/** Injected readers only. Recovery never signs, sends, or retries. */
export async function reconcileSponsoredSubmission(
  submission: SponsoredSubmission,
  readers: {
    getUserOperationReceipt(hash: Hex): Promise<{ transactionHash: Hex } | null>;
    getTransactionReceipt(hash: Hex): Promise<OperationReceipt | null>;
  }
): Promise<SponsoredReconciliation> {
  // A bundler response identifies what it returned, not necessarily what we submitted.
  // Keep both in the journal, but only the computed intended hash can settle that operation.
  const hash = submission.computedHash ?? submission.userOpHash;
  if (!hash) throw new Error('Reconciliation requires an operation hash');
  const expected = { userOpHash: hash, entryPoint: submission.entryPoint };
  let observed = { ...submission };
  try {
    if (!observed.txHash) {
      const opReceipt = await readers.getUserOperationReceipt(hash);
      if (opReceipt) observed = { ...observed, txHash: opReceipt.transactionHash };
    }
    if (!observed.txHash) return { submission: observed, outcome: decodeUserOperationOutcome(null, expected) };
    const receipt = await readers.getTransactionReceipt(observed.txHash);
    return { submission: observed, outcome: decodeUserOperationOutcome(receipt, expected), ...(receipt ? { receipt } : {}) };
  } catch {
    return { submission: observed, outcome: { status: 'unknown', code: 'RECEIPT_READ_FAILED', ...expected } };
  }
}

/**
 * Helper: encode a contract function call for use with sendSponsored.
 */
export function encodeCall(abi: Abi, functionName: string, args: any[]): Hex {
  return encodeFunctionData({ abi, functionName, args });
}
