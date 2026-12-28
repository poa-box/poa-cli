/**
 * Org write builders.
 *
 * Ports:
 *   - `pop org deploy`             — src/commands/org/deploy.ts
 *   - `pop org update-metadata`    — src/commands/org/update-metadata.ts
 *   - `pop org set-metadata-admin` — src/commands/org/set-metadata-admin.ts
 *
 * Level-1 builders are pure (sync, zero I/O) and own ALL argument encoding.
 * Level-2 `<action>Intent(ctx, params)` builders resolve addresses via the
 * subgraph, pin metadata to IPFS, and delegate to Level 1.
 */

import { ethers } from 'ethers';
import type { TxIntent } from './intent';
import type { PopContext } from '../context';
import { getAbi, createReadContract } from '../contracts';
import { stringToBytes, ipfsCidToBytes32 } from '../encoding';
import { pinJson, pinFile, fetchJson } from '../ipfs';
import { CliError } from '../errors';
import { IpfsError } from '../errors';
import { requireRawUint, type RawUintInput } from '../amounts';
import { metadataPointerToBytes32, bytes32ToCidV0 } from '../encoding/cid';
import { buildBootstrapConfig, validateBootstrapConfig, type BootstrapConfigInput } from '../deployment/bootstrap';
import { requireDeploymentModuleAddresses } from '../deployment/policy';
import { inspectGenesisDeployment, requireUnchangedGenesisDeployment } from '../deployment/genesis-preflight';
import { EXIT } from '../exit-codes';
import { getImplementation } from '../version';
import { resolveOrgId, resolveOrgModules } from '../reads/resolve';
import { FETCH_INFRASTRUCTURE_ADDRESSES } from '../graph/documents/infrastructure';
import type { InfrastructureAddresses } from '../graph/documents/infrastructure';
import { FETCH_ORG_FULL_DATA } from '../graph/documents/org';
import {
  buildOrgDeployMetadata,
  mergeOrgMetadata,
  serializeOrgMetadata,
  requireRawOrgMetadata,
  validateOrgMetadataUpdates,
} from '../metadata/org';
import type { OrgLink, OrgMetadataUpdates, OrgDeployMetadataInput, PreparedOrgMetadata } from '../metadata/org';
import { buildProposalMetadata, serializeProposalMetadata } from '../metadata/proposal';
import { buildGovernanceProposal } from './governance';

// ---------------------------------------------------------------------------
// Shared infra resolution
// ---------------------------------------------------------------------------

/**
 * OrgRegistry proxy address — global infrastructure, not an org module.
 * Same lookup + error as `pop org update-metadata` / `pop org set-metadata-admin`.
 */
async function resolveOrgRegistryAddress(ctx: PopContext): Promise<string> {
  const infra = await ctx.client.query<InfrastructureAddresses>(
    FETCH_INFRASTRUCTURE_ADDRESSES,
    {},
    ctx.chainId
  );
  const orgRegistryAddr = infra.poaManagerContracts?.[0]?.orgRegistryProxy;
  if (!orgRegistryAddr) {
    throw new CliError('Could not resolve OrgRegistry address from subgraph', EXIT.INFRA);
  }
  return orgRegistryAddr;
}

// ---------------------------------------------------------------------------
// pop org deploy — config schema + pure param assembly
// ---------------------------------------------------------------------------

/**
 * Org deploy config schema (port of the config-file schema in
 * src/commands/org/deploy.ts). Matches the DeploymentParams struct expected
 * by OrgDeployer.deployFullOrg().
 */
export interface OrgDeployConfig {
  orgName: string;
  deployerUsername?: string;
  description?: string;
  links?: OrgLink[];
  metadata?: OrgDeployMetadataInput;
  bootstrap?: BootstrapConfigInput;
  /** Optional #194 reward ceilings, exact raw 18-decimal PT units (not money). */
  issuanceLimits?: { epochCapRaw: string; delegatedAwardCapRaw: string; creatorRewardCapRaw: string };
  autoUpgrade?: boolean;
  /** Defaults to true for existing configs; explicitly false for ordinary EOA-only organizations. */
  passkeyEnabled?: boolean;
  hybridVoting: {
    thresholdPct: number;
    quorum?: number;
    classes: Array<{
      strategy: 'DIRECT' | 'ERC20_BAL';
      slicePct: number;
      quadratic?: boolean;
      minBalance?: string;
      asset?: string;
      subjectIds?: string[];
    }>;
  };
  directDemocracy?: {
    thresholdPct: number;
    quorum?: number;
    initialTargets?: string[];
  };
  roles: Array<{
    name: string;
    image?: string;
    canVote: boolean;
    metadataCID?: string;
    open: boolean;
    maxMembers?: number;
    vouching?: { enabled: boolean; quorum: number; voucherRoleIndex: number };
    distribution?: { mintToDeployer: boolean; additionalWearers?: string[] };
  }>;
  groups?: Array<{ name: string; memberRoleIndices: number[] }>;
  token?: { name?: string; symbol?: string };
  roleAssignments: {
    quickJoinRoles: number[];
    tokenMemberRoles: number[];
    tokenApproverRoles: number[];
    taskCreatorRoles: number[];
    educationCreatorRoles?: number[];
    educationMemberRoles?: number[];
    hybridProposalCreatorRoles: number[];
    ddVotingRoles: number[];
    ddCreatorRoles: number[];
  };
  metadataAdminRoleIndex?: number;
  educationHub?: { enabled: boolean };
  paymaster?: {
    /** Exact MaxUint256 means no operator; omission preserves that deliberate sentinel. */
    operatorRoleIndex?: RawUintInput | ethers.BigNumber;
    autoWhitelistContracts?: boolean;
    maxCallGas?: number;
    maxVerificationGas?: number;
    maxPreVerificationGas?: number;
    maxFeePerGas: string;
    maxPriorityFeePerGas: string;
    defaultBudgetCapPerEpoch: string;
    defaultBudgetEpochLen: number;
    funding?: string;
  };
  /**
   * Optional org-wide TaskManager ROLE_PERM grants applied at deploy time
   * (OrgDeployer.TaskManagerPermConfig — roleIndices resolve to subject IDs,
   * masks are TaskPerm bitmasks: 1=create 2=claim 4=review 8=assign …).
   */
  taskManagerPerms?: {
    roleIndices: number[];
    masks: number[];
  };
}

/** Port of indicesToBitmap in src/commands/org/deploy.ts. */
export function indicesToBitmap(indices: number[]): ethers.BigNumber {
  let bitmap = ethers.BigNumber.from(0);
  for (const i of indices) {
    bitmap = bitmap.or(ethers.BigNumber.from(1).shl(i));
  }
  return bitmap;
}

/**
 * Reject role indices that do not name a role in the config.
 *
 * The deployer rejects any bitmap bit without a registered role
 * (audit M-09) — previously hat 0 was silently stored as an "authorized" hat and the deploy
 * succeeded with a broken allowlist. Either way the config is wrong, and we know roles.length
 * here, so name the offending field instead of surfacing a bare index from gas estimation
 * (older deployers) or an aborted deploy (upgraded ones).
 */
export function assertRoleIndices(
  field: string,
  indices: number[] | undefined,
  roleCount: number
): void {
  for (const i of indices ?? []) {
    if (!Number.isInteger(i) || i < 0 || i >= roleCount) {
      throw new CliError(
        `${field} references role index ${i}, but the config defines ${roleCount} role(s) (valid: 0-${roleCount - 1}).`,
        EXIT.USAGE,
        'Role indices are positions in the config\'s `roles` array — renumber them after adding '
          + 'or removing a role.'
      );
    }
  }
}

