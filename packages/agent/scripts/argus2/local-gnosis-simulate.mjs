// Keyless exact typed Argus graph simulation. No signer imports, send method,
// P2P service startup, subgraph, index resolution, or live journal mutation.
import fs from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
import { appendEvent,digest,verifyCheckpoint } from './state.mjs';
import { apply,buildRequest,nextAction,replay,requestIdFor } from './cooperative.mjs';
import { REVIEWED_RELEASE } from './reviewed-release.mjs';
import { eq,isAddr,qty,protocolManifest,validateLiveManifest,proveContract,manifestApproval } from './live-scope.mjs';
import { applied,validateEvidence,verifyLivePrefix,buildReviewedUnsigned,verifyVoteSimulation,EVIDENCE } from './live-evidence.mjs';
import { LocalGnosisRpc,LocalRpcError,MAX_LOCAL_GAS,localPolicy,authenticateHead,atHead,assertSameHead,quantity,hash,same } from './local-gnosis-rpc.mjs';
const {Interface,id,keccak256,defaultAbiCoder:abi}=ethers.utils;
const R=new Interface(['function orgOf(bytes32) view returns(address,uint32,bool,bool)','function getOrgContract(bytes32,bytes32) view returns(address)','function getRoleHat(bytes32,uint256) view returns(uint256)','function getTopHat(bytes32) view returns(uint256)']);
const A=new Interface(['function orgId() view returns(bytes32)','function executor() view returns(address)','function hasPerm(address,bytes32,bytes32) view returns(uint256)','function isMember(uint256,address) view returns(bool)']);
const V=new Interface(['function executor() view returns(address)','function membershipAuthority() view returns(address)','function proposalsCount() view returns(uint256)',
 'function createProposal(bytes title,bytes32 descriptionHash,uint32 minutesDuration,uint8 numOptions,(address target,uint256 value,bytes data)[][] batches,uint256[] hatIds)',
 'function vote(uint256 id,uint8[] idxs,uint8[] weights)','function announceWinner(uint256 id) returns(uint256 winner,bool valid)']);
const E=new Interface(['function owner() view returns(address)','function allowedCaller() view returns(address)','function membershipAuthority() view returns(address)','function checkedCall(address target,bytes data,bytes32 expectedReturnHash) payable']);
const T=new Interface(['function getLensData(uint8,bytes) view returns(bytes)',
 'function createProject((bytes title,bytes32 metadataHash,uint256 cap,address[] managers,uint256[] createHats,uint256[] claimHats,uint256[] reviewHats,uint256[] assignHats,address[] bountyTokens,uint256[] bountyCaps) p) returns(bytes32)',
 'function createTask(uint256 payout,bytes title,bytes32 metadataHash,bytes32 pid,address bountyToken,uint256 bountyPayout,bool requiresApplication,uint48 absoluteDeadline,uint32 completionWindow)',
 'function claimTask(uint256 id)','function submitTask(uint256 id,bytes32 submissionHash)','function completeTask(uint256 id)','function rejectTask(uint256 id,bytes32 rejectionHash)']);
