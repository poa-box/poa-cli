/**
 * Project-domain transaction builders (TaskManagerNew createProject /
 * deleteProject, plus the governance-wrapped propose path).
 *
 * Level 1 — pure builders returning TxIntents (or an ExecutionCall for the
 * governance wrap). Level 2 — resolved builders that resolve the org, pin the
 * `{description}` project metadata when given, and delegate. Same rules as
 * tx/task: confirmation prompts, pre-flights and receipt parsing are host UX.
 */

import { ethers } from 'ethers';
import { requireRawUint, type RawUintInput } from '../amounts';
import { metadataPointerToBytes32 } from '../encoding/cid';
import type { TxIntent } from './intent';
import { buildGovernanceProposal, encodeExecutorCall, type ExecutionCall } from './governance';
import { createReadContract, getAbi } from '../contracts';
import { getImplementation } from '../version';
import { stringToBytes, ipfsCidToBytes32 } from '../encoding';
import { pinJson } from '../ipfs';
import { CliError } from '../errors';
import { EXIT } from '../exit-codes';
import type { PopContext } from '../context';
import { resolveOrgModules, requireModule } from '../reads/resolve';
import { resolveProjectInput } from '../reads/project';
import { buildProjectMetadata, serializeProjectMetadata } from '../metadata/task';
import { buildProposalMetadata, serializeProposalMetadata } from '../metadata/proposal';

// ─────────────────────────── Level 1: pure builders ───────────────────────────

/**
 * BootstrapProjectConfig inputs. Struct field order (verified against the
 * createProject components in the synced TaskManagerNew ABI, and the send
 * sites in project/create.ts + project/propose.ts):
 * [title, metaHash, cap, managers, createHats, claimHats, reviewHats,
 *  assignHats, bountyTokens, bountyCaps].
 */
export interface CreateProjectArgs {
  taskManagerAddress: string;
  /** Project name; encoded with stringToBytes here. */
  name: string;
  /** CIDv0 or bytes32 of the pinned `{description}` doc; omit ⇒ HashZero. */
  metadataHash?: string;
  /** Human PT cap (18 decimals applied here; 0/omitted = unlimited). */
  cap?: number | string;
  /** Manager addresses (project propose forces this empty — hat-based). */
  managers?: string[];
  createHats?: ethers.BigNumberish[];
  claimHats?: ethers.BigNumberish[];
  reviewHats?: ethers.BigNumberish[];
  assignHats?: ethers.BigNumberish[];
  /** Bounty token addresses (parallel to bountyCaps). */
  bountyTokens?: string[];
  /** Bounty caps in RAW wei, exactly as the CLI takes --bounty-caps. */
  bountyCaps?: ethers.BigNumberish[];
  orgId?: string;
}

/**
 * The raw BootstrapProjectConfig tuple, shared by the direct and the
 * governance-wrapped paths so the two cannot drift.
 */
export function encodeProjectStruct(a: CreateProjectArgs): unknown[] {
  if ([a.createHats, a.claimHats, a.reviewHats, a.assignHats].some(rows => rows?.length)) throw new Error('Project permission arrays were removed. Configure MembershipAuthority TM_PERMS using projectId + 1 after creating the project.');
  const title = stringToBytes(a.name);
  if (title.length === 0 || title.length > 256) throw new Error('Project title must contain 1–256 UTF-8 bytes.');
  const cap = ethers.utils.parseUnits(String(a.cap ?? 0), 18);
  const caps = (a.bountyCaps ?? []).map(c => ethers.BigNumber.from(c));
  const maxPayout = ethers.BigNumber.from(10).pow(24);
  const unlimited = ethers.BigNumber.from(2).pow(128).sub(1);
  if ([cap, ...caps].some(value => value.lt(0) || (value.gt(maxPayout) && !value.eq(unlimited)))) throw new Error('Project and bounty caps must be at most 1e24 base units or the uint128 unlimited sentinel.');
  if ((a.bountyTokens ?? []).length !== caps.length) throw new Error('Bounty tokens and caps must have equal lengths.');
  for (const address of [...(a.managers ?? []), ...(a.bountyTokens ?? [])]) {
    if (!ethers.utils.isAddress(address) || address.toLowerCase() === ethers.constants.AddressZero) throw new Error('Project managers and bounty tokens must be non-zero addresses.');
  }
  return [
    title,
    a.metadataHash ? ipfsCidToBytes32(a.metadataHash) : ethers.constants.HashZero,
    cap,
    a.managers ?? [],
    [],
    [],
    [],
    [],
    a.bountyTokens ?? [],
    caps,
  ];
}