/** Reject legacy access configs and validate the authority's genesis invariants before I/O. */
export function validateOrgDeployConfig(config: OrgDeployConfig): void {
  const invalid = (message: string): never => { throw new CliError('Config invalid: ' + message, EXIT.USAGE); };
  const uint = (value: unknown, label: string, max = 4294967295): void => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) invalid(label + ' must be an integer between 0 and ' + max);
  };
  if (!config?.orgName?.trim()) invalid('orgName is required');
  if (config.deployerUsername !== undefined && config.deployerUsername !== ''
      && (typeof config.deployerUsername !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(config.deployerUsername))) {
    invalid('deployerUsername must contain 1–64 ASCII letters, digits, underscores or hyphens');
  }
  if (config.passkeyEnabled !== undefined && typeof config.passkeyEnabled !== 'boolean') invalid('passkeyEnabled must be a boolean');
  buildOrgDeployMetadata({ description: config.description, links: config.links, ...config.metadata });
  if (!Array.isArray(config.roles) || config.roles.length < 1 || config.roles.length > 16) invalid('roles must contain 1–16 authority roles');
  if (!config.hybridVoting || !Array.isArray(config.hybridVoting.classes) || !config.hybridVoting.classes.length) invalid('hybridVoting.classes is required');
  if (config.hybridVoting.classes.length > 8) invalid('hybridVoting.classes supports at most 8 classes');
  uint(config.hybridVoting.thresholdPct, 'hybridVoting.thresholdPct', 100);
  uint(config.directDemocracy?.thresholdPct ?? 51, 'directDemocracy.thresholdPct', 100);
  if (config.hybridVoting.thresholdPct === 0 || config.directDemocracy?.thresholdPct === 0) invalid('voting thresholds must be between 1 and 100');
  uint(config.hybridVoting.quorum ?? 0, 'hybridVoting.quorum');
  uint(config.directDemocracy?.quorum ?? 0, 'directDemocracy.quorum');
  let slices = 0;
  for (const c of config.hybridVoting.classes) {
    if ('hatIds' in c) invalid('hybridVoting.classes.hatIds is unsupported; use authority subjectIds');
    if (c.strategy !== 'DIRECT' && c.strategy !== 'ERC20_BAL') invalid('unknown voting class strategy');
    uint(c.slicePct, 'hybridVoting.classes.slicePct', 100);
    if (c.slicePct === 0) invalid('hybridVoting.classes.slicePct must be positive');
    slices += c.slicePct;
    if (c.asset && !ethers.utils.isAddress(c.asset)) invalid('invalid voting asset address');
    if (c.subjectIds && (!Array.isArray(c.subjectIds) || c.subjectIds.some(id => typeof id !== 'string' || !/^[0-9]+$/.test(id)))) invalid('subjectIds must be decimal strings');
    if (c.subjectIds?.some(id => ethers.BigNumber.from(id).gt(ethers.constants.MaxUint256))) invalid('subjectIds must fit uint256');
    if (c.quadratic !== undefined && typeof c.quadratic !== 'boolean') invalid('hybridVoting.classes.quadratic must be a boolean');
    try {
      const minimum = ethers.utils.parseUnits(c.minBalance ?? '0', 18);
      if (minimum.lt(0) || minimum.gt(ethers.constants.MaxUint256)) invalid('hybridVoting.classes.minBalance must fit uint256');
    } catch { invalid('hybridVoting.classes.minBalance must be a non-negative decimal amount with at most 18 decimals'); }
  }
  if (slices !== 100) invalid('hybridVoting class slices must sum to 100');
  for (const [i, role] of config.roles.entries()) {
    if (!role.name?.trim()) invalid('roles[' + i + '].name is required');
    if ('hatConfig' in role || 'defaults' in role || 'hierarchy' in role || (role.vouching && 'combineWithHierarchy' in role.vouching)) invalid('legacy Hats role configuration is unsupported; use open, maxMembers and authority vouching');
    if (typeof role.open !== 'boolean') invalid('roles[' + i + '].open must explicitly be true or false');
    if (typeof role.canVote !== 'boolean') invalid('roles[' + i + '].canVote must be a boolean');
    uint(role.maxMembers ?? 0, 'roles[' + i + '].maxMembers');
    if (role.metadataCID !== undefined && !ethers.utils.isHexString(role.metadataCID, 32)) invalid('roles[' + i + '].metadataCID must be a bytes32 digest');
    if (role.vouching?.enabled !== undefined && typeof role.vouching.enabled !== 'boolean') invalid('roles[' + i + '].vouching.enabled must be a boolean');
    if (role.distribution?.mintToDeployer !== undefined && typeof role.distribution.mintToDeployer !== 'boolean') invalid('roles[' + i + '].distribution.mintToDeployer must be a boolean');
    // Disabled vouch rows are still ABI encoded, so validate every supplied value.
    if (role.vouching?.quorum !== undefined) uint(role.vouching.quorum, 'roles[' + i + '].vouching.quorum');
    if (role.vouching?.voucherRoleIndex !== undefined) uint(role.vouching.voucherRoleIndex, 'roles[' + i + '].vouching.voucherRoleIndex');
    if (role.vouching?.enabled) {
      uint(role.vouching.quorum, 'roles[' + i + '].vouching.quorum');
      if (!role.vouching.quorum) invalid('enabled vouching requires a positive quorum');
      assertRoleIndices('roles[' + i + '].vouching.voucherRoleIndex', [role.vouching.voucherRoleIndex], config.roles.length);
    }
    const wearers = role.distribution?.additionalWearers ?? [];
    if (!Array.isArray(wearers) || wearers.some(w => !ethers.utils.isAddress(w) || w === ethers.constants.AddressZero)) invalid('invalid additional wearer address');
    if (new Set(wearers.map(w => w.toLowerCase())).size !== wearers.length) invalid('duplicate additional wearer');
    const seeded = wearers.length + ((role.distribution?.mintToDeployer ?? true) ? 1 : 0);
    if (role.maxMembers && seeded > role.maxMembers) invalid('roles[' + i + '].maxMembers is below the genesis membership count');
  }
  if (!config.roleAssignments || typeof config.roleAssignments !== 'object') invalid('roleAssignments is required');
  const assignmentFields = ['quickJoinRoles', 'tokenMemberRoles', 'tokenApproverRoles', 'taskCreatorRoles', 'educationCreatorRoles', 'educationMemberRoles', 'hybridProposalCreatorRoles', 'ddVotingRoles', 'ddCreatorRoles'];
  for (const field of Object.keys(config.roleAssignments)) if (!assignmentFields.includes(field)) invalid('unknown roleAssignments.' + field);
  for (const field of assignmentFields) {
    const indices = (config.roleAssignments as any)[field] ?? [];
    if (!Array.isArray(indices)) invalid('roleAssignments.' + field + ' must be an array');
    assertRoleIndices('roleAssignments.' + field, indices, config.roles.length);
  }
  for (const i of config.roleAssignments.quickJoinRoles ?? []) if (!config.roles[i].open) invalid('QuickJoin role ' + i + ' must be open');
  if (config.groups && (!Array.isArray(config.groups) || config.groups.length > 8)) invalid('groups must contain at most 8 groups');
  for (const [i, group] of (config.groups ?? []).entries()) {
    if (!group.name?.trim() || !Array.isArray(group.memberRoleIndices) || group.memberRoleIndices.length < 1 || group.memberRoleIndices.length > 16) invalid('groups[' + i + '] requires a name and 1–16 memberRoleIndices');
    assertRoleIndices('groups[' + i + '].memberRoleIndices', group.memberRoleIndices, config.roles.length);
    if (new Set(group.memberRoleIndices).size !== group.memberRoleIndices.length) invalid('duplicate group member role');
  }
  if (config.metadataAdminRoleIndex !== undefined) assertRoleIndices('metadataAdminRoleIndex', [config.metadataAdminRoleIndex], config.roles.length);
  const targets = config.directDemocracy?.initialTargets;
  if (targets !== undefined && (!Array.isArray(targets) || targets.some(a => !ethers.utils.isAddress(a)))) invalid('directDemocracy.initialTargets must be addresses');
  if (config.bootstrap !== undefined) validateBootstrapConfig(config.bootstrap, config.roles.length);
  if (config.issuanceLimits !== undefined) {
    const limits = encodeIssuanceLimits(config.issuanceLimits);
    if (config.educationHub?.enabled === false && BigInt(limits[2]) !== 0n) invalid('education creator reward cap requires EducationHub');
    if (config.bootstrap && buildBootstrapConfig(config.bootstrap, config.roles.length)[1].some(task => BigInt(task[1]) > BigInt(limits[1]))) invalid('bootstrap task payout exceeds delegatedAwardCapRaw');
  }
  if (config.paymaster) {
    const pm = config.paymaster;
    let operator: string;
    try { operator = requireRawUint(ethers.BigNumber.isBigNumber(pm.operatorRoleIndex)
      ? pm.operatorRoleIndex.toString() : pm.operatorRoleIndex ?? ethers.constants.MaxUint256.toString()); }
    catch { invalid('paymaster.operatorRoleIndex must be an exact uint256'); }
    if (operator! !== ethers.constants.MaxUint256.toString() && BigInt(operator!) >= BigInt(config.roles.length)) invalid('paymaster.operatorRoleIndex must name a role or MaxUint256');
    if (pm.autoWhitelistContracts !== undefined && typeof pm.autoWhitelistContracts !== 'boolean') invalid('paymaster.autoWhitelistContracts must be boolean');
    for (const field of ['maxCallGas', 'maxVerificationGas', 'maxPreVerificationGas'] as const) if (pm[field] !== undefined) uint(pm[field], 'paymaster.' + field);
    uint(pm.defaultBudgetEpochLen, 'paymaster.defaultBudgetEpochLen');
    for (const [field, decimals, bits] of [['maxFeePerGas', 9, 256], ['maxPriorityFeePerGas', 9, 256], ['defaultBudgetCapPerEpoch', 18, 128], ['funding', 18, 256]] as const) {
      const raw = pm[field];
      if (field === 'funding' && raw === undefined) continue;
      try {
        const value = ethers.utils.parseUnits(raw!, decimals);
        if (value.lt(0) || value.gte(ethers.BigNumber.from(2).pow(bits))) invalid('paymaster.' + field + ' is outside uint' + bits);
      } catch { invalid('paymaster.' + field + ' must be a non-negative decimal amount that fits uint' + bits); }
    }
  }
  if (config.autoUpgrade !== undefined && typeof config.autoUpgrade !== 'boolean') invalid('autoUpgrade must be a boolean');
  if (config.educationHub?.enabled !== undefined && typeof config.educationHub.enabled !== 'boolean') invalid('educationHub.enabled must be a boolean');
  for (const field of ['name', 'symbol'] as const) if (config.token?.[field] !== undefined && typeof config.token[field] !== 'string') invalid('token.' + field + ' must be a string');
  const tm = config.taskManagerPerms;
  if (tm) {
    if (!Array.isArray(tm.roleIndices) || !Array.isArray(tm.masks) || tm.roleIndices.length !== tm.masks.length) invalid('taskManagerPerms.roleIndices and masks must be arrays of equal length');
    assertRoleIndices('taskManagerPerms.roleIndices', tm.roleIndices, config.roles.length);
    for (const mask of tm.masks) uint(mask, 'taskManagerPerms.masks', 255);
  }
}

