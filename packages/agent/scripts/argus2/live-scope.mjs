// Owner-reviewed, digest-only live research scope. No signing, profiles, writes,
// credential discovery, GraphQL or IPFS in this module.
import { ethers } from 'ethers';
import path from 'node:path';
import { digest,verifyCheckpoint } from './state.mjs';
import { REVIEWED_RELEASE } from './reviewed-release.mjs';
import { isLocalManifest,verifyLocalTransport,makeLocalLiveRpc,verifyLocalChainIdentity,pinLocalLiveRpc,assertLocalIdentityFresh } from './local-live-rpc.mjs';
import { assertSameHead } from './local-gnosis-rpc.mjs';
export { verifyLocalTransport,assertLocalIdentityFresh };

const {Interface,id,keccak256,defaultAbiCoder:abi,getAddress,hexValue}=ethers.utils;
export const ZERO=ethers.constants.HashZero, ZA=ethers.constants.AddressZero;
export const BEACON_SLOT='0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50';
const TYPES={authority:'MembershipAuthority',taskManager:'TaskManager',voting:'HybridVoting',directVoting:'DirectDemocracyVoting',executor:'Executor',token:'ParticipationToken'};
const B=new Interface(['function implementation() view returns(address)','function mode() view returns(uint8)','function owner() view returns(address)','function pendingOwner() view returns(address)','function staticImplementation() view returns(address)']);
const R=new Interface(['function orgOf(bytes32 orgId) view returns(address executor,uint32 contractCount,bool bootstrap,bool exists)','function getOrgContract(bytes32 orgId,bytes32 typeId) view returns(address)','function getTopHat(bytes32) view returns(uint256)','function getRoleHat(bytes32,uint256) view returns(uint256)']);
const A=new Interface([
 'function orgId() view returns(bytes32)','function executor() view returns(address)','function hasPerm(address,bytes32,bytes32) view returns(uint256)',
 'function isMember(uint256,address) view returns(bool)','function memberCount(uint256) view returns(uint256)',
 'function getSubject(uint256) view returns((uint8 kind,string name,bytes32 metadataCID,string imageURI,uint32 maxMembers,bool exists))',
 'function vouchConfig(uint256) view returns(uint32,uint256,uint64)','function subjectDefaultAllow(uint256) view returns(bool)','function getManagerConfig(uint256) view returns((uint256 managerSubject,uint8 caps,uint32 delaySecs))','function paused() view returns(bool)','function subjectsWithKey(bytes32,bytes32) view returns(uint256[])','function subjectCount() view returns(uint256)'
]);
const V=new Interface(['function executor() view returns(address)','function membershipAuthority() view returns(address)','function quorum() view returns(uint32)','function thresholdPct() view returns(uint8)','function proposalsCount() view returns(uint256)','function bindingTiming() view returns(uint32,uint32,uint32)','function paused() view returns(bool)','function MIN_DURATION() view returns(uint32)','function getClasses() view returns((uint8 strategy,uint8 slicePct,bool quadratic,uint256 minBalance,address asset,uint256[] hatIds)[])','function announceWinner(uint256) returns(uint256,bool)','event Winner(uint256 indexed id,uint256 indexed winningIdx,bool valid,bool executed,uint64 timestamp)','event ProposalExecuted(uint256 indexed id,uint256 indexed winningIdx,uint256 numCalls)','event ProposalExecutionFailed(uint256 indexed id,uint256 indexed winningIdx,bytes reason)','event BindingTimingSet(uint32 minimumVoteMinutes,uint32 reviewDelaySeconds,uint32 executionWindowSeconds)']);
const E=new Interface(['function owner() view returns(address)','function allowedCaller() view returns(address)','function membershipAuthority() view returns(address)','function checkedCall(address,bytes,bytes32) payable','function pendingCallerChange() view returns(address,uint256,uint256)','function paused() view returns(bool)','event BatchExecuted(uint256 indexed proposalId,uint256 calls)']);
const T=new Interface(['function getLensData(uint8,bytes) view returns(bytes)','function bountyReserves(address) view returns(uint256,bool)']);
const P=new Interface(['function taskManager() view returns(address)','function educationHub() view returns(address)','function requestCounter() view returns(uint256)','function executor() view returns(address)','function membershipAuthority() view returns(address)','function issuanceLimits() view returns(uint256,uint256,uint256)','function ISSUANCE_PERIOD() view returns(uint256)','function approverHatIds() view returns(uint256[])','event IssuanceLimitsSet(uint256 epochCap,uint256 delegatedAwardCap)']);
const rawKey=(tag,label)=>'0x'+tag.toString(16).padStart(2,'0')+id(label).slice(2,64);
const TM_PERMS=rawKey(1,'poa.perm.tm.perms'),HV_CREATE=rawKey(0,'poa.perm.hv.create'),PT_MEMBER=rawKey(0,'poa.perm.pt.member'),PT_APPROVE=rawKey(0,'poa.perm.pt.approve'),QJ_AUTOJOIN=rawKey(0,'poa.perm.qj.autojoin'),EDU_CREATE=rawKey(0,'poa.perm.edu.create'),EDU_MEMBER=rawKey(0,'poa.perm.edu.member'),PAY_CREATE=rawKey(0,'poa.perm.pay.create'),SUBJECT_RENAME=rawKey(0,'poa.perm.subject.rename');
export const assert=(v,msg)=>{if(!v)throw new Error(msg);};
export const eq=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
export const isHash=x=>typeof x==='string'&&/^0x[0-9a-f]{64}$/i.test(x);
export const isAddr=x=>typeof x==='string'&&ethers.utils.isAddress(x)&&!eq(x,ZA);
const exactKeys=(o,names,label)=>assert(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===[...names].sort().join(','),'Unexpected or missing '+label+' fields');
export const qty=(v,label='quantity',max=(1n<<256n)-1n)=>{assert(typeof v==='string'&&/^(?:0|[1-9][0-9]{0,77})$/.test(v),'Invalid '+label);const n=BigInt(v);assert(n<=max,'Invalid '+label);return n;};
export const num=(v,min,max,label)=>{assert(Number.isSafeInteger(v)&&v>=min&&v<=max,'Invalid '+label);return v;};
const rawNum=(v,label='RPC quantity')=>{assert(typeof v==='string'&&/^0x[0-9a-f]+$/i.test(v),'Invalid '+label);return BigInt(v);};
export function verifyRpcUrl(url,{test=false}={}){
 assert(typeof url==='string'&&url.length<=1000,'Invalid approved RPC');
 const u=new URL(url);
 assert(!u.username&&!u.password&&!u.hash&&!u.search,'Use an explicitly reviewed RPC without URL credentials, query or fragment');
 if(test)assert(/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[1-9][0-9]{0,4}\/?$/.test(url),'Test transport is literal loopback only');
 else assert(u.protocol==='https:'&&u.hostname.includes('.')&&u.hostname!=='localhost'&&u.pathname==='/','Production transport requires an owner-reviewed HTTPS RPC');
 // RPC URL is never passed to provider prompts or reported by this module.
 return u.toString();
}
function contractSpec(v,name){
 exactKeys(v,['proxy','proxyCodeHash','beacon','beaconCodeHash','implementation','implementationCodeHash'],name);
 assert([v.proxy,v.beacon,v.implementation].every(isAddr)&&[v.proxyCodeHash,v.beaconCodeHash,v.implementationCodeHash].every(isHash),'Invalid '+name+' code binding');
 assert(new Set([v.proxy,v.beacon,v.implementation].map(x=>x.toLowerCase())).size===3,'Cyclic '+name+' code binding');
}
export function validateLiveManifest(m,cp,{test=false,now=Date.now()}={}){
 verifyCheckpoint(cp);
 const local=isLocalManifest(m);
 exactKeys(m,['version','purpose','releaseSource','configHash','runId','chainId','rpc','genesisHash','orgId','registry','modules','actors','limits','metadataPolicy','issuance','bootstrapFinalizations',...(local?['transport']:[])],'manifest');
 assert((m.version===1||local)&&m.purpose==='argus2-bounded-research'&&m.metadataPolicy==='fixed-labels-and-digest-only-no-publication','Unsupported live research policy');
 assert(m.releaseSource===REVIEWED_RELEASE.source,'Reviewed POP candidate source required');
 assert(Array.isArray(m.bootstrapFinalizations)&&m.bootstrapFinalizations.length<=8,'Explicit reviewed finalized setup prefix required');
 for(const [i,b] of m.bootstrapFinalizations.entries()){
  exactKeys(b,['proposalId','txHash','blockHash',...(local?['blockNumber','transactionIndex']:[])],'bootstrap finalization');
  assert(b.proposalId===String(i)&&isHash(b.txHash)&&isHash(b.blockHash),'Invalid bootstrap finalization');
  if(local){assert(qty(b.blockNumber,'bootstrap block number')>0n,'Invalid bootstrap block number');qty(b.transactionIndex,'bootstrap transaction index',BigInt(Number.MAX_SAFE_INTEGER));}
 }
 assert(new Set(m.bootstrapFinalizations.map(b=>b.txHash.toLowerCase())).size===m.bootstrapFinalizations.length,'Duplicate bootstrap finalization');
 assert(m.configHash===cp.configHash&&m.runId===cp.config.runId&&isHash(m.genesisHash)&&isHash(m.orgId),'Manifest does not bind exactly to this checkpoint and chain');
 assert((test&&m.chainId===31337)||(!test&&m.chainId===100),'Only reviewed Gnosis production or isolated Anvil test transport is supported');
 if(local)verifyLocalTransport(m,{test});
 else verifyRpcUrl(m.rpc,{test});
 contractSpec(m.registry,'registry');
 exactKeys(m.modules,Object.keys(TYPES),'modules');
 for(const [k,v] of Object.entries(m.modules))contractSpec(v,k);
 if(!test){
  const r=REVIEWED_RELEASE.registry;
  assert(eq(m.orgId,id(cp.config.org.toLowerCase().replace(/\s+/g,'-'))),'Approved organization ID does not match checkpoint organization name');
  assert(eq(m.genesisHash,REVIEWED_RELEASE.genesisHash)&&eq(m.registry.proxy,r.proxy)&&eq(m.registry.beacon,r.root)&&eq(m.registry.proxyCodeHash,r.proxyCodeHash)&&eq(m.registry.beaconCodeHash,r.beaconCodeHash),'Unreviewed Gnosis genesis or registry binding');
  const directStatic=eq(m.registry.implementation,r.implementation)&&eq(m.registry.implementationCodeHash,r.runtimeHash);
  // Historical explicitly selected mirror-transition organizations may still use
  // the reviewed predecessor registry. Their six org-local modules must also
  // match the exact candidate release and actual static owner/mode checks.
  const legacy=eq(m.registry.implementation,r.legacyImplementation)&&eq(m.registry.implementationCodeHash,r.legacyRuntimeHash);
  assert(directStatic||legacy,'Unreviewed Gnosis OrgRegistry implementation');
  if(directStatic){exactKeys(cp.config.researchLoop,['version','brainMemoryVersion','researchToolsVersion'],'direct Static graph+brain+research-tools recipe');assert(cp.config.researchLoop.version===1&&cp.config.researchLoop.brainMemoryVersion===1&&cp.config.researchLoop.researchToolsVersion===1,'Direct Static launch requires reviewed graph and brain recipe with bounded research tools');}
  assert(directStatic?m.bootstrapFinalizations.length===1:m.bootstrapFinalizations.length>=1,'Missing exact finalized direct-Static setup ballot or legacy setup prefix');
  for(const [k,x] of Object.entries(REVIEWED_RELEASE.modules))assert(eq(m.modules[k].implementation,x.implementation)&&eq(m.modules[k].implementationCodeHash,x.runtimeHash)&&eq(m.modules[k].beaconCodeHash,directStatic?x.localBeaconRuntimeHash:REVIEWED_RELEASE.localBeaconRuntimeHash),'Unreviewed Gnosis module implementation or local beacon: '+k);
 }
 const addresses=Object.values(m.modules).map(x=>x.proxy.toLowerCase()).concat(m.registry.proxy.toLowerCase());
 assert(new Set(addresses).size===addresses.length,'Duplicated module addresses');
 exactKeys(m.actors,cp.config.actors.map(x=>x.id),'actors');
 const profiles=new Set(),homes=new Set(),actorAddresses=new Set();
 for(const a of cp.config.actors){
  const spec=m.actors[a.id];exactKeys(spec,['address','profile','initialNonce'],'actor');
  assert(a.address&&isAddr(spec.address)&&eq(a.address,spec.address),'Actor address must already be bound in checkpoint');
  assert(typeof spec.profile==='string'&&path.isAbsolute(spec.profile)&&path.basename(spec.profile)==='.env'&&path.normalize(spec.profile)===spec.profile,'Each actor needs its explicit absolute .env profile');
  assert(!profiles.has(spec.profile)&&!homes.has(path.dirname(spec.profile))&&!actorAddresses.has(spec.address.toLowerCase())&&!addresses.includes(spec.address.toLowerCase()),'Actor profiles/addresses must be distinct and not protocol modules');
  profiles.add(spec.profile);homes.add(path.dirname(spec.profile));actorAddresses.add(spec.address.toLowerCase());
  qty(spec.initialNonce,'initial nonce',(1n<<53n)-1n);
 }
 const l=m.limits;
 exactKeys(l,['notBeforeMs','expiresAtMs','maxActions','maxProjects','taskPayoutRaw','maxTxGas','voteExecuteGas','maxFeePerGasWei','maxPriorityFeePerGasWei','maxTotalGasWei','maxActorGasWei','confirmations'],'limits');
 num(l.notBeforeMs,1,Number.MAX_SAFE_INTEGER,'not-before');num(l.expiresAtMs,l.notBeforeMs+1,l.notBeforeMs+86_400_000,'expiry (max 24h)');
 assert(now>=l.notBeforeMs&&now<l.expiresAtMs,'Live research authorization is not currently valid');
 num(l.maxActions,1,Math.min(160,cp.config.limits.maxActions),'action count');
 assert(l.maxActions===cp.config.limits.maxActions,'Action count must equal checkpoint limits');
 num(l.maxProjects,1,Math.min(8,cp.config.limits.maxProjects),'project count');
 assert(l.maxProjects===cp.config.limits.maxProjects,'Project count must equal checkpoint limits');
 num(l.maxTxGas,21000,8_000_000,'gas limit');
 num(l.voteExecuteGas,500_000,l.maxTxGas,'explicit governance execution gas');
 num(l.confirmations,test?1:12,256,'confirmation count');
 const payout=qty(l.taskPayoutRaw,'task payout',10n**18n);
 assert(payout>0n,'Only bounded nonzero PT research awards are supported');
 const fee=qty(l.maxFeePerGasWei,'max fee',10n**12n), priority=qty(l.maxPriorityFeePerGasWei,'priority fee',10n**12n),
 total=qty(l.maxTotalGasWei,'total native gas cap',10n**18n), per=qty(l.maxActorGasWei,'actor native gas cap',10n**18n);
 assert(fee>0n&&priority<=fee&&total>0n&&per>0n&&per<=total,'Invalid fee/aggregate caps');
 exactKeys(m.issuance,['epoch','epochCapRaw','delegatedCapRaw','initialUsedRaw'],'issuance');
 const epoch=qty(m.issuance.epoch,'issuance epoch');
 const cap=qty(m.issuance.epochCapRaw,'original epoch cap'),delegated=qty(m.issuance.delegatedCapRaw,'original delegated award cap'),used=qty(m.issuance.initialUsedRaw,'original issuance');
 assert(payout<=delegated&&used<=cap&&payout*BigInt(l.maxProjects)<=cap-used,'PT issuance cannot cover approved research awards');
 if(!test)assert(cap<=3n*10n**18n&&delegated<=10n**18n&&used===0n,'Initial PT issuance exceeds reviewed phase-I envelope or already used');
 assert(epoch*604800n*1000n<=BigInt(l.notBeforeMs)&&BigInt(l.expiresAtMs)<(epoch+1n)*604800n*1000n,'Authorization crosses the pinned PT issuance epoch');
 return m;
}
export function manifestApproval(m){return digest(m);}
export function protocolManifest(m){
 return {version:1,chainId:m.chainId,rpc:m.rpc,genesisHash:m.genesisHash,orgId:m.orgId,modules:Object.fromEntries(Object.entries(m.modules).map(([k,v])=>[k,v.proxy])),actors:Object.fromEntries(Object.entries(m.actors).map(([k,v])=>[k,v.address])),taskPayoutRaw:m.limits.taskPayoutRaw};
}
export function fixedResearchTitle(e){
 // Public fixed labels deliberately contain no strings from the inference response.
 // The complete original result is committed by digest only.
 return (e.data.action.kind==='project.propose'?'Argus II project ':'Argus II task ')+e.hash.slice(0,16);
}
const READ_METHODS=new Set(['eth_chainId','eth_getBlockByNumber','eth_blockNumber','eth_getCode','eth_getStorageAt','eth_call','eth_getTransactionCount','eth_getBalance','eth_estimateGas','eth_getTransactionReceipt','eth_getTransactionByHash','web3_clientVersion']);
export class ScopedRpc {
 constructor(url,{test=false,deadline=Infinity,allowRawSend=false}={}){this.url=verifyRpcUrl(url,{test});this.deadline=deadline;this.seq=0;this.allowRawSend=allowRawSend;this.active=0;this.waiters=[];}
 async call(method,params=[]){
  assert(READ_METHODS.has(method)||(this.allowRawSend&&method==='eth_sendRawTransaction'),'RPC method not allowlisted');
  // Bounded concurrency for independent pinned-block reads. No batch or
  // fallback is assumed from the owner's RPC endpoint.
  if(this.active>=8)await new Promise(resolve=>this.waiters.push(resolve));
  else this.active++;
  try{
   const remaining=Math.min(8000,this.deadline-Date.now());assert(remaining>0,'RPC time bound reached');
   const seq=++this.seq;
   const res=await fetch(this.url,{method:'POST',headers:{'content-type':'application/json'},redirect:'error',signal:AbortSignal.timeout(remaining),body:JSON.stringify({jsonrpc:'2.0',id:seq,method,params})});
   assert(res.ok&&res.body,'RPC HTTP failure');
   const reader=res.body.getReader(), parts=[];let total=0;
   try{while(true){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;assert(total<=2_000_000,'RPC body exceeded bound');parts.push(Buffer.from(value));}}
   finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
   const result=JSON.parse(Buffer.concat(parts).toString('utf8'));
   assert(result.jsonrpc==='2.0'&&result.id===seq&&!result.error&&Object.hasOwn(result,'result'),'RPC result unavailable');
   return result.result;
  }catch{throw new Error('Approved RPC '+method+' failed; no automatic fallback');}
  finally{const waiter=this.waiters.shift();if(waiter)waiter();else this.active--;}
 }
}
// The manifest digest binds the transport policy. Existing version-one
// manifests use their original HTTPS or isolated chain-31337 route. Version
// two is explicit production local mode, never a use of test:true.
export function makeLiveRpc(m,{test=false,deadline=Infinity,allowRawSend=false}={}){
 if(isLocalManifest(m))return makeLocalLiveRpc(m,{test,deadline,allowRawSend});
 assert(m?.version===1,'Unsupported live manifest version');
 return new ScopedRpc(m.rpc,{test,deadline,allowRawSend});
}
export async function verifyLiveChainIdentity(rpc,m,{test=false,now=Date.now()}={}){
 if(isLocalManifest(m)){assert(!test,'Local production mode cannot use test transport');return verifyLocalChainIdentity(rpc,m,{now});}
 assert(m?.version===1,'Unsupported live manifest version');
 assert(rawNum(await rpc.call('eth_chainId'))===BigInt(m.chainId),'RPC chain ID mismatch');
 const genesis=await rpc.call('eth_getBlockByNumber',['0x0',false]);assert(genesis&&eq(genesis.hash,m.genesisHash),'Genesis changed');
 const tip=await rpc.call('eth_getBlockByNumber',['latest',false]);assert(tip&&isHash(tip.hash),'Unable to pin preflight block');
 return {tip,finalized:null,genesisStatus:'verified',mode:test?'isolated-test':'approved-https'};
}
export const pinLiveRpc=(rpc,tip,m)=>isLocalManifest(m)?pinLocalLiveRpc(rpc,tip,m):rpc;
async function call(rpc,target,iface,name,args,tag){
 const ret=await rpc.call('eth_call',[{to:target,data:iface.encodeFunctionData(name,args),value:'0x0'},tag]);
 return iface.decodeFunctionResult(name,ret);
}
async function code(rpc,address,expected,tag){
 const raw=await rpc.call('eth_getCode',[address,tag]);assert(typeof raw==='string'&&/^0x[0-9a-f]+$/i.test(raw)&&eq(keccak256(raw),expected),'Approved runtime code hash changed');return raw;
}
export function requireReviewedLocalProxyRuntime(code,beacon){
 assert(typeof code==='string'&&/^0x[0-9a-f]+$/i.test(code)&&isAddr(beacon),'Invalid local proxy runtime or beacon');
 // The reviewed BeaconProxy runtime embeds exactly one 32-byte immutable
 // local beacon word. Zero ONLY that word to compare the full runtime template.
 const parts=code.toLowerCase().split('0'.repeat(24)+beacon.slice(2).toLowerCase());
 assert(parts.length===2&&eq(keccak256(parts.join('0'.repeat(64))),REVIEWED_RELEASE.normalizedLocalProxyRuntimeHash),'Unreviewed local proxy runtime template');
}
export function requireDirectSetupReceipt(receipt,mod,proposalId,issuance,timing){
 const parse=(address,iface,name)=>receipt.logs.filter(l=>eq(l.address,address)).flatMap(l=>{try{const e=iface.parseLog(l);return e.name===name?[e.args]:[];}catch{return [];}});
 const winner=parse(mod.voting,V,'Winner'),executed=parse(mod.voting,V,'ProposalExecuted'),batch=parse(mod.executor,E,'BatchExecuted');
 const caps=parse(mod.token,P,'IssuanceLimitsSet'),times=parse(mod.voting,V,'BindingTimingSet');
 assert(winner.length===1&&winner[0].id.eq(proposalId)&&winner[0].winningIdx.eq(0)&&winner[0].valid&&winner[0].executed&&executed.length===1&&executed[0].id.eq(proposalId)&&executed[0].winningIdx.eq(0)&&executed[0].numCalls.eq(2)&&batch.length===1&&batch[0].proposalId.eq(proposalId)&&batch[0].calls.eq(2),'Direct Static setup did not finalize the approved two-call option');
 assert(caps.length===1&&caps[0].epochCap.eq(issuance.epochCapRaw)&&caps[0].delegatedAwardCap.eq(issuance.delegatedCapRaw)&&times.length===1&&[times[0].minimumVoteMinutes,times[0].reviewDelaySeconds,times[0].executionWindowSeconds].every((x,i)=>Number(x)===Number(timing[i])),'Direct Static setup receipt does not prove the two issuance/timing effects');
}
export async function proveContract(rpc,spec,tag,executor=null,reviewed=false){
 const proxyCode=await code(rpc,spec.proxy,spec.proxyCodeHash,tag);
 const stored=await rpc.call('eth_getStorageAt',[spec.proxy,BEACON_SLOT,tag]);
 assert(isHash(stored)&&eq('0x'+stored.slice(-40),spec.beacon),'Approved EIP-1967 beacon changed');
 await code(rpc,spec.beacon,spec.beaconCodeHash,tag);
 const [impl]=await call(rpc,spec.beacon,B,'implementation',[],tag);
 assert(eq(impl,spec.implementation),'Approved effective implementation changed');
 const implCode=await code(rpc,impl,spec.implementationCodeHash,tag);
 if(executor){
  if(reviewed)requireReviewedLocalProxyRuntime(proxyCode,spec.beacon);
  const [[mode],[owner],[pendingOwner],[pinned]]=await Promise.all(['mode','owner','pendingOwner','staticImplementation'].map(x=>call(rpc,spec.beacon,B,x,[],tag)));
  assert(Number(mode)===1&&eq(owner,executor)&&eq(pendingOwner,ZA)&&eq(pinned,impl),'Live actions require org-specific STATIC beacons owned by Executor with no pending owner; no mutable global mirror');
 }
 return implCode;
}
export async function captureContractBinding(rpc,proxy,tag='latest'){
 assert(isAddr(proxy),'Invalid proxy');const stored=await rpc.call('eth_getStorageAt',[proxy,BEACON_SLOT,tag]);
 assert(isHash(stored),'Missing EIP-1967 beacon slot');
 const beacon=getAddress('0x'+stored.slice(-40));assert(isAddr(beacon),'Missing beacon');
 const [implementation]=await call(rpc,beacon,B,'implementation',[],tag);assert(isAddr(implementation),'Missing implementation');
 const getHash=async address=>{const v=await rpc.call('eth_getCode',[address,tag]);assert(typeof v==='string'&&v!=='0x','Missing runtime');return keccak256(v);};
 return {proxy:getAddress(proxy),proxyCodeHash:await getHash(proxy),beacon,beaconCodeHash:await getHash(beacon),implementation,implementationCodeHash:await getHash(implementation)};
}
// Run all state probes against one canonical block, not a mixed "latest" view.
// The caller must re-run this before every signed transaction.
export async function preflightLive(rpc,m,cp,records=[],{test=false,now=Date.now(),checkPendingNonces=true}={}){
 validateLiveManifest(m,cp,{test,now});
 const originalRpc=rpc,local=isLocalManifest(m);
 const identity=await verifyLiveChainIdentity(originalRpc,m,{test,now}),{tip}=identity;
 rpc=pinLiveRpc(originalRpc,tip,m);
 const tag=tip.number, timestamp=rawNum(tip.timestamp);
 assert(timestamp/604800n===qty(m.issuance.epoch),'PT issuance epoch changed');
 const mod=protocolManifest(m).modules;
 const [,pairs]=await Promise.all([proveContract(rpc,m.registry,tag),Promise.all(Object.entries(m.modules).map(async([k,v])=>[k,await proveContract(rpc,v,tag,mod.executor,!test)]))]);
 const codes=Object.fromEntries(pairs);
 const [orgExecutor,,bootstrap,exists]=await call(rpc,m.registry.proxy,R,'orgOf',[m.orgId],tag);
 assert(exists&&!bootstrap&&eq(orgExecutor,mod.executor),'Org registry does not identify approved Executor');
 await Promise.all(Object.entries(TYPES).map(async([k,label])=>{
  const [registered]=await call(rpc,m.registry.proxy,R,'getOrgContract',[m.orgId,id(label)],tag);
  assert(eq(registered,mod[k]),'Org registry module mismatch '+k);
 }));
 const q=async(target,i,n,args=[])=>call(rpc,target,i,n,args,tag);
 const [[org],[ae],[ve],[va],[dve],[dva],[allowed],[ea],[owner],[tme],[tma],[te],[ta],[tm]]=await Promise.all([
  q(mod.authority,A,'orgId'),q(mod.authority,A,'executor'),q(mod.voting,V,'executor'),q(mod.voting,V,'membershipAuthority'),q(mod.directVoting,V,'executor'),q(mod.directVoting,V,'membershipAuthority'),q(mod.executor,E,'allowedCaller'),q(mod.executor,E,'membershipAuthority'),q(mod.executor,E,'owner'),q(mod.taskManager,T,'getLensData',[4,'0x']),q(mod.taskManager,T,'getLensData',[12,'0x']),q(mod.token,P,'executor'),q(mod.token,P,'membershipAuthority'),q(mod.token,P,'taskManager')
 ]);
 assert(eq(org,m.orgId)&&[ae,ve,dve,te,abi.decode(['address'],tme)[0]].every(x=>eq(x,mod.executor))&&[va,dva,ea,ta,abi.decode(['address'],tma)[0]].every(x=>eq(x,mod.authority))&&eq(allowed,mod.voting)&&eq(owner,ZA)&&eq(tm,mod.taskManager),'Authority/module binding differs or founder controls Executor');
 // Runtime hash is independently pinned by operator, selector and getters also
 // distinguish the staged #194 capabilities from the currently active v9.
 const selector=E.getSighash('checkedCall').slice(2).toLowerCase();
 assert(codes.executor.toLowerCase().includes(selector),'Executor checkedCall is missing');
 const [bountyReserved,reconciled]=await q(mod.taskManager,T,'bountyReserves',[ZA]);assert(bountyReserved.isZero()&&reconciled,'Unexpected or unreconciled native bounty reserve');
 const [[callerChange],[executorPaused],[authorityPaused],[votingPaused],[organizers],[subjectCount],[directProposals],[educationHub],[requestCounter]]=await Promise.all([q(mod.executor,E,'pendingCallerChange'),q(mod.executor,E,'paused'),q(mod.authority,A,'paused'),q(mod.voting,V,'paused'),q(mod.taskManager,T,'getLensData',[11,'0x']),q(mod.authority,A,'subjectCount'),q(mod.directVoting,V,'proposalsCount'),q(mod.token,P,'educationHub'),q(mod.token,P,'requestCounter')]);
 assert(eq(callerChange,ZA),'Unexpected pending executor change');
 assert(!executorPaused&&!authorityPaused&&!votingPaused,'Approved org module paused');
 assert(abi.decode(['uint256[]'],organizers)[0].length===0,'Unexpected organizer hats');
 assert(subjectCount.eq(2),'Expected exactly executor-only ADMIN and closed research member role');
 assert(directProposals.isZero()&&eq(educationHub,ZA)&&requestCounter.isZero(),'Unexpected direct-democracy poll, education module or manual PT request');
 const [classes]=await q(mod.voting,V,'getClasses');
 assert(classes.length===1&&Number(classes[0].strategy)===0&&Number(classes[0].slicePct)===100&&!classes[0].quadratic&&classes[0].hatIds.length===1,'Expected unweighted single direct class');
 const subject=classes[0].hatIds[0], [memberInfo]=await q(mod.authority,A,'getSubject',[subject]), [memberCount]=await q(mod.authority,A,'memberCount',[subject]);
 const [[admin],[registeredRole]]=await Promise.all([q(m.registry.proxy,R,'getTopHat',[m.orgId]),q(m.registry.proxy,R,'getRoleHat',[m.orgId,0])]);
 assert(registeredRole.eq(subject)&&!admin.eq(subject)&&!admin.isZero(),'Research role differs from registry');
 const [[adminInfo],[adminCount],[adminMember],[adminDefault],[adminManager],[adminVouchQuorum]]=await Promise.all([q(mod.authority,A,'getSubject',[admin]),q(mod.authority,A,'memberCount',[admin]),q(mod.authority,A,'isMember',[admin,mod.executor]),q(mod.authority,A,'subjectDefaultAllow',[admin]),q(mod.authority,A,'getManagerConfig',[admin]),q(mod.authority,A,'vouchConfig',[admin])]);
 assert(adminInfo.exists&&Number(adminInfo.kind)===0&&adminCount.eq(1)&&adminMember&&!adminDefault&&Number(adminManager.caps)===0&&Number(adminVouchQuorum)===0,'ADMIN must be closed and held solely by org Executor');
 const [[quorum],[threshold],[pcount],[min],[timingMin,delay,window],[creators],[approvers],[vouchQuorum,voucherSubject]]=await Promise.all([
  q(mod.voting,V,'quorum'),q(mod.voting,V,'thresholdPct'),q(mod.voting,V,'proposalsCount'),q(mod.voting,V,'MIN_DURATION'),q(mod.voting,V,'bindingTiming'),q(mod.taskManager,T,'getLensData',[5,'0x']),q(mod.token,P,'approverHatIds'),q(mod.authority,A,'vouchConfig',[subject])
 ]);
 const n=Object.keys(m.actors).length;
 assert(memberInfo.exists&&Number(memberInfo.kind)===0&&Number(memberInfo.maxMembers)===5&&memberCount.eq(n)&&Number(quorum)===Math.floor(n/2)+1&&Number(threshold)===51,'Unexpected electorate or majority rules');
 assert(Number(vouchQuorum)>=Math.floor(n/2)+1&&voucherSubject.eq(subject),'Unexpected electorate admission rule');
 const [[defaultAllow],[manager],[hvCreators],[tmPerms],[ptMembers],[ptApprovers],[payCreators],[renamers],[quickJoin],[eduCreate],[eduMember]]=await Promise.all([
  q(mod.authority,A,'subjectDefaultAllow',[subject]),q(mod.authority,A,'getManagerConfig',[subject]),...([HV_CREATE,TM_PERMS,PT_MEMBER,PT_APPROVE,PAY_CREATE,SUBJECT_RENAME,QJ_AUTOJOIN,EDU_CREATE,EDU_MEMBER].map(k=>q(mod.authority,A,'subjectsWithKey',[k,ZERO])))
 ]);
 assert(!defaultAllow&&Number(manager.caps)===0&&[hvCreators,tmPerms,ptMembers].every(xs=>xs.length===1&&xs[0].eq(subject))&&[ptApprovers,payCreators,renamers,quickJoin,eduCreate,eduMember].every(xs=>xs.length===0),'Open/managed admission or unexpected privileged subjects');
 assert(abi.decode(['uint256[]'],creators)[0].length===0&&approvers.length===0,'Unexpected direct project creation or manual award authority');
 assert(Number(min)<=1440&&Number(timingMin)<=1440&&Number(delay)<=86400&&Number(window)>0 && Number(window)<=86400,'Incompatible binding vote timing');
 assert(pcount.eq(m.bootstrapFinalizations.length+records.filter(r=>r.kind==='project.propose').length),'Unreviewed outside proposal or missing confirmed proposal prefix');
 for(const b of m.bootstrapFinalizations){
  let tx,receipt;
  if(local){
   // The ordinary hash index is bounded and lost on restart. In local mode
   // setup receipts must come from the approved authenticated block location.
   const {lookupAuthenticatedEnvelope}=await import('./live-history.mjs');
   const found=await lookupAuthenticatedEnvelope(rpc,b.txHash,b,{deadline:originalRpc.deadline,tip});
   assert(found,'Reviewed setup block/receipt unavailable in local history');
   ({tx,receipt}=found);
   assert(rawNum(receipt.blockNumber)===qty(b.blockNumber)&&rawNum(receipt.transactionIndex)===qty(b.transactionIndex)&&rawNum(receipt.blockNumber)<=rawNum(identity.finalized.number),'Local bootstrap finalization location or finality differs');
  }else [tx,receipt]=await Promise.all([rpc.call('eth_getTransactionByHash',[b.txHash]),rpc.call('eth_getTransactionReceipt',[b.txHash])]);
  assert(tx&&receipt&&eq(tx.hash,b.txHash)&&eq(receipt.transactionHash,b.txHash)&&eq(tx.blockHash,b.blockHash)&&eq(receipt.blockHash,b.blockHash)&&eq(tx.to,mod.voting)&&eq(tx.input,V.encodeFunctionData('announceWinner',[b.proposalId]))&&rawNum(tx.value)===0n&&rawNum(receipt.status)===1n,'Reviewed setup finalization receipt differs');
  const canon=await rpc.call('eth_getBlockByNumber',[receipt.blockNumber,false]);
  assert(canon&&eq(canon.hash,b.blockHash)&&rawNum(tag)-rawNum(receipt.blockNumber)+1n>=BigInt(m.limits.confirmations),'Setup finalization not canonical/confirmed');
  const logs=receipt.logs.filter(l=>eq(l.address,mod.voting)).flatMap(l=>{try{return [V.parseLog(l)];}catch{return [];}});
  const winner=logs.filter(l=>l.name==='Winner'),executed=logs.filter(l=>l.name==='ProposalExecuted');
  assert(winner.length===1&&winner[0].args.id.eq(b.proposalId)&&winner[0].args.valid&&winner[0].args.executed&&executed.length===1&&executed[0].args.id.eq(b.proposalId)&&!logs.some(l=>l.name==='ProposalExecutionFailed'),'Unfinalized/failed setup proposal');
  const direct=eq(m.registry.implementation,REVIEWED_RELEASE.registry.implementation)&&eq(m.registry.implementationCodeHash,REVIEWED_RELEASE.registry.runtimeHash);
  if(direct)requireDirectSetupReceipt(receipt,mod,b.proposalId,m.issuance,[timingMin,delay,window]);
 }
 const [epochCap,delegatedCap,used]=await q(mod.token,P,'issuanceLimits'), [period]=await q(mod.token,P,'ISSUANCE_PERIOD');
 const approvedAwards=records.filter(r=>r.kind==='task.review'&&r.awarded===true).length;
 assert(period.eq(604800)&&epochCap.eq(m.issuance.epochCapRaw)&&delegatedCap.eq(m.issuance.delegatedCapRaw)&&used.eq((qty(m.issuance.initialUsedRaw)+qty(m.limits.taskPayoutRaw)*BigInt(approvedAwards)).toString()),'PT v10 issuance capability, approved limits or confirmed accounting mismatch');
 await Promise.all(Object.entries(m.actors).map(async([actorId,spec])=>{
  const actor=spec.address;
  assert((await rpc.call('eth_getCode',[actor,tag]))==='0x','Actors must be dedicated ordinary EOAs, not delegated or smart accounts');
  const [[isMember],[mask],[create],[ptMember],[approve],[pay],[rename]]=await Promise.all([
   q(mod.authority,A,'isMember',[subject,actor]),q(mod.authority,A,'hasPerm',[actor,TM_PERMS,ZERO]),q(mod.authority,A,'hasPerm',[actor,HV_CREATE,ZERO]),q(mod.authority,A,'hasPerm',[actor,PT_MEMBER,ZERO]),q(mod.authority,A,'hasPerm',[actor,PT_APPROVE,ZERO]),q(mod.authority,A,'hasPerm',[actor,PAY_CREATE,ZERO]),q(mod.authority,A,'hasPerm',[actor,SUBJECT_RENAME,ZERO])
  ]);
  assert(!eq(actor,owner)&&isMember&&mask.eq(7)&&create.eq(1)&&ptMember.eq(1)&&approve.isZero()&&pay.isZero()&&rename.isZero(),'Actor lacks exact least-privilege research role or has financial/admin permission');
  for(const r of records.filter(x=>x.kind==='vote.execute'&&x.approved)){
   const context=ethers.utils.hexZeroPad(ethers.BigNumber.from(r.projectId).add(1).toHexString(),32);
   const [projectMask]=await q(mod.authority,A,'hasPerm',[actor,TM_PERMS,context]);
   assert(projectMask.eq(7),'Actor project-specific permission mask differs');
  }
  if(checkPendingNonces){
   const nonceExpected=qty(spec.initialNonce)+BigInt(records.filter(r=>r.actor===actorId&&r.txHash).length);
   const [atBlock,pending]=await Promise.all([rpc.call('eth_getTransactionCount',[actor,tag]),rpc.call('eth_getTransactionCount',[actor,'pending'])]);
   assert(rawNum(atBlock)===nonceExpected&&rawNum(pending)===nonceExpected,'Actor nonce changed or pending transaction exists; reconcile before continuing');
  }
 }));
 const canonical=await originalRpc.call('eth_getBlockByNumber',[tag,false]);assert(canonical&&eq(canonical.hash,tip.hash),'Preflight block reorged');
 if(local){
  await assertSameHead(originalRpc,tip);
  assertLocalIdentityFresh(m,identity);
 }
 return {chainId:m.chainId,orgId:m.orgId,block:tag,blockHash:tip.hash,actorCount:n,ptCapRaw:epochCap.toString(),ptUsedRaw:used.toString(),binding:'static-and-reviewed',check:'read-only',
  ...(local?{source:identity.mode,genesisStatus:identity.genesisStatus,finalizedBlock:identity.finalized.number,finalizedBlockHash:identity.finalized.hash}:{}),
 };
}
