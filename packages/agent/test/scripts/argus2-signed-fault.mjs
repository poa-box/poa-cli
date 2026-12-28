// Independent disposable Anvil integration. Never run against a live chain.
// Proxy fault injection handles only fixture-signed raw tx in memory; no key or raw tx printed.
import { REVIEWED_RELEASE } from '../../scripts/argus2/reviewed-release.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { ethers } from 'ethers';
import * as S from '../../scripts/argus2/state.mjs';
import * as C from '../../scripts/argus2/cooperative.mjs';
import { ScopedRpc, captureContractBinding, manifestApproval, preflightLive, validateLiveManifest } from '../../scripts/argus2/live-scope.mjs';
import { makeLiveTransport, checkLiveScope, runLiveCooperative } from '../../scripts/argus2/live-transport.mjs';
import { loadEvidence } from '../../scripts/argus2/live-evidence.mjs';
import { FixtureProvider } from '../../scripts/argus2/providers.mjs';
import { run as standaloneRun } from '../../scripts/argus2/runner.mjs';
import {prepareLiveManifest} from '../../scripts/argus2/live-prepare.mjs';
const raw=S.readJson(process.env.ARGUS_LOCAL_MANIFEST);
assert.equal(raw.chainId,31337);
assert.match(raw.rpc,/^http:\/\/127\.0\.0\.1:[0-9]+\/$/);
let seq=0;
async function rr(method,params=[]){
 const resp=await fetch(raw.rpc,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++seq,method,params})});
 const data=await resp.json();if(data.error)throw Error(method+' rejected in local fixture');return data.result;
}
assert.equal(BigInt(await rr('eth_chainId')),31337n);
assert.match(await rr('web3_clientVersion'),/anvil/i);
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'argus-live-fault-'));
const count={requests:0,send:0,forwarded:0};
let mode='normal',differentActor=null,blockReads=new Map();
const modeSelector=ethers.utils.id('mode()').slice(0,10),issuanceSel=ethers.utils.id('issuanceLimits()').slice(0,10);
const closureIface=new ethers.utils.Interface(['function proposalsCount() view returns(uint256)','function educationHub() view returns(address)','function requestCounter() view returns(uint256)','function subjectsWithKey(bytes32,bytes32) view returns(uint256[])','function vouchConfig(uint256) view returns(uint32,uint256,uint64)']);
const plainKey=label=>'0x00'+ethers.utils.id(label).slice(2,64);
let closure;

