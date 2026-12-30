// Production manifest code paths tested against deterministic isolated loopback fixture.
 // This does NOT claim a real Nethermind/EVM test. No public network, funds or real identities.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ethers } from 'ethers';
import { REVIEWED_RELEASE as release } from '../../scripts/argus2/reviewed-release.mjs';
import { createState,newConfig,PERSONAS,loadState,digest } from '../../scripts/argus2/state.mjs';
import { replay } from '../../scripts/argus2/cooperative.mjs';
import { FixtureProvider } from '../../scripts/argus2/providers.mjs';
import { manifestApproval,BEACON_SLOT } from '../../scripts/argus2/live-scope.mjs';
const {Interface,keccak256,id,defaultAbiCoder:abi}=ethers.utils;
const ZERO=ethers.constants.HashZero,ZA=ethers.constants.AddressZero;
const addr=n=>'0x'+n.toString(16).padStart(40,'0'), hash=n=>'0x'+n.toString(16).padStart(64,'0'), hex=n=>'0x'+BigInt(n).toString(16);
const proxyTemplate='0x60806040819052635c60da1b60e01b81526020906004817f00000000000000000000000000000000000000000000000000000000000000006001600160a01b03165afa801560a2575f901560d1575060203d602011609c575b601f19601f820116608001906080821067ffffffffffffffff83111760885760849160405260800160ad565b60d1565b634e487b7160e01b5f52604160045260245ffd5b503d6058565b6040513d5f823e3d90fd5b602090607f19011260cd576080516001600160a01b038116810360cd5790565b5f80fd5b5f8091368280378136915af43d5f803e1560e9573d5ff35b3d5ffdfea164736f6c6343000821000a';
// Exact reviewed runtime bytes from public Gnosis addresses, independently
// hash-checked before fixture use; the two local beacon runtimes were extracted
// from public factory creation data (new immutable root hash substituted).
// These bytes are not a simulated EVM or actual state proof.
const codes=JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('./local-gnosis-reviewed-code.json.gz',import.meta.url))));
const r=release.registry;
const root={proxy:r.proxy,proxyCodeHash:r.proxyCodeHash,beacon:r.root,beaconCodeHash:r.beaconCodeHash,implementation:ethers.utils.getAddress(r.implementation),implementationCodeHash:r.runtimeHash};
const I=new Interface([
 'function orgOf(bytes32) view returns(address,uint32,bool,bool)',
 'function getOrgContract(bytes32,bytes32) view returns(address)',
 'function getRoleHat(bytes32,uint256) view returns(uint256)',
 'function getTopHat(bytes32) view returns(uint256)',
 'function implementation() view returns(address)',
 'function staticImplementation() view returns(address)',
 'function owner() view returns(address)','function pendingOwner() view returns(address)','function mode() view returns(uint8)',
 'function orgId() view returns(bytes32)','function executor() view returns(address)','function allowedCaller() view returns(address)',
 'function membershipAuthority() view returns(address)','function taskManager() view returns(address)',
 'function hasPerm(address,bytes32,bytes32) view returns(uint256)','function isMember(uint256,address) view returns(bool)',
 'function getLensData(uint8,bytes) view returns(bytes)','function proposalsCount() view returns(uint256)',
 'function MIN_DURATION() view returns(uint32)','function bindingTiming() view returns(uint32,uint32,uint32)',
 'function createProject((bytes title,bytes32 metadataHash,uint256 cap,address[] managers,uint256[] createHats,uint256[] claimHats,uint256[] reviewHats,uint256[] assignHats,address[] bountyTokens,uint256[] bountyCaps) p) returns (bytes32 projectId)',
 'function createProposal(bytes title,bytes32 descriptionHash,uint32 minutesDuration,uint8 numOptions,(address target,uint256 value,bytes data)[][] batches,uint256[] hatIds)',
 'function claimTask(uint256 id)','function vote(uint256 id,uint8[] idxs,uint8[] weights)','function announceWinner(uint256 id) returns(uint256 winner,bool valid)',
 'function createTask(uint256 payout,bytes title,bytes32 metadataHash,bytes32 pid,address bountyToken,uint256 bountyPayout,bool requiresApplication,uint48 absoluteDeadline,uint32 completionWindow)',
 'function submitTask(uint256 id,bytes32 submissionHash)','function completeTask(uint256 id)','function rejectTask(uint256 id,bytes32 rejectionHash)',
 'function paused() view returns(bool)','function pendingCallerChange() view returns(address,uint256,uint256)','function bountyReserves(address) view returns(uint256,bool)',
 'function subjectCount() view returns(uint256)','function memberCount(uint256) view returns(uint256)','function getSubject(uint256) view returns((uint8 kind,string name,bytes32 metadataCID,string imageURI,uint32 maxMembers,bool exists))',
 'function vouchConfig(uint256) view returns(uint32,uint256,uint64)','function subjectDefaultAllow(uint256) view returns(bool)','function getManagerConfig(uint256) view returns((uint256 managerSubject,uint8 caps,uint32 delaySecs))','function subjectsWithKey(bytes32,bytes32) view returns(uint256[])',
 'function quorum() view returns(uint32)','function thresholdPct() view returns(uint8)','function getClasses() view returns((uint8 strategy,uint8 slicePct,bool quadratic,uint256 minBalance,address asset,uint256[] hatIds)[])','function proposalEndTimestamp(uint256) view returns(uint64)',
 'function educationHub() view returns(address)','function requestCounter() view returns(uint256)','function issuanceLimits() view returns(uint256,uint256,uint256)','function ISSUANCE_PERIOD() view returns(uint256)','function approverHatIds() view returns(uint256[])','function balanceOf(address) view returns(uint256)',
 'event Winner(uint256 indexed id,uint256 indexed winningIdx,bool valid,bool executed,uint64 timestamp)','event ProposalExecuted(uint256 indexed id,uint256 indexed winningIdx,uint256 numCalls)','event BatchExecuted(uint256 indexed proposalId,uint256 calls)','event IssuanceLimitsSet(uint256 epochCap,uint256 delegatedAwardCap)','event BindingTimingSet(uint32 minimumVoteMinutes,uint32 reviewDelaySeconds,uint32 executionWindowSeconds)',
 'event NewProposal(uint256 id,bytes title,bytes32 descriptionHash,uint8 numOptions,uint64 endTs,uint64 created)','event VoteCast(uint256 indexed id,address indexed voter,uint8[] idxs,uint8[] weights,uint256[] classRawPowers,uint64 timestamp)',
 'event ProjectCreated(bytes32 indexed id,bytes title,bytes32 metadataHash,uint256 cap)','event ProjectManagerUpdated(bytes32 indexed id,address indexed manager,bool isManager)',
 'event TaskCreated(uint256 indexed id,bytes32 indexed project,uint256 payout,address bountyToken,uint256 bountyPayout,bool requiresApplication,bytes title,bytes32 metadataHash)','event TaskClaimed(uint256 indexed id,address indexed claimer)','event TaskSubmitted(uint256 indexed id,bytes32 submissionHash)','event TaskCompleted(uint256 indexed id,address indexed completer)','event TaskRejected(uint256 indexed id,address indexed rejector,bytes32 rejectionHash)','event Transfer(address indexed from,address indexed to,uint256 value)',
]);
const localProxy=(beacon)=>proxyTemplate.replace('0'.repeat(64),'0'.repeat(24)+beacon.slice(2));
const TYPES={authority:'MembershipAuthority',taskManager:'TaskManager',voting:'HybridVoting',directVoting:'DirectDemocracyVoting',executor:'Executor',token:'ParticipationToken'};
function write(file,obj){fs.writeFileSync(file,JSON.stringify(obj),{mode:0o600});}
function command(args,env){
 return new Promise(resolve=>{
  const child=spawn(process.execPath,args,{env,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';
  const timer=setTimeout(()=>child.kill('SIGKILL'),120000);
  child.stdout.on('data',c=>stdout+=c);child.stderr.on('data',c=>stderr+=c);
  child.on('close',code=>{clearTimeout(timer);resolve({code,stdout,stderr});});
 });
}
const equiv=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
const eqQty=(a,b)=>BigInt(a)===BigInt(b);
const cap='3000000000000000000',award='1000000000000000000';
const permission=(tag,label)=>'0x'+tag.toString(16).padStart(2,'0')+id('poa.perm.'+label).slice(2,64);
const keyMap={tm:permission(1,'tm.perms'),hv:permission(0,'hv.create'),pt:permission(0,'pt.member')};
function txEnvelope(raw,n,blockHash){
 const p=ethers.utils.parseTransaction(raw);
 return {hash:keccak256(raw),from:p.from,to:p.to,input:p.data,value:hex(p.value.toString()),nonce:hex(p.nonce),type:hex(p.type),chainId:hex(p.chainId),gas:hex(p.gasLimit.toString()),maxFeePerGas:hex(p.maxFeePerGas.toString()),maxPriorityFeePerGas:hex(p.maxPriorityFeePerGas.toString()),accessList:[],v:hex(p.v),r:p.r,s:p.s,blockNumber:hex(n),blockHash,transactionIndex:'0x0'};
}
async function rig(t,{light=false}={}){
 const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'argus-local-live-fixture-')));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const wallets=PERSONAS.slice(0,3).map(()=>ethers.Wallet.createRandom()),identities=PERSONAS.slice(0,3).map(([id,persona],i)=>({id,persona,address:wallets[i].address}));
 const dir=path.join(base,'state'), config=newConfig({identities,researchLoop:{version:1,brainMemoryVersion:1,researchToolsVersion:1},limits:{maxProjects:1,maxActions:16,maxWallMs:180000}});
 const cp=createState(dir,config),orgId=id(config.org.toLowerCase().replace(/\s+/g,'-'));
 const modules=Object.fromEntries(Object.entries(release.modules).map(([k,v],i)=>{const proxy=ethers.utils.getAddress(addr(10+i*2)),beacon=ethers.utils.getAddress(addr(11+i*2));return [k,{proxy,proxyCodeHash:keccak256(localProxy(beacon)),beacon,beaconCodeHash:v.localBeaconRuntimeHash,implementation:ethers.utils.getAddress(v.implementation),implementationCodeHash:v.runtimeHash}]}));
 const actors=Object.fromEntries(identities.map((a,i)=>{const home=path.join(base,a.id);fs.mkdirSync(home,{mode:0o700});const profile=path.join(home,'.env');fs.writeFileSync(profile,`POP_PRIVATE_KEY=${wallets[i].privateKey}\nPOP_ADDRESS=${a.address}\nPOP_ORG_ID=${orgId}\nPOP_DEFAULT_CHAIN=100\n`,{mode:0o600});return [a.id,{address:a.address,profile,initialNonce:'0'}]}));
 const codeMap=new Map(),beacons=new Map(),proxies=new Map();
 for(const [k,v] of Object.entries({registry:root,...modules})){
  const bc=k==='registry'?codes.registryBeacon:codes[v.beaconCodeHash],ic=k==='registry'?codes.registryImpl:codes[k],pc=k==='registry'?codes.registry:localProxy(v.beacon);
  assert.equal(keccak256(bc),v.beaconCodeHash,k+' beacon');assert.equal(keccak256(ic),v.implementationCodeHash,k+' implementation');assert.equal(keccak256(pc),v.proxyCodeHash,k+' proxy');
  codeMap.set(v.proxy.toLowerCase(),pc);codeMap.set(v.beacon.toLowerCase(),bc);codeMap.set(v.implementation.toLowerCase(),ic);
  proxies.set(v.proxy.toLowerCase(),v);beacons.set(v.beacon.toLowerCase(),v);
 }
 const start=Date.now()-1000,end=Math.min(start+3600_000,(Math.floor(start/604800000)+1)*604800000-1), initialTime=Math.floor(Date.now()/1000);
 let height=4096,offset=0;const clockFile=path.join(base,'clock');fs.writeFileSync(clockFile,'0',{mode:0o600});
 const timeByHeight=new Map(),chainHash=n=>hash(100000+n),stateRoot=n=>hash(300000+n);
 const blocks=new Map(),store=new Map(),nonces=new Map(wallets.map(w=>[w.address.toLowerCase(),0n]));
 const state={proposals:new Map(),project:false,task:null,balances:new Map(wallets.map(w=>[w.address.toLowerCase(),0n])),used:0n};
 const controls={hashIndex:true,error:null},calls=[],sends=[],providerCalls=[];
 const v=modules.voting.proxy,tm=modules.taskManager.proxy,ex=modules.executor.proxy,token=modules.token.proxy,auth=modules.authority.proxy;
 const log=(address,name,args)=>({address,...I.encodeEventLog(I.getEvent(name),args)});
 const mkReceipt=(tx,logs,status=1)=>({transactionHash:tx.hash,blockNumber:tx.blockNumber,blockHash:tx.blockHash,transactionIndex:tx.transactionIndex,status:hex(status),gasUsed:'0x10000',cumulativeGasUsed:'0x10000',effectiveGasPrice:'0x77359400',logs});
 const place=(raw,n,makeLogs,status=1)=>{const tx=txEnvelope(raw,n,chainHash(n)),receipt=mkReceipt(tx,makeLogs(tx),status);blocks.set(n,{tx,receipt});store.set(tx.hash,{tx,receipt});return {tx,receipt}};
 const bootstrapWallet=ethers.Wallet.createRandom();
 const bootstrap=await bootstrapWallet.signTransaction({type:2,chainId:100,to:v,data:I.encodeFunctionData('announceWinner',[0]),nonce:0,value:0,gasLimit:1500000,maxFeePerGas:3000000000,maxPriorityFeePerGas:1000000000,accessList:[]});
 const setup=place(bootstrap,4070,()=>[log(v,'Winner',[0,0,true,true,initialTime-130]),log(v,'ProposalExecuted',[0,0,2]),log(ex,'BatchExecuted',[0,2]),log(token,'IssuanceLimitsSet',[cap,award]),log(v,'BindingTimingSet',[10,60,3600])]);
 const header=n=>{
  if(n===0)return {number:'0x0',hash:release.genesisHash,stateRoot:stateRoot(0),timestamp:'0x1',gasUsed:'0x0',transactions:[]};
  if(!timeByHeight.has(n))timeByHeight.set(n,Math.max(initialTime-700,(Math.floor(Date.now()/1000)+offset)-(height-n)));
  const at=blocks.get(n),reorg=controls.reorgBlock===n;
  return {number:hex(n),hash:reorg?hash(799999):chainHash(n),parentHash:chainHash(n-1),stateRoot:stateRoot(n),timestamp:hex(timeByHeight.get(n)),baseFeePerGas:'0x3b9aca00',gasUsed:at?'0x10000':'0x0',transactions:at?[at.tx.hash]:[]};
 };
 const blockNumber=tag=>tag==='latest'?height:tag==='finalized'?height-1:tag==='earliest'?0:Number(BigInt(tag));
 const currentBlock=(tag,full=false)=>{const n=blockNumber(tag);if(n>height)return null;const h=header(n);return full?{...h,transactions:blocks.has(n)?[blocks.get(n).tx]:[]}:h};
 const anchor=n=>{const b=header(n);return {number:String(n),hash:b.hash,stateRoot:b.stateRoot,timestamp:BigInt(b.timestamp).toString(),provenance:'operator-independent:isolated-fixture'}};
 header(height);header(height-1);
 let m;
 let fullServer;
 const killFixtureSigner=actor=>{
  const journalFile=path.join(path.dirname(actor.profile),'submissions','100-'+actor.address.toLowerCase()+'.json');
  const lock=journalFile+'.lock',owners=fs.readdirSync(lock);assert.equal(owners.length,1);
  const owner=JSON.parse(fs.readFileSync(path.join(lock,owners[0]))),last=fs.readFileSync(guardLog,'utf8').split('\n').filter(x=>x.startsWith('signer pid=')).at(-1);
  assert.equal(last,'signer pid='+owner.pid,'Only kill the isolated fixture worker which owns this actor lock');
  process.kill(owner.pid,'SIGKILL');
 };
 const handler=async(req,res)=>{
  try{
   const full=!!fullServer&&req.socket.localPort===fullServer.address().port;
   const json=x=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x))};
   if(req.url==='/status'&&req.method==='GET'){
    const h=header(height),f=header(height-1);
    return json({startupStage:controls.noPeers?'bootstrap':'running',rpcInitialized:!controls.noPeers,latest:{blockNumber:height,blockHash:h.hash,fresh:!controls.stale},finalized:{blockNumber:height-1,blockHash:f.hash,fresh:true}});
   }
   const chunks=[];for await(const part of req)chunks.push(part);
   const q=JSON.parse(Buffer.concat(chunks));
   if(req.url==='/v1/chat/completions'){
    const snapshot=replay(loadState(dir)),pending=snapshot.pending;assert(pending);
    providerCalls.push(pending.action.kind);
    const decision=await new FixtureProvider().generate({action:pending.action,input:q.messages[1].content,loopEvidence:pending.loopEvidence,researchToolsVersion:1});
    return json({choices:[{message:{content:JSON.stringify(decision.result)},finish_reason:'stop'}]});
   }
   assert.equal(req.url,'/');assert.equal(req.method,'POST');assert(!/unlock|personal_|evm_|anvil_|eth_sendTransaction|eth_sign/.test(q.method));
   const p=q.params;calls.push({source:full?'owned-full-fixture':'selected-fixture',method:q.method,...(q.method==='eth_sendRawTransaction'?{}:{params:p})});
   const result=x=>json({jsonrpc:'2.0',id:q.id,result:x}),error=(code,message,data)=>json({jsonrpc:'2.0',id:q.id,error:{code,message,data}});
   if(controls.killBeforeRelay||controls.advanceBeforeRelay){
    const ep=path.join(dir,'live-chain-evidence.json');
    if(fs.existsSync(ep)){
     const pending=JSON.parse(fs.readFileSync(ep)).pending;
     if(pending?.computedHash){
      const actor=actors[pending.actor],journal=JSON.parse(fs.readFileSync(path.join(path.dirname(actor.profile),'submissions','100-'+actor.address.toLowerCase()+'.json')));
      if(journal.phase==='prepared'){
       if(controls.killBeforeRelay){controls.killBeforeRelay=false;killFixtureSigner(actor);res.destroy();return;}
       if(controls.advanceBeforeRelay){controls.advanceBeforeRelay=false;height++;header(height);header(height-1);}
      }
     }
    }
   }
   if(q.method==='eth_chainId')return result(controls.wrongChain?'0x1':'0x64');
   if(q.method==='web3_clientVersion')return result('Nethermind/v2.4.0-preview+c753f37f/isolated-fixture');
   if(q.method==='net_peerCount')return result(controls.noPeers?'0x0':'0x3');
   if(q.method==='net_listening')return result(true);
   if(q.method==='eth_syncing')return result(controls.stale?{}:false);
   if(q.method==='eth_blockNumber')return result(hex(height));
   if(q.method==='eth_getBlockByNumber'||q.method==='eth_getHeaderByNumber'){
    if(light&&!full&&['0x0','earliest'].includes(p[0]))return error(-32001,'Fixture pruned genesis');
    const n=blockNumber(p[0]);if(!full&&controls.hideInclusion&&blocks.get(n)?.tx.hash===controls.hideInclusion)return error(-32001,'Fixture body unavailable');
    return result(currentBlock(p[0],q.method==='eth_getBlockByNumber'&&p[1]===true));
   }
   if(q.method==='eth_getBlockReceipts')return result(blocks.has(blockNumber(p[0]))?[blocks.get(blockNumber(p[0])).receipt]:[]);
   if(q.method==='eth_getTransactionByHash')return result((full||controls.hashIndex)&&(!controls.hideInclusion||full||p[0]!==controls.hideInclusion)?store.get(p[0])?.tx??null:null);
   if(q.method==='eth_getTransactionReceipt')return result((full||controls.hashIndex)&&(!controls.hideInclusion||full||p[0]!==controls.hideInclusion)?store.get(p[0])?.receipt??null:null);
   if(q.method==='eth_sendRawTransaction'){
    assert.equal(p.length,1);const raw=p[0],signed=ethers.utils.parseTransaction(raw);
    // Exactly one private worker, independently derived typed action; inspect
    // the two already-durable records BEFORE allowing local relay.
    const e=JSON.parse(fs.readFileSync(path.join(dir,'live-chain-evidence.json'))),pending=e.pending;
    const actor=actors[pending.actor],journal=JSON.parse(fs.readFileSync(path.join(path.dirname(actor.profile),'submissions','100-'+actor.address.toLowerCase()+'.json')));
    assert.equal(pending.computedHash,keccak256(raw));assert.equal(journal.computedHash,pending.computedHash);
    assert.equal(journal.phase,'submitting');assert.equal(pending.fromBlock,journal.fromBlock);assert.equal(pending.fromBlockHash,chainHash(Number(pending.fromBlock)));
    assert(equiv(signed.from,actor.address));assert.equal(signed.chainId,100);assert.equal(signed.type,2);assert(signed.value.isZero());
    assert.equal(signed.data,pending.built.tx.data);assert(equiv(signed.to,pending.built.tx.to));assert(eqQty(signed.nonce,pending.nonce));
    assert(eqQty(signed.gasLimit.toString(),pending.gasLimit));assert(eqQty(signed.maxFeePerGas.toString(),pending.maxFeePerGasWei));
    assert.equal(BigInt(signed.nonce),nonces.get(actor.address.toLowerCase()));sends.push({hash:pending.computedHash,actor:pending.actor,kind:pending.kind});
    if(controls.rejectRelay)return error(-32000,'Fixture interrupted before relay');
    nonces.set(actor.address.toLowerCase(),BigInt(signed.nonce)+1n);
    const n=height+1,parsed=I.parseTransaction({data:signed.data}),a=parsed.args;
    const receiptStatus=controls.minedRevert?0:1;
    const found=place(raw,n,tx=>{
     if(!receiptStatus)return [];
     const ts=Math.floor(Date.now()/1000)+offset;
     if(parsed.name==='createProposal'){
      const pid=state.proposals.size+1,created=ts,endTs=ts+Number(a[2])*60;
      state.proposals.set(pid,{id:pid,created,endTs,choices:new Map(),title:a[0],descriptionHash:a[1]});
      return [log(v,'NewProposal',[pid,a[0],a[1],2,endTs,created])];
     }
     if(parsed.name==='vote'){
      const proposal=state.proposals.get(Number(a[0]));assert(proposal);proposal.choices.set(tx.from,a[1][0]);
      return [log(v,'VoteCast',[a[0],tx.from,a[1],a[2],[1],ts])];
     }
     if(parsed.name==='announceWinner'){
      const proposal=state.proposals.get(Number(a[0]));assert(proposal&&proposal.endTs+60<ts);
      assert([...proposal.choices.values()].filter(x=>x===0).length>=2);state.project=true;
      return [log(v,'Winner',[a[0],0,true,true,ts]),log(v,'ProposalExecuted',[a[0],0,1]),log(tm,'ProjectCreated',[ZERO,'0x',ZERO,award]),log(tm,'ProjectManagerUpdated',[ZERO,ex,true])];
     }
     if(parsed.name==='createTask'){
      assert(state.project);state.task={status:0,claimer:ZA,metadata:a[2]};
      return [log(tm,'TaskCreated',[0,a[3],a[0],a[4],a[5],a[6],a[1],a[2]])];
     }
     assert(state.task);
     if(parsed.name==='claimTask'){state.task.status=1;state.task.claimer=tx.from;return [log(tm,'TaskClaimed',[0,tx.from])];}
     if(parsed.name==='submitTask'){state.task.status=2;return [log(tm,'TaskSubmitted',[0,a[1]])];}
     if(parsed.name==='rejectTask'){state.task.status=1;return [log(tm,'TaskRejected',[0,tx.from,a[1]])];}
     if(parsed.name==='completeTask'){
      state.task.status=3;state.used+=BigInt(award);const who=state.task.claimer;state.balances.set(who.toLowerCase(),BigInt(award));
      return [log(tm,'TaskCompleted',[0,tx.from]),log(token,'Transfer',[ZA,who,award])];
     }
     throw Error('Unexpected signed action '+parsed.name);
    },receiptStatus);
    timeByHeight.set(n,Math.floor(Date.now()/1000)+offset);height=n+12;header(height);header(height-1);
    if(controls.killAfterRelay){controls.killAfterRelay=false;controls.hideInclusion=found.tx.hash;killFixtureSigner(actor);res.destroy();return;}
    if(controls.loseAck){res.destroy();return;}
    if(controls.mismatchAck)return result(hash(98765));
    return result(found.tx.hash);
   }
   if(q.method==='eth_getStorageAt')return result('0x'+'0'.repeat(24)+proxies.get(p[0].toLowerCase()).beacon.slice(2));
   if(q.method==='eth_getCode')return result(codeMap.get(p[0].toLowerCase())??'0x');
   if(q.method==='eth_getBalance')return result('0xde0b6b3a7640000');
   if(q.method==='eth_getTransactionCount'){
    const n=nonces.get(p[0].toLowerCase())??0n;
    return result(hex(n+(controls.nonceDivergence&&p[1]==='pending'?1n:0n)));
   }
   if(q.method==='eth_estimateGas'){
    if(controls.noEstimate)return error(-32602,'Pinned selector unavailable');
    return result('0x186a0');
   }
   assert.equal(q.method,'eth_call');
   const tx=p[0],to=tx.to.toLowerCase(),d=I.parseTransaction({data:tx.data}),name=d.name,a=d.args, enc=x=>result(I.encodeFunctionResult(name,x));
   if(name==='implementation'||name==='staticImplementation')return enc([beacons.get(to).implementation]);
   if(name==='mode')return enc([1]);
   if(name==='pendingOwner')return enc([ZA]);
   if(name==='owner')return enc([beacons.has(to)?ex:ZA]);
   if(name==='orgOf')return enc([ex,6,false,true]);
   if(name==='getOrgContract'){const k=Object.keys(TYPES).find(k=>id(TYPES[k])===a[1]);return enc([modules[k].proxy]);}
   if(name==='getRoleHat')return enc([2]);
   if(name==='getTopHat')return enc([1]);
   if(name==='orgId')return enc([orgId]);
   if(name==='executor')return enc([ex]);
   if(name==='membershipAuthority')return enc([auth]);
   if(name==='taskManager')return enc([tm]);
   if(name==='allowedCaller')return enc([v]);
   if(name==='getLensData'){
    const type=Number(a[0]);let data;
    if(type===4||type===12)data=abi.encode(['address'],[type===4?ex:auth]);
    else if(type===11||type===5)data=abi.encode(['uint256[]'],[[]]);
    else if(type===2)data=abi.encode(['uint128','uint128','bool'],[award,state.used,state.project]);
    else if(type===1){const task=state.task;assert(task);data=abi.encode(['bytes32','uint96','address','uint96','bool','uint8','address','uint48','uint32','uint48'],[ZERO,award,task.claimer,0,false,task.status,ZA,0,0,0]);}
    else throw Error('Unexpected lens');
    return enc([data]);
   }
   if(name==='isMember')return enc([!controls.denied]);
   if(name==='hasPerm')return enc([a[1]===keyMap.tm?7:[keyMap.hv,keyMap.pt].includes(a[1])?1:0]);
   if(name==='subjectsWithKey')return enc([[keyMap.tm,keyMap.hv,keyMap.pt].includes(a[0])?[2]:[]]);
   if(name==='proposalsCount')return enc([equiv(tx.to,modules.directVoting.proxy)?0:state.proposals.size+1]);
   if(name==='MIN_DURATION')return enc([10]);if(name==='bindingTiming')return enc([10,60,3600]);
   if(name==='paused'||name==='subjectDefaultAllow')return enc([false]);
   if(name==='pendingCallerChange')return enc([ZA,0,0]);
   if(name==='bountyReserves')return enc([0,true]);
   if(name==='subjectCount')return enc([2]);
   if(name==='memberCount')return enc([eqQty(a[0].toString(),1)?1:3]);
   if(name==='getSubject')return enc([[0,'Fixture',ZERO,'',5,true]]);
   if(name==='vouchConfig')return enc(eqQty(a[0].toString(),1)?[0,0,0]:[2,2,0]);
   if(name==='getManagerConfig')return enc([[0,0,0]]);
   if(name==='quorum')return enc([2]);if(name==='thresholdPct')return enc([51]);
   if(name==='getClasses')return enc([[[0,100,false,0,ZA,[2]]]]);
   if(name==='educationHub')return enc([ZA]);if(name==='requestCounter')return enc([0]);
   if(name==='approverHatIds')return enc([[]]);
   if(name==='issuanceLimits')return enc([cap,award,state.used]);if(name==='ISSUANCE_PERIOD')return enc([604800]);
   if(name==='balanceOf')return enc([state.balances.get(a[0].toLowerCase())??0n]);
   if(name==='proposalEndTimestamp')return enc([state.proposals.get(Number(a[0])).endTs]);
   if(name==='createProject'){assert(equiv(tx.from,ex));return enc([ZERO]);}
   if(['createProposal','vote','announceWinner','createTask','claimTask','submitTask','completeTask','rejectTask'].includes(name)){
    if(controls.simRevert)return error(3,'execution reverted',id('Unauthorized()').slice(0,10));
    if(name==='announceWinner')return enc([0,true]);return enc([]);
   }
   throw Error('Unexpected method '+name);
  }catch(e){controls.error=e.message;res.statusCode=500;res.end('fixture error');}
 };
 const server=http.createServer(handler);
 await new Promise((resolve,reject)=>{server.on('error',reject);server.listen(0,'127.0.0.1',resolve)});t.after(()=>{server.closeAllConnections();server.close()});
 if(light){fullServer=http.createServer(handler);await new Promise((resolve,reject)=>{fullServer.on('error',reject);fullServer.listen(0,'127.0.0.1',resolve)});t.after(()=>{fullServer.closeAllConnections();fullServer.close()});}
 const fullUrl=fullServer?'http://127.0.0.1:'+fullServer.address().port+'/':null;
 const url='http://127.0.0.1:'+server.address().port+'/';
 const transport=light?{mode:'local-light',clientRevision:'c753f37f95c889beeb88b770d5cc2b0a714bda1f',checkpointRoot:hash(990000),anchor:anchor(height-2)}:{mode:'local-full',provenance:'operator-owned:isolated-fixture'};
 const limits={notBeforeMs:start,expiresAtMs:end,maxActions:16,maxProjects:1,taskPayoutRaw:award,maxTxGas:2000000,voteExecuteGas:1500000,maxFeePerGasWei:'3000000000',maxPriorityFeePerGasWei:'1000000000',maxTotalGasWei:'100000000000000000',maxActorGasWei:'20000000000000000',confirmations:12};
 const seed={chainId:100,rpc:url,orgId,registry:root.proxy,actors:Object.fromEntries(Object.entries(actors).map(([k,a])=>[k,{address:a.address,profile:a.profile}])),limits,transport,bootstrapFinalizations:[{txHash:setup.tx.hash,blockNumber:'4070',transactionIndex:'0',blockHash:setup.tx.blockHash}]};
 m={...seed,version:2,purpose:'argus2-bounded-research',releaseSource:release.source,configHash:cp.configHash,runId:config.runId,genesisHash:release.genesisHash,registry:root,modules,actors,metadataPolicy:'fixed-labels-and-digest-only-no-publication',bootstrapFinalizations:[{proposalId:'0',...seed.bootstrapFinalizations[0]}],issuance:{epoch:String(Math.floor(start/604800000)),epochCapRaw:cap,delegatedCapRaw:award,initialUsedRaw:'0'}};
 // Test-only instrumentation follows actual isolated worker subprocesses
 // without altering production worker env or introducing a runtime bypass.
 // Both coordinator and signer can reach ONLY our loopback fixture socket.
 const guard=path.join(base,'guard.cjs'),guardLog=path.join(base,'guard.log');
 fs.writeFileSync(guard,`const net=require('node:net'),cp=require('node:child_process'),fs=require('node:fs'),mod=require('node:module');const connect=net.Socket.prototype.connect;
 const signer=process.argv.some(x=>x.endsWith('/live-signer.mjs'));const emit=s=>fs.appendFileSync(${JSON.stringify(guardLog)},s+'\\n');emit((signer?'signer':'coordinator')+' pid='+process.pid);
 net.Socket.prototype.connect=function(...args){let o=args[0];if(Array.isArray(o))o=o[0];if(!o||o.host!=='127.0.0.1'||![${server.address().port},${fullServer?.address().port??-1}].includes(Number(o.port))){emit('EGRESS-BLOCKED');throw Error('Unexpected fixture egress')}emit(signer?'signer-connect':'coordinator-connect');return connect.apply(this,args)};
 global.fetch=()=>{emit('FETCH-BLOCKED');throw Error('Unexpected fetch')};
 for(const k of ['openSync','readFileSync']){const old=fs[k];fs[k]=function(p,...a){if(typeof p==='string'&&p.endsWith('/.env')){if(!signer){emit('PROFILE-BLOCKED');throw Error('coordinator opened profile');}emit('signer-profile');}return old.call(this,p,...a)}}
 const oldSpawn=cp.spawn;cp.spawn=function(bin,args,...rest){if(bin===process.execPath&&args[0]?.endsWith('/live-signer.mjs'))args=['--require',__filename,...args];return oldSpawn.call(this,bin,args,...rest)};
 const oldNow=Date.now;Date.now=()=>oldNow()+Number(fs.readFileSync(${JSON.stringify(clockFile)},'utf8'))*1000;
 mod.syncBuiltinESMExports();`,{mode:0o600});
 const manifestFile=path.join(base,'manifest.json'),seedFile=path.join(base,'seed.json');write(manifestFile,m);write(seedFile,seed);
 const cli=fileURLToPath(new URL('../../scripts/argus2/live-cli.mjs',import.meta.url));
 const env={PATH:'/usr/bin:/bin',HOME:base,LANG:'C.UTF-8',POP_GNOSIS_RPC:url,HTTP_PROXY:'http://must-never-contact.invalid:99'};
 const invoke=(kind,args=[],extra={})=>command(['--require',guard,cli,kind,'--state',dir,...args],{...env,...extra});
 const run=(steps=1,extra=[])=>invoke('run',['--manifest',manifestFile,'--execute-reviewed',manifestApproval(m),'--provider','local-http','--endpoint',url+'v1/chat/completions','--model','fixture-not-a-real-model','--steps',String(steps),...extra]);
 const evidence=()=>JSON.parse(fs.readFileSync(path.join(dir,'live-chain-evidence.json')));
 const health=()=>{assert.equal(controls.error,null);const log=fs.readFileSync(guardLog,'utf8');assert(!/BLOCKED/.test(log),log);return log;};
 const advance=secs=>{offset+=secs;fs.writeFileSync(clockFile,String(offset));height++;header(height);header(height-1);};
 return {base,dir,m,seedFile,manifestFile,url,fullUrl,invoke,run,evidence,calls,sends,controls,state,providerCalls,nonces,health,advance,anchor,head:()=>height,refreshManifest:()=>write(manifestFile,m),stopDaemon:async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));}};
}

