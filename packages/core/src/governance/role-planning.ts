import { ethers } from 'ethers';
import { requireRawUint } from '../amounts';
import { assertPlanScope, assertSourceBlock, assertSourceRef, Fact, PlanConsequence, PlanResult, PlanScope, requireCompleteSnapshot, SourceBlock, SourceRef, SourceSnapshot } from '../data/facts';
import { predictNextSubjectIds, normalizeSubjectId, SubjectAllocation, SubjectCreationProposal, subjectCreationRaceFacts } from '../authority/ids';
import { AuthorityReadiness, isAuthorityReady } from '../reads/authority';
import { buildAuthorityAction, permissionWord, projectContext } from '../tx/authority';
import { encodeIntent } from '../tx/intent';
import { encodeExecutorCall, ExecutionCall } from '../tx/governance';
import { validateGovernanceBatches } from './capabilities';
import { paymasterSubjectKey, SUBJECT_TYPE } from '../sponsorship/codec';
import { metadataPointerToBytes32 } from '../encoding/cid';
import { mergeVerifiedAllowlist, VerifiedAllowlist } from '../email/allowlist';
import { getAbi } from '../contracts';

export interface PlanningFreshness { now: number; maxAgeSeconds: number; /** Explicit host-observed current org-chain block, never an inferred head. */ block: SourceBlock }
/** Live source, explicit clock, complete fields and scope; no implicit Date.now. */
export function requireLivePlanningSnapshot<T>(snapshot: SourceSnapshot<T>, scope: PlanScope, freshness: PlanningFreshness): T {
  const data = requireCompleteSnapshot(snapshot, { scope, indexed: false, block: freshness.block });
  if (!freshness.block) throw new Error('CURRENT_LIVE_BLOCK_REQUIRED');
  if (snapshot.source.snapshot !== 'latest' && snapshot.source.snapshot !== 'pinned') throw new Error('LIVE_SNAPSHOT_UNPROVEN');
  const at = snapshot.source.observedAt;
  if (!Number.isSafeInteger(freshness.now) || !Number.isSafeInteger(freshness.maxAgeSeconds) || freshness.maxAgeSeconds < 0
    || at === undefined || freshness.now < at || freshness.now - at > freshness.maxAgeSeconds) throw new Error('LIVE_EVIDENCE_STALE');
  return data;
}
/** Attached fields prove their own contract/account/block. The complete parent
 * proves aggregate module bindings; fields need not repeat that entire map,
 * but any explicitly supplied binding must agree. */