/**
 * Port of `pop project create` — src/commands/project/create.ts
 * (createProject send). Direct tx: _requireCreator() gates on-chain (creator
 * hat or executor); permissions are not pre-checked.
 */
export function buildCreateProject(a: CreateProjectArgs): TxIntent {
  return {
    to: a.taskManagerAddress,
    abi: getAbi('TaskManagerNew'),
    method: 'createProject',
    args: [encodeProjectStruct(a)],
    meta: {
      domain: 'project',
      action: 'create',
      orgId: a.orgId,
      summary: { name: a.name, cap: a.cap ? String(a.cap) : 'unlimited' },
    },
  };
}

export interface DeleteProjectArgs {
  taskManagerAddress: string;
  /** Resolved bytes32 project id. */
  projectId: string;
  orgId?: string;
}

/**
 * Port of `pop project delete` — src/commands/project/delete.ts
 * (deleteProject send; DESTRUCTIVE — consent is host UX).
 */
export function buildDeleteProject(a: DeleteProjectArgs): TxIntent {
  return {
    to: a.taskManagerAddress,
    abi: getAbi('TaskManagerNew'),
    method: 'deleteProject',
    args: [a.projectId],
    meta: { domain: 'project', action: 'delete', orgId: a.orgId, summary: { projectId: a.projectId } },
  };
}

/**
 * The createProject(BootstrapProjectConfig) call the executor performs when a
 * `pop project propose` vote passes — src/commands/project/propose.ts:97
 * (encoded via the full TaskManagerNew ABI, exactly as the CLI's loadAbi path).
 */
export function buildCreateProjectCall(a: CreateProjectArgs): ExecutionCall {
  return encodeExecutorCall('TaskManagerNew', a.taskManagerAddress, 'createProject', [encodeProjectStruct(a)]);
}

export interface ProposeProjectArgs {
  hybridVotingAddress: string;
  taskManagerAddress: string;
  /** For Executor v7+: commit the exact expected createProject return value. */
  executorAddress?: string;
  expectedProjectId?: string;
  /** Project name (used for the struct AND the proposal title/option names). */
  name: string;
  /** CIDv0 or bytes32 of the pinned project `{description}` doc; omit ⇒ HashZero. */
  metadataHash?: string;
  /** Human PT cap (0/omitted = unlimited). */
  cap?: number | string;
  managers?: string[];
  createHats?: ethers.BigNumberish[];
  claimHats?: ethers.BigNumberish[];
  reviewHats?: ethers.BigNumberish[];
  assignHats?: ethers.BigNumberish[];
  /** Vote duration in minutes. */
  durationMinutes: ethers.BigNumberish;
  /** CIDv0 or bytes32 of the pinned proposal metadata. */
  descriptionHash: string;
  orgId?: string;
}

/**
 * Port of `pop project propose` — src/commands/project/propose.ts.
 * HybridVoting.createProposal(`Create project: <name>`, descriptionHash,
 * duration, 2, [[createProject call], []], []). Explicit address managers remain supported; authority TM_PERMS replaces the retired role-mask arrays.
 */