function output(r){try{return JSON.parse(r.stdout);}catch{return {stdout:r.stdout,stderr:r.stderr,code:r.code}}}
function passed(r){assert.equal(r.code,0,JSON.stringify(output(r)));return output(r);}
test('actual v2 CLI prepares keylessly and completes local signed cooperative lifecycle on isolated fixture, all three actors and restart',async t=>{
 const f=await rig(t,{light:false});
 const out=path.join(f.base,'prepared.json'),candidate=passed(await f.invoke('prepare',['--seed',f.seedFile,'--out',out]));
 assert.equal(candidate.status,'candidate-not-authorized');assert.equal(candidate.check.source,'local-full');
 assert.deepEqual(JSON.parse(fs.readFileSync(out)),f.m);
 assert.equal(f.health().includes('signer-profile'),false,'prepare opened a key');
 const check=passed(await f.invoke('check',['--manifest',f.manifestFile]));
 assert.equal(check.status,'read-only-verified');assert.equal(f.sends.length,0);
 assert.equal(f.health().includes('signer-profile'),false,'check opened a key');
 const first=passed(await f.run(4));
 assert.equal(first.reason,'step-limit');
 assert.equal(f.sends.length,4);assert.equal(new Set(f.sends.map(x=>x.actor)).size,3);
 const e=f.evidence();assert.equal(e.records.length,4);assert.equal(e.pending,null);
 for(const r of e.records){assert(r.fromBlock&&r.fromBlockHash&&r.blockNumber&&r.blockHash&&r.transactionIndex==='0');}
 // Restart the *CLI process* with evicted hash-index hints, not an in-memory
 // replay cache. The authenticated block body/receipt lookup is required.
 f.controls.hashIndex=false;
 const blocked=await f.run(1);assert.equal(output(blocked).reason,'awaiting-real-vote-close',JSON.stringify(output(blocked)));assert.equal(f.sends.length,4);
 f.advance(700);
 const resumed=passed(await f.run(12));assert.match(resumed.reason,/quiescent-bounded-live-receipts-verified/);
 assert.equal(f.state.task.status,3);assert.equal(f.state.used,BigInt(award));
 const end=f.evidence();assert.equal(end.pending,null);assert.equal(end.records.length,f.sends.length);assert(f.calls.some(x=>x.method==='eth_getBlockReceipts'));
 assert.equal(new Set(f.sends.map(x=>x.hash)).size,f.sends.length);
 assert.equal(f.health().includes('signer-connect'),true);
 for(const actor of Object.values(f.m.actors)){
  const j=JSON.parse(fs.readFileSync(path.join(path.dirname(actor.profile),'submissions','100-'+actor.address.toLowerCase()+'.json')));
  assert.equal(j.phase,'succeeded');assert.equal(BigInt(j.nonce)+1n,f.nonces.get(actor.address.toLowerCase()));
 }
});
test('production local-light manifest binds an independently reviewed anchor, no genesis fabrication; lost acknowledgement and lost hash index recover without resend',async t=>{
 const f=await rig(t,{light:true});
 const check=passed(await f.invoke('check',['--manifest',f.manifestFile]));
 assert.equal(check.genesisStatus,'unavailable-anchor-verified');
 // A socket loss after the fixture relays a valid signed hash leaves durable
 // evidence; with the index evicted, a bounded scan proves the exact receipt.
 f.controls.loseAck=true;f.controls.hashIndex=false;
 const r=passed(await f.run(4));assert.equal(r.reason,'step-limit');
 assert.equal(f.sends.length,4);assert.equal(new Set(f.sends.map(x=>x.actor)).size,3);assert.equal(f.evidence().pending,null);assert.equal(f.evidence().records[0].txHash,f.sends[0].hash);
 assert(f.calls.some(x=>x.method==='eth_getBlockByNumber'&&x.params?.[1]===false));
 const restart=passed(await f.invoke('check',['--manifest',f.manifestFile]));
 assert.equal(restart.status,'read-only-verified');
 assert.equal(f.sends.length,4);
 f.health();
});
test('before-relay failure remains uncertain, restart never signs/sends twice; local-light anchor drift, STOP, wrong mode, disconnected daemon block',async t=>{
 const f=await rig(t,{light:true});
 f.controls.rejectRelay=true;f.controls.hashIndex=false;
 const original=await f.run(1);assert.equal(output(original).reason,'uncertain-live-submission-no-retry',JSON.stringify(output(original)));
 const e=f.evidence();assert(e.pending.computedHash);assert.equal(e.records.length,0);assert.equal(f.sends.length,1);
 f.controls.rejectRelay=false;
 const restart=await f.run(1);assert.equal(output(restart).reason,'uncertain-live-submission-no-retry',JSON.stringify(output(restart)));assert.equal(f.sends.length,1);assert.equal(f.evidence().pending.computedHash,e.pending.computedHash);
 const replacement={...f.m,transport:{...f.m.transport,anchor:f.anchor(f.head()-1)}};const newFile=path.join(f.base,'replacement.json');write(newFile,replacement);
 const renewal=await f.invoke('renew-anchor',['--manifest',f.manifestFile,'--replacement',newFile,'--previous-reviewed',manifestApproval(f.m),'--execute-reviewed',manifestApproval(replacement)]);
 assert.equal(renewal.code,1);assert.equal(f.evidence().binding,manifestApproval(f.m));assert.deepEqual(f.evidence().pending,e.pending);
 fs.writeFileSync(path.join(f.dir,'STOP'),'test stop',{mode:0o600});
 await f.run(1);assert.equal(f.sends.length,1);f.health();
});
test('local v2 mined revert consumes actor nonce, records authenticated failure, settles private journal, and does not promote failed action',async t=>{
 const f=await rig(t,{light:false});
 f.controls.minedRevert=true;
 const r=await f.run(1);assert.equal(output(r).reason,'live-reverted-consumed-nonce',JSON.stringify(output(r)));
 const e=f.evidence();assert.equal(e.records.length,0);assert.equal(e.pending.reverted.txHash,f.sends[0].hash);assert.equal(f.sends.length,1);
 const actor=f.m.actors[e.pending.actor],privateJournal=JSON.parse(fs.readFileSync(path.join(path.dirname(actor.profile),'submissions','100-'+actor.address.toLowerCase()+'.json')));
 assert.equal(privateJournal.phase,'failed');assert.equal(f.nonces.get(actor.address.toLowerCase()),1n);
 const restarted=await f.run(1);assert.equal(output(restarted).reason,'live-reverted-consumed-nonce');assert.equal(f.sends.length,1);assert.deepEqual(f.evidence().pending.reverted,e.pending.reverted);f.health();
});
test('local signed mode refuses wrong chain, missing peers, stale anchor, permissions, divergent nonce, malicious observer flags and no daemon',async t=>{
 const f=await rig(t,{light:true});
 for(const field of ['wrongChain','noPeers','stale','denied','nonceDivergence']){
  f.controls[field]=true;const blocked=await f.run(1);assert.notEqual(blocked.code,0,field);f.controls[field]=false;assert.equal(f.sends.length,0,field);
 }
 const readOnly=await f.invoke('run',['--manifest',f.manifestFile,'--execute-reviewed',manifestApproval(f.m),'--endpoint',f.url+'v1/chat/completions','--model','fixture-not-a-real-model'],{POP_LOCAL_ONLY:'1'});
 assert.equal(readOnly.code,1);
 f.advance(1300);assert.notEqual((await f.run(1)).code,0);assert.equal(f.sends.length,0);
 f.health();
 await f.stopDaemon();assert.notEqual((await f.run(1)).code,0);assert.equal(f.sends.length,0);
});
test('owner-approved anchor renewal rebinds exact verified receipt prefix only, no new transaction, old approval blocked',async t=>{
 const f=await rig(t,{light:true});passed(await f.run(1));const old=f.evidence();
 const replacement={...f.m,transport:{...f.m.transport,anchor:f.anchor(f.head()-1)}};
 const newFile=path.join(f.base,'replacement.json');write(newFile,replacement);
 const args=['--manifest',f.manifestFile,'--replacement',newFile,'--previous-reviewed',manifestApproval(f.m),'--execute-reviewed',manifestApproval(replacement)];
 const changed=passed(await f.invoke('renew-anchor',args));assert.equal(changed.status,'anchor-renewed');
 const next=f.evidence();assert.equal(next.binding,manifestApproval(replacement));assert.deepEqual(next.records,old.records);assert.equal(next.anchorRenewals.length,1);assert.equal(next.pending,null);
 assert.notEqual((await f.invoke('check',['--manifest',f.manifestFile])).code,0);
 passed(await f.invoke('check',['--manifest',newFile]));
 assert.equal(f.sends.length,1);f.health();
});