export function requirePlanningFact<T>(fact: Fact<T> | undefined, snapshot: SourceSnapshot<unknown>, scope: PlanScope, code: string): T {
  if (!fact || fact.state !== 'known') throw new Error(code);
  if (fact.source) {
    assertSourceRef(fact.source);
    assertPlanScope(fact.source, { ...scope, contracts: undefined });
    for (const expected of [snapshot.source.contracts, scope.contracts]) {
      for (const [key, contract] of Object.entries(expected ?? {})) if (fact.source.contracts?.[key] !== undefined) {
        assertPlanScope(fact.source, { chainId: scope.chainId, contracts: { [key]: contract } });
      }
    }
    if (fact.source.indexed !== snapshot.source.indexed) throw new Error('FIELD_SOURCE_KIND_MISMATCH');
    if (snapshot.source.block) assertSourceBlock(fact.source.block, snapshot.source.block);
  }
  return fact.value;
}
export function governancePlanBlocked<T>(error: unknown, consequences: readonly PlanConsequence[] = []): PlanResult<T> {
  const candidate = (error as { code?: string })?.code ?? (error instanceof Error ? error.message : '');
  const code = /^[A-Z][A-Z_0-9]+$/.test(candidate) ? candidate : 'INVALID_GOVERNANCE_PLAN';
  return { status: 'blocked', codes: [code], prerequisites: [{ code }], consequences };
}
export function authorityExecutionCall(authority: string, method: Parameters<typeof buildAuthorityAction>[0]['method'], args: unknown[]): ExecutionCall {
  const intent = buildAuthorityAction({ authorityAddress: authority, method, args });
  const encoded = encodeIntent(intent);
  return { target: encoded.to, value: encoded.value, calldata: encoded.data };
}
function address(value: string): string {
  if (!ethers.utils.isAddress(value) || value.toLowerCase() === ethers.constants.AddressZero) throw new Error('INVALID_MODULE_OR_ACCOUNT');
  return value.toLowerCase();
}
export interface RolePlanningContext {
  /** Subjects and group edges may come from a complete indexed authority snapshot
   * at the exact live block. This attribution never relabels them as RPC reads. */
  indexedAuthoritySource?: SourceRef;
  readiness: AuthorityReadiness;
  executorAuthorized: Fact<boolean>;
  subjects: readonly { subjectId: string; kind: 'Role' | 'Group'; maxMembers?: string; memberCount?: string; metadataPointer?: string; imageURI?: string }[];
  groupEdges: readonly { roleSubjectId: string; groupSubjectId: string; isActive: boolean }[];
  /** _isInOrg is acceptance ANYWHERE, including an accepted but ineligible role. */
  accounts: readonly { account: string; acceptedAnywhere: Fact<boolean>; acceptedInSubject?: Fact<boolean>; acceptedSubjectId?: string }[];
  taskManager?: { address: string; executorAuthorized: Fact<boolean> };
  hybrid?: { address: string; executorAuthorized: Fact<boolean>; classes: readonly { classIndex: number; strategy?: number; slicePct?: number;
    quadratic?: boolean; minBalance?: string; asset?: string; hatIds?: readonly string[] }[] };
  registry?: { address: string; executorAuthorized: Fact<boolean>; currentAdminSubject: Fact<string> };
  sponsorship?: { address: string; operatorAuthorized: Fact<boolean>; claimBudgetExists: Fact<boolean> };
  email?: { address: string; enabled: Fact<boolean>; authorityMatches: Fact<boolean>; minterAuthorized: Fact<boolean>;
    domainEnabled: Fact<boolean>; emailEnabled: Fact<boolean>; currentRoot: Fact<string>; executorAddress: string };
}
export interface RolePermissionRequest { key: string; value: string; projectId?: string; inheritGlobal?: boolean }
export interface RoleConfigurationRequest {
  kind: 'Role' | 'Group'; name: string; metadataPointer?: string; imageURI?: string;
  maxMembers?: string; defaultAllow?: boolean; groupIds?: readonly string[]; memberRoleIds?: readonly string[];
  permissions?: readonly RolePermissionRequest[];
  vouch?: { quorum: string; voucherSubjectId: string; selfVouch?: boolean };
  manager?: { managerSubjectId: string; caps: number; delaySeconds: string };
  holders?: readonly { account: string; sticky: boolean }[];
  taskGrants?: { creator: boolean; organizer: boolean };
  bindingClassIndex?: number; editOrgDetails?: boolean;
  sponsorship?: { capRaw: string; epochSeconds: string; supportPasskeys?: boolean; initializeClaimBudget?: boolean;
    /** Opt in to existing org email rules without creating role email additions. Requires supportPasskeys. */
    includeConfiguredEmailRules?: boolean };
  /** Prepared CID binds the deterministic merger's root, rather than an arbitrary replacement. */
  email?: { current?: VerifiedAllowlist; additions: readonly { type: 'domain' | 'email'; identifier: string }[]; preparedRoot: string; cid: string };
}
export interface RoleConfigurationPlan { subjectId: string; batch: ExecutionCall[]; createsSubject: true; fingerprint: string }
export interface RolePlanningInput {
  scope: PlanScope; freshness: PlanningFreshness; request: RoleConfigurationRequest;
  context: SourceSnapshot<RolePlanningContext>; allocations: SourceSnapshot<readonly SubjectAllocation[]>;
  proposals: SourceSnapshot<readonly SubjectCreationProposal[]>;
}

/** Creation alone never guesses an allocated ID. Resolve the actual SubjectCreated
 * event / indexed subject after execution, then use planExistingRoleConfiguration. */
export interface RoleCreationInput {
  scope: PlanScope; freshness: PlanningFreshness; context: SourceSnapshot<RolePlanningContext>;
  request: Pick<RoleConfigurationRequest, 'kind' | 'name' | 'metadataPointer' | 'imageURI' | 'maxMembers' | 'memberRoleIds'>;
}
export interface RoleCreationPlan { batch: ExecutionCall[]; createsSubject: true; fingerprint: string }
export interface ExistingRolePlanningInput {
  scope: PlanScope; freshness: PlanningFreshness; context: SourceSnapshot<RolePlanningContext>;
  subjectId: string; request: RoleConfigurationRequest;
}
export interface ExistingRoleConfigurationPlan { subjectId: string; batch: ExecutionCall[]; createsSubject: false; fingerprint: string }
export function planRoleCreation(input: RoleCreationInput): PlanResult<RoleCreationPlan> { return planRole(input, 'create'); }
export function planExistingRoleConfiguration(input: ExistingRolePlanningInput): PlanResult<ExistingRoleConfigurationPlan> { return planRole(input, 'existing'); }
/** Evidence is validated on every plan. Observation time/block attribution must not
 * make identical reviewed protocol values stale at the next fresh observation. */
