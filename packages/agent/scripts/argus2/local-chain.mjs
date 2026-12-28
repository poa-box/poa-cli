// Local-chain evidence adapter. Replays a policy-validated research rehearsal
// on a FRESH, explicitly provisioned Anvil 31337 POP organization. No live
// deployment, arbitrary calldata, external Graph/IPFS, signing keys, bounties
// or spending. Metadata uses local SHA-256 pointers (not published CIDs).
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ethers } from 'ethers';
import { digest, boundedText, loadState, isStopped, readJson, withLock, writeAtomic } from './state.mjs';
import { replay } from './cooperative.mjs';

const {Interface, defaultAbiCoder:abi, hexZeroPad, hexlify, keccak256, id, toUtf8Bytes}=ethers.utils;
const ZERO=ethers.constants.HashZero, ZA=ethers.constants.AddressZero;
const T=new Interface([
 'function createProject((bytes title,bytes32 metadataHash,uint256 cap,address[] managers,uint256[] createHats,uint256[] claimHats,uint256[] reviewHats,uint256[] assignHats,address[] bountyTokens,uint256[] bountyCaps) p) returns (bytes32 projectId)',
 'function createTask(uint256 payout,bytes title,bytes32 metadataHash,bytes32 pid,address bountyToken,uint256 bountyPayout,bool requiresApplication,uint48 absoluteDeadline,uint32 completionWindow)',
 'function claimTask(uint256 id)','function submitTask(uint256 id,bytes32 submissionHash)','function completeTask(uint256 id)','function rejectTask(uint256 id,bytes32 rejectionHash)',
 'function getLensData(uint8 t,bytes d) view returns (bytes)',
 'event ProjectCreated(bytes32 indexed id,bytes title,bytes32 metadataHash,uint256 cap)',
 'event ProjectManagerUpdated(bytes32 indexed id,address indexed manager,bool isManager)',
 'event TaskCreated(uint256 indexed id,bytes32 indexed project,uint256 payout,address bountyToken,uint256 bountyPayout,bool requiresApplication,bytes title,bytes32 metadataHash)',
 'event TaskClaimed(uint256 indexed id,address indexed claimer)','event TaskSubmitted(uint256 indexed id,bytes32 submissionHash)',
 'event TaskCompleted(uint256 indexed id,address indexed completer)','event TaskRejected(uint256 indexed id,address indexed rejector,bytes32 rejectionHash)'
]);
const V=new Interface([
 'function createProposal(bytes title,bytes32 descriptionHash,uint32 minutesDuration,uint8 numOptions,(address target,uint256 value,bytes data)[][] batches,uint256[] hatIds)',
 'function vote(uint256 id,uint8[] idxs,uint8[] weights)','function announceWinner(uint256 id) returns (uint256 winner,bool valid)',
 'function executor() view returns (address)','function membershipAuthority() view returns (address)',
 'function quorum() view returns (uint32)','function thresholdPct() view returns (uint8)','function proposalsCount() view returns (uint256)','function proposalEndTimestamp(uint256 id) view returns (uint64)',
 'function bindingTiming() view returns(uint32,uint32,uint32)','function MIN_DURATION() view returns(uint32)',
 'function getClasses() view returns ((uint8 strategy,uint8 slicePct,bool quadratic,uint256 minBalance,address asset,uint256[] hatIds)[])',
 'event NewProposal(uint256 id,bytes title,bytes32 descriptionHash,uint8 numOptions,uint64 endTs,uint64 created)',
 'event VoteCast(uint256 indexed id,address indexed voter,uint8[] idxs,uint8[] weights,uint256[] classRawPowers,uint64 timestamp)',
 'event Winner(uint256 indexed id,uint256 indexed winningIdx,bool valid,bool executed,uint64 timestamp)',
 'event ProposalExecuted(uint256 indexed id,uint256 indexed winningIdx,uint256 numCalls)',
 'event ProposalExecutionFailed(uint256 indexed id,uint256 indexed winningIdx,bytes reason)'
]);
const E=new Interface(['function checkedCall(address target,bytes data,bytes32 expectedReturnHash) payable','function allowedCaller() view returns (address)','function membershipAuthority() view returns (address)','function owner() view returns(address)']);
const A=new Interface(['function memberCount(uint256 subject) view returns(uint256)','function getSubject(uint256 subject) view returns((uint8 kind,string name,bytes32 metadataCID,string imageURI,uint32 maxMembers,bool exists))','function executor() view returns(address)','function orgId() view returns(bytes32)','function hasPerm(address user,bytes32 permKey,bytes32 ctx) view returns(uint256)','function isMember(uint256 subject,address user) view returns(bool)']);
const P=new Interface(['function balanceOf(address) view returns(uint256)','event Transfer(address indexed from,address indexed to,uint256 value)']);
const rawKey=(tag,label)=>'0x'+tag.toString(16).padStart(2,'0')+id(label).slice(2,64);
const TM_PERMS=rawKey(1,'poa.perm.tm.perms'),HV_CREATE=rawKey(0,'poa.perm.hv.create');
const fmt=(target,iface,method,args=[])=>({to:target,data:iface.encodeFunctionData(method,args),value:'0x0'});
const eq=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
const eqNum=(a,b)=>ethers.BigNumber.from(a).eq(b);
const requireOk=(c,msg)=>{if(!c)throw new Error(msg);};
const exactKeys=(obj,keys)=>requireOk(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join(',')===[...keys].sort().join(','),'Invalid local chain fixture fields');
const addr=x=>typeof x==='string'&&ethers.utils.isAddress(x)&&!eq(x,ZA);
const hash=x=>typeof x==='string'&&/^0x[0-9a-f]{64}$/i.test(x);
const pointer=value=>'0x'+digest(value);
// The host selects a public metadata policy before any execution. The local
// rehearsal uses original titles; a future reviewed transport may derive
// non-sensitive labels from the event hash, never from model-provided calldata.
function publicTitle(event,titleForEvent){
  const value=boundedText(titleForEvent?titleForEvent(event):event.data.result.title,'public title',120);
  requireOk(Buffer.byteLength(value,'utf8')<=235,'Public title exceeds safe proposal title length');return value;
}
const receiptId=x=>x.toString();