test('actual isolated worker crash before relay preserves signed hash without network write and never automatically retries',async t=>{
 const f=await rig(t,{light:true});f.controls.killBeforeRelay=true;
 const outcome=await f.run(1);assert.notEqual(outcome.code,0,JSON.stringify(output(outcome)));
 const e=f.evidence();assert(e.pending.computedHash);assert.equal(f.sends.length,0);assert.equal(e.records.length,0);
 const actor=f.m.actors[e.pending.actor],j=JSON.parse(fs.readFileSync(path.join(path.dirname(actor.profile),'submissions','100-'+actor.address.toLowerCase()+'.json')));
 assert.equal(j.phase,'prepared');assert.equal(j.computedHash,e.pending.computedHash);
 const restarted=await f.run(1);assert.notEqual(restarted.code,0);assert.equal(f.sends.length,0);assert.equal(f.evidence().pending.computedHash,e.pending.computedHash);f.health();
});
test('actual isolated worker crash after relay: exact pending migration to owned full fixture then explicit recovery, no new action or replay',async t=>{
 const f=await rig(t,{light:true});f.controls.killAfterRelay=true;f.controls.hashIndex=false;
 const failed=await f.run(1);assert.notEqual(failed.code,0,JSON.stringify(output(failed)));assert.equal(f.sends.length,1);
 const old=f.evidence();assert(old.pending.computedHash);assert.equal(old.records.length,0);assert.equal(old.pending.computedHash,f.sends[0].hash);
 const replacement={...f.m,rpc:f.fullUrl,transport:{mode:'local-full',provenance:'operator-owned:separate-fixture-listener'}},file=path.join(f.base,'full-manifest.json');write(file,replacement);
 const before=f.calls.length,modelCalls=f.providerCalls.length;
 const migrated=passed(await f.invoke('migrate-to-full',['--manifest',f.manifestFile,'--replacement',file,'--previous-reviewed',manifestApproval(f.m),'--execute-reviewed',manifestApproval(replacement)],{POP_GNOSIS_RPC:undefined}));
 assert.equal(migrated.status,'transport-migrated');assert(migrated.pending);assert.equal(f.evidence().pending.computedHash,old.pending.computedHash);
 assert(f.evidence().pending.blockNumber);assert.equal(f.evidence().binding,manifestApproval(replacement));
 assert(f.calls.slice(before).every(x=>x.source==='owned-full-fixture'),'migration accessed old light endpoint');
 assert.equal(f.sends.length,1);assert.equal(f.providerCalls.length,modelCalls);
 // After migration the old exact digest cannot execute or clear evidence.
 assert.notEqual((await f.invoke('check',['--manifest',f.manifestFile])).code,0);
 const completed=passed(await f.invoke('recover-local',['--manifest',file,'--execute-reviewed',manifestApproval(replacement)],{POP_GNOSIS_RPC:f.fullUrl}));
 assert.equal(completed.status,'recovered');assert.equal(completed.txHash,old.pending.computedHash);assert.equal(f.evidence().pending,null);assert.equal(f.evidence().records.length,1);
 assert.equal(f.sends.length,1);assert.equal(f.providerCalls.length,modelCalls);f.health();
});
test('one read-only refresh of already-signed action on a new canonical head permits only one relay',async t=>{
 const f=await rig(t,{light:true});f.controls.advanceBeforeRelay=true;
 const r=passed(await f.run(1));assert.equal(r.reason,'step-limit');assert.equal(f.sends.length,1);assert.equal(f.evidence().records.length,1);
 assert.equal(f.evidence().pending,null);f.health();
});