const proxy=createServer(async(req,res)=>{
 try {
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const b=JSON.parse(Buffer.concat(chunks).toString());count.requests++;
  assert(!Array.isArray(b)&&typeof b.method==='string');
  const {method,params,id}=b;
  const json=(payload)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify({jsonrpc:'2.0',id,...payload}));};
  if(method==='eth_call'&&mode==='mirror'&&params[0]?.data?.slice(0,10)===modeSelector){json({result:ethers.utils.defaultAbiCoder.encode(['uint8'],[0])});return}
  if(method==='eth_call'&&mode==='no-issuance'&&params[0]?.data?.slice(0,10)===issuanceSel){json({error:{code:-32000,message:'fixture missing issuance capability'}});return}
  if(method==='eth_call'&&closure&&mode.startsWith('closure-')){
    const tx=params[0],to=tx.to.toLowerCase();let call;
    try{call=closureIface.parseTransaction({data:tx.data})}catch{}
    if(call){
      const enc=(vals)=>json({result:closureIface.encodeFunctionResult(call.name,vals)});
      if(mode==='closure-dd'&&to===closure.dd&&call.name==='proposalsCount'){enc([1]);return}
      if(mode==='closure-pt-education'&&to===closure.token&&call.name==='educationHub'){enc([raw.modules.authority]);return}
      if(mode==='closure-pt-request'&&to===closure.token&&call.name==='requestCounter'){enc([1]);return}
      const keys={'closure-qj':'poa.perm.qj.autojoin','closure-edu-create':'poa.perm.edu.create','closure-edu-member':'poa.perm.edu.member'};
      if(keys[mode]&&to===closure.authority&&call.name==='subjectsWithKey'&&call.args[0]===plainKey(keys[mode])){enc([[closure.member]]);return}
      if(mode==='closure-admin-vouch'&&to===closure.authority&&call.name==='vouchConfig'&&call.args[0].eq(closure.admin)){enc([1,closure.member,1]);return}
    }
  }

  if(method==='eth_getTransactionCount'&&mode==='nonce-drift'&&params[0]?.toLowerCase()===differentActor?.toLowerCase()){
    json({result:'0x'+(BigInt(await rr(method,params))+1n).toString(16)});return;
  }
  if(method==='eth_sendRawTransaction'){
    count.send++;
    if(mode==='drop-before-forward'){res.destroy();return}
    const result=await rr(method,params);count.forwarded++;
    if(mode==='landed-ack-lost'){res.destroy();return}
    json({result});return;
  }
  let answer=await rr(method,params);
  if(method==='eth_getTransactionByHash'&&mode==='tamper-signature'&&answer)answer={...answer,r:'0x'+'01'.repeat(32)};
  if(method==='eth_getBlockByNumber'&&mode==='tamper-snapshot'&&params[0]!=='latest'&&params[0]!=='0x0'&&answer){
   const k=params[0],n=(blockReads.get(k)??0)+1;blockReads.set(k,n);
   if(n>1)answer={...answer,hash:'0x'+'99'.repeat(32)};
  }
  json({result:answer});
 } catch(e) {
  if(!res.destroyed){res.setHeader('content-type','application/json');res.end(JSON.stringify({jsonrpc:'2.0',id:0,error:{code:-32000,message:'independent fixture fault'}}));}
 }
});
proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
const rpcUrl='http://127.0.0.1:'+proxy.address().port+'/';
const rpc=new ScopedRpc(rpcUrl,{test:true,deadline:Date.now()+900000});
let passed=0,failed=0;
const test=async(name,fn)=>{try{await fn();console.log('PASS',name);passed++}catch(e){console.log('FAIL',name,e.message);failed++}};
const q=(m)=>({test:true,explicitExecute:true,approveManifest:manifestApproval(m),steps:1});
let mainState,mainManifest;
try {
 // Set finite test binding timing solely through this disposable fixture.
 await rr('anvil_setBalance',[raw.modules.executor,'0x56bc75e2d63100000']);
 await rr('anvil_impersonateAccount',[raw.modules.executor]);
 const timing=new ethers.utils.Interface(['function setBindingTiming(uint32,uint32,uint32)']);
 const setup=await rr('eth_sendTransaction',[{from:raw.modules.executor,to:raw.modules.voting,data:timing.encodeFunctionData('setBindingTiming',[10,0,3600])}]);
 let setupReceipt;for(let i=0;i<30&&!setupReceipt;i++){setupReceipt=await rr('eth_getTransactionReceipt',[setup]);if(!setupReceipt)await new Promise(r=>setTimeout(r,100));}
 assert(setupReceipt,'test timing setup receipt not mined');assert.equal(setupReceipt.status,'0x1');
 await rr('anvil_stopImpersonatingAccount',[raw.modules.executor]);
 const logs=await rr('eth_getLogs',[{fromBlock:'0x1',toBlock:'latest',topics:[ethers.utils.id('OrgRegistered(bytes32,address,bytes,bytes32)'),raw.orgId]}]);assert.equal(logs.length,1);
 const modules={};for(const [k,v] of Object.entries(raw.modules))modules[k]=await captureContractBinding(rpc,v);
 const registry=await captureContractBinding(rpc,logs[0].address);
 const RI=new ethers.utils.Interface(['function getOrgContract(bytes32,bytes32) view returns(address)']);
 const [dd]=RI.decodeFunctionResult('getOrgContract',await rr('eth_call',[{to:registry.proxy,data:RI.encodeFunctionData('getOrgContract',[raw.orgId,ethers.utils.id('DirectDemocracyVoting')])},'latest']));
 modules.directVoting=await captureContractBinding(rpc,dd);
 const roles=new ethers.utils.Interface(['function getTopHat(bytes32) view returns(uint256)','function getRoleHat(bytes32,uint256) view returns(uint256)']);
 const roleRead=async(name,args)=>roles.decodeFunctionResult(name,await rr('eth_call',[{to:registry.proxy,data:roles.encodeFunctionData(name,args)},'latest']))[0];
 closure={dd:dd.toLowerCase(),token:raw.modules.token.toLowerCase(),authority:raw.modules.authority.toLowerCase(),admin:await roleRead('getTopHat',[raw.orgId]),member:await roleRead('getRoleHat',[raw.orgId,0])};
 assert(!closure.admin.eq(closure.member)&&!closure.admin.isZero()&&!closure.member.isZero());

 const genesis=(await rr('eth_getBlockByNumber',['0x0',false])).hash;
 const tip=await rr('eth_getBlockByNumber',['latest',false]),epoch=BigInt(tip.timestamp)/604800n;
 const now=Date.now(),expiry=Math.min(now+60*60000,Number((epoch+1n)*604800000n-1n));
 const people=S.PERSONAS.slice(0,3).map(([id,persona])=>({id,persona,address:raw.actors[id]}));
 const profileBase=path.join(tmp,'profiles');fs.mkdirSync(profileBase,{mode:0o700});
 const actors={};
 for(const [i,a] of people.entries()){
   // Only the documented local Anvil test keys; never sign outside chain 31337.
   const wallet=ethers.Wallet.fromMnemonic('test test test test test test test test test test test junk',`m/44'/60'/0'/0/${i+1}`);
   assert.equal(wallet.address.toLowerCase(),a.address.toLowerCase());
   const home=path.join(profileBase,a.id);fs.mkdirSync(home,{mode:0o700});const profile=path.join(home,'.env');
   fs.writeFileSync(profile,`POP_PRIVATE_KEY=${wallet.privateKey}\nPOP_ADDRESS=${wallet.address}\nPOP_DEFAULT_CHAIN=31337\nPOP_ORG_ID=${raw.orgId}\n`,{mode:0o600,flag:'wx'});
   actors[a.id]={address:a.address,profile,initialNonce:BigInt(await rr('eth_getTransactionCount',[a.address,'latest'])).toString()};
 }
 const fresh=(name,modify=x=>x)=>{
  const state=path.join(tmp,name);
  const cp=S.createState(state,S.newConfig({identities:people,limits:{maxProjects:1,maxWallMs:180000,maxActions:16}}));
  const m=modify({version:1,purpose:'argus2-bounded-research',releaseSource:REVIEWED_RELEASE.source,
   configHash:cp.configHash,runId:cp.config.runId,chainId:31337,rpc:rpcUrl,genesisHash:genesis,orgId:raw.orgId,registry,modules,actors,
   limits:{notBeforeMs:now-1000,expiresAtMs:expiry,maxActions:16,maxProjects:1,taskPayoutRaw:'1000000000000000000',maxTxGas:8_000_000,voteExecuteGas:1_500_000,maxFeePerGasWei:'3000000000',maxPriorityFeePerGasWei:'1000000000',maxTotalGasWei:'100000000000000000',maxActorGasWei:'40000000000000000',confirmations:1},
   metadataPolicy:'fixed-labels-and-digest-only-no-publication',bootstrapFinalizations:[],issuance:{epoch:epoch.toString(),epochCapRaw:'10000000000000000000',delegatedCapRaw:'2000000000000000000',initialUsedRaw:'0'}});
  return {state,cp,m};
 };
 const f=fresh('good');
 mainState=f.state;mainManifest=f.m;
 differentActor=people[0].address;
 const fixtureProvider=new FixtureProvider();
 let calls=0;
 const provider={label:'independent-fixture',async generate(request,opts){calls++;assert(!JSON.stringify(request.system).includes(profileBase));assert(!JSON.stringify(request.input).includes(profileBase));return fixtureProvider.generate(request,opts)}};
 await test('read-only scope check uses actual candidate static contracts without key/profile access',async()=>{
  const missing=fresh('public-only',m=>({...m,actors:Object.fromEntries(Object.entries(m.actors).map(([a,s])=>[a,{...s,profile:path.join(tmp,'nonexistent',a,'.env')}]))}));
  const start=count.send;
  const r=await checkLiveScope(missing.state,missing.m,{test:true});assert.equal(r.status,'read-only-verified');
  assert.equal(count.send,start);assert(!fs.existsSync(path.join(missing.state,'live-chain-evidence.json')));
 });
 await test('prepare fresh manifest captures actual bindings with absent wallet profiles, no key access or writes',async()=>{
  const x=fresh('prepare');
  const seed={chainId:31337,rpc:rpcUrl,orgId:raw.orgId,registry:registry.proxy,actors:Object.fromEntries(Object.entries(actors).map(([a,v])=>[a,{address:v.address,profile:path.join(tmp,'absent-prepare',a,'.env')}])),limits:x.m.limits,bootstrapFinalizations:[]};
  const start=count.send,r=await prepareLiveManifest(x.state,seed,{test:true});
  assert.equal(r.approval,manifestApproval(r.manifest));assert.deepEqual(r.manifest.modules,modules);assert.equal(r.check.chainId,31337);assert.equal(count.send,start);
  assert(!fs.existsSync(path.join(x.state,'live-chain-evidence.json')));
  const requests=count.requests;await assert.rejects(prepareLiveManifest(x.state,{...seed,apiKey:'fixture-no-secret'},{test:true}),/Unexpected seed/);assert.equal(count.requests,requests);
 });
 await test('explicit owner digest mismatch and raw write method on read-only RPC block before send',async()=>{
  const start=count.requests;
  assert.throws(()=>makeLiveTransport(f.m,{test:true,explicitExecute:false,approveManifest:manifestApproval(f.m)}),/Explicit owner/);
  assert.throws(()=>makeLiveTransport(f.m,{test:true,explicitExecute:true,approveManifest:'wrong'}),/Explicit owner/);
  await assert.rejects(rpc.call('eth_sendRawTransaction',['0x']),/allowlisted/);
  assert.equal(count.requests,start);assert.equal(count.send,0);
 });
 await test('wrong chain/genesis/runtime hash or mismatched actor refused read-only',async()=>{
  const start=count.send;
  assert.throws(()=>validateLiveManifest({...f.m,chainId:100},f.cp,{test:true}),/Gnosis|Anvil|chain/);
  await assert.rejects(checkLiveScope(f.state,{...f.m,genesisHash:'0x'+'1'.repeat(64)},{test:true}),/Genesis/);
  const bad={...f.m,modules:{...modules,executor:{...modules.executor,implementationCodeHash:'0x'+'2'.repeat(64)}}};
  await assert.rejects(checkLiveScope(f.state,bad,{test:true}),/code hash changed/);
  const badActor={...f.m,actors:{...actors,argus_researcher:{...actors.argus_researcher,address:'0x0000000000000000000000000000000000000001'}}};
  assert.throws(()=>validateLiveManifest(badActor,f.cp,{test:true}),/Actor address/);
  assert.equal(count.send,start);
 });
 await test('mirror mode and missing PT v10 capability cannot pass scope even if code hash bindings unchanged',async()=>{
  const start=count.send;mode='mirror';
  await assert.rejects(checkLiveScope(f.state,f.m,{test:true}),/STATIC|mirror/i);
  mode='no-issuance';await assert.rejects(checkLiveScope(f.state,f.m,{test:true}),/RPC eth_call|issuance/i);
  mode='normal';assert.equal(count.send,start);
 });
 for(const [fault,regex] of [
  ['closure-dd',/Unexpected direct-democracy poll/],
  ['closure-pt-education',/Unexpected direct-democracy poll, education module or manual PT request/],
  ['closure-pt-request',/Unexpected direct-democracy poll, education module or manual PT request/],
  ['closure-qj',/unexpected privileged subjects/],
  ['closure-edu-create',/unexpected privileged subjects/],
  ['closure-edu-member',/unexpected privileged subjects/],
  ['closure-admin-vouch',/ADMIN must be closed/]
 ])await test(fault+' rejected before inference or signing',async()=>{
   const x=fresh(fault),before=calls,start=count.send;mode=fault;
   try{
    await assert.rejects(checkLiveScope(x.state,x.m,{test:true}),regex);
    const r=await runLiveCooperative(x.state,x.m,provider,q(x.m));
    assert.match(r.reason,/blocked/);assert.equal(calls,before);assert.equal(count.send,start);
   }finally{mode='normal'}
 });
 await test('nonce drift fails closed before inference/signature',async()=>{
  mode='nonce-drift';const start=count.send,before=calls;
  const outcome=await runLiveCooperative(f.state,f.m,provider,q(f.m));
  assert.match(outcome.reason,/blocked/);assert.equal(calls,before);assert.equal(count.send,start);mode='normal';
  // A transport may have persisted an empty evidence with same manifest digest.
 });
 await test('expired manifest is rejected and no new inference',async()=>{
  const expired={...f.m,limits:{...f.m.limits,notBeforeMs:now-10000,expiresAtMs:now-1}};
  const start=count.send,before=calls;
  await assert.rejects(runLiveCooperative(f.state,expired,provider,q(expired)),/authorization|valid|expired/i);
  assert.equal(count.send,start);assert.equal(calls,before);
 });
 await test('sub-minimum approved gas budget prevents signing/broadcast',async()=>{
  const low=fresh('gas-cap',m=>({...m,limits:{...m.limits,maxTotalGasWei:'1',maxActorGasWei:'1'}}));
  const start=count.send;
  const outcome=await runLiveCooperative(low.state,low.m,provider,q(low.m));
  assert.match(outcome.reason,/blocked/);assert.equal(count.send,start);
  const e=loadEvidence(low.state,S.loadState(low.state),low.m);assert.equal(e.pending,null);assert.equal(e.records.length,0);
 });
 await test('symlinked wallet profile cannot sign or send, pending stays unconfirmed',async()=>{
  const badHome=path.join(tmp,'bad-profile');fs.mkdirSync(badHome,{mode:0o700});
  const badProfile=path.join(badHome,'.env');fs.symlinkSync(actors.argus_researcher.profile,badProfile);
  const bad=fresh('bad-profile-state',m=>({...m,actors:{...actors,argus_researcher:{...actors.argus_researcher,profile:badProfile}}}));
  const start=count.send;
  const r=await runLiveCooperative(bad.state,bad.m,provider,q(bad.m));
  assert.match(r.reason,/uncertain|blocked/i);assert.equal(count.send,start);
  const e=loadEvidence(bad.state,S.loadState(bad.state),bad.m);assert(e.pending);assert(!e.pending.computedHash);
  assert.equal(e.records.length,0);
 });
 const snap=await rr('evm_snapshot');assert(snap);
 await test('actual signed EOA: forwarded transaction with lost acknowledgement reconciles exactly once',async()=>{
  mode='landed-ack-lost';
  const startSend=count.send,startForward=count.forwarded,startCalls=calls;
  const r=await runLiveCooperative(f.state,f.m,provider,q(f.m));
  const e=loadEvidence(f.state,S.loadState(f.state),f.m);
  assert.equal(count.send,startSend+1);assert.equal(count.forwarded,startForward+1);
  assert.equal(calls,startCalls+1);assert.equal(e.pending,null,'pending must reconcile after landed receipt');assert.equal(e.records.length,1);
  assert.match(r.reason,/step-limit|verified/);
  const rec=e.records[0],tx=await rr('eth_getTransactionByHash',[rec.txHash]),receipt=await rr('eth_getTransactionReceipt',[rec.txHash]);
  assert.equal(receipt.status,'0x1');assert.equal(tx.value,'0x0');assert.equal(tx.from.toLowerCase(),people[0].address.toLowerCase());assert.equal(tx.to.toLowerCase(),raw.modules.voting.toLowerCase());
  assert.equal(BigInt(tx.nonce),BigInt(actors.argus_researcher.initialNonce));assert.equal(BigInt(tx.chainId),31337n);assert.equal(BigInt(tx.type),2n);
  assert.equal(BigInt(rec.actualGasWei),BigInt(receipt.gasUsed)*BigInt(receipt.effectiveGasPrice));assert(BigInt(rec.actualGasWei)<=BigInt(rec.reservedGasWei));
  const hvAbi=JSON.parse(fs.readFileSync(path.join(process.env.ARGUS_FOUNDRY_OUT||'/tmp/argus-protocol-out','HybridVoting.sol/HybridVoting.json'))).abi;
  const dec=new ethers.utils.Interface(hvAbi).parseTransaction({data:tx.input,value:0});assert.equal(dec.name,'createProposal');
  assert(ethers.utils.toUtf8String(dec.args[0]).includes('Argus II project'));assert(!ethers.utils.toUtf8String(dec.args[0]).includes('Portable inference receipts'));
  const journal=path.join(path.dirname(actors.argus_researcher.profile),'submissions',`31337-${people[0].address.toLowerCase()}.json`);
  assert.equal(S.readJson(journal).phase,'succeeded');assert.equal(S.readJson(journal).computedHash.toLowerCase(),rec.txHash.toLowerCase());
 });
 await test('cryptographic transaction rehash detects forged RPC signature despite same hash/from fields',async()=>{
   mode='tamper-signature';const start=count.send;
   await assert.rejects(checkLiveScope(f.state,f.m,{test:true}),/Signed transaction hash|recovered actor|signature/i);assert.equal(count.send,start);mode='normal';
 });
 await test('pinned receipt snapshot detects reorg on uncached tip recheck',async()=>{
   mode='tamper-snapshot';blockReads=new Map();const start=count.send;
   await assert.rejects(checkLiveScope(f.state,f.m,{test:true}),/snapshot reorged|canonical/i);assert.equal(count.send,start);mode='normal';
 });
 await test('second action signed but lost before forwarding remains uncertain and never auto-retries',async()=>{
  mode='drop-before-forward';
  const start=count.send,forwarded=count.forwarded,before=calls;
  const nonce=BigInt(await rr('eth_getTransactionCount',[people[0].address,'latest']));
  const r=await runLiveCooperative(f.state,f.m,provider,q(f.m));
  assert.match(r.reason,/uncertain-live-submission-no-retry|live-reconciliation-failed-no-retry/);
  const e=loadEvidence(f.state,S.loadState(f.state),f.m);
  assert.equal(e.records.length,1);assert(e.pending.computedHash);assert.equal(count.send,start+1);assert.equal(count.forwarded,forwarded);
  assert.equal(calls,before+1);assert.equal(BigInt(await rr('eth_getTransactionCount',[people[0].address,'latest'])),nonce);
  assert.equal(await rr('eth_getTransactionReceipt',[e.pending.computedHash]),null);
  mode='normal';
  const again=await runLiveCooperative(f.state,f.m,provider,q(f.m));
  assert.match(again.reason,/uncertain-live-submission-no-retry/);assert.equal(count.send,start+1);assert.equal(calls,before+1);
 });
 await test('live-bound checkpoint disallows standalone inference; portable pending evidence still blocks replay',async()=>{
  const before=calls,start=count.send;
  await assert.rejects(standaloneRun(f.state,provider,{steps:1}),/Live-bound state/);
  const file=path.join(tmp,'pending-export.json'),target=path.join(tmp,'pending-restored');
  await S.exportState(f.state,file);S.importState(file,target,C.replay);
  assert.deepEqual(loadEvidence(target,S.loadState(target),f.m),loadEvidence(f.state,S.loadState(f.state),f.m));
  const r=await runLiveCooperative(target,f.m,provider,q(f.m));
  assert.match(r.reason,/uncertain-live-submission-no-retry|live-reconciliation-failed-no-retry/);assert.equal(count.send,start);assert.equal(calls,before);
 });
 await test('STOP after uncertain transaction blocks any inference or raw submission',async()=>{
  S.stop(f.state);const before=calls,start=count.send;
  const r=await runLiveCooperative(f.state,f.m,provider,q(f.m));
  assert.equal(r.reason,'owner-stopped');assert.equal(calls,before);assert.equal(count.send,start);
  const c=await checkLiveScope(f.state,f.m,{test:true});assert.equal(c.status,'blocked');
 });
 await test('canonical block rollback invalidates confirmed prior receipt before any send',async()=>{
  assert.equal(await rr('evm_revert',[snap]),true);
  const start=count.send;
  await assert.rejects(checkLiveScope(f.state,f.m,{test:true}),/receipt|transaction|canonical|unavailable|prefix/i);
  assert.equal(count.send,start);
 });
 console.log(JSON.stringify({passed,failed,count,providerCalls:calls}));
}finally{proxy.closeAllConnections?.();await new Promise(r=>proxy.close(r));fs.rmSync(tmp,{recursive:true,force:true});}
process.exitCode=failed?1:0;