function rolePlanningValues(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(rolePlanningValues);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key !== 'source' && key !== 'indexedAuthoritySource')
    .map(([key, nested]) => [key, rolePlanningValues(nested)]));
  return value;
}
export function validateRoleCreationFreshness(plan: RoleCreationPlan, current: RoleCreationInput): PlanResult<RoleCreationPlan> {
  const next = planRoleCreation(current);
  return next.status !== 'ready' ? next : next.data.fingerprint !== plan.fingerprint
    ? governancePlanBlocked(new Error('STALE_ROLE_PLAN'), next.consequences) : next;
}
export function validateExistingRolePlanFreshness(plan: ExistingRoleConfigurationPlan, current: ExistingRolePlanningInput): PlanResult<ExistingRoleConfigurationPlan> {
  const next = planExistingRoleConfiguration(current);
  return next.status !== 'ready' ? next : next.data.fingerprint !== plan.fingerprint
    ? governancePlanBlocked(new Error('STALE_ROLE_PLAN'), next.consequences) : next;
}
/** Pure ordered compound plan. Requested branches fail atomically; no uploads, gas options or partial plan. */
export function planRoleConfiguration(input: RolePlanningInput): PlanResult<RoleConfigurationPlan> { return planRole(input, 'compound'); }
function planRole(input: RolePlanningInput, mode: 'compound'): PlanResult<RoleConfigurationPlan>;
function planRole(input: RoleCreationInput, mode: 'create'): PlanResult<RoleCreationPlan>;
function planRole(input: ExistingRolePlanningInput, mode: 'existing'): PlanResult<ExistingRoleConfigurationPlan>;
function planRole(input: RoleCreationInput | RolePlanningInput | ExistingRolePlanningInput, mode: 'create' | 'compound' | 'existing'): PlanResult<RoleConfigurationPlan | RoleCreationPlan | ExistingRoleConfigurationPlan> {
  const consequences: PlanConsequence[] = mode === 'compound' ? [{ code: 'SUBJECT_CREATION_RACE', values: { executionStable: false } }] : [];
  try {
    const scope = input.scope;
    if (!scope.contract || !scope.orgId) throw new Error('ROLE_SCOPE_REQUIRED');
    address(scope.contract);
    const context = requireLivePlanningSnapshot(input.context, scope, input.freshness);
    if (context.indexedAuthoritySource) {
      assertSourceRef(context.indexedAuthoritySource);
      assertPlanScope(context.indexedAuthoritySource, { chainId: scope.chainId, orgId: scope.orgId, contract: scope.contract });
      if (context.indexedAuthoritySource.indexed !== true || context.indexedAuthoritySource.snapshot !== 'pinned') throw new Error('INDEXED_AUTHORITY_SOURCE_REQUIRED');
      assertSourceBlock(context.indexedAuthoritySource.block, input.freshness.block);
    }
    const r: RoleConfigurationRequest = input.request;
    for (const value of [r.defaultAllow, r.editOrgDetails, r.vouch?.selfVouch, r.taskGrants?.creator, r.taskGrants?.organizer,
      r.sponsorship?.supportPasskeys, r.sponsorship?.initializeClaimBudget, r.sponsorship?.includeConfiguredEmailRules]) if (value !== undefined && typeof value !== 'boolean') throw new Error('INVALID_ROLE_BOOLEAN');
    if (!isAuthorityReady(context.readiness) || context.readiness.membershipAuthority!.id!.toLowerCase() !== scope.contract.toLowerCase()) throw new Error('AUTHORITY_UNAVAILABLE');
    const fact = <T>(value: Fact<T> | undefined, code: string, contract = scope.contract): T => requirePlanningFact(value, input.context, { ...scope, contract }, code);
    const enabled = (value: Fact<boolean> | undefined, code: string, contract = scope.contract): void => { if (fact(value, code, contract) !== true) throw new Error(code); };
    const module = (key: string, value: string) => {
      address(value);
      // Keep expected target validation independent of observed target input.
      if (scope.contracts?.[key] !== undefined) assertPlanScope({ chainId: scope.chainId, contracts: { [key]: value } },
        { chainId: scope.chainId, contracts: { [key]: scope.contracts[key] } });
      assertPlanScope(input.context.source, { chainId: scope.chainId, orgId: scope.orgId, contracts: { [key]: value } });
    };
    for (const source of [input.context.source, scope]) if (source.contracts?.membershipAuthority !== undefined) {
      assertPlanScope({ chainId: scope.chainId, contract: scope.contract }, { chainId: scope.chainId, contract: source.contracts.membershipAuthority });
    }
    enabled(context.executorAuthorized, 'EXECUTOR_AUTHORIZATION_REQUIRED');
    let subjectId: string | undefined;
    if (mode === 'compound') {
      const compound = input as RolePlanningInput;
      requireCompleteSnapshot(compound.allocations, { scope, snapshot: 'pinned', block: input.freshness.block });
      const prediction = predictNextSubjectIds({ authority: scope.contract, history: compound.allocations, scope });
      if (prediction.status !== 'ready') return prediction;
      subjectId = prediction.data.subjectIds[0];
    } else if (mode === 'existing') subjectId = normalizeSubjectId((input as ExistingRolePlanningInput).subjectId);
    if (!['Role', 'Group'].includes(r.kind) || typeof r.name !== 'string' || !r.name.trim()) throw new Error('INVALID_ROLE_CONFIGURATION');
    if (r.defaultAllow !== undefined && typeof r.defaultAllow !== 'boolean') throw new Error('INVALID_ROLE_CONFIGURATION');
    if (r.kind === 'Group' && (r.holders?.length || r.vouch || r.defaultAllow || r.maxMembers !== undefined || r.groupIds?.length || r.email)) throw new Error('GROUP_HAS_ROLE_ONLY_REQUESTS');
    if (r.kind === 'Role' && r.memberRoleIds?.length) throw new Error('ROLE_HAS_GROUP_ONLY_REQUESTS');
    const subjects = new Map(context.subjects.map(s => [normalizeSubjectId(s.subjectId), s.kind]));
    if (subjects.size !== context.subjects.length) throw new Error('DUPLICATE_SUBJECT');
    if (mode === 'compound') {
      const allocations = (input as RolePlanningInput).allocations;
      if (allocations.source.block && input.context.source.block) assertSourceBlock(allocations.source.block, input.context.source.block);
      const allocated = new Set(allocations.data.map(row => normalizeSubjectId(row.subjectId)));
      if (context.subjects.some(s => !allocated.has(normalizeSubjectId(s.subjectId)))) throw new Error('ALLOCATION_CONTEXT_CHANGED');
    } else if (mode === 'existing' && subjects.get(subjectId!) !== r.kind) throw new Error('EXISTING_SUBJECT_UNAVAILABLE');
    const edges = new Set<string>();
    for (const edge of context.groupEdges) {
      const role = normalizeSubjectId(edge.roleSubjectId), group = normalizeSubjectId(edge.groupSubjectId), key = role + ':' + group;
      if (edges.has(key) || typeof edge.isActive !== 'boolean' || subjects.get(role) !== 'Role' || subjects.get(group) !== 'Group') throw new Error('INVALID_GROUP_EDGES');
      edges.add(key);
    }
    const ids = (values: readonly string[] | undefined, kind: 'Role' | 'Group'): string[] => {
      const list = (values ?? []).map(normalizeSubjectId);
      if (new Set(list).size !== list.length || list.some(id => subjects.get(id) !== kind)) throw new Error('INVALID_COMPOSITION_SUBJECTS');
      return list;
    };
    const groups = ids(r.groupIds, 'Group'), roles = ids(r.memberRoleIds, 'Role');
    if (groups.length > 8 || roles.length > 16) throw new Error('COMPOSITION_LIMIT');
    const linked = (role: string, group: string) => context.groupEdges.some(e => e.isActive && normalizeSubjectId(e.roleSubjectId) === role && normalizeSubjectId(e.groupSubjectId) === group);
    for (const group of groups) if ((mode !== 'existing' || !linked(subjectId!, group))
      && context.groupEdges.filter(e => normalizeSubjectId(e.groupSubjectId) === group && e.isActive).length >= 16) throw new Error('COMPOSITION_LIMIT');
    for (const role of roles) if ((mode !== 'existing' || !linked(role, subjectId!))
      && context.groupEdges.filter(e => normalizeSubjectId(e.roleSubjectId) === role && e.isActive).length >= 8) throw new Error('COMPOSITION_LIMIT');
    if (mode === 'existing') {
      const current = context.groupEdges.filter(e => e.isActive && normalizeSubjectId(r.kind === 'Role' ? e.roleSubjectId : e.groupSubjectId) === subjectId);
      const additions = r.kind === 'Role' ? groups.filter(group => !linked(subjectId!, group)) : roles.filter(role => !linked(role, subjectId!));
      if (current.length + additions.length > (r.kind === 'Role' ? 8 : 16)) throw new Error('COMPOSITION_LIMIT');
    }
    const call = (method: Parameters<typeof authorityExecutionCall>[1], args: unknown[]) => authorityExecutionCall(scope.contract!, method, args);
    const existingSubject = mode === 'existing' ? context.subjects.find(s => normalizeSubjectId(s.subjectId) === subjectId)! : undefined;
    const pointer = r.metadataPointer ?? existingSubject?.metadataPointer;
    const imageURI = r.imageURI ?? existingSubject?.imageURI;
    if (mode === 'existing' && (pointer === undefined || imageURI === undefined)) throw new Error('EXISTING_METADATA_UNAVAILABLE');
    const metadata = pointer === undefined || pointer === ethers.constants.HashZero ? ethers.constants.HashZero : metadataPointerToBytes32(pointer);
    const createCall = () => r.kind === 'Role' ? call('createRole', [r.name, metadata, r.imageURI ?? '', requireRawUint(r.maxMembers ?? '0', 32)])
      : call('createGroup', [r.name, metadata, r.imageURI ?? '', roles]);
    if (mode === 'create') {
      if (r.defaultAllow || groups.length || r.permissions?.length || r.vouch || r.manager || r.holders?.length
        || r.taskGrants?.creator || r.taskGrants?.organizer || r.bindingClassIndex !== undefined || r.editOrgDetails || r.sponsorship || r.email) throw new Error('CREATION_HAS_DEPENDENT_CONFIGURATION');
      const batch = [createCall()];
      validateGovernanceBatches([batch]);
      return { status: 'ready', data: { batch, createsSubject: true, fingerprint: ethers.utils.id(JSON.stringify([scope, rolePlanningValues(context), batch])) },
        consequences: [{ code: 'CONFIGURE_AFTER_SUBJECT_CREATED' }] };
    }
    // Below this point every dependent action has an explicit subject ID.
    const id = subjectId!;
    const batch: ExecutionCall[] = mode === 'compound' ? [createCall()] : [call('renameSubject', [id, r.name, metadata, imageURI ?? ''])];
    if (mode === 'existing') {
      if (r.kind === 'Role' && r.maxMembers !== undefined) batch.push(call('setMaxMembers', [id, requireRawUint(r.maxMembers, 32)]));
      for (const role of roles) if (!context.groupEdges.some(e => e.isActive && normalizeSubjectId(e.roleSubjectId) === role && normalizeSubjectId(e.groupSubjectId) === id)) batch.push(call('addRoleToGroup', [role, id]));
    }
    if (r.defaultAllow || (mode === 'existing' && r.defaultAllow !== undefined)) batch.push(call('setSubjectDefault', [id, r.defaultAllow, false]));
    for (const group of groups) if (mode === 'compound' || !context.groupEdges.some(e => e.isActive && normalizeSubjectId(e.roleSubjectId) === id && normalizeSubjectId(e.groupSubjectId) === group)) batch.push(call('addRoleToGroup', [id, group]));
    const permissionKeys = new Set<string>();
    for (const p of r.permissions ?? []) {
      if (!ethers.utils.isHexString(p.key, 32)) throw new Error('INVALID_PERMISSION_KEY');
      if (p.inheritGlobal !== undefined && typeof p.inheritGlobal !== 'boolean') throw new Error('INVALID_PERMISSION_INHERITANCE');
      const ctx = p.projectId === undefined ? ethers.constants.HashZero : projectContext(requireRawUint(p.projectId));
      const key = p.key.toLowerCase() + ctx;
      if (permissionKeys.has(key)) throw new Error('DUPLICATE_PERMISSION');
      permissionKeys.add(key);
      batch.push(call('setPerm', [id, p.key, ctx, permissionWord(requireRawUint(p.value, 254), p.inheritGlobal ?? false)]));
    }
    if (r.vouch) {
      const quorum = requireRawUint(r.vouch.quorum, 32);
      if (quorum === '0') throw new Error('INVALID_VOUCH_QUORUM');
      const voucher = r.vouch.selfVouch ? id : normalizeSubjectId(r.vouch.voucherSubjectId);
      if (voucher !== id && !subjects.has(voucher)) throw new Error('VOUCHER_SUBJECT_UNAVAILABLE');
      batch.push(call('configureVouchAttestor', [id, quorum, voucher]));
    }
    const manager = () => {
      if (!r.manager) return;
      const managerId = normalizeSubjectId(r.manager.managerSubjectId);
      if (managerId !== '0' && !subjects.has(managerId)) throw new Error('MANAGER_SUBJECT_UNAVAILABLE');
      if (r.kind === 'Group' && (roles.includes(managerId) || (mode === 'existing' && linked(managerId, id)))) throw new Error('SELF_MANAGED_GROUP_CYCLE');
      if (!Number.isInteger(r.manager.caps) || r.manager.caps < 0 || r.manager.caps > 15) throw new Error('INVALID_MANAGER_CAPS');
      batch.push(call('setManagerConfig', [id, managerId, r.manager.caps, requireRawUint(r.manager.delaySeconds, 32)]));
    };
    if (r.kind === 'Role') manager();
    const accounts = new Map(context.accounts.map(a => [address(a.account), a.acceptedAnywhere]));
    if (accounts.size !== context.accounts.length) throw new Error('DUPLICATE_ACCOUNT_FACT');
    const holders = new Set<string>();
    let grants = 0;
    for (const holder of r.holders ?? []) {
      const account = address(holder.account);
      if (holders.has(account) || typeof holder.sticky !== 'boolean') throw new Error('INVALID_OR_DUPLICATE_HOLDER');
      holders.add(account);
      const accepted = requirePlanningFact(accounts.get(account), input.context, { ...scope, account }, 'ACCEPTANCE_ANYWHERE_UNAVAILABLE');
      if (typeof accepted !== 'boolean') throw new Error('ACCEPTANCE_ANYWHERE_UNAVAILABLE');
      if (accepted) {
        const row = context.accounts.find(a => address(a.account) === account);
        const current = row?.acceptedInSubject;
        if (mode === 'existing' && current !== undefined && normalizeSubjectId(row?.acceptedSubjectId ?? '0') !== id) throw new Error('SUBJECT_ACCEPTANCE_MISMATCH');
        const alreadyAccepted = mode === 'existing' && current !== undefined
          ? requirePlanningFact(current, input.context, { ...scope, account }, 'SUBJECT_ACCEPTANCE_UNAVAILABLE') : false;
        if (typeof alreadyAccepted !== 'boolean') throw new Error('SUBJECT_ACCEPTANCE_UNAVAILABLE');
        if (!alreadyAccepted) grants++;
      }
      batch.push(call(accepted ? 'grant' : 'offer', [id, account, !holder.sticky]));
    }
    const existing = mode === 'existing' ? context.subjects.find(s => normalizeSubjectId(s.subjectId) === id)! : undefined;
    if (existing && r.holders?.length && r.maxMembers === undefined && existing.maxMembers === undefined) throw new Error('EXISTING_CAPACITY_UNAVAILABLE');
    const cap = BigInt(requireRawUint(r.maxMembers ?? existing?.maxMembers ?? '0', 32));
    if (existing && cap > 0n && (r.holders?.length || r.maxMembers !== undefined) && existing.memberCount === undefined) throw new Error('EXISTING_CAPACITY_UNAVAILABLE');
    if (cap > 0n && BigInt(grants) + BigInt(requireRawUint(existing?.memberCount ?? '0')) > cap) throw new Error('SUBJECT_CAPACITY_EXCEEDED');
    if (r.kind === 'Group') manager();
    if (r.taskGrants?.creator || r.taskGrants?.organizer) {
      if (!context.taskManager) throw new Error('TASK_MANAGER_CONTEXT_REQUIRED');
      module('taskManager', context.taskManager.address);
      enabled(context.taskManager.executorAuthorized, 'TASK_MANAGER_AUTHORIZATION_REQUIRED', context.taskManager.address);
      for (const key of [...(r.taskGrants.creator ? [1] : []), ...(r.taskGrants.organizer ? [7] : [])]) batch.push(encodeExecutorCall('TaskManagerNew', address(context.taskManager.address), 'setConfig', [key, ethers.utils.defaultAbiCoder.encode(['uint256', 'bool'], [id, true])]));
    }
    if (r.bindingClassIndex !== undefined) {
      const h = context.hybrid;
      if (!h) throw new Error('HYBRID_CONTEXT_REQUIRED');
      module('hybridVoting', h.address);
      enabled(h.executorAuthorized, 'HYBRID_AUTHORIZATION_REQUIRED', h.address);
      if (!Number.isSafeInteger(r.bindingClassIndex) || !h.classes.some(c => c.classIndex === r.bindingClassIndex)) throw new Error('BINDING_CLASS_UNAVAILABLE');
      batch.push(encodeExecutorCall('HybridVotingNew', address(h.address), 'addHatToClass', [r.bindingClassIndex, id]));
    }
    if (r.editOrgDetails) {
      const registry = context.registry;
      if (!registry) throw new Error('ORG_ADMIN_CONTEXT_REQUIRED');
      module('registry', registry.address);
      enabled(registry.executorAuthorized, 'ORG_ADMIN_AUTHORIZATION_REQUIRED', registry.address);
      normalizeSubjectId(fact(registry.currentAdminSubject, 'CURRENT_ADMIN_UNAVAILABLE', registry.address));
      batch.push(encodeExecutorCall('OrgRegistry', address(registry.address), 'setOrgMetadataAdminHat', [scope.orgId, id]));
      consequences.push({ code: 'REPLACE_ORG_METADATA_ADMIN', values: { subjectId: id } });
    }
    if (r.sponsorship) {
      const sponsor = context.sponsorship;
      if (!sponsor) throw new Error('SPONSORSHIP_CONTEXT_REQUIRED');
      module('paymaster', sponsor.address);
      const includeEmailRules = !!r.email || r.sponsorship.includeConfiguredEmailRules === true;
      if (r.sponsorship.includeConfiguredEmailRules && !r.sponsorship.supportPasskeys) throw new Error('EMAIL_RULES_REQUIRE_PASSKEY_SUPPORT');
      if ((r.sponsorship.supportPasskeys !== undefined && typeof r.sponsorship.supportPasskeys !== 'boolean')
        || (r.sponsorship.initializeClaimBudget && (!r.sponsorship.supportPasskeys || !includeEmailRules))) throw new Error('INVALID_CLAIM_BUDGET_REQUEST');
      enabled(sponsor.operatorAuthorized, 'SPONSORSHIP_OPERATOR_REQUIRED', sponsor.address);
      const capRaw = requireRawUint(r.sponsorship.capRaw, 128), epoch = requireRawUint(r.sponsorship.epochSeconds, 32);
      if (BigInt(epoch) < 3600n || BigInt(epoch) > 31536000n) throw new Error('INVALID_SPONSORSHIP_EPOCH');
      const budget = (type: number, id: string) => encodeExecutorCall('PaymasterHub', address(sponsor.address), 'setBudget', [scope.orgId, paymasterSubjectKey(type, id), capRaw, epoch]);
      batch.push(budget(SUBJECT_TYPE.HAT, id));
      if (r.sponsorship.supportPasskeys) {
        const rules: { target: string; selector: string; hint: number }[] = [];
        const iface = new ethers.utils.Interface(buildAuthorityAction({ authorityAddress: scope.contract, method: 'claim', args: [id] }).abi);
        for (const [name, hint] of [['claim', 300000], ['renounce', 200000], ['vouch', 0], ['revokeVouch', 200000], ['delegatedGrant', 250000], ['delegatedOffer', 300000], ['delegatedRemove', 250000], ['delegatedUnremove', 200000], ['finalize', 600000], ['cancel', 200000]] as const) rules.push({ target: scope.contract, selector: iface.getSighash(name), hint });
        if (includeEmailRules) {
          const email = context.email;
          if (!email) throw new Error('EMAIL_CONTEXT_REQUIRED');
          module('email', email.address); module('executor', email.executorAddress);
          enabled(email.enabled, 'EMAIL_DISABLED', email.address);
          enabled(email.authorityMatches, 'EMAIL_AUTHORITY_MISMATCH', email.address);
          const domainMode = fact(email.domainEnabled, 'DOMAIN_VERIFIER_UNAVAILABLE', email.address);
          const emailMode = fact(email.emailEnabled, 'EMAIL_VERIFIER_UNAVAILABLE', email.address);
          if (typeof domainMode !== 'boolean' || typeof emailMode !== 'boolean') throw new Error('EMAIL_MODES_UNAVAILABLE');
          if (!domainMode && !emailMode) throw new Error('EMAIL_VERIFIERS_DISABLED');
          // A configured-only request cannot repair minter authorization or an inactive root.
          // The existing additions branch below explicitly plans those changes when requested.
          if (!r.email) {
            enabled(email.minterAuthorized, 'EMAIL_MINTER_AUTHORIZATION_REQUIRED', email.executorAddress);
            const root = fact(email.currentRoot, 'CURRENT_ALLOWLIST_ROOT_UNAVAILABLE', email.address);
            if (!ethers.utils.isHexString(root, 32) || root.toLowerCase() === ethers.constants.HashZero) throw new Error('ACTIVE_ALLOWLIST_REQUIRED');
          }
          // Selectors come from the shared current ABI, never inferred from UI names.
          for (const [name, hint, mode] of [['claimRoleByDomain', 800000, domainMode], ['claimRoleByEmail', 800000, emailMode], ['registerAndClaimByDomainWithPasskey', 1200000, domainMode], ['registerAndClaimByEmailWithPasskey', 1200000, emailMode]] as const) {
            if (mode) rules.push({ target: address(email.address), selector: new ethers.utils.Interface(getAbi('ZkEmailInvites')).getSighash(name), hint });
          }
        }
        if (r.editOrgDetails) rules.push({ target: context.registry!.address, selector: ethers.utils.id('updateOrgMetaAsAdmin(bytes32,bytes,bytes32)').slice(0, 10), hint: 0 });
        batch.push(encodeExecutorCall('PaymasterHub', address(sponsor.address), 'setRulesBatch', [scope.orgId, rules.map(r => r.target), rules.map(r => r.selector), rules.map(() => true), rules.map(r => r.hint)]));
        if (includeEmailRules) {
          const exists = fact(sponsor.claimBudgetExists, 'CLAIM_BUDGET_UNAVAILABLE', sponsor.address);
          if (typeof exists !== 'boolean') throw new Error('CLAIM_BUDGET_UNAVAILABLE');
          if (!exists && !r.sponsorship.initializeClaimBudget) throw new Error('CLAIM_BUDGET_INITIALIZATION_REQUIRED');
          if (!exists) {
            batch.push(budget(SUBJECT_TYPE.CLAIM, context.email!.address));
            consequences.push({ code: 'INITIALIZE_EMAIL_CLAIM_BUDGET', values: { email: context.email!.address, capRaw, epochSeconds: epoch } });
          }
        }
      }
      consequences.push({ code: 'SHARED_SPONSORSHIP_BUDGET', values: { subjectId: id, capRaw, epochSeconds: epoch } });
    }
    if (r.email) {
      const email = context.email;
      if (!email) throw new Error('EMAIL_CONTEXT_REQUIRED');
      module('email', email.address); module('executor', email.executorAddress);
      enabled(email.enabled, 'EMAIL_DISABLED', email.address); enabled(email.authorityMatches, 'EMAIL_AUTHORITY_MISMATCH', email.address);
      if (!r.email.additions.length) throw new Error('EMPTY_EMAIL_ADDITIONS');
      if (r.email.additions.some(a => a.type === 'domain')) enabled(email.domainEnabled, 'DOMAIN_VERIFIER_UNAVAILABLE', email.address);
      if (r.email.additions.some(a => a.type === 'email')) enabled(email.emailEnabled, 'EMAIL_VERIFIER_UNAVAILABLE', email.address);
      const authorized = fact(email.minterAuthorized, 'MINTER_AUTHORIZATION_UNAVAILABLE', email.executorAddress);
      if (typeof authorized !== 'boolean') throw new Error('MINTER_AUTHORIZATION_UNAVAILABLE');
      if (!authorized) batch.push(encodeExecutorCall('Executor', address(email.executorAddress), 'setHatMinterAuthorization', [address(email.address), true]));
      const root = fact(email.currentRoot, 'CURRENT_ALLOWLIST_ROOT_UNAVAILABLE', email.address);
      const merged = mergeVerifiedAllowlist({ orgId: scope.orgId, currentRoot: root, current: r.email.current,
        entries: r.email.additions.map(a => ({ ...a, hatIds: [id], roleIndexes: [] })) });
      if (merged.root.toLowerCase() !== r.email.preparedRoot.toLowerCase()) throw new Error('PREPARED_ALLOWLIST_CHANGED');
      batch.push(encodeExecutorCall('ZkEmailInvites', address(email.address), 'setActiveAllowlist', [merged.root, metadataPointerToBytes32(r.email.cid)]));
      consequences.push({ code: 'ALLOWLIST_EXECUTION_RACE', values: { root: merged.root } });
    }
    validateGovernanceBatches([batch]);
    if (mode === 'compound' && batch.length > 1) {
      const proposals = (input as RolePlanningInput).proposals;
      requireCompleteSnapshot(proposals, { scope: { chainId: scope.chainId, orgId: scope.orgId }, snapshot: 'pinned', block: input.freshness.block });
      const race = subjectCreationRaceFacts(proposals, { chainId: scope.chainId, orgId: scope.orgId });
      if (race.hasCompetingCreation.state !== 'known') throw new Error('PROPOSAL_HISTORY_UNAVAILABLE');
      if (race.hasCompetingCreation.value) throw new Error('COMPETING_SUBJECT_CREATION');
    }
    const compound = mode === 'compound' ? input as RolePlanningInput : undefined;
    const fingerprint = ethers.utils.id(JSON.stringify([scope, rolePlanningValues(context), compound?.allocations.data, compound && batch.length > 1 ? compound.proposals.data : undefined, batch]));
    return mode === 'existing'
      ? { status: 'ready', data: { subjectId: id, batch, createsSubject: false, fingerprint }, consequences }
      : { status: 'ready', data: { subjectId: id, batch, createsSubject: true, fingerprint }, consequences };
  } catch (error) { return governancePlanBlocked(error, consequences); }
}