export function buildProposeProject(a: ProposeProjectArgs): TxIntent {
  let call = buildCreateProjectCall({
    taskManagerAddress: a.taskManagerAddress,
    name: a.name,
    metadataHash: a.metadataHash,
    cap: a.cap,
    managers: a.managers ?? [],
    createHats: a.createHats,
    claimHats: a.claimHats,
    reviewHats: a.reviewHats,
    assignHats: a.assignHats,
    bountyTokens: [],
    bountyCaps: [],
  });
  if ((a.executorAddress === undefined) !== (a.expectedProjectId === undefined)) throw new Error('Checked project proposal needs both executorAddress and expectedProjectId');
  if (a.executorAddress !== undefined) {
    const id = requireRawUint(a.expectedProjectId!, 48);
    if (!ethers.utils.isAddress(a.executorAddress) || a.executorAddress.toLowerCase() === ethers.constants.AddressZero) throw new Error('Executor must be nonzero');
    const expectedReturn = ethers.utils.hexZeroPad(ethers.BigNumber.from(id).toHexString(), 32);
    call = encodeExecutorCall('Executor', a.executorAddress, 'checkedCall', [call.target, call.calldata, ethers.utils.keccak256(expectedReturn)]);
  }
  return buildGovernanceProposal({
    votingAddress: a.hybridVotingAddress,
    votingAbiName: 'HybridVotingNew',
    title: `Create project: ${a.name}`,
    descriptionHash: ipfsCidToBytes32(a.descriptionHash),
    durationMinutes: a.durationMinutes,
    numOptions: 2,
    batches: [
      [call], // option 0: create project
      [],     // option 1: do nothing
    ],
    hatIds: [],
    orgId: a.orgId,
    domain: 'project',
    action: 'propose',
    summary: { name: a.name, cap: a.cap ? String(a.cap) : 'unlimited', ...(a.expectedProjectId !== undefined ? { expectedProjectId: a.expectedProjectId, checkedReturn: true } : {}) },
  });
}

/** Resolve a project proposal against the actual governor, TaskManager and
 * Executor. All calls are read-only, including the simulated createProject.
 * An intervening successful project creation can invalidate the expected ID;
 * the committed checkedCall then fails atomically instead of creating a
 * different project. The returned ID is exact, never a subgraph last-ID guess.
 */
export async function resolveCheckedProjectId(
  provider: ethers.providers.Provider, executorAddress: string,
  a: ProposeProjectArgs,
): Promise<string | undefined> {
  const indexedExecutor = ethers.utils.getAddress(executorAddress);
  const [governorExecutor, taskExecutorRaw, implementation] = await Promise.all([
    createReadContract(a.hybridVotingAddress, 'HybridVotingNew', provider).executor(),
    createReadContract(a.taskManagerAddress, 'TaskManagerNew', provider).getLensData(4, '0x'),
    getImplementation(provider, executorAddress),
  ]);
  const [taskExecutor] = ethers.utils.defaultAbiCoder.decode(['address'], taskExecutorRaw);
  if (ethers.utils.getAddress(governorExecutor) !== indexedExecutor || ethers.utils.getAddress(taskExecutor) !== indexedExecutor) {
    throw new CliError('Indexed Executor differs from current governor or TaskManager. Refresh the org snapshot.', EXIT.PRECONDITION);
  }
  const code = await provider.getCode(implementation);
  const checkedIface = new ethers.utils.Interface(getAbi('Executor'));
  if (!code || code === '0x') throw new CliError('Executor implementation unavailable', EXIT.PRECONDITION);
  const checked = code.toLowerCase().includes(checkedIface.getSighash('checkedCall').slice(2).toLowerCase());
  if (!checked) {
    if (a.expectedProjectId !== undefined) throw new CliError('Selected Executor lacks checkedCall; cannot commit the expected project ID.', EXIT.PRECONDITION);
    return undefined;
  }
  const preview = buildProposeProject({ ...a, executorAddress: undefined, expectedProjectId: undefined });
  const raw = (preview.args[4] as any)[0][0];
  const returned = await provider.call({ from: executorAddress, to: a.taskManagerAddress, data: raw[2], value: raw[1] });
  const [projectId] = new ethers.utils.Interface(getAbi('TaskManagerNew')).decodeFunctionResult('createProject', returned);
  const expectedProjectId = ethers.BigNumber.from(projectId).toString();
  if (a.expectedProjectId !== undefined && (!/^\d+$/.test(a.expectedProjectId) || !ethers.BigNumber.from(a.expectedProjectId).eq(expectedProjectId))) {
    throw new CliError('Expected project ID does not match the current simulation; recheck current project history.', EXIT.PRECONDITION);
  }
  const checkedPreview = buildProposeProject({ ...a, executorAddress, expectedProjectId });
  const action = (checkedPreview.args[4] as any)[0][0];
  const checkedReturn = await provider.call({ from: executorAddress, to: executorAddress, data: action[2], value: action[1] });
  if (checkedReturn !== '0x') throw new CliError('Checked project return simulation failed; no proposal published.', EXIT.PRECONDITION);
  return expectedProjectId;
}

// ─────────────────────────── Level 2: resolved builders ───────────────────────────