const P=new Interface(['function taskManager() view returns(address)','function executor() view returns(address)','function membershipAuthority() view returns(address)','function issuanceLimits() view returns(uint256,uint256,uint256)']);
const TYPES={authority:'MembershipAuthority',taskManager:'TaskManager',voting:'HybridVoting',directVoting:'DirectDemocracyVoting',executor:'Executor',token:'ParticipationToken'};
const hex=n=>'0x'+BigInt(n).toString(16), ZERO=ethers.constants.HashZero, ZA=ethers.constants.AddressZero;
const rawKey=(tag,label)=>'0x'+tag.toString(16).padStart(2,'0')+id(label).slice(2,64);
const TM_PERMS=rawKey(1,'poa.perm.tm.perms'), HV_CREATE=rawKey(0,'poa.perm.hv.create');
const own=(o,k)=>Object.hasOwn(o??{},k);
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===keys.sort().join(',');
const base={version:1,chainId:100,source:'owner-configured-loopback-light-client',localOnly:true,signed:false,sent:false,writeAuthorized:false};
const blockView=(head,ageSeconds)=>({number:quantity(head.number).toString(),hash:head.hash,stateRoot:head.stateRoot,timestamp:quantity(head.timestamp).toString(),ageSeconds});
const codeOf=e=>e instanceof LocalRpcError?e.code:'policy-rejected';
const failure=e=>({status:codeOf(e),...(e instanceof LocalRpcError?e.details:{})});
const need=(ok,code='policy-rejected')=>{if(!ok)throw new LocalRpcError(code);};
async function read(rpc,to,iface,name,args=[]){
 const data=iface.encodeFunctionData(name,args), result=await rpc.call('eth_call',[{to,data,value:'0x0'},'latest']);
 try{return iface.decodeFunctionResult(name,result);}catch{throw new LocalRpcError('invalid-response');}
}
const registrySpec=()=>{const r=REVIEWED_RELEASE.registry;return {proxy:r.proxy,proxyCodeHash:r.proxyCodeHash,beacon:r.root,beaconCodeHash:r.beaconCodeHash,implementation:r.implementation,implementationCodeHash:r.runtimeHash};};
const projectProof=async(rpc,m,actor)=>{
 // A simulation is not a live acceptance gate. Pin the exact reviewed
 // deployment and present actor, but don't synthesize a missing genesis or
 // pretend a receipt/proposal history has been globally reconciled.
 const p=protocolManifest(m), mod=p.modules;
 await proveContract(rpc,m.registry,'latest');
 await Promise.all(Object.values(m.modules).map(x=>proveContract(rpc,x,'latest',mod.executor,true)));
 const [ex,,bootstrap,exists]=await read(rpc,m.registry.proxy,R,'orgOf',[m.orgId]);
 need(exists&&!bootstrap&&eq(ex,mod.executor),'binding-mismatch');
 await Promise.all(Object.entries(TYPES).map(async ([k,n])=>{const [registered]=await read(rpc,m.registry.proxy,R,'getOrgContract',[m.orgId,id(n)]);need(eq(registered,mod[k]),'binding-mismatch');}));
 const [[org],[ae],[ve],[va],[dve],[dva],[allowed],[ea],[owner],[tme],[tma],[te],[ta],[tm],[role],[proposalCount]]=await Promise.all([
  read(rpc,mod.authority,A,'orgId'),read(rpc,mod.authority,A,'executor'),
  read(rpc,mod.voting,V,'executor'),read(rpc,mod.voting,V,'membershipAuthority'),
  read(rpc,mod.directVoting,V,'executor'),read(rpc,mod.directVoting,V,'membershipAuthority'),
  read(rpc,mod.executor,E,'allowedCaller'),read(rpc,mod.executor,E,'membershipAuthority'),read(rpc,mod.executor,E,'owner'),
  read(rpc,mod.taskManager,T,'getLensData',[4,'0x']),read(rpc,mod.taskManager,T,'getLensData',[12,'0x']),
  read(rpc,mod.token,P,'executor'),read(rpc,mod.token,P,'membershipAuthority'),read(rpc,mod.token,P,'taskManager'),
  read(rpc,m.registry.proxy,R,'getRoleHat',[m.orgId,0]),read(rpc,mod.voting,V,'proposalsCount')]);
 need(eq(org,m.orgId)&&[ae,ve,dve,te,abi.decode(['address'],tme)[0]].every(x=>eq(x,mod.executor))&&[va,dva,ea,ta,abi.decode(['address'],tma)[0]].every(x=>eq(x,mod.authority))&&eq(allowed,mod.voting)&&eq(owner,ZA)&&eq(tm,mod.taskManager),'binding-mismatch');
 const address=p.actors[actor];
 const [[member],[mask],[propose],code]=await Promise.all([read(rpc,mod.authority,A,'isMember',[role,address]),read(rpc,mod.authority,A,'hasPerm',[address,TM_PERMS,ZERO]),read(rpc,mod.authority,A,'hasPerm',[address,HV_CREATE,ZERO]),rpc.call('eth_getCode',[address,'latest'])]);
 need(member&&mask.eq(7)&&propose.eq(1)&&code==='0x','actor-not-authorized');
 return {proposalCount};
};
function privateJson(file,{optional=false}={}){
 // Do not use a generic .env loader or follow links to signer profiles.
 let fd;
 try{
  // Deny credential/profile shapes before opening bytes. The explicit JSON
  // records are owner-selected, never inferred from HOME or credential paths.
  const parent=path.dirname(file),parts=file.toLowerCase().split(path.sep);
  need(file===path.resolve(file)&&file.endsWith('.json')&&fs.realpathSync(parent)===parent&&
   !parts.some(x=>/^(?:\.env(?:\..*)?|\.pop-agent|\.pop|\.codex|\.ssh|\.aws|\.config|keystore|wallets?|credentials?|secrets?|profiles?)$/i.test(x))&&
   !/^(?:auth|credentials?|secrets?|wallet|key|profile)\.(?:json)$/i.test(path.basename(file)));
  let info;try{info=fs.lstatSync(file);}catch(e){if(optional&&e.code==='ENOENT')return null;throw e;}
  need(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&info.size<=8*1024*1024&&(info.mode&0o077)===0);
  try{fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)|(fs.constants.O_NONBLOCK??0));}
  catch(e){if(optional&&e.code==='ENOENT')return null;throw e;}
  const a=fs.fstatSync(fd);
  need(a.ino===info.ino&&a.dev===info.dev&&a.isFile()&&a.nlink===1&&a.size<=8*1024*1024&&(a.mode&0o077)===0&&(typeof process.getuid!=='function'||process.getuid()===a.uid));
  const bytes=Buffer.alloc(a.size+1);let n=0;
  while(n<bytes.length){const x=fs.readSync(fd,bytes,n,bytes.length-n,null);if(!x)break;n+=x;}
  const z=fs.fstatSync(fd),p=fs.lstatSync(file);
  need(n===a.size&&z.size===a.size&&z.mtimeMs===a.mtimeMs&&z.nlink===1&&p.ino===a.ino&&p.dev===a.dev&&!p.isSymbolicLink(),'snapshot-changed');
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,n)));
 }finally{if(fd!==undefined)fs.closeSync(fd);}
}
export function readSimulationState(dir,m){
 dir=path.resolve(dir);
 const a=fs.lstatSync(dir);need(a.isDirectory()&&!a.isSymbolicLink()&&fs.realpathSync(dir)===dir&&(a.mode&0o077)===0&&(typeof process.getuid!=='function'||process.getuid()===a.uid));
 const c=path.join(dir,'checkpoint.json'),e=path.join(dir,EVIDENCE);
 need(!fs.existsSync(path.join(dir,'local-chain-evidence.json')));
 const cp=verifyCheckpoint(privateJson(c)), env=privateJson(e,{optional:true});
 // Double read of checkpoint and evidence: no live coordinator lock or write.
 need(digest(verifyCheckpoint(privateJson(c)))===digest(cp)&&digest(privateJson(e,{optional:true}))===digest(env),'snapshot-changed');
 const evidence=env?(()=>{const {checksum,...body}=env;need(checksum===digest(body)&&body.version===1&&body.configHash===cp.configHash&&body.binding===manifestApproval(m));return body;})():
  {version:1,configHash:cp.configHash,binding:manifestApproval(m),records:[],pending:null};
 return {cp,evidence};
}
// Build the same deterministic next action as the actual task loop, using a
// detached checkpoint. An owner's hypothetical result is explicitly labelled
// and receives no authority or inference provenance.
export function graphCandidate(cp,evidence,actor,input){
 const detached=structuredClone(cp),s=replay(detached),events=applied(detached);
 need(!evidence.pending,'uncertain-live-action');
 need(events.length>=evidence.records.length&&events.length<=evidence.records.length+1,'unconfirmed-prefix');
 need(typeof actor==='string'&&detached.config.actors.some(a=>a.id===actor&&a.address),'unknown-actor');
 if(events.length===evidence.records.length+1){
  const event=events.at(-1);
  need(exact(input,['version','eventHash'])&&input.version===1&&input.eventHash===event.hash&&event.data.action.actor===actor,'wrong-next-action');
  return {cp:detached,event,kind:'recorded-next-action'};
 }
 need(!s.pending,'uncertain-inference');
 const action=nextAction(cp.config,s);
 need(action&&action.actor===actor&&exact(input,['version','action','result'])&&input.version===1&&digest(input.action)===digest(action),'wrong-next-action');
 if(action.needsInference){
  const request=buildRequest(cp.config,s,action);
  const requestId=requestIdFor(cp.config,s,action);
  appendEvent(detached,'inference.requested',{requestId,action,provider:'hypothetical-owner-preview',...(request.researchEvidence?{researchEvidence:request.researchEvidence}:{}),...(request.loopEvidence?{loopEvidence:request.loopEvidence}:{})});
  apply(detached,action,input.result,{requestId,usage:null});
 }else apply(detached,action,input.result);
 return {cp:detached,event:applied(detached).at(-1),kind:'hypothetical-next-action'};
}
async function probe(fn){try{return {status:'available',value:await fn()};}catch(e){return failure(e);}}
async function genesisEvidence(rpc,tag){
 return probe(async()=>{const header=await rpc.call('eth_getBlockByNumber',[tag,false]);need(header&&hash(header.hash),'state-unavailable');need(quantity(header.number)===0n&&same(header.hash,REVIEWED_RELEASE.genesisHash),'genesis-mismatch');return {number:'0',hash:header.hash};});
}
async function finalizedEvidence(rpc,status){
 return probe(async()=>{const f=status?.finalized;need(f&&Number.isSafeInteger(f.blockNumber)&&hash(f.blockHash),'state-unavailable');const h=await rpc.header(hex(f.blockNumber));need(same(h.hash,f.blockHash)&&quantity(h.number)===BigInt(f.blockNumber),'head-changed');const age=BigInt(Math.floor(Date.now()/1000))-quantity(h.timestamp);need(age>= -15n,'invalid-response');return {number:quantity(h.number).toString(),hash:h.hash,timestamp:quantity(h.timestamp).toString(),fresh:f.fresh===true&&age<=3600n};});
}
export async function doctorLocal(options={}){
 let rpc;
 try{rpc=new LocalGnosisRpc(options);}catch(e){return {...base,...failure(e),ready:false};}
 const probes=await Promise.all([
  probe(async()=>{const n=quantity(await rpc.call('eth_chainId'));need(n===100n,'wrong-chain');return n.toString();}),
  probe(async()=>{const v=await rpc.call('web3_clientVersion');need(typeof v==='string','invalid-response');return v.slice(0,160).replace(/[^a-zA-Z0-9 ./+_():-]/g,'?');}),
  probe(async()=>await rpc.call('eth_syncing')===false?'fresh':'syncing'),
  probe(async()=>quantity(await rpc.call('net_peerCount')).toString()),
  probe(async()=>await rpc.call('net_listening')===true),
  probe(async()=>{const s=await rpc.status();need(s&&['checkpoint','beacon','bootstrap','execution','running'].includes(s.startupStage),'invalid-response');return {startupStage:s.startupStage,rpcInitialized:s.rpcInitialized===true,latestFresh:s.latest?.fresh===true};}),
 ]);
 const details=Object.fromEntries(['chain','client','sync','peers','listening','status'].map((k,i)=>[k,probes[i]]));
 let auth;
 try{auth=await authenticateHead(rpc);}catch(e){const unattempted={status:'not-attempted'};return {...base,...failure(e),ready:false,capabilities:{...details,contractRead:unattempted,estimate:unattempted,batch:unattempted,genesisNumeric:unattempted,genesisEarliest:unattempted,finalized:unattempted}};}
 const {head,ageSeconds,status}=auth, pinned=atHead(rpc,head), spec=registrySpec();
 const contractTx={to:spec.proxy,data:R.encodeFunctionData('orgOf',[ZERO]),value:'0x0',gas:hex(MAX_LOCAL_GAS)};
 // An actual small contract read and exact gas estimate are independent
 // capabilities; unsupported estimate never masquerades as execution proof.
 const contract=await probe(async()=>{
  await proveContract(pinned,spec,'latest');
  const r=await pinned.call('eth_call',[contractTx,'latest']);R.decodeFunctionResult('orgOf',r);
  return {target:spec.proxy,method:'orgOf',binding:'reviewed-registry'};
 });
 const estimate=await probe(async()=>{const n=quantity(await pinned.call('eth_estimateGas',[contractTx,'latest']));need(n>0n&&n<=MAX_LOCAL_GAS,'invalid-response');return n.toString();});
 const [genesisNumeric,genesisEarliest,finalized]=await Promise.all([genesisEvidence(rpc,'0x0'),genesisEvidence(rpc,'earliest'),finalizedEvidence(rpc,status)]);
 // Feature-detect an actually dependent, synthetic two-block sequence.
 // Fixed temporary code stores calldata word 42 in the first call and
 // reads slot 0 in the second. Both calls are local, zero-value; the
 // first block's override makes initial slot 0 exactly zero. Even when
 // supported this proves simulation mechanics, not an actual Poa vote.
 const batch=await probe(async()=>{
  const target='0x000000000000000000000000000000000000dEaD';
  const word='0x'+'0'.repeat(62)+'2a';
  const code='0x3615600b576000356000555b60005460005260206000f3';
  const tx={from:ZA,to:target,value:'0x0',gas:'0x186a0'};
  const payload={blockStateCalls:[
    {stateOverrides:{[target]:{code,stateDiff:{[ZERO]:ZERO}}},calls:[{...tx,data:word}]},
    {calls:[{...tx,data:'0x'}]}
  ],traceTransfers:false,validation:false,returnFullTransactions:false};
  const value=await rpc.call('eth_simulateV1',[payload,{blockHash:head.hash,requireCanonical:true}]);
  need(Array.isArray(value)&&value.length===2&&value.every(b=>Array.isArray(b.calls)&&b.calls.length===1),'invalid-response');
  need(value.every(b=>quantity(b.calls[0].status)===1n&&same(b.calls[0].returnData,word)),'batch-probe-failed');
  return {synthetic:true,probeCalls:2,dependentStateVerified:true,note:'Synthetic two-block state carryover; not a real block, Poa receipt or authorization'};
 });
 try{await assertSameHead(rpc,head);}catch(e){return {...base,...failure(e),ready:false,capabilities:details};}
 const ready=contract.status==='available'&&estimate.status==='available'&&genesisNumeric.status!=='genesis-mismatch'&&genesisEarliest.status!=='genesis-mismatch';
 return {...base,status:ready?'ready':'limited',ready,block:blockView(head,ageSeconds),capabilities:{...details,contractRead:contract,estimate,batch,genesisNumeric,genesisEarliest,finalized},authentication:'Daemon verifies proofs using operator-reviewed client/checkpoint; loopback alone is not independent authentication',pendingNonce:'not-authoritative-for-external-submissions',indexDiscovery:'unavailable-local-only'};
}
export async function localRead({kind,address,...options}){
 try{
  need(['balance','code','nonce','head'].includes(kind));
  need(kind==='head'?address===undefined:isAddr(address));
  const rpc=new LocalGnosisRpc(options), {head,ageSeconds}=await authenticateHead(rpc), pinned=atHead(rpc,head);
  let result=blockView(head,ageSeconds);
  if(kind!=='head'){const method={balance:'eth_getBalance',code:'eth_getCode',nonce:'eth_getTransactionCount'}[kind];const raw=await pinned.call(method,[address,'latest']);
   // Routine code reads report its digest, not arbitrary bytecode data.
   result=kind==='code'?{codeHash:keccak256(raw),hasCode:raw!=='0x'}:quantity(raw).toString();
  }
  await assertSameHead(rpc,head);
  return {...base,status:'ok',kind,...(kind==='head'?{}:{address}),result,block:blockView(head,ageSeconds),...(kind==='nonce'?{pendingNonce:'unknown'}:{})};
 }catch(e){return {...base,...failure(e),kind:['balance','code','nonce','head'].includes(kind)?kind:null};}
}
// Complete public intent mode is deliberately NOT the graph live gate:
// no journal/receipt-derived target IDs or governance result are asserted.
// Restrict to the same reviewed zero-value Poa module methods and canonical
// calldata. A successful EVM result cannot imply permission to sign.
const allowedCalls={'project.propose':['voting',['createProposal']],'vote.cast':['voting',['vote']],'vote.execute':['voting',['announceWinner']],
 'task.create':['taskManager',['createTask']],'task.claim':['taskManager',['claimTask']],'task.submit':['taskManager',['submitTask']],'task.review':['taskManager',['completeTask','rejectTask']]};