/** Rebuild from newly supplied live facts before submission; no cached plan is authority. */
export function validateRolePlanFreshness(plan: RoleConfigurationPlan, current: RolePlanningInput): PlanResult<RoleConfigurationPlan> {
  const next = planRoleConfiguration(current);
  return next.status !== 'ready' ? next : next.data.fingerprint !== plan.fingerprint
    ? governancePlanBlocked(new Error('STALE_ROLE_PLAN'), next.consequences) : next;
}

/** Add the live Executor-compatible outer action to a reviewed pure creation
 * plan. The fingerprint commits exact checked calldata and changes when another
 * subject allocation or implementation upgrade makes it stale. Existing role
 * configuration and legacy executor plans retain their original encoding. */
export async function resolveRoleCreationPlan<T extends { batch: ExecutionCall[]; fingerprint: string; createsSubject: boolean; subjectId?: string }>(
  result: PlanResult<T>, provider: import('./checked-authority').CheckedCreationProvider, scope: PlanScope, blockTag: number,
): Promise<PlanResult<T>> {
  if (result.status !== 'ready' || !result.data.createsSubject) return result;
  try {
    const { resolveAuthorityCreationCall } = await import('./checked-authority');
    if (!scope.contract || !scope.contracts?.executor || !scope.contracts.hybridVoting) throw new Error('ROLE_CREATION_SCOPE_REQUIRED');
    const raw = result.data.batch[0];
    const call = await resolveAuthorityCreationCall(provider, { membershipAuthority: scope.contract, executor: scope.contracts.executor,
      hybridVoting: scope.contracts.hybridVoting }, raw, blockTag, result.data.subjectId);
    if (call === raw) return result;
    const batch = [call, ...result.data.batch.slice(1)];
    const fingerprint = ethers.utils.id(JSON.stringify([result.data.fingerprint, batch]));
    return { ...result, data: { ...result.data, batch, fingerprint }, consequences: [...result.consequences,
      { code: 'CHECKED_SUBJECT_CREATION_RACE', values: { executionStable: false } }] };
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    return governancePlanBlocked(error, result.consequences);
  }
}