export function localRpcUrl(input) {
  requireOk(typeof input==='string'&&/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[1-9][0-9]{0,4}\/?$/.test(input),'RPC must be literal loopback HTTP with explicit port.');
  const u=new URL(input);
  requireOk(u.protocol==='http:'&&['127.0.0.1','[::1]'].includes(u.hostname)&&u.port&&u.pathname==='/'&&!u.username&&!u.password&&!u.search&&!u.hash,'RPC must be literal loopback HTTP, root path, explicit port, without credentials.');
  return u.toString();
}
export function validateFixture(m,cp) {
  exactKeys(m,['version','chainId','rpc','genesisHash','orgId','modules','actors','taskPayoutRaw']);
  requireOk(m.version===1&&m.chainId===31337&&hash(m.genesisHash)&&hash(m.orgId),'Fixture must pin Anvil chain 31337, genesis hash and org ID');
  localRpcUrl(m.rpc);exactKeys(m.modules,['authority','taskManager','voting','executor','token']);
  requireOk(Object.values(m.modules).every(addr)&&new Set(Object.values(m.modules).map(a=>a.toLowerCase())).size===5,'Fixture module addresses invalid or duplicated');
  exactKeys(m.actors,cp.config.actors.map(a=>a.id));
  const addresses=Object.values(m.actors);
  requireOk(addresses.every(addr)&&new Set(addresses.map(a=>a.toLowerCase())).size===addresses.length,'Distinct unlocked TEST actors required');
  for(const a of cp.config.actors){if(a.address)requireOk(eq(a.address,m.actors[a.id]),'Fixture actor does not match checkpoint identity');}
  requireOk(addresses.every(a=>!Object.values(m.modules).some(b=>eq(a,b))),'Actor cannot be a protocol module');
  requireOk(typeof m.taskPayoutRaw==='string'&&/^[1-9][0-9]{0,18}$/.test(m.taskPayoutRaw)&&ethers.BigNumber.from(m.taskPayoutRaw).lte('1000000000000000000'),'Fixed task participation award must be positive and at most 1 PT rehearsal unit');
  return m;
}
// Explicit transport injection enables unit tests without a running Anvil.
// Production code passes no override and makes only loopback HTTP requests.
export class LoopbackRpc {
  constructor(url,{deadline=Infinity}={}){this.url=localRpcUrl(url);this.seq=0;this.deadline=deadline;}
  async call(method,params=[]){
    const remaining=Math.min(8000,this.deadline-Date.now());
    requireOk(remaining>0,'Local operation wall-time deadline reached');
    const requestId=++this.seq;
    const r=await fetch(this.url,{method:'POST',headers:{'content-type':'application/json'},redirect:'error',
      signal:AbortSignal.timeout(remaining),body:JSON.stringify({jsonrpc:'2.0',id:requestId,method,params})});
    if(!r.ok)throw new Error('Local RPC HTTP error');
    // Local trusted test node. Still bound content to avoid unbounded output.
    requireOk(r.body,'Missing local RPC response body');
    const reader=r.body.getReader();let total=0;const parts=[];
    try { while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;requireOk(total<=1_500_000,'Oversized local RPC response');parts.push(Buffer.from(value));} }
    finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
    const v=JSON.parse(Buffer.concat(parts).toString('utf8'));
    requireOk(v.id===requestId&&v.jsonrpc==='2.0','RPC response ID mismatch');
    if(v.error)throw new Error('Local RPC rejected '+method);
    requireOk(Object.hasOwn(v,'result'),'Missing local RPC result');return v.result;
  }
}
async function read(rpc, target, iface, method,args=[],from) {
  const tx=fmt(target,iface,method,args);if(from)tx.from=from;
  const ret=await rpc.call('eth_call',[tx,'latest']);
  return iface.decodeFunctionResult(method,ret);
}
export async function preflightLocal(rpc,m){
  requireOk(eqNum(await rpc.call('eth_chainId'),31337)&&/anvil/i.test(await rpc.call('web3_clientVersion')),'Refusing non-Anvil or non-31337 RPC');
  const genesis=await rpc.call('eth_getBlockByNumber',['0x0',false]);
  requireOk(genesis&&eq(genesis.hash,m.genesisHash),'Local genesis hash mismatch');
  const mod=m.modules;
  for(const target of Object.values(mod))requireOk((await rpc.call('eth_getCode',[target,'latest']))!=='0x','Missing local protocol module');
  const [eid]=await read(rpc,mod.authority,A,'orgId');
  const [authExecutor]=await read(rpc,mod.authority,A,'executor');
  const [voteExecutor]=await read(rpc,mod.voting,V,'executor');
  const [voteAuth]=await read(rpc,mod.voting,V,'membershipAuthority');
  const [reservedCaller]=await read(rpc,mod.executor,E,'allowedCaller');
  const [executorAuth]=await read(rpc,mod.executor,E,'membershipAuthority');
  const [owner]=await read(rpc,mod.executor,E,'owner');
  requireOk(eq(owner,ZA),'Fixture Executor retains an owner; governance must be the only controller');
  const [tmExecutorBytes]=await read(rpc,mod.taskManager,T,'getLensData',[4,'0x']);
  const [tmAuthBytes]=await read(rpc,mod.taskManager,T,'getLensData',[12,'0x']);
  const [tmExecutor]=abi.decode(['address'],tmExecutorBytes);const [tmAuth]=abi.decode(['address'],tmAuthBytes);
  requireOk(eq(eid,m.orgId)&&[authExecutor,voteExecutor,tmExecutor].every(x=>eq(x,mod.executor))&&[voteAuth,executorAuth,tmAuth].every(x=>eq(x,mod.authority))&&eq(reservedCaller,mod.voting),'Org or module links do not match fixture');
  const accounts=await rpc.call('eth_accounts');const [classes]=await read(rpc,mod.voting,V,'getClasses');
  requireOk(classes.length===1&&eqNum(classes[0].strategy,0)&&eqNum(classes[0].slicePct,100)&&!classes[0].quadratic&&classes[0].hatIds.length===1,'Fixture requires exactly one equal DIRECT member class');
  const [subject]=await read(rpc,mod.authority,A,'getSubject',[classes[0].hatIds[0]]);
  const [count]=await read(rpc,mod.authority,A,'memberCount',[classes[0].hatIds[0]]);
  const [quorum]=await read(rpc,mod.voting,V,'quorum');const [threshold]=await read(rpc,mod.voting,V,'thresholdPct');
  requireOk(subject.exists&&eqNum(subject.kind,0)&&eqNum(count,Object.keys(m.actors).length)&&eqNum(quorum,Math.floor(Object.keys(m.actors).length/2)+1)&&eqNum(threshold,51),'Fixture electorate, majority quorum or threshold differs from closed research cooperative');
  const [creatorBytes]=await read(rpc,mod.taskManager,T,'getLensData',[5,'0x']);
  const [creatorSubjects]=abi.decode(['uint256[]'],creatorBytes);requireOk(creatorSubjects.length===0,'Fixture must require governance to create projects');
  for(const actor of Object.values(m.actors)) {
    requireOk(!eq(actor,owner)&&accounts.some(x=>eq(x,actor)),'Actor must be an unlocked test account, not Executor owner');
    const [isMember]=await read(rpc,mod.authority,A,'isMember',[classes[0].hatIds[0],actor]);
    const [mask]=await read(rpc,mod.authority,A,'hasPerm',[actor,TM_PERMS,ZERO]);
    const [create]=await read(rpc,mod.authority,A,'hasPerm',[actor,HV_CREATE,ZERO]);
    requireOk(isMember&&(!create.isZero())&&mask.eq(7),'Actor lacks direct membership, proposal right or least-privilege task mask');
  }
  return {chainId:31337,genesis:m.genesisHash,orgId:m.orgId,actors:Object.keys(m.actors).length};
}
function logs(receipt,target,iface,name) {
  return (receipt.logs??[]).filter(l=>eq(l.address,target)).flatMap(l=>{try{const p=iface.parseLog(l);return p.name===name?[p.args]:[];}catch{return [];}});
}
function oneLog(receipt,target,iface,name) {
  const found=logs(receipt,target,iface,name);requireOk(found.length===1,'Expected one local '+name+' event');return found[0];
}
async function project(rpc,m,idBytes){
  const [data]=await read(rpc,m.modules.taskManager,T,'getLensData',[2,abi.encode(['bytes32'],[idBytes])]);
  return abi.decode(['uint128','uint128','bool'],data);
}
async function task(rpc,m,tid) {
  const [data]=await read(rpc,m.modules.taskManager,T,'getLensData',[1,abi.encode(['uint256'],[tid])]);
  return abi.decode(['bytes32','uint96','address','uint96','bool','uint8','address','uint48','uint32','uint48'],data);
}
const recordFor=(journal,p,kind)=>journal.records.find(x=>x.project===p&&x.kind===kind);
function localVoteResult(cp,event){
  const proposals=replay({...cp,events:cp.events.slice(0,event.seq-1)}).projects;
  const p=proposals.at(-1);return Object.values(p.votes).filter(v=>v.choice==='approve').length>cp.config.actors.length/2;
}
async function buildLocalAction(rpc,m,cp,journal,event,{advanceClock=false,titleForEvent}={}){
  const {action:a,result:r}=event.data,mod=m.modules,from=m.actors[a.actor];
  const pendingProposal=recordFor(journal,a.project,'project.propose');
  const confirmedProject=recordFor(journal,a.project,'vote.execute');
  const createdTask=recordFor(journal,a.project,'task.create');
  switch(a.kind){
  case 'project.propose': {
    // Derive exact project ID from a local simulated call by executor. The
    // proposal commits to the return value, so a stale ID reverts atomically.
    const title=publicTitle(event,titleForEvent);
    const projectArgs=[[toUtf8Bytes(title),pointer(r),m.taskPayoutRaw,[],[],[],[],[],[],[]]];
    const [expectedProjectId]=await read(rpc,mod.taskManager,T,'createProject',projectArgs,mod.executor);
    const checked=E.encodeFunctionData('checkedCall',[mod.taskManager,T.encodeFunctionData('createProject',projectArgs),keccak256(abi.encode(['bytes32'],[expectedProjectId]))]);
    const [count]=await read(rpc,mod.voting,V,'proposalsCount');
    const [min]=await read(rpc,mod.voting,V,'MIN_DURATION');const [bindingMin,delay]=await read(rpc,mod.voting,V,'bindingTiming');
    const duration=Math.max(10,Number(min),Number(bindingMin));requireOk(duration<=1440&&Number(delay)<=86400,'Fixture vote timings exceed rehearsal bounds');
    const tx=fmt(mod.voting,V,'createProposal',[toUtf8Bytes('Create project: '+title),pointer(r),duration,2,[[[mod.executor,0,checked]],[]],[]]);
    return {tx:{from,...tx},expectedProjectId,proposalId:receiptId(count)};
  }
  case 'vote.cast':
    requireOk(pendingProposal,'No locally confirmed proposal');
    if(r.choice==='abstain')return {skip:true,reason:'abstention-no-ballot'};
    return {tx:{from,...fmt(mod.voting,V,'vote',[pendingProposal.proposalId,[r.choice==='approve'?0:1],[100]])}};
  case 'vote.execute': {
    requireOk(pendingProposal,'No locally confirmed proposal');
    const [end]=await read(rpc,mod.voting,V,'proposalEndTimestamp',[pendingProposal.proposalId]);
    const [_,delay]=await read(rpc,mod.voting,V,'bindingTiming');
    const latest=await rpc.call('eth_getBlockByNumber',['latest',false]);const ts=Number(BigInt(latest.timestamp));
    const earliest=Number(end)+Number(delay)+1;
    const expectedApprove=localVoteResult(cp,event);
    if(ts<earliest&&!advanceClock)return {wait:true,earliest};
    requireOk(earliest-ts<=172800,'Fixture requested time warp exceeds two days');
    return {tx:{from,...fmt(mod.voting,V,'announceWinner',[pendingProposal.proposalId])},
      warp:Math.max(0,earliest-ts),expectedApprove};
  }
  case 'task.create':
    requireOk(confirmedProject?.projectId,'No executed local project');
    return {tx:{from,...fmt(mod.taskManager,T,'createTask',[m.taskPayoutRaw,toUtf8Bytes(publicTitle(event,titleForEvent)),pointer(r),confirmedProject.projectId,ZA,0,false,0,0])}};
  case 'task.claim':
    requireOk(createdTask,'No locally confirmed task');
    return {tx:{from,...fmt(mod.taskManager,T,'claimTask',[createdTask.taskId])}};
  case 'task.submit':
    requireOk(createdTask,'No locally confirmed task');
    return {tx:{from,...fmt(mod.taskManager,T,'submitTask',[createdTask.taskId,pointer(r)])}};
  case 'task.review': {
    requireOk(createdTask,'No locally confirmed task');
    const before=await task(rpc,m,createdTask.taskId);
    requireOk(eqNum(before[5],2)&&!eq(before[2],from)&&eq(before[6],ZA)&&before[3].isZero(),'Not independently reviewable or contains bounty');
    const [balance]=await read(rpc,mod.token,P,'balanceOf',[before[2]]);
    return {tx:{from,...fmt(mod.taskManager,T,r.decision==='approve'?'completeTask':'rejectTask',r.decision==='approve'?[createdTask.taskId]:[createdTask.taskId,pointer(r)])},claimer:before[2],balanceBefore:receiptId(balance)};
  }
  default:throw new Error('Unsupported local action');
  }
}
async function checkAfter(rpc,m,journal,event,built,receipt){
  const {action:a,result:r}=event.data,mod=m.modules,from=m.actors[a.actor];
  const p=recordFor(journal,a.project,'project.propose'),v=recordFor(journal,a.project,'vote.execute'),t=recordFor(journal,a.project,'task.create');
  if(a.kind==='project.propose'){
    const x=oneLog(receipt,mod.voting,V,'NewProposal');
    requireOk(eqNum(x.id,built.proposalId)&&eqNum(x.numOptions,2)&&eq(x.descriptionHash,pointer(r)),'Proposal event mismatch');
    const [end]=await read(rpc,mod.voting,V,'proposalEndTimestamp',[x.id]);
    requireOk(eqNum(end,x.endTs),'Proposal read-back mismatch');
    return {proposalId:receiptId(x.id),expectedProjectId:built.expectedProjectId};
  }
  if(a.kind==='vote.cast'){
    const x=oneLog(receipt,mod.voting,V,'VoteCast');
    requireOk(eqNum(x.id,p.proposalId)&&eq(x.voter,from)&&x.idxs.length===1&&eqNum(x.idxs[0],r.choice==='approve'?0:1)&&eqNum(x.weights[0],100),'Vote receipt mismatch');
    return {proposalId:p.proposalId};
  }
  if(a.kind==='vote.execute'){
    const x=oneLog(receipt,mod.voting,V,'Winner');
    requireOk(eqNum(x.id,p.proposalId)&&logs(receipt,mod.voting,V,'ProposalExecutionFailed').length===0,'Governance execution failed');
    if(!built.expectedApprove){
      requireOk(!x.executed,'Actual governance disagreed with rehearsal rejection');
      return {proposalId:p.proposalId,approved:false};
    }
    requireOk(x.valid&&x.executed&&eqNum(x.winningIdx,0),'Actual governance did not execute approval; halt');
    const execution=oneLog(receipt,mod.voting,V,'ProposalExecuted');requireOk(eqNum(execution.id,p.proposalId),'Execution receipt mismatch');
    const created=oneLog(receipt,mod.taskManager,T,'ProjectCreated');
    const manager=oneLog(receipt,mod.taskManager,T,'ProjectManagerUpdated');
    requireOk(eq(manager.id,created.id)&&eq(manager.manager,mod.executor)&&manager.isManager,'Unexpected project-manager authority');
    requireOk(eq(created.id,p.expectedProjectId)&&eqNum(created.cap,m.taskPayoutRaw),'Executed project differs from committed project');
    const [cap,spent,exists]=await project(rpc,m,created.id);
    requireOk(exists&&cap.eq(m.taskPayoutRaw)&&spent.isZero(),'Project read-back mismatch');
    return {proposalId:p.proposalId,projectId:created.id,approved:true};
  }
  if(a.kind==='task.create'){
    const x=oneLog(receipt,mod.taskManager,T,'TaskCreated');
    requireOk(eq(x.project,v.projectId)&&eqNum(x.payout,m.taskPayoutRaw)&&eq(x.bountyToken,ZA)&&x.bountyPayout.isZero()&&!x.requiresApplication&&eq(x.metadataHash,pointer(r)),'Task creation receipt mismatch');
    const st=await task(rpc,m,x.id);
    requireOk(eq(st[0],v.projectId)&&eqNum(st[1],m.taskPayoutRaw)&&eqNum(st[5],0)&&eq(st[6],ZA)&&st[3].isZero(),'Task read-back mismatch');
    return {taskId:receiptId(x.id),projectId:v.projectId};
  }
  const tid=t.taskId,st=await task(rpc,m,tid);
  requireOk(eq(st[0],v.projectId)&&eq(st[6],ZA)&&st[3].isZero(),'Task scope mismatch');
  if(a.kind==='task.claim'){
    const x=oneLog(receipt,mod.taskManager,T,'TaskClaimed');
    requireOk(eqNum(x.id,tid)&&eq(x.claimer,from)&&eq(st[2],from)&&eqNum(st[5],1),'Claim receipt/read-back mismatch');
  }else if(a.kind==='task.submit'){
    const x=oneLog(receipt,mod.taskManager,T,'TaskSubmitted');requireOk(eqNum(x.id,tid)&&eq(x.submissionHash,pointer(r))&&eq(st[2],from)&&eqNum(st[5],2),'Submit receipt/read-back mismatch');
  }else if(a.kind==='task.review'){
    const approve=r.decision==='approve';
    const x=oneLog(receipt,mod.taskManager,T,approve?'TaskCompleted':'TaskRejected');
    requireOk(eqNum(x.id,tid)&&eq(approve?x.completer:x.rejector,from)&&!eq(st[2],from)&&eqNum(st[5],approve?3:1),'Review receipt/read-back mismatch');
    if(!approve)requireOk(eq(x.rejectionHash,pointer(r)),'Rejection pointer mismatch');
    const [balance]=await read(rpc,mod.token,P,'balanceOf',[built.claimer]);
    requireOk(balance.eq(ethers.BigNumber.from(built.balanceBefore).add(approve?m.taskPayoutRaw:0)),'Participation token award mismatch');
  }else throw new Error('Unknown local action');
  return {taskId:tid};
}
/** Rebind every imported record to the exact original zero-value action on
 * this chain. A checksum alone is not a receipt authentication mechanism.
 * Current task status may have advanced; use historical canonical receipts,
 * exact calldata and the prior verified IDs for prefix verification.
 */