export interface CreateProjectParams {
  org: string;
  name: string;
  /** Pinned as `{description}` only when given (else metaHash = HashZero). */
  description?: string;
  cap?: number;
  managers?: string[];
  createHats?: Array<string | number>;
  claimHats?: Array<string | number>;
  reviewHats?: Array<string | number>;
  assignHats?: Array<string | number>;
  bountyTokens?: string[];
  /** Raw wei values, as `--bounty-caps` takes them. */
  bountyCaps?: Array<string | number>;
}

/**
 * Port of `pop project create` — src/commands/project/create.ts. Resolves the
 * org's TaskManager, pins the `{description}` metadata when provided, and
 * delegates to buildCreateProject.
 */
export async function createProjectIntent(ctx: PopContext, p: CreateProjectParams): Promise<TxIntent> {
  encodeProjectStruct({ ...p, taskManagerAddress: ethers.constants.AddressZero });
  const modules = await resolveOrgModules(ctx.client, p.org, ctx.chainId);
  const taskManagerAddress = requireModule(modules, 'taskManagerAddress');

  let metaCid: string | undefined;
  let metadata: ReturnType<typeof buildProjectMetadata> | undefined;
  if (p.description) {
    metadata = buildProjectMetadata(p.description);
    metaCid = await pinJson(serializeProjectMetadata(metadata), ctx.ipfs);
  }

  const intent = buildCreateProject({
    taskManagerAddress,
    name: p.name,
    metadataHash: metaCid,
    cap: p.cap,
    managers: p.managers,
    createHats: p.createHats,
    claimHats: p.claimHats,
    reviewHats: p.reviewHats,
    assignHats: p.assignHats,
    bountyTokens: p.bountyTokens,
    bountyCaps: p.bountyCaps,
    orgId: modules.orgId,
  });
  if (metaCid && metadata) intent.meta.ipfs = { cid: metaCid, metadata };
  return intent;
}

export interface DeleteProjectParams {
  org: string;
  /** bytes32 hex | composite '<tm>-<hex>' | decimal counter | title. */
  project: string;
}

/**
 * Port of `pop project delete` — src/commands/project/delete.ts. Resolves the
 * project input (bytes32 / composite / decimal → bytes32(uint) / title via
 * subgraph) and builds deleteProject. The existence pre-flight (lens
 * PROJECT_INFO) and destructive consent are host UX.
 */
export async function deleteProjectIntent(ctx: PopContext, p: DeleteProjectParams): Promise<TxIntent> {
  const modules = await resolveOrgModules(ctx.client, p.org, ctx.chainId);
  const taskManagerAddress = requireModule(modules, 'taskManagerAddress');

  const { pid, title } = await resolveProjectInput(ctx.client, p.project, modules.orgId, ctx.chainId);

  const intent = buildDeleteProject({ taskManagerAddress, projectId: pid, orgId: modules.orgId });
  if (title && intent.meta.summary) intent.meta.summary.title = title;
  return intent;
}

export interface ProposeProjectParams {
  org: string;
  name: string;
  description?: string;
  cap?: number;
  managers?: string[];
  /** Vote duration in minutes (CLI default 1440 = 24h). */
  duration?: number;
  expectedProjectId?: string;
  createHats?: Array<string | number>;
  claimHats?: Array<string | number>;
  reviewHats?: Array<string | number>;
  assignHats?: Array<string | number>;
}

/**
 * Port of `pop project propose` — src/commands/project/propose.ts. Two pins:
 * the project `{description}` doc (only when given) and the proposal metadata
 * {description, optionNames, createdAt} with the CLI's exact strings. Then
 * wraps the createProject calldata in a HybridVoting proposal.
 */