test('explicit full migration with no authenticated pending inclusion refuses rebind, preserves exact uncertainty and never resends',async t=>{
 const f=await rig(t,{light:true});f.controls.rejectRelay=true;f.controls.hashIndex=false;
 const failed=await f.run(1);assert.equal(output(failed).reason,'uncertain-live-submission-no-retry');
 const old=f.evidence(),modelCalls=f.providerCalls.length;assert.equal(f.sends.length,1);assert(old.pending.computedHash);
 const replacement={...f.m,rpc:f.fullUrl,transport:{mode:'local-full',provenance:'operator-owned:separate-fixture-listener'}},file=path.join(f.base,'full-manifest.json');write(file,replacement);
 const before=f.calls.length;
 const migrated=await f.invoke('migrate-to-full',['--manifest',f.manifestFile,'--replacement',file,'--previous-reviewed',manifestApproval(f.m),'--execute-reviewed',manifestApproval(replacement)],{POP_GNOSIS_RPC:undefined});
 assert.notEqual(migrated.code,0);assert.deepEqual(f.evidence(),old);
 assert(f.calls.slice(before).every(x=>x.source==='owned-full-fixture'));
 assert.equal(f.sends.length,1);assert.equal(f.providerCalls.length,modelCalls);
 assert.notEqual((await f.invoke('recover-local',['--manifest',file,'--execute-reviewed',manifestApproval(replacement)],{POP_GNOSIS_RPC:f.fullUrl})).code,0);
 assert.deepEqual(f.evidence(),old);assert.equal(f.sends.length,1);f.health();
});