async function verifyPrefix(rpc,m,cp,evidence,events,{titleForEvent}={}){
  const seen=new Set(),prior={records:[]},mod=m.modules;
  for(const [i,record] of evidence.records.entries()){
    const e=events[i],{action:a,result:r}=e.data,from=m.actors[a.actor];
    requireOk(record.eventHash===e.hash&&record.kind===a.kind&&record.actor===a.actor&&record.project===a.project,'Local record does not match applied action');
    if(a.kind==='vote.cast'&&r.choice==='abstain'){
      requireOk(record.skipped==='abstention-no-ballot'&&!record.txHash&&!record.blockHash,'Invalid abstention evidence');prior.records.push(record);continue;
    }
    requireOk(!record.skipped&&hash(record.txHash)&&hash(record.blockHash)&&!seen.has(record.txHash.toLowerCase()),'Missing or duplicate local receipt evidence');
    seen.add(record.txHash.toLowerCase());
    const [receipt,tx]=await Promise.all([rpc.call('eth_getTransactionReceipt',[record.txHash]),rpc.call('eth_getTransactionByHash',[record.txHash])]);
    requireOk(receipt&&tx&&eqNum(receipt.status,1)&&eq(receipt.transactionHash,record.txHash)&&eq(receipt.blockHash,record.blockHash)&&eq(tx.blockHash,record.blockHash)&&eq(tx.from,from)&&eqNum(tx.value,0),'Previous local receipt unavailable, altered or actor mismatch');
    const p=recordFor(prior,a.project,'project.propose'),v=recordFor(prior,a.project,'vote.execute'),t=recordFor(prior,a.project,'task.create');
    let expected;
    if(a.kind==='project.propose'){
      requireOk(hash(record.expectedProjectId),'Missing project ID commitment');
      const x=oneLog(receipt,mod.voting,V,'NewProposal');
      requireOk(eqNum(x.id,record.proposalId)&&eqNum(x.numOptions,2)&&eq(x.descriptionHash,pointer(r)),'Proposal receipt no longer matches local record');
      const duration=Number(x.endTs.sub(x.created).div(60));requireOk(duration>=10&&duration<=1440&&x.endTs.sub(x.created).eq(duration*60),'Invalid recorded proposal duration');
      const title=publicTitle(e,titleForEvent);
      const projectArgs=[[toUtf8Bytes(title),pointer(r),m.taskPayoutRaw,[],[],[],[],[],[],[]]];
      const checked=E.encodeFunctionData('checkedCall',[mod.taskManager,T.encodeFunctionData('createProject',projectArgs),keccak256(abi.encode(['bytes32'],[record.expectedProjectId]))]);
      expected=fmt(mod.voting,V,'createProposal',[toUtf8Bytes('Create project: '+title),pointer(r),duration,2,[[[mod.executor,0,checked]],[]],[]]);
    }else if(a.kind==='vote.cast'){
      requireOk(p&&eqNum(record.proposalId,p.proposalId),'Missing verified proposal reference');
      const x=oneLog(receipt,mod.voting,V,'VoteCast');
      requireOk(eqNum(x.id,p.proposalId)&&eq(x.voter,from)&&x.idxs.length===1&&eqNum(x.idxs[0],r.choice==='approve'?0:1)&&eqNum(x.weights[0],100),'Recorded ballot mismatch');
      expected=fmt(mod.voting,V,'vote',[p.proposalId,[r.choice==='approve'?0:1],[100]]);
    }else if(a.kind==='vote.execute'){
      requireOk(p&&eqNum(record.proposalId,p.proposalId),'Missing verified proposal reference');
      const x=oneLog(receipt,mod.voting,V,'Winner');const approve=localVoteResult(cp,e);
      requireOk(eqNum(x.id,p.proposalId)&&record.approved===approve&&logs(receipt,mod.voting,V,'ProposalExecutionFailed').length===0,'Recorded governance outcome mismatch');
      if(approve){
        requireOk(x.valid&&x.executed&&eqNum(x.winningIdx,0)&&eq(record.projectId,p.expectedProjectId),'Recorded approved project mismatch');
        const execution=oneLog(receipt,mod.voting,V,'ProposalExecuted'),created=oneLog(receipt,mod.taskManager,T,'ProjectCreated'),mgr=oneLog(receipt,mod.taskManager,T,'ProjectManagerUpdated');
        requireOk(eqNum(execution.id,p.proposalId)&&eq(created.id,record.projectId)&&eqNum(created.cap,m.taskPayoutRaw)&&eq(mgr.id,created.id)&&eq(mgr.manager,mod.executor)&&mgr.isManager,'Recorded project creation or authority mismatch');
      }else requireOk(!x.executed&&!record.projectId,'Rehearsal rejection unexpectedly executed');
      expected=fmt(mod.voting,V,'announceWinner',[p.proposalId]);
    }else if(a.kind==='task.create'){
      requireOk(v?.approved&&eq(record.projectId,v.projectId),'Missing verified project reference');
      const x=oneLog(receipt,mod.taskManager,T,'TaskCreated');
      requireOk(eqNum(x.id,record.taskId)&&eq(x.project,v.projectId)&&x.payout.eq(m.taskPayoutRaw)&&eq(x.bountyToken,ZA)&&x.bountyPayout.isZero()&&!x.requiresApplication&&eq(x.metadataHash,pointer(r)),'Recorded task creation mismatch');
      expected=fmt(mod.taskManager,T,'createTask',[m.taskPayoutRaw,toUtf8Bytes(publicTitle(e,titleForEvent)),pointer(r),v.projectId,ZA,0,false,0,0]);
    }else{
      requireOk(t&&eqNum(record.taskId,t.taskId),'Missing verified task reference');
      if(a.kind==='task.claim'){
        const x=oneLog(receipt,mod.taskManager,T,'TaskClaimed');requireOk(eqNum(x.id,t.taskId)&&eq(x.claimer,from),'Recorded claim mismatch');
        expected=fmt(mod.taskManager,T,'claimTask',[t.taskId]);
      }else if(a.kind==='task.submit'){
        const x=oneLog(receipt,mod.taskManager,T,'TaskSubmitted');requireOk(eqNum(x.id,t.taskId)&&eq(x.submissionHash,pointer(r)),'Recorded submission mismatch');
        expected=fmt(mod.taskManager,T,'submitTask',[t.taskId,pointer(r)]);
      }else if(a.kind==='task.review'){
        const approve=r.decision==='approve',claim=recordFor(prior,a.project,'task.claim');
        requireOk(claim&&claim.actor!==a.actor,'Recorded self-review');
        const x=oneLog(receipt,mod.taskManager,T,approve?'TaskCompleted':'TaskRejected');
        requireOk(eqNum(x.id,t.taskId)&&eq(approve?x.completer:x.rejector,from),'Recorded review mismatch');
        if(approve){
          const mint=oneLog(receipt,mod.token,P,'Transfer');
          requireOk(eq(mint.from,ZA)&&eq(mint.to,m.actors[claim.actor])&&mint.value.eq(m.taskPayoutRaw),'Recorded participation award mismatch');
        }else requireOk(eq(x.rejectionHash,pointer(r)),'Recorded rejection pointer mismatch');
        expected=fmt(mod.taskManager,T,approve?'completeTask':'rejectTask',approve?[t.taskId]:[t.taskId,pointer(r)]);
      }else throw new Error('Unsupported recorded action');
    }
    requireOk(eq(tx.to,expected.to)&&eq(tx.input,expected.data),'Recorded transaction does not match exact allowed calldata');
    prior.records.push(record);
  }
}
async function sendChecked(rpc,tx,stopCheck,recordHash,genesisHash){
  const estimated=await rpc.call('eth_estimateGas',[tx]);requireOk(BigInt(estimated)<=8_000_000n,'Local transaction gas exceeds fixed safety bound');
  requireOk(eqNum(await rpc.call('eth_chainId'),31337)&&eq((await rpc.call('eth_getBlockByNumber',['0x0',false]))?.hash,genesisHash),'Local chain changed before send');
  stopCheck();const txHash=await rpc.call('eth_sendTransaction',[{...tx,gas:hexlify(ethers.BigNumber.from(estimated).mul(125).div(100))}]);
  requireOk(hash(txHash),'RPC returned invalid transaction hash');
  recordHash(txHash);
  let receipt;
  for(let i=0;i<20;i++){
    receipt=await rpc.call('eth_getTransactionReceipt',[txHash]);if(receipt)break;await new Promise(r=>setTimeout(r,100));}
  requireOk(receipt&&eq(receipt.transactionHash,txHash)&&eqNum(receipt.status,1),'Local transaction reverted or receipt unavailable');
  const transaction=await rpc.call('eth_getTransactionByHash',[txHash]);
  requireOk(transaction&&eq(transaction.from,tx.from)&&eq(transaction.to,tx.to)&&eq(transaction.input,tx.data)&&eqNum(transaction.value,0)&&eq(transaction.blockHash,receipt.blockHash),'Local receipt not bound to intended zero-value action');
  return receipt;
}
export async function replayLocalChain(dir,fixture,{confirmLocalChain=false,advanceClock=false,maxActions=1,rpc:override,deadline=Infinity,coordinatorToken}={}){
  requireOk(confirmLocalChain===true,'Explicit --confirm-local-chain is required');
  requireOk(Number.isSafeInteger(maxActions)&&maxActions>=1&&maxActions<=32,'Local replay max actions must be 1–32');
  return withLock(dir,async()=>{
    requireOk(!fs.existsSync(path.join(dir,'live-chain-evidence.json')),'Live-bound state cannot be replayed on a local fixture');
    const cp=loadState(dir);replay(cp);const m=validateFixture(fixture,cp);
    const rpc=override??new LoopbackRpc(m.rpc,{deadline:Math.min(deadline,Date.now()+cp.config.limits.maxWallMs)});await preflightLocal(rpc,m);
    const file=path.join(dir,'local-chain-evidence.json');
    const binding=digest({version:m.version,chainId:m.chainId,genesisHash:m.genesisHash,orgId:m.orgId,modules:m.modules,actors:m.actors,taskPayoutRaw:m.taskPayoutRaw});
    const events=cp.events.filter(e=>e.type==='action.applied');
    let evidence=fs.existsSync(file)?readJson(file):{version:1,configHash:cp.configHash,binding,records:[],pending:null};
    if(fs.existsSync(file)){const {checksum,...body}=evidence;requireOk(checksum===digest(body),'Local chain evidence integrity failure');evidence=body;}
    const persist=()=>writeAtomic(file,{...evidence,checksum:digest(evidence)});
    requireOk(evidence.version===1&&evidence.configHash===cp.configHash&&evidence.binding===binding&&Array.isArray(evidence.records)&&evidence.records.length<=events.length,'Local chain evidence mismatch');
    await verifyPrefix(rpc,m,cp,evidence,events);
    if(evidence.pending)return {reason:'uncertain-local-action-reconcile-no-retry',evidence};
    const stopCheck=()=>requireOk(!isStopped(dir),'Owner stop requested; no further local writes');
    let n=0;
    for(const event of events.slice(evidence.records.length)){
      if(n>=maxActions||isStopped(dir))break;
      const {action:a}=event.data;
      await preflightLocal(rpc,m);
      const built=await buildLocalAction(rpc,m,cp,evidence,event,{advanceClock});
      if(built.wait)return {reason:'awaiting-local-vote-close',earliest:built.earliest,evidence};
      const record={kind:a.kind,actor:a.actor,project:a.project,eventHash:event.hash};
      if(built.skip){evidence.records.push({...record,skipped:built.reason});persist();n++;continue;}
      // Exact action committed before any time warp or send. On *any* failure,
      // preserve pending evidence, never resubmit automatically.
      evidence.pending={...record,tx:built.tx,warp:built.warp??0};
      persist();stopCheck();
      if(built.warp){
        await rpc.call('evm_increaseTime',[built.warp]);stopCheck();await rpc.call('evm_mine',[]);
      }
      stopCheck();
      // eth_call validates the exact intent with actor permissions. For an
      // announce, ensure the real governor agrees before allowing execution.
      const simulated=await rpc.call('eth_call',[built.tx,'latest']);
      if(a.kind==='vote.execute'){
        const [winner,valid]=V.decodeFunctionResult('announceWinner',simulated);
        requireOk((valid&&eqNum(winner,0))===built.expectedApprove,'Actual local vote disagrees with rehearsal; refuse execution');
      }
      const receipt=await sendChecked(rpc,built.tx,stopCheck,txHash=>{evidence.pending.txHash=txHash;persist();},m.genesisHash);
      // Persist confirmed transaction identity ASAP even if postcondition fails.
      evidence.pending.txHash=receipt.transactionHash;evidence.pending.blockHash=receipt.blockHash;
      persist();
      const result=await checkAfter(rpc,m,evidence,event,built,receipt);
      evidence.records.push({...record,...result,txHash:receipt.transactionHash,blockHash:receipt.blockHash});
      evidence.pending=null;persist();n++;
    }
    return {reason:isStopped(dir)?'owner-stopped':evidence.records.length===events.length?'local-prefix-verified':'local-step-limit',evidence};
  },coordinatorToken);
}

// Shared typed actions and receipt validation only. These helpers do not
// authorize or dispatch writes. The caller must enforce its own production
// chain/authority/funding/approval/recovery policy; local send remains private.
export { buildLocalAction as buildProtocolAction, checkAfter as verifyProtocolReceipt, verifyPrefix as verifyProtocolPrefix };
