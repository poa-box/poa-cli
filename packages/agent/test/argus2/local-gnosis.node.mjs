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
import { LocalGnosisRpc,localPolicy,authenticateHead,atHead,assertSameHead } from '../../scripts/argus2/local-gnosis-rpc.mjs';
import { doctorLocal,simulateLocalFile,graphCandidate,simulateGraphAction } from '../../scripts/argus2/local-gnosis-simulate.mjs';
import { REVIEWED_RELEASE as release } from '../../scripts/argus2/reviewed-release.mjs';
import { createState,newConfig,PERSONAS,loadState,digest } from '../../scripts/argus2/state.mjs';
import { replay,nextAction,buildRequest } from '../../scripts/argus2/cooperative.mjs';
import { FixtureProvider } from '../../scripts/argus2/providers.mjs';
import { run } from '../../scripts/argus2/runner.mjs';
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
const root={proxy:r.proxy,proxyCodeHash:r.proxyCodeHash,beacon:r.root,beaconCodeHash:r.beaconCodeHash,implementation:r.implementation,implementationCodeHash:r.runtimeHash};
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
 'function claimTask(uint256 id)',
]);
const localProxy=(beacon)=>proxyTemplate.replace('0'.repeat(64),'0'.repeat(24)+beacon.slice(2));
const now=Math.floor(Date.now()/1000);
const globalFixtureHead={number:'0x1000',hash:hash(600),stateRoot:hash(601),timestamp:hex(now),baseFeePerGas:'0x3b9aca00'};
const HEAD=globalFixtureHead;
const TYPES={authority:'MembershipAuthority',taskManager:'TaskManager',voting:'HybridVoting',directVoting:'DirectDemocracyVoting',executor:'Executor',token:'ParticipationToken'};
function write(file,obj){fs.writeFileSync(file,JSON.stringify(obj),{mode:0o600});}
function command(args,env){
 return new Promise(resolve=>{
  const child=spawn(process.execPath,args,{env,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';
  const timer=setTimeout(()=>child.kill('SIGKILL'),20000);
  child.stdout.on('data',c=>stdout+=c);child.stderr.on('data',c=>stderr+=c);
  child.on('close',code=>{clearTimeout(timer);resolve({code,stdout,stderr});});
 });
}
async function fixture(t,first=0,transportMode){
 // A fresh immutable header per fixture, not a wall-clock timestamp shared
 // by every sequential test in this file. Slow parallel CI must not turn
 // an otherwise healthy local fixture into a stale production head.
 const HEAD={...globalFixtureHead,timestamp:hex(Math.floor(Date.now()/1000))};
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'argus-local-rpc-fixture-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const identities=PERSONAS.slice(0,3).map(([id,persona],i)=>({id,persona,address:addr(300+i)}));
 identities.push(...identities.splice(0,first));
 const dir=path.join(base,'state');
 const config=newConfig({identities,researchLoop:{version:1,brainMemoryVersion:1,researchToolsVersion:1},limits:{maxProjects:1,maxActions:16}});
 const cp=createState(dir,config), orgId=id(config.org.toLowerCase().replace(/\s+/g,'-'));
 const modules=Object.fromEntries(Object.entries(release.modules).map(([k,v],i)=>{
  const proxy=addr(10+i*2),beacon=addr(11+i*2);
  return [k,{proxy,proxyCodeHash:keccak256(localProxy(beacon)),beacon,beaconCodeHash:v.localBeaconRuntimeHash,implementation:v.implementation,implementationCodeHash:v.runtimeHash}];
 }));
 const start=Date.now()-1000, end=Math.min(start+3600_000,(Math.floor(start/604800000)+1)*604800000-1);
 const m={version:1,purpose:'argus2-bounded-research',releaseSource:release.source,configHash:cp.configHash,runId:config.runId,chainId:100,rpc:'https://must-never-contact.example/',genesisHash:release.genesisHash,orgId,registry:root,modules,actors:Object.fromEntries(identities.map((a,i)=>[a.id,{address:a.address,profile:'/no-profile-read/'+i+'/.env',initialNonce:'0'}])),
 limits:{notBeforeMs:start,expiresAtMs:end,maxActions:16,maxProjects:1,taskPayoutRaw:'1000000000000000000',maxTxGas:2_000_000,voteExecuteGas:1_500_000,maxFeePerGasWei:'3000000000',maxPriorityFeePerGasWei:'1000000000',maxTotalGasWei:'100000000000000000',maxActorGasWei:'20000000000000000',confirmations:12},metadataPolicy:'fixed-labels-and-digest-only-no-publication',bootstrapFinalizations:[{proposalId:'0',txHash:hash(77),blockHash:hash(78)}],issuance:{epoch:String(Math.floor(start/604800000)),epochCapRaw:'3000000000000000000',delegatedCapRaw:'1000000000000000000',initialUsedRaw:'0'}};
 const codeMap=new Map(),beacons=new Map(),proxies=new Map();
 for(const [k,v] of Object.entries({registry:root,...modules})){
  const bc=k==='registry'?codes.registryBeacon:codes[v.beaconCodeHash],ic=k==='registry'?codes.registryImpl:codes[k],pc=k==='registry'?codes.registry:localProxy(v.beacon);
  assert.equal(keccak256(bc),v.beaconCodeHash,k+' beacon');assert.equal(keccak256(ic),v.implementationCodeHash,k+' implementation');assert.equal(keccak256(pc),v.proxyCodeHash,k+' proxy');
  codeMap.set(v.proxy.toLowerCase(),pc);codeMap.set(v.beacon.toLowerCase(),bc);codeMap.set(v.implementation.toLowerCase(),ic);
  proxies.set(v.proxy.toLowerCase(),v);beacons.set(v.beacon.toLowerCase(),v);
 }
 const list=[], mode={};let calls=0,active=0,peak=0;
 const enc=(n,x)=>I.encodeFunctionResult(n,x);
 const server=http.createServer(async(req,res)=>{
  active++;peak=Math.max(peak,active);
  try{
   res.setHeader('Content-Type','application/json');
   if(mode.redirect){res.writeHead(302,{Location:'https://must-never-contact.example/'});res.end();return;}
   if(req.url==='/status'&&req.method==='GET'){list.push({method:'status'});res.end(JSON.stringify({startupStage:'running',rpcInitialized:true,latest:{blockNumber:4096,blockHash:HEAD.hash,fresh:!mode.stale},finalized:{blockNumber:4096,blockHash:HEAD.hash,fresh:true}}));return;}
   assert.equal(req.url,'/');assert.equal(req.method,'POST');
   const pieces=[];for await(const c of req)pieces.push(c);const q=JSON.parse(Buffer.concat(pieces));list.push(q);
   const result=x=>res.end(JSON.stringify({jsonrpc:'2.0',id:q.id,result:x})),err=(code,message,data)=>res.end(JSON.stringify({jsonrpc:'2.0',id:q.id,error:{code,message,data}}));
   assert(!/send|sign|unlock|evm_|anvil_/.test(q.method));
   const p=q.params;
   if(q.method==='eth_chainId')return result(mode.wrongChain?'0x1':'0x64');
   if(q.method==='web3_clientVersion')return result(transportMode==='local-full'?'OwnerFull/fixture': 'Nethermind/v2.4.0-preview+c753f37f/fixture-linux-x64');
   if(q.method==='eth_syncing')return result(mode.stale?{}:false);
   if(q.method==='net_peerCount')return result('0x2');
   if(q.method==='net_listening')return result(true);
   if(q.method==='eth_getHeaderByNumber'){
    calls++;return result(mode.reorg&&calls>1?{...HEAD,hash:hash(602)}:HEAD);
   }
   if(q.method==='eth_getBlockByNumber'){
    if(transportMode&&p[0]===HEAD.number)return result({...HEAD,gasUsed:'0x0',transactions:[]});
    if(transportMode==='local-full'&&p[0]==='0x0')return result({number:'0x0',hash:release.genesisHash,stateRoot:hash(700),timestamp:'0x1'});
    return err(-32001,'History not retained');
   }
   if(q.method==='eth_getBlockReceipts'&&transportMode)return result(mode.badRecovery?[{}]:[]);
   if(q.method==='eth_simulateV1'){
    if(!mode.batchSupported)return err(-32601,'Unsupported');
    const blocks=p[0].blockStateCalls;
    assert.equal(blocks.length,2);assert.equal(blocks[1].calls[0].data,'0x');assert.equal(blocks[1].stateOverrides,undefined);
    const word=blocks[0].calls[0].data;assert.equal(word,'0x'+'0'.repeat(62)+'2a');
    assert.deepEqual(p[1],{blockHash:HEAD.hash,requireCanonical:true});
    return result([{calls:[{status:'0x1',returnData:word}]},{calls:[{status:'0x1',returnData:mode.batchIndependent?ZERO:word}]}]);
   }
   if(q.method==='eth_getTransactionReceipt'||q.method==='eth_getTransactionByHash')return err(-32001,'History pruned');
   if(q.method==='eth_getStorageAt'){
    assert.equal(p[1],BEACON_SLOT);assert.deepEqual(p[2],{blockHash:HEAD.hash,requireCanonical:true});return result('0x'+'0'.repeat(24)+proxies.get(p[0].toLowerCase()).beacon.slice(2));
   }
   assert.deepEqual(p[1],{blockHash:HEAD.hash,requireCanonical:true});
   if(q.method==='eth_getCode')return result(codeMap.get(p[0].toLowerCase())??'0x');
   if(q.method==='eth_getBalance')return result('0xde0b6b3a7640000');
   if(q.method==='eth_getTransactionCount')return result('0x0');
   if(q.method==='eth_estimateGas'){
    if(mode.noEstimate)return err(-32602,'Unsupported block hash selector');
    return result('0x186a0');
   }
   assert.equal(q.method,'eth_call');
   const tx=p[0],to=tx.to.toLowerCase(),e=modules.executor.proxy,a=modules.authority.proxy,v=modules.voting.proxy,tm=modules.taskManager.proxy;
   const d=I.parseTransaction({data:tx.data}),name=d.name;
   if(name==='implementation'||name==='staticImplementation')return result(enc(name,[beacons.get(to).implementation]));
   if(name==='mode')return result(enc(name,[1]));
   if(name==='pendingOwner')return result(enc(name,[ZA]));
   if(name==='owner')return result(enc(name,[beacons.has(to)?e:ZA]));
   if(name==='orgOf')return result(enc(name,[e,6,false,true]));
   if(name==='getOrgContract'){
    const k=Object.keys(TYPES).find(k=>id(TYPES[k])===d.args[1]);return result(enc(name,[modules[k].proxy]));
   }
   if(name==='getRoleHat')return result(enc(name,[2]));
   if(name==='orgId')return result(enc(name,[orgId]));
   if(name==='executor')return result(enc(name,[e]));
   if(name==='membershipAuthority')return result(enc(name,[a]));
   if(name==='taskManager')return result(enc(name,[tm]));
   if(name==='allowedCaller')return result(enc(name,[v]));
   if(name==='getLensData')return result(enc(name,[abi.encode(['address'],[Number(d.args[0])===4?e:a])]));
   if(name==='isMember')return result(enc(name,[true]));
   if(name==='hasPerm')return result(enc(name,[d.args[1].startsWith('0x01')?7:1]));
   if(name==='proposalsCount')return result(enc(name,[mode.proposalCount??1]));
   if(name==='MIN_DURATION')return result(enc(name,[10]));
   if(name==='bindingTiming')return result(enc(name,[10,60,3600]));
   if(name==='createProject'){assert.equal(tx.from,e);return result(enc(name,[ZERO]));}
   if(name==='claimTask'){assert.equal(tx.from,identities[0].address);if(mode.taskRevert)return err(3,'execution reverted','0x'+id('NotClaimer()').slice(2,10));return result('0x');}
   if(name==='createProposal'){
    assert.equal(tx.from,identities[0].address);assert.equal(to,v);assert.equal(tx.value,'0x0');
    assert.equal(tx.gas,hex(m.limits.maxTxGas));
    if(mode.revert)return err(3,'execution reverted','0x'+id('Unauthorized()').slice(2,10));
    return result('0x');
   }
   throw Error('unexpected method '+name);
  }catch(e){res.statusCode=500;res.end(JSON.stringify({error:'fixture-exception'}));mode.error=e.message;}
  finally{active--;}
 });
 await new Promise((r,j)=>{server.on('error',j);server.listen(0,'127.0.0.1',r);}); t.after(()=>{server.closeAllConnections();server.close();});
 const url='http://127.0.0.1:'+server.address().port, manifestFile=path.join(base,'manifest.json'),actionFile=path.join(base,'action.json');
 if(transportMode){
  m.version=2;m.rpc=url;
  m.bootstrapFinalizations=m.bootstrapFinalizations.map(x=>({...x,blockNumber:'4090',transactionIndex:'0'}));
  m.transport=transportMode==='local-light'?{mode:transportMode,clientRevision:'c753f37f95c889beeb88b770d5cc2b0a714bda1f',checkpointRoot:hash(999),anchor:{number:String(BigInt(HEAD.number)),hash:HEAD.hash,stateRoot:HEAD.stateRoot,timestamp:String(BigInt(HEAD.timestamp)),provenance:'operator-independent:fixture-anchor'}}:{mode:transportMode,provenance:'operator-owned:fixture-node'};
 }
 write(manifestFile,m);
 const a=nextAction(config,replay(cp)),req=buildRequest(config,replay(cp),a),result=(await new FixtureProvider().generate(req)).result;
 write(actionFile,{version:1,action:a,result});
 const env={PATH:process.env.PATH,HOME:base,POP_GNOSIS_RPC:url,POP_ENV_FILE:path.join(base,'never-read')};
 const script=fileURLToPath(new URL('../../scripts/argus2/local-gnosis-cli.mjs',import.meta.url));
 // Fail on ANY outbound non-fixture socket or fetch, even to different
 // loopback ports; the preload is test-only, not an app switch.
 const guard=path.join(base,'guard.cjs');
 fs.writeFileSync(guard,`const net=require('node:net');const connect=net.Socket.prototype.connect;
 net.Socket.prototype.connect=function(...a){let o=a[0];if(Array.isArray(o))o=o[0];if(!o||o.host!=='127.0.0.1'||Number(o.port)!==${server.address().port})throw Error('UNEXPECTED OUTBOUND');return connect.apply(this,a)};
 global.fetch=()=>{throw Error('UNEXPECTED FETCH')}; const fs=require('node:fs');const read=fs.readFileSync;const open=fs.openSync;for(const k of ['readFileSync','openSync']){const prev=k==='openSync'?open:read;fs[k]=function(p,...a){if(typeof p==='string'&&(p.endsWith('/.env')||p.includes('never-read')||p.includes('no-profile-read')))throw Error('PRIVATE PROFILE READ');return prev.call(this,p,...a)}};`);
 const argv=['argus2','simulate','--local-only','--json','--actor',a.actor,'--state',dir,'--manifest',manifestFile,'--action',actionFile];
 const opts={dir,manifestFile,actor:a.actor,actionFile,env};
 return {dir,m,cp,a,actionFile,manifestFile,mode,list,options:opts,argv,env,script,guard,sim:()=>command(['--require',guard,script,...argv],env),get peak(){return peak;},resetHead:()=>{calls=0;}};
}
test('strict owner-selected literal loopback, wrong chain, no RPC write or over-limit',async t=>{
 const url='http://127.0.0.1:8545';
 assert.equal(localPolicy({env:{POP_GNOSIS_RPC:url}}),url+'/');
 assert.throws(()=>localPolicy({env:{POP_GNOSIS_RPC:url,POP_RPC_URL:'https://must-never-contact.example'}}));
 for(const bad of ['http://127.000.0.1:8545','http://2130706433:8545','http://0x7f000001:8545','http://localhost:8545','http://127.0.0.1:8545/x','http://127.0.0.1:8545/?s=1','http://user@127.0.0.1:8545','http://127.0.0.1:99999','https://127.0.0.1:8545','http://127.0.0.1:08545'])assert.throws(()=>localPolicy({env:{POP_GNOSIS_RPC:bad}}));
 assert.throws(()=>localPolicy({env:{POP_GNOSIS_RPC:url},rpc:'http://127.0.0.1:8546'}),/conflicting/);
 assert.throws(()=>localPolicy({chain:42161}),/wrong-chain/);
 const f=await fixture(t),rpc=new LocalGnosisRpc({env:f.env});assert.equal(rpc.raw,undefined);
 for(const method of ['eth_sendRawTransaction','eth_sendTransaction','personal_sign','debug_traceCall','wallet_unlock'])await assert.rejects(rpc.call(method),/policy-rejected/);
 await assert.rejects(rpc.call('eth_call',[{gas:hex(10_000_001)},'latest']),/gas-cap/);
 assert.equal(f.list.length,0);
});
test('doctor separates exact pinned contract read, unsupported batch, pruned genesis and healthy latest',async t=>{
 const f=await fixture(t),r=await doctorLocal({env:f.env});
 assert.equal(f.mode.error,undefined);assert.equal(r.status,'ready',JSON.stringify(r));assert.equal(r.block.hash,HEAD.hash);assert.equal(r.capabilities.batch.status,'unsupported-capability');assert.equal(r.capabilities.genesisNumeric.status,'state-unavailable');assert.equal(r.capabilities.genesisEarliest.status,'state-unavailable');assert.equal(r.capabilities.estimate.status,'available');assert(f.peak<=4);
 f.mode.wrongChain=true;assert.equal((await doctorLocal({env:f.env})).status,'wrong-chain');delete f.mode.wrongChain;
 f.mode.stale=true;assert.equal((await doctorLocal({env:f.env})).status,'stale-head');delete f.mode.stale;
 f.mode.batchSupported=true;assert.equal((await doctorLocal({env:f.env})).capabilities.batch.value.dependentStateVerified,true);
 f.mode.batchIndependent=true;assert.equal((await doctorLocal({env:f.env})).capabilities.batch.status,'batch-probe-failed');
 f.mode.redirect=true;assert.equal((await doctorLocal({env:f.env})).status,'redirect-rejected');
});
for(let first=0;first<3;first++)test('actual local CLI typed graph proposal for independent public actor '+first,async t=>{
 const f=await fixture(t,first),before=fs.readFileSync(path.join(f.dir,'checkpoint.json'));
 const next=await command(['--require',f.guard,f.script,'argus2','next','--local-only','--json','--actor',f.a.actor,'--state',f.dir,'--manifest',f.manifestFile],f.env);assert.equal(next.code,0,next.stdout+next.stderr);assert.deepEqual(JSON.parse(next.stdout).action,f.a);assert.equal(f.list.length,0);
 const reply=await f.sim();assert.equal(f.mode.error,undefined);assert.equal(reply.code,0,reply.stdout+reply.stderr);
 const r=JSON.parse(reply.stdout);assert.equal(r.status,'simulated',reply.stdout);assert.equal(r.actor,f.a.actor);
 assert.equal(r.actorAddress,f.m.actors[f.a.actor].address);assert.equal(r.block.hash,HEAD.hash);assert.equal(r.intent.value,'0x0');assert.equal(r.intent.from,r.actorAddress);assert.equal(r.estimate.gas,'100000');assert.equal(r.signed,false);assert.equal(r.sent,false);
 const q=f.list.find(x=>x.method==='eth_estimateGas');assert(q);const call=f.list.find(x=>x.method==='eth_call'&&x.params[0].data===q.params[0].data);
 assert.deepEqual(call.params,q.params);assert.equal(keccak256(q.params[0].data),r.intent.calldataHash);
 assert.deepEqual(fs.readFileSync(path.join(f.dir,'checkpoint.json')),before);assert.deepEqual(fs.readdirSync(f.dir),['checkpoint.json']);
 assert(!reply.stdout.includes('no-profile-read'));assert(f.peak<=4);
 // Each independent public actor can also simulate a complete task action;
 // neither success nor revert claims a historical graph decision.
 const intent={version:1,intent:{kind:'task.claim',from:r.actorAddress,to:f.m.modules.taskManager.proxy,data:I.encodeFunctionData('claimTask',[4]),value:'0x0'}};
 write(f.actionFile,intent);
 const task=await command(['--require',f.guard,f.script,...f.argv,'--intent-only'],f.env);assert.equal(task.code,0,task.stdout+task.stderr);assert.equal(JSON.parse(task.stdout).status,'simulated-intent');
 f.mode.taskRevert=true;const bad=await command(['--require',f.guard,f.script,...f.argv,'--intent-only'],f.env);assert.equal(bad.code,1);assert.equal(JSON.parse(bad.stdout).revert.signature,'NotClaimer()');
 assert.deepEqual(fs.readFileSync(path.join(f.dir,'checkpoint.json')),before);assert.deepEqual(fs.readdirSync(f.dir),['checkpoint.json']);
});
test('exact revert, unsupported estimate and changed block are not success; state remains unchanged',async t=>{
 const f=await fixture(t),before=fs.readFileSync(path.join(f.dir,'checkpoint.json'));
 f.mode.revert=true;let s=await f.sim();assert.equal(JSON.parse(s.stdout).status,'revert',s.stdout+s.stderr);assert.equal(JSON.parse(s.stdout).revert.signature,'Unauthorized()');assert.equal(s.code,1);delete f.mode.revert;
 f.mode.noEstimate=true;s=await f.sim();assert.equal(JSON.parse(s.stdout).status,'estimate-unavailable');assert.equal(JSON.parse(s.stdout).estimate.status,'invalid-params');assert.equal(s.code,1);delete f.mode.noEstimate;
 f.resetHead();f.mode.reorg=true;s=await f.sim();assert.equal(JSON.parse(s.stdout).status,'head-changed');assert.equal(s.code,1);
 assert.deepEqual(fs.readFileSync(path.join(f.dir,'checkpoint.json')),before);assert.deepEqual(fs.readdirSync(f.dir),['checkpoint.json']);
});
test('actual scheduler-produced action in graph loop is simulated without adding to or consuming live journal',async t=>{
 const f=await fixture(t);
 // Old default run is local-rehearsal fixture only; never runs paid inference.
 const decision=await run(f.dir,new FixtureProvider(),{steps:1});assert.equal(decision.actionsThisRun,1);
 const cp=loadState(f.dir),event=cp.events.at(-1);assert.equal(event.type,'action.applied');
 write(f.actionFile,{version:1,eventHash:event.hash});
 const before=fs.readFileSync(path.join(f.dir,'checkpoint.json')),r=await simulateLocalFile(f.options);
 assert.equal(r.status,'simulated',JSON.stringify(r));assert.equal(r.candidateKind,'recorded-next-action');assert.deepEqual(fs.readFileSync(path.join(f.dir,'checkpoint.json')),before);
 const cp2=loadState(f.dir);
 const evidence={version:1,configHash:cp2.configHash,binding:manifestApproval(f.m),records:[],pending:{eventHash:event.hash}};
 assert.throws(()=>graphCandidate(cp2,evidence,event.data.action.actor,{version:1,eventHash:event.hash}),/uncertain-live-action/);
});
test('actual compiled pop CLI routes before profile loading and refuses non-local commands',async t=>{
 const f=await fixture(t);
 const entry=fileURLToPath(new URL('../../../../dist/index.js',import.meta.url));
 assert(fs.existsSync(entry),'Build actual CLI before running suite');
 const r=await command([entry,...f.argv],f.env);
 assert.equal(r.code,0,r.stdout+r.stderr);assert.equal(JSON.parse(r.stdout).status,'simulated');
 const blocked=await command([entry,'org','deploy','--local-only','--json'],f.env);assert.equal(blocked.code,1);assert.equal(JSON.parse(blocked.stdout).status,'unsupported-local-only-command');
 const wrong=await command([entry,'rpc','read','--local-only','--rpc','https://must-never-contact.example','--kind','head'],f.env);assert.equal(wrong.code,1);assert.equal(JSON.parse(wrong.stdout).status,'unsafe-endpoint');
 const regular=await command([entry,'--version'],{PATH:process.env.PATH,HOME:f.env.HOME});assert.equal(regular.code,0,regular.stderr);assert.equal(regular.stdout.trim(),'1.0.0');
 const ordinaryHelp=await command([entry,'--help'],{PATH:process.env.PATH,HOME:f.env.HOME});assert.equal(ordinaryHelp.code,0);assert.match(ordinaryHelp.stdout,/task <action>/);assert.match(ordinaryHelp.stdout,/rpc <action>/);
});

test('pruned canonical receipt prefix blocks before constructing next action; no resend or fallback',async t=>{
 const f=await fixture(t);
 await run(f.dir,new FixtureProvider(),{steps:1});
 const cp=loadState(f.dir),e=cp.events.at(-1),record={kind:e.data.action.kind,actor:e.data.action.actor,project:e.data.action.project,eventHash:e.hash,nonce:'0',gasLimit:'100000',maxFeePerGasWei:'3000000000',maxPriorityFeePerGasWei:'1000000000',reservedGasWei:'300000000000000',actualGasWei:'200000000000000',txHash:hash(91),blockHash:hash(92),expectedProjectId:ZERO,proposalId:'1'};
 const evidence={version:1,configHash:cp.configHash,binding:manifestApproval(f.m),records:[record],pending:null};
 const a=nextAction(cp.config,replay(cp)),response=await new FixtureProvider().generate(buildRequest(cp.config,replay(cp),a));
 f.mode.proposalCount=2;
 const result=await simulateGraphAction({m:f.m,cp,evidence,actor:a.actor,input:{version:1,action:a,result:response.result},env:f.env});
 assert.equal(result.status,'history-unavailable',JSON.stringify(result));assert.equal(result.signed,false);assert.equal(result.sent,false);
 assert(f.list.some(x=>x.method==='eth_getTransactionReceipt'));assert(!f.list.some(x=>x.method==='eth_estimateGas'));
});
test('unavailable local endpoint and bad private input fail before any fallback or profile read',async t=>{
 const f=await fixture(t);
 const unsafe=await simulateLocalFile({...f.options,actionFile:path.join(f.dir,'.env')});assert.equal(unsafe.status,'policy-rejected');assert.equal(f.list.length,0);
 const conflict=await simulateLocalFile({...f.options,env:{...f.env,POP_RPC_URL:'https://must-never-contact.example'}});assert.equal(conflict.status,'conflicting-endpoint');assert.equal(f.list.length,0);
 // The explicitly selected literal loopback socket returns connection error
 // when no daemon listens. There is no secondary provider construction.
 const dead=await new Promise(resolve=>{let s=http.createServer();s.listen(0,'127.0.0.1',()=>{let port=s.address().port;s.close(()=>resolve(port));});});
 const off=await simulateLocalFile({...f.options,env:{POP_GNOSIS_RPC:'http://127.0.0.1:'+dead}});assert.equal(off.status,'connection-failed');assert.equal(off.sent,false);assert.equal(f.list.length,0);
});

test('complete unsigned intent mode after pruned history is typed, explicit and cannot be used as graph proof',async t=>{
 const f=await fixture(t);
 await run(f.dir,new FixtureProvider(),{steps:1});
 const cp=loadState(f.dir),e=cp.events.at(-1);
 const record={kind:e.data.action.kind,actor:e.data.action.actor,project:e.data.action.project,eventHash:e.hash,nonce:'0',gasLimit:'100000',maxFeePerGasWei:'3000000000',maxPriorityFeePerGasWei:'1000000000',reservedGasWei:'300000000000000',actualGasWei:'200000000000000',txHash:hash(91),blockHash:hash(92),expectedProjectId:ZERO,proposalId:'1'};
 const evidence={version:1,configHash:cp.configHash,binding:manifestApproval(f.m),records:[record],pending:null};write(path.join(f.dir,'live-chain-evidence.json'),{...evidence,checksum:digest(evidence)});
 const input={version:1,intent:{kind:'task.claim',from:f.m.actors[f.a.actor].address,to:f.m.modules.taskManager.proxy,data:I.encodeFunctionData('claimTask',[4]),value:'0x0'}};
 write(f.actionFile,input);
 const refused=await f.sim();assert.equal(refused.code,1);assert.equal(f.list.length,0);
 const reply=await command(['--require',f.guard,f.script,...f.argv,'--intent-only'],f.env);
 assert.equal(reply.code,0,reply.stdout+reply.stderr);const r=JSON.parse(reply.stdout);
 assert.equal(r.status,'simulated-intent');assert.equal(r.history,'unverified-no-receipt-prefix');assert.equal(r.writeAuthorized,false);assert.equal(r.intent.calldataHash,keccak256(input.intent.data));
 assert(!f.list.some(x=>x.method==='eth_getTransactionReceipt'));
 const expired=structuredClone(f.m);expired.limits.expiresAtMs=Date.now()-1;expired.limits.notBeforeMs=expired.limits.expiresAtMs-5000;write(f.manifestFile,expired);
 const n=f.list.length;const no=await command(['--require',f.guard,f.script,...f.argv,'--intent-only'],f.env);assert.equal(no.code,1);assert.equal(f.list.length,n);write(f.manifestFile,f.m);
 for(const mutate of [x=>x.intent.value='0x1',x=>x.intent.to=addr(990),x=>x.intent.from=addr(990),x=>x.intent.data+='00',x=>x.intent.data='0xdeadbeef']){
   const bad=structuredClone(input);mutate(bad);write(f.actionFile,bad);const n=f.list.length;
   const refused=await command(['--require',f.guard,f.script,...f.argv,'--intent-only'],f.env);
   assert.equal(refused.code,1);assert.equal(JSON.parse(refused.stdout).status,'invalid-intent',refused.stdout+refused.stderr);assert.equal(f.list.length,n);
 }
});
test('complete input proposal requires checked nested exact reviewed project and empty reject batch',async t=>{
 const f=await fixture(t),origin=await f.sim();assert.equal(origin.code,0,origin.stdout+origin.stderr);
 const tx=f.list.find(x=>x.method==='eth_estimateGas').params[0];
 const input={version:1,intent:{kind:'project.propose',from:tx.from,to:tx.to,data:tx.data,value:'0x0'}};
 write(f.actionFile,input);
 const valid=await command(['--require',f.guard,f.script,...f.argv,'--intent-only'],f.env);
 assert.equal(valid.code,0,valid.stdout+valid.stderr);
 const [title,description,duration,options,batches,hats]=I.decodeFunctionData('createProposal',tx.data);
 input.intent.data=I.encodeFunctionData('createProposal',[title,description,duration,options,[[[addr(999),0,batches[0][0].data]],[]],hats]);
 write(f.actionFile,input);const n=f.list.length;
 const invalid=await command(['--require',f.guard,f.script,...f.argv,'--intent-only'],f.env);
 assert.equal(invalid.code,1);assert.equal(JSON.parse(invalid.stdout).status,'invalid-intent');assert.equal(f.list.length,n);
});
test('local-only shell guard refuses every ordinary live CLI entry before state reads, HTTPS or profiles',async t=>{
 const f=await fixture(t),guard=path.join(path.dirname(f.dir),'live-guard.cjs');
 fs.writeFileSync(guard,`require(${JSON.stringify(f.guard)});const fs=require('node:fs');for(const k of ['readFileSync','openSync']){let original=fs[k];fs[k]=function(p,...a){if(typeof p==='string'&&(p.endsWith('checkpoint.json')||p.endsWith('manifest.json'))){process.stdout.write('FORBIDDEN STATE READ');throw Error('state access')}return original.call(this,p,...a)}};`);
 const live=fileURLToPath(new URL('../../scripts/argus2/live-cli.mjs',import.meta.url));
 for(const cmd of ['prepare','check','check-profiles','run']){
  const r=await command(['--require',guard,live,cmd,'--state',f.dir,...(cmd==='prepare'?['--seed',f.manifestFile,'--out',path.join(f.dir,'new.json')]:['--manifest',f.manifestFile])],{...f.env,POP_LOCAL_ONLY:'1'});
  assert.equal(r.code,1);assert(!r.stdout.includes('FORBIDDEN STATE READ'));assert.equal(f.list.length,0);
 }
});

for(const mode of ['local-light','local-full'])test('v2 '+mode+' actual keyless manifest simulation, doctor, no fallback or writes',async t=>{
 const f=await fixture(t,mode==='local-full'?1:0,mode),before=fs.readFileSync(path.join(f.dir,'checkpoint.json'));
 const env={...f.env};delete env.POP_GNOSIS_RPC; // manifest alone selects endpoint
 const cmd=(argv,overrides={})=>command(['--require',f.guard,f.script,...argv],{...env,...overrides});
 const next=await cmd(['argus2','next','--local-only','--json','--actor',f.a.actor,'--state',f.dir,'--manifest',f.manifestFile]);
 assert.equal(next.code,0,next.stdout+next.stderr);assert.equal(JSON.parse(next.stdout).transportMode,mode);assert.equal(f.list.length,0);
 const sim=await cmd(f.argv);assert.equal(sim.code,0,sim.stdout+sim.stderr);const r=JSON.parse(sim.stdout);
 assert.equal(r.status,'simulated');assert.equal(r.transportMode,mode);assert.equal(r.chainIdentity.mode,mode);
 assert.equal(r.chainIdentity.genesis,mode==='local-light'?'unavailable-anchor-verified':'verified');
 assert.equal(r.block.hash,HEAD.hash);assert.equal(r.chainIdentity.finalized.hash,HEAD.hash);
 const q=f.list.find(x=>x.method==='eth_estimateGas'),call=f.list.find(x=>x.method==='eth_call'&&x.params[0].data===q.params[0].data);
 assert.deepEqual(call.params,q.params);assert.deepEqual(q.params[1],{blockHash:HEAD.hash,requireCanonical:true});
 // Actual compiled pop route, no exported endpoint necessary; each public
 // fact is bound to the same manifest and remains non-authorizing.
 const compiled=fileURLToPath(new URL('../../../../dist/index.js',import.meta.url));
 for(const kind of ['head','balance','code','nonce']){
  const args=['rpc','read','--manifest',f.manifestFile,'--local-only','--json','--kind',kind,...(kind==='head'?[]:['--address',r.actorAddress])];
  const got=await command([compiled,...args],env);assert.equal(got.code,0,got.stdout+got.stderr);const x=JSON.parse(got.stdout);
  assert.equal(x.transportMode,mode);assert.equal(x.block.hash,HEAD.hash);assert.equal(x.scope,'transport-identity-only-not-launch-authorization');assert.equal(x.writeAuthorized,false);
  if(kind==='nonce')assert.equal(x.pendingNonce,'unknown');
  if(kind==='balance')assert.equal(x.result,'1000000000000000000');
  if(kind==='code')assert.equal(x.result.hasCode,false);
 }
 const beforeBlockedRead=f.list.length;
 const badRead=await cmd(['rpc','read','--manifest',f.manifestFile,'--local-only','--kind','head','--rpc','http://127.0.0.1:1']);
 assert.equal(badRead.code,1);assert.equal(JSON.parse(badRead.stdout).status,'conflicting-endpoint');assert.equal(f.list.length,beforeBlockedRead);
 const doctor=await cmd(['rpc','doctor','--local-only','--json','--manifest',f.manifestFile,'--state',f.dir]);
 assert.equal(doctor.code,0,doctor.stdout+doctor.stderr);const d=JSON.parse(doctor.stdout);
 assert.equal(d.status,'ready');assert.equal(d.scope.checkpointBinding,'verified');assert.equal(d.capabilities.recovery.status,'available');assert.equal(d.capabilities.recovery.value.nonempty,false);
 assert.equal(d.capabilities.actorBindings.status,'available');assert.equal(d.capabilities.historyPrefix.status,'available');
 assert.equal(d.relay.sendProbe,false);assert.equal(d.launchReady,false);assert(d.launchBlockers.includes('relay-not-tested-read-only'));
 assert.equal(d.capabilities.status.status,mode==='local-full'?'not-applicable-full-node':'available');
 if(mode==='local-full'){
  // Root compiled CLI with its own early sanitizer; a v2 endpoint can be
  // selected solely from the reviewed manifest and never the profile.
  const entry=fileURLToPath(new URL('../../../../dist/index.js',import.meta.url));
  const pop=await command([entry,'rpc','doctor','--manifest',f.manifestFile,'--local-only','--json'],env);
  assert.equal(pop.code,0,pop.stdout+pop.stderr);const x=JSON.parse(pop.stdout);
  assert.equal(x.scope.checkpointBinding,'not-checked-no-state');assert.equal(x.capabilities.actorBindings.status,'not-attempted-no-state');
  assert.equal(x.relay.sendProbe,false);assert.equal(x.launchReady,false);
  f.mode.badRecovery=true;
  const limited=await cmd(['rpc','doctor','--local-only','--json','--manifest',f.manifestFile]);
  assert.equal(limited.code,0,limited.stdout+limited.stderr);const y=JSON.parse(limited.stdout);
  assert.equal(y.capabilities.recovery.status,'history-unavailable');assert(y.launchBlockers.includes('recovery:history-unavailable'));
  assert.equal(y.launchReady,false);delete f.mode.badRecovery;
 }
 const intent={version:1,intent:{kind:'task.claim',from:r.actorAddress,to:f.m.modules.taskManager.proxy,data:I.encodeFunctionData('claimTask',[4]),value:'0x0'}};
 write(f.actionFile,intent);
 const completed=await cmd([...f.argv,'--intent-only']);assert.equal(completed.code,0,completed.stdout+completed.stderr);
 assert.equal(JSON.parse(completed.stdout).status,'simulated-intent');assert.equal(JSON.parse(completed.stdout).history,'unverified-no-receipt-prefix');
 const old=f.list.length;
 for(const [args,overrides] of [[f.argv.concat('--intent-only','--rpc','http://127.0.0.1:1'),{}],[f.argv.concat('--intent-only'),{POP_GNOSIS_RPC:'http://127.0.0.1:1'}],[f.argv.concat('--intent-only'),{POP_RPC_URL:'https://must-never-contact.example/'}]]){
  const blocked=await cmd(args,overrides);assert.equal(blocked.code,1);assert.equal(JSON.parse(blocked.stdout).status,'conflicting-endpoint',blocked.stdout+blocked.stderr);
 }
 assert.equal(f.list.length,old);assert.equal(f.mode.error,undefined);assert.deepEqual(fs.readFileSync(path.join(f.dir,'checkpoint.json')),before);
 assert.deepEqual(fs.readdirSync(f.dir),['checkpoint.json']);assert(!f.list.some(x=>/send|sign|unlock/.test(x.method)));
 if(mode==='local-light'){
  f.m.transport.anchor.hash=hash(888);write(f.manifestFile,f.m);
  const bad=await cmd([...f.argv,'--intent-only']);assert.equal(bad.code,1);assert.equal(JSON.parse(bad.stdout).status,'reviewed-anchor-mismatch',bad.stdout+bad.stderr);
 }
});