export async function proposeProjectIntent(ctx: PopContext, p: ProposeProjectParams): Promise<TxIntent> {
  encodeProjectStruct({ ...p, taskManagerAddress: ethers.constants.AddressZero });
  const modules = await resolveOrgModules(ctx.client, p.org, ctx.chainId);
  const taskManagerAddress = requireModule(modules, 'taskManagerAddress');
  const hybridVotingAddress = modules.hybridVotingAddress;
  if (!hybridVotingAddress) {
    throw new CliError('No HybridVoting found for this org', EXIT.PRECONDITION, 'This org cannot run governance proposals.');
  }
  const duration = p.duration ?? 1440;
  const expectedProjectId = ctx.provider ? await resolveCheckedProjectId(ctx.provider, requireModule(modules, 'executorAddress'), {
    ...p, taskManagerAddress, hybridVotingAddress, durationMinutes: duration,
    metadataHash: ethers.constants.HashZero, descriptionHash: ethers.constants.HashZero,
  }) : p.expectedProjectId;

  // Pin project metadata to IPFS (only when a description was given).
  let metaCid: string | undefined;
  if (p.description) {
    metaCid = await pinJson(serializeProjectMetadata(buildProjectMetadata(p.description)), ctx.ipfs);
  }

  // Proposal metadata — key order {description, optionNames, createdAt} is a
  // protocol contract; strings match project/propose.ts verbatim.
  const proposalMeta = buildProposalMetadata({
    description: `Create project "${p.name}"${p.description ? ': ' + p.description : ''}. PT cap: ${p.cap || 'unlimited'}. If this proposal passes, the project will be created automatically via execution call.`,
    optionNames: [`Create "${p.name}"`, 'Do not create'],
  });
  const proposalCid = await pinJson(serializeProposalMetadata(proposalMeta), ctx.ipfs);

  const intent = buildProposeProject({
    hybridVotingAddress,
    taskManagerAddress,
    executorAddress: expectedProjectId === undefined ? undefined : requireModule(modules, 'executorAddress'),
    expectedProjectId,
    name: p.name,
    metadataHash: metaCid,
    cap: p.cap,
    managers: p.managers,
    createHats: p.createHats,
    claimHats: p.claimHats,
    reviewHats: p.reviewHats,
    assignHats: p.assignHats,
    durationMinutes: duration,
    descriptionHash: proposalCid,
    orgId: modules.orgId,
  });
  intent.meta.ipfs = { cid: proposalCid, metadata: proposalMeta };
  if (!ctx.provider) intent.meta.summary = { ...intent.meta.summary, executorCapabilityVerified: false,
    warning: 'Offline builder: verify live Executor capability and use an exact checkedCall for v7 before broadcast.' };
  return intent;
}

/** Exact raw cap boundary; zero and uint128 max retain their distinct contract semantics. */
export function requireProjectCapRaw(value: RawUintInput): string {
  const raw = requireRawUint(value, 128);
  if (BigInt(raw) > 10n ** 24n && BigInt(raw) !== (1n << 128n) - 1n) throw new Error('Cap exceeds 1e24 or uint128 unlimited sentinel');
  return raw;
}
export interface CreateProjectRawArgs extends Omit<CreateProjectArgs, 'cap' | 'bountyCaps'> {
  capRaw?: RawUintInput;
  bountyCapsRaw?: RawUintInput[];
}
export function encodeProjectStructRaw(a: CreateProjectRawArgs): unknown[] {
  // Reuse title/address/retired-array checks without passing raw cap through human scaling.
  const tuple = encodeProjectStruct({ ...a, cap: 0, bountyCaps: [] , bountyTokens: [] });
  const tokens = a.bountyTokens ?? [];
  const caps = (a.bountyCapsRaw ?? []).map(requireProjectCapRaw);
  if (tokens.length !== caps.length) throw new Error('Bounty tokens and caps must have equal lengths');
  for (const token of tokens) if (!ethers.utils.isAddress(token) || token.toLowerCase() === ethers.constants.AddressZero) throw new Error('Bounty token must be nonzero');
  if (!ethers.utils.isAddress(a.taskManagerAddress) || a.taskManagerAddress.toLowerCase() === ethers.constants.AddressZero) throw new Error('TaskManager must be nonzero');
  tuple[1] = a.metadataHash ? metadataPointerToBytes32(a.metadataHash) : ethers.constants.HashZero;
  tuple[2] = requireProjectCapRaw(a.capRaw ?? '0');
  tuple[8] = tokens;
  tuple[9] = caps;
  return tuple;
}
export function buildCreateProjectRaw(a: CreateProjectRawArgs): TxIntent {
  return { to: a.taskManagerAddress, abi: getAbi('TaskManagerNew'), method: 'createProject', args: [encodeProjectStructRaw(a)],
    meta: { domain: 'project', action: 'create', orgId: a.orgId, summary: { name: a.name, capRaw: requireProjectCapRaw(a.capRaw ?? '0') } } };
}