test('authenticated mined revert migration preserves failure marker and consumed nonce through explicit full recovery',async t=>{
 const f=await rig(t,{light:true});f.controls.minedRevert=true;
 const failed=await f.run(1);assert.equal(output(failed).reason,'live-reverted-consumed-nonce',JSON.stringify(output(failed)));
 const old=f.evidence(),modelCalls=f.providerCalls.length;assert.equal(f.sends.length,1);assert(old.pending.reverted);
 const replacement={...f.m,rpc:f.fullUrl,transport:{mode:'local-full',provenance:'operator-owned:separate-fixture-listener'}},file=path.join(f.base,'full-manifest.json');write(file,replacement);
 const migrated=passed(await f.invoke('migrate-to-full',['--manifest',f.manifestFile,'--replacement',file,'--previous-reviewed',manifestApproval(f.m),'--execute-reviewed',manifestApproval(replacement)],{POP_GNOSIS_RPC:undefined}));
 assert.equal(migrated.status,'transport-migrated');assert(migrated.pending);assert.deepEqual(f.evidence().pending,old.pending);assert.deepEqual(f.evidence().records,old.records);
 const completed=passed(await f.invoke('recover-local',['--manifest',file,'--execute-reviewed',manifestApproval(replacement)],{POP_GNOSIS_RPC:f.fullUrl}));
 assert.equal(completed.status,'recovered-revert');assert.equal(completed.txHash,old.pending.computedHash);
 assert.deepEqual(f.evidence().pending,old.pending);assert.equal(f.evidence().records.length,0);
 assert.equal(f.sends.length,1);assert.equal(f.providerCalls.length,modelCalls);
 assert.equal(f.nonces.get(f.m.actors[old.pending.actor].address.toLowerCase()),1n);f.health();
});