function decodeCall(iface,data,names){
 need(typeof data==='string'&&/^0x(?:[0-9a-f]{2}){4,32000}$/i.test(data),'invalid-intent');
 let decoded;try{decoded=iface.parseTransaction({data});}catch{throw new LocalRpcError('invalid-intent');}
 need(names.includes(decoded.name)&&same(iface.encodeFunctionData(decoded.functionFragment,decoded.args),data),'invalid-intent');return decoded;
}
function completeUnsigned(m,actor,input){
 need(exact(input,['version','intent'])&&input.version===1&&exact(input.intent,['kind','from','to','data','value']),'invalid-intent');
 const x=input.intent,entry=Object.hasOwn(allowedCalls,x.kind)?allowedCalls[x.kind]:null;
 need(entry&&m.actors[actor]&&same(x.from,m.actors[actor].address)&&same(x.to,m.modules[entry[0]].proxy)&&x.value==='0x0','invalid-intent');
 const decoded=decodeCall(entry[0]==='voting'?V:T,x.data,entry[1]),a=decoded.args;
 if(x.kind==='project.propose'){
  // Approved Argus shape: one checked zero-value project create, empty
  // reject option, no class overrides or arbitrary nested calldata.
  need(a[3]===2&&a[4].length===2&&a[4][0].length===1&&a[4][1].length===0&&a[5].length===0&&Number(a[2])>=10&&Number(a[2])<=1440,'invalid-intent');
  const call=a[4][0][0];need(same(call.target,m.modules.executor.proxy)&&call.value.isZero(),'invalid-intent');
  const checked=decodeCall(E,call.data,['checkedCall']).args;
  need(same(checked.target,m.modules.taskManager.proxy),'invalid-intent');
  const project=decodeCall(T,checked.data,['createProject']).args[0];
  const title=ethers.utils.toUtf8String(project.title);
  need(/^Argus II project [0-9a-f]{16}$/.test(title)&&ethers.utils.toUtf8String(a[0])==='Create project: '+title&&same(a[1],project.metadataHash)&&project.cap.eq(m.limits.taskPayoutRaw)&&project.slice(3).every(x=>x.length===0),'invalid-intent');
 }else if(x.kind==='vote.cast'){
  need(a[1].length===1&&[0,1].includes(a[1][0])&&a[2].length===1&&a[2][0]===100,'invalid-intent');
 }else if(x.kind==='task.create'){
  need(a[0].eq(m.limits.taskPayoutRaw)&&/^Argus II task [0-9a-f]{16}$/.test(ethers.utils.toUtf8String(a[1]))&&same(a[4],ZA)&&a[5].isZero()&&a[6]===false&&Number(a[7])===0&&Number(a[8])===0,'invalid-intent');
 }
 return {kind:x.kind,tx:{from:m.actors[actor].address,to:m.modules[entry[0]].proxy,data:x.data,value:'0x0'}};
}
// Pure simulation of exact typed action against a captured authenticated
// head. Production and offline fixtures use the same binding checks.
async function simulatePrepared({rpc,head,ageSeconds,m,cp,evidence,event,candidateKind,completeIntent}){
 const graph=completeIntent===undefined,action=graph?event.data.action:{kind:completeIntent.kind,actor:completeIntent.actor,project:null}, actor=action.actor, pinned=atHead(rpc,head);
 const output={...base,actor,actorAddress:m.actors[actor].address,action:action.kind,project:action.project,orgId:m.orgId,candidateKind,...(!graph?{history:'unverified-no-receipt-prefix',policy:'typed-reviewed-module-shape-only'}:{}),block:blockView(head,ageSeconds),pendingNonce:'unknown-no-resend-authority',limits:{clientMaxGas:MAX_LOCAL_GAS.toString(),maxTxGas:m.limits.maxTxGas,voteExecuteGas:m.limits.voteExecuteGas,maxFeePerGasWei:m.limits.maxFeePerGasWei,maxPriorityFeePerGasWei:m.limits.maxPriorityFeePerGasWei,maxActorGasWei:m.limits.maxActorGasWei,maxTotalGasWei:m.limits.maxTotalGasWei}};
 try{
  let proposalCount;
  try{({proposalCount}=await projectProof(pinned,m,actor));}catch(e){if(e instanceof LocalRpcError)throw e;throw new LocalRpcError('binding-mismatch');}
  let built;
  if(graph){
   need(proposalCount.eq(m.bootstrapFinalizations.length+evidence.records.filter(x=>x.kind==='project.propose').length),'unconfirmed-prefix');
   // No journal-derived IDs from an unchecked/pruned receipt prefix.
   try{await verifyLivePrefix(pinned,m,cp,evidence,Date.now()+90_000);}catch(e){if(e instanceof LocalRpcError&&e.code!=='state-unavailable')throw e;throw new LocalRpcError('history-unavailable');}
   built=await buildReviewedUnsigned(pinned,m,cp,evidence,event);
  }else built={tx:completeIntent.tx};
  if(built.skip||built.wait){await assertSameHead(rpc,head);return {...output,status:built.skip?'no-transaction':'waiting-for-vote-close',...(built.wait?{earliest:built.earliest}:{})};}
  const fee=qty(m.limits.maxFeePerGasWei),tip=qty(m.limits.maxPriorityFeePerGasWei);
  need(head.baseFeePerGas!==undefined,'fee-unavailable');
  const baseFee=quantity(head.baseFeePerGas);
  need(baseFee+tip<=fee,'fee-cap');
  const gas=BigInt(action.kind==='vote.execute'?m.limits.voteExecuteGas:m.limits.maxTxGas);
  need(gas<=MAX_LOCAL_GAS,'gas-cap');
  // Both call and estimate use the identical sender/destination/data/value,
  // fee fields and exact explicit gas ceiling; no clamp or tag fallback.
  const tx={...built.tx,gas:hex(gas),type:'0x2',maxFeePerGas:hex(fee),maxPriorityFeePerGas:hex(tip)};
  const intent={from:tx.from,to:tx.to,value:tx.value,calldataHash:keccak256(tx.data),selector:tx.data.slice(0,10)};
  let sim;
  try{sim=await pinned.call('eth_call',[tx,'latest']);if(graph)verifyVoteSimulation(event,built,sim);}
  catch(e){await assertSameHead(rpc,head);return {...output,...failure(e),intent};}
  need(typeof sim==='string'&&/^0x(?:[0-9a-f]{2})*$/i.test(sim),'invalid-response');
  const callResult={status:'ok',returnHash:keccak256(sim),returnBytes:(sim.length-2)/2};
  if(action.kind==='vote.execute'){const [winner,valid]=V.decodeFunctionResult('announceWinner',sim);callResult.voteResult={winner:winner.toString(),valid,expectedJournalCompared:graph};}
  let estimate;
  try{estimate=quantity(await pinned.call('eth_estimateGas',[tx,'latest']));}
  catch(e){await assertSameHead(rpc,head);return {...output,status:'estimate-unavailable',estimate:failure(e),call:callResult,intent};}
  const reviewed=action.kind==='vote.execute'?BigInt(m.limits.voteExecuteGas):(estimate*125n+99n)/100n;
  need(estimate>0n&&estimate<=reviewed&&reviewed<=BigInt(m.limits.maxTxGas)&&reviewed>=21000n,'gas-cap');
  const cost=reviewed*fee,balance=quantity(await pinned.call('eth_getBalance',[tx.from,'latest']));
  const {total,per}=validateEvidence(evidence,cp,m);
  const sufficient=cost<=balance&&total+cost<=qty(m.limits.maxTotalGasWei)&&(per.get(actor)??0n)+cost<=qty(m.limits.maxActorGasWei);
  await assertSameHead(rpc,head);
  return {...output,status:sufficient?(graph?'simulated':'simulated-intent'):'budget-rejected',intent,call:callResult,estimate:{gas:estimate.toString(),reviewedGas:reviewed.toString(),maxCostWei:cost.toString(),baseFeePerGasWei:baseFee.toString(),actorBalanceWei:balance.toString(),...(graph?{}:{budgetSource:'recorded-limits-and-balance-not-verified-history'})},binding:'reviewed-static-modules-at-block',note:'Simulation only; no authorization, pending-nonce guarantee or future receipt'};
 }catch(e){try{await assertSameHead(rpc,head);}catch(changed){e=changed;}return {...output,...failure(e)};}
}
export async function simulateGraphAction({m,cp,evidence,actor,input,...options}){
 try{
  // Existing manifest is owner-reviewed input only: no changes or alternate
  // RPC substitution, test=true, profile read or authorization inference.
  validateLiveManifest(m,cp);
  validateEvidence(evidence,cp,m);
  const candidate=graphCandidate(cp,evidence,actor,input);
  const rpc=new LocalGnosisRpc(options);
  const auth=await authenticateHead(rpc);
  const genesisNumeric=await genesisEvidence(rpc,'0x0');
  need(genesisNumeric.status!=='genesis-mismatch','genesis-mismatch');
  const out=await simulatePrepared({rpc,...auth,m,cp:candidate.cp,evidence,event:candidate.event,candidateKind:candidate.kind});
  return {...out,genesisNumeric,historyNote:'Bootstrap receipts and pending nonces remain subject to unchanged separate live HTTPS checks'};
 }catch(e){return {...base,...failure(e),actor:typeof actor==='string'&&/^[a-z][a-z0-9_]{2,31}$/.test(actor)?actor:null};}
}
async function simulateExplicitIntent({m,cp,evidence,actor,input,...options}){
 try{
  validateLiveManifest(m,cp);validateEvidence(evidence,cp,m);
  const complete=completeUnsigned(m,actor,input);
  const rpc=new LocalGnosisRpc(options),auth=await authenticateHead(rpc),genesisNumeric=await genesisEvidence(rpc,'0x0');
  need(genesisNumeric.status!=='genesis-mismatch','genesis-mismatch');
  const out=await simulatePrepared({rpc,...auth,m,cp,evidence,candidateKind:'complete-unsigned-intent',completeIntent:{...complete,actor}});
  return {...out,genesisNumeric,historyNote:'No historical receipt prefix, journal decision or current pending nonce verified. Never acceptable as live gate.'};
 }catch(e){return {...base,...failure(e),history:'unverified-no-receipt-prefix'};}
}
export async function simulateLocalFile({dir,manifestFile,actionFile,actor,intentOnly=false,...options}){
 try{
  // Only these owner-selected JSON records are opened. No profiles or env.
  const m=privateJson(path.resolve(manifestFile)),input=privateJson(path.resolve(actionFile));
  const {cp,evidence}=readSimulationState(dir,m),before=digest({cp,evidence});
  const simulate=intentOnly===true?simulateExplicitIntent:simulateGraphAction;
  const result=await simulate({m,cp,evidence,actor,input,...options});
  const after=readSimulationState(dir,m);need(digest(after)===before,'snapshot-changed');
  return result;
 }catch(e){return {...base,...failure(e)};}
}

export function nextLocalFile({dir,manifestFile,actor,rpc,env=process.env}){
 try{
  localPolicy({rpc,env});
  const m=privateJson(path.resolve(manifestFile));
  const {cp,evidence}=readSimulationState(dir,m);
  validateLiveManifest(m,cp);validateEvidence(evidence,cp,m);
  need(!evidence.pending,'uncertain-live-action');
  const state=replay(cp),events=applied(cp);
  need(events.length>=evidence.records.length&&events.length<=evidence.records.length+1,'unconfirmed-prefix');
  const recorded=events.length===evidence.records.length+1?events.at(-1):null;
  need(recorded||!state.pending,'uncertain-inference');
  const action=recorded?.data.action??nextAction(cp.config,state);
  need(action&&action.actor===actor,'wrong-next-action');
  return {...base,status:'ok',actor,action,candidate:recorded?{version:1,eventHash:recorded.hash}:{version:1,action,result:action.needsInference?null:{}},note:'Local scheduler view only; null result requires actual typed decision input. No inference or chain check.'};
 }catch(e){return {...base,...failure(e)};}
}