/**
 * Derive the deterministic orgId + normalized name the deployer uses:
 * orgId = keccak256(orgName.toLowerCase().replace(/\s+/g, '-')).
 * The normalized name is also the default deployer username.
 */
export function deriveOrgId(orgName: string): { orgId: string; normalizedName: string } {
  const normalizedName = orgName.toLowerCase().replace(/\s+/g, '-');
  return {
    orgId: ethers.utils.keccak256(ethers.utils.toUtf8Bytes(normalizedName)),
    normalizedName,
  };
}

// ---------------------------------------------------------------------------
// pop org deploy — EIP-712 RegisterAccount signature helper
// ---------------------------------------------------------------------------

/**
 * Minimal structural type for an ethers v5 signer that can sign EIP-712
 * typed data (Wallet and JsonRpcSigner both satisfy it).
 */
export interface RegisterAccountSigner {
  /** Optional structural identity check for actual wallet adapters. */
  getAddress?(): Promise<string>;
  _signTypedData(
    domain: Record<string, unknown>,
    types: Record<string, Array<{ name: string; type: string }>>,
    value: Record<string, unknown>
  ): Promise<string>;
}

/** EIP-712 type set for UniversalAccountRegistry registration. */
export const REGISTER_ACCOUNT_TYPES = {
  RegisterAccount: [
    { name: 'user', type: 'address' },
    { name: 'username', type: 'string' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

/** EIP-712 domain for UniversalAccountRegistry registration. */
export function registerAccountDomain(chainId: number, registryAddress: string) {
  return {
    name: 'UniversalAccountRegistry',
    version: '1',
    chainId,
    verifyingContract: registryAddress,
  };
}

export interface RegisterAccountMessage {
  registryAddress: string;
  chainId: number;
  user: string;
  username: string;
  nonce: ethers.BigNumberish;
  deadline: number;
}

/**
 * Port of the EIP-712 RegisterAccount signature step in `pop org deploy`
 * (src/commands/org/deploy.ts): registration happens INSIDE deployFullOrg via
 * this signature — it is not a separate tx. Kept as a separate function taking
 * a Signer so hosts control key custody; everything else here is pure data.
 */
export async function signRegisterAccount(
  signer: RegisterAccountSigner,
  params: RegisterAccountMessage
): Promise<string> {
  const domain = registerAccountDomain(params.chainId, params.registryAddress);
  const message = {
    user: params.user,
    username: params.username,
    nonce: ethers.BigNumber.from(params.nonce).toString(),
    deadline: params.deadline,
  };
  return signer._signTypedData(domain, REGISTER_ACCOUNT_TYPES as any, message);
}

// ---------------------------------------------------------------------------
// pop org deploy — Level 1
// ---------------------------------------------------------------------------

/** Resolved inputs the pure param assembly needs beyond the config file. */
export interface DeploymentResolvedInputs {
  /** keccak256 of the lowercased-dashed org name (see deriveOrgId). */
  orgId: string;
  /** bytes32 of the pinned org metadata CID. */
  metadataHash: string;
  /** UniversalAccountRegistry proxy (globalAccountRegistryProxy). */
  registryAddr: string;
  deployerAddress: string;
  deployerUsername: string;
  /** unix seconds; the CLI uses now + 900 (nonce-bound, so not replayable). */
  regDeadline: number;
  /** UniversalAccountRegistry.nonces(deployerAddress). */
  regNonce: ethers.BigNumberish;
  /** EIP-712 RegisterAccount signature (signRegisterAccount). */
  regSignature: string;
}

/** Recommended gasLimit for deployFullOrg — the CLI always sends 15,000,000. */
export const DEPLOY_FULL_ORG_GAS_LIMIT = 15000000;

/**
 * Pure assembly of the DeploymentParams struct — port of the param build in
 * `pop org deploy` (src/commands/org/deploy.ts:257-403), byte-for-byte the
 * native authority encoding. Validates taskManagerPerms lengths and every roleAssignments
 * index exactly like the CLI (both gate the broadcast).
 *
 * ABI field order (verified against src/abi/OrgDeployerNew.json +
 * contracts origin/main src/OrgDeployer.sol DeploymentParams):
 *   orgId, orgName, metadataHash, registryAddr, deployerAddress,
 *   deployerUsername, regDeadline, regNonce, regSignature, autoUpgrade,
 *   hybridThresholdPct, ddThresholdPct, hybridClasses, ddInitialTargets,
 *   roles, groups, roleAssignments, metadataAdminRoleIndex, passkeyEnabled,
 *   educationHubConfig, bootstrap, paymasterConfig, taskManagerPerms
 */
export function buildDeploymentParams(
  config: OrgDeployConfig,
  resolved: DeploymentResolvedInputs
): unknown[] {
  validateOrgDeployConfig(config);
  const hybridClasses = config.hybridVoting.classes.map(c => [
    c.strategy === 'DIRECT' ? 0 : 1,
    c.slicePct,
    c.quadratic ?? false,
    c.minBalance ? ethers.utils.parseUnits(c.minBalance, 18) : 0,
    c.asset || ethers.constants.AddressZero,
    c.subjectIds || [], // ABI retains the hatIds label; values are authority subjects.
  ]);
  const roles = config.roles.map(r => [
    r.name, r.image || '', r.metadataCID || ethers.constants.HashZero,
    r.canVote, r.open, r.maxMembers ?? 0,
    [r.vouching?.enabled ?? false, r.vouching?.quorum ?? 0, r.vouching?.voucherRoleIndex ?? 0],
    [r.distribution?.mintToDeployer ?? true, r.distribution?.additionalWearers || []],
  ]);
  const groups = (config.groups || []).map(g => [g.name, g.memberRoleIndices]);

  // Build role assignment bitmaps
  const ra = config.roleAssignments;

  // Every index must name a real role BEFORE anything is broadcast — a stale index is
  // trivially produced by editing `roles` without renumbering `roleAssignments`.
  const roleCount = config.roles.length;
  assertRoleIndices('roleAssignments.quickJoinRoles', ra.quickJoinRoles, roleCount);
  assertRoleIndices('roleAssignments.tokenMemberRoles', ra.tokenMemberRoles, roleCount);
  assertRoleIndices('roleAssignments.tokenApproverRoles', ra.tokenApproverRoles, roleCount);
  assertRoleIndices('roleAssignments.taskCreatorRoles', ra.taskCreatorRoles, roleCount);
  assertRoleIndices('roleAssignments.educationCreatorRoles', ra.educationCreatorRoles, roleCount);
  assertRoleIndices('roleAssignments.educationMemberRoles', ra.educationMemberRoles, roleCount);
  assertRoleIndices('roleAssignments.hybridProposalCreatorRoles', ra.hybridProposalCreatorRoles, roleCount);
  assertRoleIndices('roleAssignments.ddVotingRoles', ra.ddVotingRoles, roleCount);
  assertRoleIndices('roleAssignments.ddCreatorRoles', ra.ddCreatorRoles, roleCount);

  const roleAssignments = [
    indicesToBitmap(ra.quickJoinRoles || []),
    indicesToBitmap(ra.tokenMemberRoles || []),
    indicesToBitmap(ra.tokenApproverRoles || []),
    indicesToBitmap(ra.taskCreatorRoles || []),
    indicesToBitmap(ra.educationCreatorRoles || []),
    indicesToBitmap(ra.educationMemberRoles || []),
    indicesToBitmap(ra.hybridProposalCreatorRoles || []),
    indicesToBitmap(ra.ddVotingRoles || []),
    indicesToBitmap(ra.ddCreatorRoles || []),
  ];

  // Build paymaster config
  // ABI: operatorRoleIndex(uint256), autoWhitelistContracts(bool),
  //      maxFeePerGas(uint256), maxPriorityFeePerGas(uint256),
  //      maxCallGas(uint32), maxVerificationGas(uint32), maxPreVerificationGas(uint32),
  //      defaultBudgetCapPerEpoch(uint128), defaultBudgetEpochLen(uint32)
  const pm = config.paymaster;
  const paymasterConfig = pm ? [
    pm.operatorRoleIndex ?? ethers.constants.MaxUint256,      // uint256
    pm.autoWhitelistContracts ?? true,                       // bool
    ethers.utils.parseUnits(pm.maxFeePerGas, 'gwei'),       // uint256
    ethers.utils.parseUnits(pm.maxPriorityFeePerGas, 'gwei'), // uint256
    pm.maxCallGas ?? 500000,                                 // uint32 maxCallGas
    pm.maxVerificationGas ?? 500000,                         // uint32 maxVerificationGas
    pm.maxPreVerificationGas ?? 100000,                      // uint32 maxPreVerificationGas
    ethers.utils.parseEther(pm.defaultBudgetCapPerEpoch),   // uint128
    pm.defaultBudgetEpochLen,                                // uint32
  ] : [
    ethers.constants.MaxUint256, // operatorRoleIndex = MaxUint256 disables paymaster
    false,                       // autoWhitelistContracts
    0,                           // maxFeePerGas
    0,                           // maxPriorityFeePerGas
    0,                           // maxCallGas
    0,                           // maxVerificationGas
    0,                           // maxPreVerificationGas
    0,                           // defaultBudgetCapPerEpoch
    0,                           // defaultBudgetEpochLen
  ];

  // Config task creators can create both projects and tasks. The project creator
  // array alone does not grant native TM_PERMS.CREATE, so seed that bit explicitly.
  const taskMasks = new Map<number, number>();
  for (const [i, role] of (config.taskManagerPerms?.roleIndices ?? []).entries()) {
    taskMasks.set(role, config.taskManagerPerms!.masks[i]);
  }
  for (const role of config.roleAssignments.taskCreatorRoles ?? []) taskMasks.set(role, (taskMasks.get(role) ?? 0) | 1);
  const taskManagerPerms = [[...taskMasks.keys()], [...taskMasks.values()]];

  return [
    resolved.orgId,                                          // bytes32
    config.orgName,                                          // string
    resolved.metadataHash,                                   // bytes32
    resolved.registryAddr,                                   // address
    resolved.deployerAddress,                                // address deployerAddress
    resolved.deployerUsername,                               // string deployerUsername
    resolved.regDeadline,                                    // uint256
    resolved.regNonce,                                       // uint256
    resolved.regSignature,                                   // bytes
    config.autoUpgrade ?? true,                              // bool
    config.hybridVoting.thresholdPct,                        // uint8
    config.directDemocracy?.thresholdPct ?? 51,              // uint8
    hybridClasses,                                           // ClassConfig[]
    config.directDemocracy?.initialTargets ?? [],            // address[] ddInitialTargets
    roles,                                                   // RoleConfig[]
    groups,                                                  // GroupConfig[]
    roleAssignments,                                         // RoleAssignments struct
    config.metadataAdminRoleIndex ?? ethers.constants.MaxUint256, // uint256
    config.passkeyEnabled ?? true,                           // bool passkeyEnabled
    [config.educationHub?.enabled ?? true],                  // EducationHubConfig struct
    config.bootstrap ? buildBootstrapConfig(config.bootstrap, roleCount) : [[], []],
    paymasterConfig,                                         // PaymasterConfig struct
    taskManagerPerms,                                        // TaskManagerPermConfig struct (roleIndices, masks)
    config.hybridVoting.quorum ?? 0,
    config.directDemocracy?.quorum ?? 0,
    config.token?.name ?? "",
    config.token?.symbol ?? "",
  ];
}

/** Fail before publishing or signing when serving infrastructure still uses the retired deployer. */
export function requireAuthorityDeployerVersion(version: string): void {
  if (!/^2\./.test(version)) throw new CliError(`OrgDeployer ${version || 'unknown'} is unsupported; deployer version 2 is required for native MembershipAuthority organizations.`, EXIT.PRECONDITION);
}

function encodeIssuanceLimits(input: NonNullable<OrgDeployConfig['issuanceLimits']>): [string, string, string] {
  if (!input || typeof input !== 'object') throw new CliError('issuanceLimits must be an object', EXIT.USAGE);
  const fields = ['epochCapRaw', 'delegatedAwardCapRaw', 'creatorRewardCapRaw'] as const;
  const values = fields.map((field, i) => {
    const value = input[field];
    if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new CliError(`issuanceLimits.${field} must be an exact raw decimal string`, EXIT.USAGE);
    return requireRawUint(value, i === 2 ? 128 : 256);
  }) as [string, string, string];
  if (BigInt(values[1]) > BigInt(values[0]) || BigInt(values[2]) > BigInt(values[1])) {
    throw new CliError('Issuance limits require creatorRewardCapRaw <= delegatedAwardCapRaw <= epochCapRaw', EXIT.USAGE);
  }
  return values;
}

export interface DeployFullOrgArgs {
  /** OrgDeployer proxy (orgDeployerProxy from infrastructure). */
  orgDeployerAddress: string;
  /** Assembled DeploymentParams struct (buildDeploymentParams). */
  deployParams: unknown[];
  issuanceLimits?: OrgDeployConfig['issuanceLimits'];
  /** Optional paymaster funding ETH (parseEther of paymaster.funding). */
  value?: ethers.BigNumberish;
  orgId?: string;
  orgName?: string;
}

/**
 * Port of `pop org deploy` — src/commands/org/deploy.ts.
 * OrgDeployer.deployFullOrg([DeploymentParams]) — the single on-chain write,
 * which internally deploys every org module (registration happens inside it
 * via the EIP-712 signature carried in the params).
 *
 * NOTE: the CLI always sends this with gasLimit 15,000,000
 * (DEPLOY_FULL_ORG_GAS_LIMIT) — pass it in the executor's options; TxIntent
 * carries no gas policy.
 */
export function buildDeployFullOrg(a: DeployFullOrgArgs): TxIntent {
  const issuance = a.issuanceLimits === undefined ? undefined : encodeIssuanceLimits(a.issuanceLimits);
  const intent: TxIntent = {
    to: a.orgDeployerAddress,
    abi: getAbi('OrgDeployerNew'),
    method: issuance ? 'deployFullOrgWithIssuanceLimits' : 'deployFullOrg',
    args: issuance ? [a.deployParams, [false, ethers.constants.HashZero, ethers.constants.HashZero], issuance] : [a.deployParams],
    value: a.value,
    meta: {
      domain: 'org',
      action: 'deploy',
      orgId: a.orgId,
      summary: {
        orgId: a.orgId,
        orgName: a.orgName,
        gasLimit: DEPLOY_FULL_ORG_GAS_LIMIT,
        deployerVersionVerified: false,
        ...(issuance ? { issuanceLimits: a.issuanceLimits } : {}),
      },
    },
  };
  if (issuance) new ethers.utils.Interface(intent.abi).encodeFunctionData(intent.method, intent.args);
  return intent;
}

/** Current ModulesFactory tuple; active allowlist preparation remains the host's responsibility. */
export interface PreparedZkEmailDeployConfig {
  enabled: boolean;
  initialRoot: string;
  initialCid: string;
}

export interface DeployFullOrgWithZkEmailArgs extends DeployFullOrgArgs {
  zkConfig: PreparedZkEmailDeployConfig;
}

/** Pure email entrypoint, including deliberate enabled-but-dormant zero root/CID. */
export function buildDeployFullOrgWithZkEmail(a: DeployFullOrgWithZkEmailArgs): TxIntent {
  const zk = a.zkConfig;
  if (!zk || typeof zk.enabled !== 'boolean' || !ethers.utils.isHexString(zk.initialRoot, 32)
    || !ethers.utils.isHexString(zk.initialCid, 32)) throw new CliError('Invalid prepared ZkEmail deployment config', EXIT.USAGE);
  const intent = buildDeployFullOrg(a);
  if (a.issuanceLimits !== undefined) {
    intent.args[1] = [zk.enabled, zk.initialRoot, zk.initialCid];
  } else {
    intent.method = 'deployFullOrgWithZkEmail';
    intent.args = [a.deployParams, [zk.enabled, zk.initialRoot, zk.initialCid]];
  }
  // Catch malformed prepared tuples without I/O, instead of delaying until an executor.
  new ethers.utils.Interface(intent.abi).encodeFunctionData(intent.method, intent.args);
  return intent;
}

// ---------------------------------------------------------------------------
// pop org deploy — Level 2
// ---------------------------------------------------------------------------

export interface DeployFullOrgParams {
  config: OrgDeployConfig;
  /** The deployer wallet address (registered inside deployFullOrg). */
  deployerAddress: string;
  /** Signs the EIP-712 RegisterAccount message; key custody stays host-side. */
  signer: RegisterAccountSigner;
  /**
   * Registration-signature validity in unix seconds. Default now + 900 like
   * the CLI (must survive an interactive confirmation prompt; nonce-bound, so
   * a longer window is not replayable).
   */
  regDeadline?: number;
  /** Existing document, optionally already pinned. Its extensions and serialization order survive. */
  preparedMetadata?: PreparedOrgMetadata;
  /** Opt into the frontend's strict SemVer v2 policy; legacy CLI prefix is unchanged by default. */
  strictDeployerVersion?: boolean;
  /** Selects the email entrypoint with an already-prepared current ABI tuple. */
  zkConfig?: PreparedZkEmailDeployConfig;
}

/** Probe an unsigned genesis (static/issuance by default, explicit mirror when requested) before publishing metadata
 * or signing account registration. Active deployments can share VERSION values
 * but have incompatible OrgRegistry roots or OrgDeployer implementations.
 * This is a read-only capability check, not a final signed deployment estimate.
 */
export async function verifyOrgDeploymentCapability(
  provider: ethers.providers.Provider, config: OrgDeployConfig, preview: TxIntent,
  from: string, value?: ethers.BigNumberish, options:{simulateMirror?:boolean}={},
): Promise<void> {
  if (!options.simulateMirror && config.autoUpgrade !== false && config.issuanceLimits === undefined) return;
  const iface = new ethers.utils.Interface(preview.abi);
  try {
    if (config.issuanceLimits !== undefined) {
      const implementation = await getImplementation(provider, preview.to);
      const code = await provider.getCode(implementation);
      if (!code.toLowerCase().includes(iface.getSighash('deployFullOrgWithIssuanceLimits').slice(2).toLowerCase())) {
        throw new CliError('Selected OrgDeployer does not expose the issuance-limited deploy entrypoint. Review its deployed implementation before publishing/signing.', EXIT.PRECONDITION);
      }
    }
    const returned = await provider.call({ from, to: preview.to, data: iface.encodeFunctionData(preview.method, preview.args), value: value ?? 0, gasLimit:DEPLOY_FULL_ORG_GAS_LIMIT });
    // ethers v5 can return raw revert data instead of throwing on some RPCs.
    if (returned.toLowerCase().startsWith('0xbe9faef2')) throw { data: returned };
    const [modules]=iface.decodeFunctionResult(preview.method,returned);
    const required=['membershipAuthority','executor','hybridVoting','directDemocracyVoting','taskManager','participationToken','paymentManager','quickJoin'];
    if(config.educationHub?.enabled!==false)required.push('educationHub');
    requireDeploymentModuleAddresses(modules,required);
  } catch (err: any) {
    if(err instanceof CliError)throw err;
    const revert = [err?.data, err?.error?.data, err?.error?.error?.data].find(data => typeof data === 'string' && data !== '0x');
    if (typeof revert === 'string' && revert.toLowerCase().startsWith('0xbe9faef2')) {
      throw new CliError('The selected OrgRegistry requires auto-upgrade (AutoUpgradeRequired). Static deployment is not supported by this active infrastructure. Review and select a compatible target; no automatic fallback.', EXIT.PRECONDITION);
    }
    throw new CliError('Read-only deployment capability simulation failed. Check active infrastructure, config, and RPC before publishing or signing.', EXIT.PRECONDITION);
  }
}

/**
 * Resolved builder for `pop org deploy` — src/commands/org/deploy.ts.
 *
 * Validate the target deployment, unused normalized ID and exact founder
 * registration state before any metadata publication or signature. Only a
 * fresh founder username requires an EIP-712 registration signature. This
 * resolved builder is still side-effectful when metadata is not pre-pinned:
 * the host must authorize publication and signing before calling it.
 */
export async function deployFullOrgIntent(
  ctx: PopContext,
  params: DeployFullOrgParams
): Promise<TxIntent> {
  const config = params.config;

  // ── Fail fast on config problems before any network work ───────────
  validateOrgDeployConfig(config);
  const metadata = params.preparedMetadata
    ? requireRawOrgMetadata(params.preparedMetadata.document)
    : buildOrgDeployMetadata({ description: config.description, links: config.links, ...config.metadata });
  const serializedMetadata = serializeOrgMetadata(metadata);
  const preparedHash = params.preparedMetadata?.pointer === undefined ? undefined
    : metadataPointerToBytes32(params.preparedMetadata.pointer);
  if (params.regDeadline !== undefined) requireRawUint(params.regDeadline);
  if (params.strictDeployerVersion !== undefined && typeof params.strictDeployerVersion !== 'boolean') throw new CliError('strictDeployerVersion must be boolean', EXIT.USAGE);
  // Validate full ABI encoding before infrastructure reads, IPFS publication or signing.
  const preview = buildDeploymentParams(config, {
    orgId: ethers.constants.HashZero, metadataHash: ethers.constants.HashZero,
    registryAddr: ethers.constants.AddressZero, deployerAddress: params.deployerAddress,
    deployerUsername: '', regDeadline: 0, regNonce: 0, regSignature: '0x',
  });
  const previewArgs = { orgDeployerAddress: ethers.constants.AddressZero, deployParams: preview, issuanceLimits: config.issuanceLimits };
  const previewIntent = params.zkConfig ? buildDeployFullOrgWithZkEmail({ ...previewArgs, zkConfig: params.zkConfig }) : buildDeployFullOrg(previewArgs);
  new ethers.utils.Interface(previewIntent.abi).encodeFunctionData(previewIntent.method, previewIntent.args);
  if (config.paymaster?.funding && ethers.utils.parseEther(config.paymaster.funding).lt(0)) {
    throw new CliError('Paymaster funding must not be negative', EXIT.USAGE);
  }
  if (!ctx.provider) {
    throw new CliError('deployFullOrgIntent requires ctx.provider (UniversalAccountRegistry.nonces read)', EXIT.USAGE);
  }
  if (ctx.chainId === undefined) {
    throw new CliError('deployFullOrgIntent requires ctx.chainId (EIP-712 domain)', EXIT.USAGE);
  }
  if (ctx.ipfs?.readonly || ctx.env?.POP_READONLY === '1') throw new IpfsError('POP_READONLY=1 — refusing organization deployment preparation/signing.');

  // Resolve and verify real infrastructure and registry state before any
  // publication or signature. The pure builders remain unsigned and offline.
  const infra = await ctx.client.query<InfrastructureAddresses>(FETCH_INFRASTRUCTURE_ADDRESSES, {}, ctx.chainId);
  const { orgId, normalizedName } = deriveOrgId(config.orgName);
  const check = {
    provider:ctx.provider,chainId:ctx.chainId,infra,orgId,founder:params.deployerAddress,
    requestedUsername:config.deployerUsername,fallbackUsername:normalizedName,
    strictDeployerVersion:params.strictDeployerVersion,
  };
  const readiness=await inspectGenesisDeployment(check);
  if(params.signer.getAddress){
    let same=false;
    try{same=ethers.utils.getAddress(await params.signer.getAddress())===readiness.founder;}catch{/* Never log transport/auth errors. */}
    if(!same)throw new CliError('Founder registration signer does not match the selected wallet.',EXIT.PRECONDITION);
  }
  const { orgDeployer:orgDeployerAddr, accountRegistry:registryAddr } = readiness.infrastructure;
  const deployerVersion=readiness.deployerVersion;

  // A new selector or static mode must be verified against actual active
  // infrastructure, not inferred from its VERSION or candidate ABI.
  const verifyCapability=async()=>{
    const unsigned=buildDeploymentParams(config,{orgId,metadataHash:ethers.constants.HashZero,registryAddr,
      deployerAddress:readiness.founder,deployerUsername:'',regDeadline:0,regNonce:0,regSignature:'0x'});
    const args={orgDeployerAddress:orgDeployerAddr,deployParams:unsigned,issuanceLimits:config.issuanceLimits};
    const intent=params.zkConfig?buildDeployFullOrgWithZkEmail({...args,zkConfig:params.zkConfig}):buildDeployFullOrg(args);
    await verifyOrgDeploymentCapability(check.provider,config,intent,readiness.founder,
      config.paymaster?.funding?ethers.utils.parseEther(config.paymaster.funding):undefined,{simulateMirror:true});
  };
  await verifyCapability();

  // Upload org metadata to IPFS
  const metaCid = preparedHash ? bytes32ToCidV0(preparedHash) : await pinJson(serializedMetadata, ctx.ipfs);
  const metadataHash = preparedHash ?? metadataPointerToBytes32(metaCid);

  // Publication can take time. Do not authorize a new or changed username
  // from stale reads. A concurrent transaction can still race inclusion.
  try { requireUnchangedGenesisDeployment(readiness,await inspectGenesisDeployment(check)); await verifyCapability(); }
  catch(error){
    if(!preparedHash && error instanceof CliError)throw new CliError(error.message,error.code,
      'Public deployment metadata was already pinned as '+metaCid+'. Inspect the current state before retrying.');
    throw error;
  }
  let regDeadline=0,regNonce:ethers.BigNumberish=0,regSignature='0x',deployerUsername='';
  if(readiness.registrationRequired){
    deployerUsername=readiness.username;
    regNonce=readiness.registrationNonce!;
    regDeadline=params.regDeadline??Math.floor(Date.now()/1000)+900;
    regSignature=await signRegisterAccount(params.signer,{
      registryAddress:registryAddr,chainId:ctx.chainId,user:readiness.founder,
      username:deployerUsername,nonce:regNonce,deadline:regDeadline,
    });
  }
  const deployParams=buildDeploymentParams(config,{
    orgId,metadataHash,registryAddr,deployerAddress:readiness.founder,
    deployerUsername,regDeadline,regNonce,regSignature,
  });

  const txValue = config.paymaster?.funding
    ? ethers.utils.parseEther(config.paymaster.funding)
    : undefined;

  const buildArgs: DeployFullOrgArgs = {
    orgDeployerAddress: orgDeployerAddr,
    deployParams,
    issuanceLimits: config.issuanceLimits,
    value: txValue,
    orgId,
    orgName: config.orgName,
  };
  const intent = params.zkConfig ? buildDeployFullOrgWithZkEmail({ ...buildArgs, zkConfig: params.zkConfig }) : buildDeployFullOrg(buildArgs);
  intent.meta.ipfs = { cid: metaCid, metadata };
  intent.meta.summary = { ...intent.meta.summary, deployerVersion, deployerVersionVerified: true,
    founderUsername:readiness.username,founderRegistrationRequired:readiness.registrationRequired };
  return intent;
}

// ---------------------------------------------------------------------------
// pop org update-metadata — Level 1
// ---------------------------------------------------------------------------

export interface UpdateOrgMetaArgs {
  /** OrgRegistry proxy (global infrastructure, not an org module). */
  orgRegistryAddress: string;
  orgId: string;
  /** Full replacement org name (the write overwrites name + metadata). */
  name: string;
  /** bytes32 of the pinned metadata CID. */
  metadataHash: string;
}

/**
 * Port of `pop org update-metadata` — src/commands/org/update-metadata.ts.
 * OrgRegistry.updateOrgMetaAsAdmin(orgId, stringToBytes(name), metadataHash).
 * Caller must wear the org's metadata-admin hat (topHat fallback) — revert
 * NotOrgMetadataAdmin otherwise. FULL OVERWRITE of name + metadata hash.
 */
export function buildUpdateOrgMetaAsAdmin(a: UpdateOrgMetaArgs): TxIntent {
  return {
    to: a.orgRegistryAddress,
    abi: getAbi('OrgRegistry'),
    method: 'updateOrgMetaAsAdmin',
    args: [a.orgId, stringToBytes(a.name), a.metadataHash],
    meta: {
      domain: 'org',
      action: 'update-metadata',
      orgId: a.orgId,
      summary: { name: a.name, metadataHash: a.metadataHash },
    },
  };
}

// ---------------------------------------------------------------------------
// pop org update-metadata — Level 2
// ---------------------------------------------------------------------------

export interface UpdateOrgMetaParams extends OrgMetadataUpdates {
  /** Org name or 0x id. */
  org: string;
  /** New org name; omitted/empty keeps the established current name (full-overwrite write). */
  name?: string;
  /** Raw logo bytes to pin (replaces the CLI's fs.readFileSync path). */
  logo?: Uint8Array;
}

/**
 * Resolved builder for `pop org update-metadata` — src/commands/org/update-metadata.ts.
 *
 * Merge base is the RAW IPFS doc (fetchJson of the current metadataHash),
 * spread FIRST so unknown keys (e.g. zkEmailAllowlist) and frontend key order
 * survive; a positive pointer requires a valid raw object, regardless of
 * indexed display richness. An explicit null/empty/zero pointer initializes
 * a fresh base; missing/undefined pointer evidence refuses the overwrite.
 * Preserving the name also requires an established current string value.
 */
export async function updateOrgMetaIntent(
  ctx: PopContext,
  params: UpdateOrgMetaParams
): Promise<TxIntent> {
  validateOrgMetadataUpdates(params);
  if (params.name === undefined && params.description === undefined && params.logo === undefined && params.logoCid === undefined && params.links === undefined
    && params.backgroundColor === undefined && params.hideTreasury === undefined && params.useTokenSymbol === undefined
    && params.taskPayoutHoursOnly === undefined && params.taskPayoutHourlyRate === undefined && params.zkEmailAllowlist === undefined && params.extensions === undefined) {
    throw new CliError(
      'At least one metadata field must be provided.',
      EXIT.USAGE,
      'Available: --name, --description, --logo, --links, --background-color, --hide-treasury'
    );
  }

  const orgId = await resolveOrgId(ctx.client, params.org, ctx.chainId);

  // Resolve OrgRegistry address (global infrastructure, not an org module)
  const orgRegistryAddr = await resolveOrgRegistryAddress(ctx);

  // Fetch existing metadata to preserve fields not being updated.
  const existing = await ctx.client.query<{ organization: any }>(
    FETCH_ORG_FULL_DATA,
    { orgId },
    ctx.chainId
  );
  if (!existing.organization) {
    throw new CliError(
      `Organization ${orgId} is not indexed on this chain.`,
      EXIT.INFRA,
      'This write overwrites the org name and metadata wholesale; refusing to send it against '
        + 'an unknown org would otherwise blank both. Check --chain, or retry once indexed.'
    );
  }
  const currentName = existing.organization.name;
  // Empty replacement names retain the historical keep-current policy. Do
  // not invent an empty current name from an incomplete adapter response.
  if (!params.name && (!Object.prototype.hasOwnProperty.call(existing.organization, 'name') || typeof currentName !== 'string')) {
    throw new CliError(
      'Could not establish the org\'s current name from the indexed source.',
      EXIT.INFRA,
      'This write overwrites the org name and metadata wholesale. Supply a new name deliberately, '
        + 'or retry once the indexed response includes the current name.'
    );
  }
  const nameToSend = params.name || currentName;
  const currentMetadataHash = existing.organization.metadataHash;
  if (!Object.prototype.hasOwnProperty.call(existing.organization, 'metadataHash')
    || (currentMetadataHash !== null && typeof currentMetadataHash !== 'string')) {
    throw new CliError(
      'Could not establish the org\'s current metadata pointer from the indexed source.',
      EXIT.INFRA,
      'This write is a full overwrite — missing or undefined metadataHash is unknown, not an empty '
        + 'metadata base. Retry once the indexed response establishes the current pointer.'
    );
  }

  // The RAW IPFS doc — not the subgraph's typed projection — is the merge base
  // (see mergeOrgMetadata for why).
  let rawMeta: any = {};
  const hasPointer = currentMetadataHash !== null && currentMetadataHash !== ''
    && !(typeof currentMetadataHash === 'string' && /^0x0+$/i.test(currentMetadataHash));
  if (hasPointer) {
    try {
      rawMeta = requireRawOrgMetadata(await fetchJson<unknown>(currentMetadataHash, ctx.ipfs));
    } catch {
      throw new CliError(
        'Could not fetch the org\'s current metadata from IPFS, so unknown fields cannot be preserved.',
        EXIT.INFRA,
        'This write is a full overwrite — proceeding would drop any metadata key the CLI does not '
          + 'model. Retry once IPFS responds.'
      );
    }
  }
  const currentMeta: any = rawMeta;

  // Validate the full document before uploading even a logo (cycles/non-JSON extensions fail here).
  serializeOrgMetadata(mergeOrgMetadata(currentMeta, params));

  // Upload logo to IPFS if provided
  let logoCid = params.logoCid;
  if (params.logo) {
    logoCid = await pinFile(params.logo, ctx.ipfs);
  }

  const metadata = mergeOrgMetadata(currentMeta, {
    description: params.description,
    links: params.links,
    logoCid,
    backgroundColor: params.backgroundColor,
    hideTreasury: params.hideTreasury,
    useTokenSymbol: params.useTokenSymbol,
    taskPayoutHoursOnly: params.taskPayoutHoursOnly,
    taskPayoutHourlyRate: params.taskPayoutHourlyRate,
    zkEmailAllowlist: params.zkEmailAllowlist,
    extensions: params.extensions,
  });

  const metaCid = await pinJson(serializeOrgMetadata(metadata), ctx.ipfs);
  const metadataHash = metadataPointerToBytes32(metaCid);

  const intent = buildUpdateOrgMetaAsAdmin({
    orgRegistryAddress: orgRegistryAddr,
    orgId,
    name: nameToSend,
    metadataHash,
  });
  intent.meta.ipfs = { cid: metaCid, metadata };
  if (logoCid) (intent.meta.summary as Record<string, unknown>).logoCid = logoCid;
  return intent;
}

// ---------------------------------------------------------------------------
// pop org set-metadata-admin — Level 1 (governance wrap)
// ---------------------------------------------------------------------------

export interface SetMetadataAdminProposalArgs {
  /** Org HybridVoting module (the proposal target). */
  hybridVotingAddress: string;
  /** OrgRegistry proxy (the option-0 execution target). */
  orgRegistryAddress: string;
  orgId: string;
  /** New metadata-admin hat; 0 clears the override (topHat fallback). */
  hatId: ethers.BigNumberish;
  durationMinutes: ethers.BigNumberish;
  /** Proposal title; default matches the CLI. */
  title?: string;
  /** bytes32 of the pinned proposal metadata CID. */
  descriptionHash: string;
}

/** The exact proposal title `pop org set-metadata-admin` uses. */
export function setMetadataAdminTitle(hatId: ethers.BigNumberish): string {
  return `Set org metadata-admin hat to ${ethers.BigNumber.from(hatId).toString()}`;
}

/**
 * Port of `pop org set-metadata-admin` — src/commands/org/set-metadata-admin.ts.
 *
 * setOrgMetadataAdminHat(bytes32 orgId, uint256 hatId) is executor-only after
 * bootstrap (revert NotOrgExecutor), so it ships as a HybridVoting proposal
 * whose option-0 execution batch calls the OrgRegistry via the executor.
 * Option 1 is "keep current" (empty batch). hatId 0 is meaningful: it clears
 * the override so updateOrgMetaAsAdmin falls back to the org topHat.
 */
export function buildSetMetadataAdminProposal(a: SetMetadataAdminProposalArgs): TxIntent {
  const hatId = ethers.BigNumber.from(a.hatId);
  // Same inline fragment the CLI encodes with — identical selector + calldata
  // to the full OrgRegistry ABI.
  const registryIface = new ethers.utils.Interface([
    'function setOrgMetadataAdminHat(bytes32 orgId, uint256 hatId)',
  ]);
  const setHatCall = registryIface.encodeFunctionData('setOrgMetadataAdminHat', [a.orgId, hatId]);

  return buildGovernanceProposal({
    votingAddress: a.hybridVotingAddress,
    votingAbiName: 'HybridVotingNew',
    title: a.title ?? setMetadataAdminTitle(hatId),
    descriptionHash: a.descriptionHash,
    durationMinutes: a.durationMinutes,
    numOptions: 2,
    batches: [
      [{ target: a.orgRegistryAddress, value: ethers.BigNumber.from(0), calldata: setHatCall }], // option 0: apply
      [], // option 1: keep current
    ],
    hatIds: [],
    orgId: a.orgId,
    domain: 'org',
    action: 'set-metadata-admin',
    summary: { hatId: hatId.toString(), orgRegistry: a.orgRegistryAddress },
  });
}

// ---------------------------------------------------------------------------
// pop org set-metadata-admin — Level 2
// ---------------------------------------------------------------------------

export interface SetMetadataAdminParams {
  /** Org name or 0x id. */
  org: string;
  /** New metadata-admin hat (decimal/hex); 0 = clear (topHat fallback). */
  hatId: ethers.BigNumberish;
  /** Vote duration in minutes — CLI default 60. */
  durationMinutes?: number;
}

/**
 * Resolved builder for `pop org set-metadata-admin` — src/commands/org/set-metadata-admin.ts.
 * Resolves the org's HybridVoting module + the global OrgRegistry, pins the
 * proposal metadata ({description, optionNames, createdAt} — key order is
 * load-bearing), and delegates to buildSetMetadataAdminProposal.
 */
export async function setMetadataAdminIntent(
  ctx: PopContext,
  params: SetMetadataAdminParams
): Promise<TxIntent> {
  const hatId = ethers.BigNumber.from(params.hatId);
  const durationMinutes = params.durationMinutes ?? 60;

  const modules = await resolveOrgModules(ctx.client, params.org, ctx.chainId);
  const hybridVotingAddress = modules.hybridVotingAddress;
  if (!hybridVotingAddress) {
    throw new CliError('HybridVoting not deployed for this org — cannot create a governance proposal.', EXIT.PRECONDITION);
  }

  // OrgRegistry is global infrastructure (not an org module).
  const orgRegistryAddr = await resolveOrgRegistryAddress(ctx);

  const hatLabel = hatId.isZero() ? '0 (clear — topHat fallback)' : hatId.toString();
  const title = setMetadataAdminTitle(hatId);
  // Proposal metadata — key order (description, optionNames, createdAt) is a
  // protocol contract (metadata/proposal.ts); text matches the CLI exactly.
  const metadata = buildProposalMetadata({
    description: `Set the org's metadata-admin hat to ${hatLabel} via OrgRegistry.setOrgMetadataAdminHat. Wearers of this hat can update the org name/metadata directly (pop org update-metadata) without a vote.${hatId.isZero() ? ' A value of 0 clears the override so the org topHat is required instead.' : ''}`,
    optionNames: [title, 'Keep current metadata admin'],
  });

  const cid = await pinJson(serializeProposalMetadata(metadata), ctx.ipfs);
  const descriptionHash = ipfsCidToBytes32(cid);

  const intent = buildSetMetadataAdminProposal({
    hybridVotingAddress,
    orgRegistryAddress: orgRegistryAddr,
    orgId: modules.orgId,
    hatId,
    durationMinutes,
    title,
    descriptionHash,
  });
  intent.meta.ipfs = { cid, metadata };
  return intent;
}
