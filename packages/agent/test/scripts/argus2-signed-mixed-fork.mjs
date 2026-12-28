// Same-session signed research against a DISPOSABLE, post-bootstrap local
// Anvil fork of reviewed mixed-release Gnosis state. Never connect a production
// signer or endpoint. The independent wrapper owns read-only upstream relay,
// fixture genesis, reviewed org-local pin and setup finalization.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { createState,newConfig,PERSONAS,loadState,readJson,exportState,importState,stop } from '../../scripts/argus2/state.mjs';
import { replay } from '../../scripts/argus2/cooperative.mjs';
import { ScopedRpc,preflightLive } from '../../scripts/argus2/live-scope.mjs';
import { prepareLiveManifest } from '../../scripts/argus2/live-prepare.mjs';
import { runLiveCooperative,checkLiveScope } from '../../scripts/argus2/live-transport.mjs';
import { FixtureProvider } from '../../scripts/argus2/providers.mjs';
import { loadEvidence,reconcilePending } from '../../scripts/argus2/live-evidence.mjs';

const input=readJson(process.env.ARGUS_FIXTURE_MANIFEST);
assert.equal(Object.keys(input).sort().join(','),'actors,bootstrapFinalizations,chainId,orgId,registry,rpc,sourceBlock,sourceBlockHash','Explicit public test fixture fields only');
assert.equal(input.chainId,31337);
assert.match(input.rpc,/^http:\/\/127\.0\.0\.1:[0-9]+\/$/);
assert(Number.isSafeInteger(input.sourceBlock)&&input.sourceBlock>0,'Reviewed source fork block required');
assert(Array.isArray(input.bootstrapFinalizations)&&input.bootstrapFinalizations.length===1,'Only one completed reviewed setup ballot before fresh research');
const rpc=new ScopedRpc(input.rpc,{test:true,deadline:Date.now()+900_000});
assert.equal(BigInt(await rpc.call('eth_chainId')),31337n);
assert.match(await rpc.call('web3_clientVersion'),/anvil/i);
assert.match(input.sourceBlockHash,/^0x[0-9a-f]{64}$/i);
const source=await rpc.call('eth_getBlockByNumber',[ethers.utils.hexValue(input.sourceBlock),false]);
assert.equal(source.hash.toLowerCase(),input.sourceBlockHash.toLowerCase(),'Pinned upstream source block identity');
const V=new ethers.utils.Interface(['function proposalsCount() view returns(uint256)','function proposalEndTimestamp(uint256) view returns(uint64)','function bindingTiming() view returns(uint32,uint32,uint32)']);
let seq=0;
async function fixtureTime(method,params=[]){
 assert(['evm_mine','evm_increaseTime'].includes(method),'Only independent local fixture clock control');
 const response=await fetch(input.rpc,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++seq,method,params})});
 const answer=await response.json();assert(!answer.error,'Fixture clock operation failed');return answer.result;
}
const readVote=async(voting,name,args=[])=>V.decodeFunctionResult(name,await rpc.call('eth_call',[{to:voting,data:V.encodeFunctionData(name,args)},'latest']));
const base=fs.mkdtempSync(path.join(os.tmpdir(),'argus2-mixed-fork-signed-'));
try{
 // These high-index public, disposable test identities must be independently seeded during
 // disposable local fixture setup. Never derive or inspect user credentials.
 const actorSpecs={},identities=[];
 for(const [i,[id,persona]] of PERSONAS.slice(0,3).entries()){
  const wallet=ethers.Wallet.fromMnemonic('test test test test test test test test test test test junk',`m/44'/60'/0'/0/${100001+i}`);
  assert.equal(input.actors[id].toLowerCase(),wallet.address.toLowerCase(),'Require known disposable test account');
  const home=path.join(base,id);fs.mkdirSync(home,{mode:0o700});
  const profile=path.join(home,'.env');
  fs.writeFileSync(profile,`POP_PRIVATE_KEY=${wallet.privateKey}\nPOP_ADDRESS=${wallet.address}\nPOP_DEFAULT_CHAIN=31337\nPOP_ORG_ID=${input.orgId}\n`,{mode:0o600,flag:'wx'});
  actorSpecs[id]={address:wallet.address,profile};identities.push({id,persona,address:wallet.address});
 }
 const dir=path.join(base,'state'),cp=createState(dir,newConfig({identities,limits:{maxProjects:2,maxActions:32,maxProviderCalls:30,maxWallMs:900_000}}));
 // Only here may the independent test harness mine extra confirmations.
 await fixtureTime('evm_mine');
 const tip=await rpc.call('eth_getBlockByNumber',['latest',false]),now=Date.now(),epoch=BigInt(tip.timestamp)/604800n;
 const expiry=Math.min(now+2*60*60_000,Number((epoch+1n)*604800000n-1n));
 const baseFee=BigInt(tip.baseFeePerGas),priority=1_000_000_000n,fee=baseFee*2n+priority>3_000_000_000n?baseFee*2n+priority:3_000_000_000n;
 const seed={chainId:31337,rpc:input.rpc,orgId:input.orgId,registry:input.registry,actors:actorSpecs,bootstrapFinalizations:input.bootstrapFinalizations,
  limits:{notBeforeMs:now-1000,expiresAtMs:expiry,maxActions:32,maxProjects:2,taskPayoutRaw:'1000000000000000000',maxTxGas:8_000_000,voteExecuteGas:2_000_000,maxFeePerGasWei:fee.toString(),maxPriorityFeePerGasWei:priority.toString(),maxTotalGasWei:'500000000000000000',maxActorGasWei:'200000000000000000',confirmations:2}};
 const prepared=await prepareLiveManifest(dir,seed,{test:true,deadline:Date.now()+120_000});
 const m=prepared.manifest,options={test:true,explicitExecute:true,approveManifest:prepared.approval,steps:32};
 assert.equal(prepared.check.check,'read-only'); // evidence, not approval.
 assert.equal((await checkLiveScope(dir,m,{test:true})).status,'read-only-verified');
 await assert.rejects(checkLiveScope(dir,{...m,bootstrapFinalizations:[]},{test:true}),/outside proposal|confirmed proposal/);
 const wrongSetup=structuredClone(m);wrongSetup.bootstrapFinalizations[0].blockHash='0x'+'99'.repeat(32);
 await assert.rejects(checkLiveScope(dir,wrongSetup,{test:true}),/setup finalization receipt differs/);
 assert.equal(loadState(dir).events.length,0,'Read-only setup negatives never generate research');
 const voting=m.modules.voting.proxy;
 assert((await readVote(voting,'proposalsCount'))[0].eq(1));
 const [min,delay,window]=await readVote(voting,'bindingTiming');
 assert.equal(Number(min),10);assert(Number(delay)>0&&Number(window)>0);
 console.log(JSON.stringify({sourceBlock:input.sourceBlock,setupFinalizations:m.bootstrapFinalizations.length,reviewSeconds:Number(delay),windowSeconds:Number(window),profileCount:Object.keys(m.actors).length,scope:'read-only-verified'}));
 let confirmationWaits=0,voteWaits=0,reviewWaits=0,outcome;
 const start=Date.now();
 for(let i=0;i<100;i++){
  outcome=await runLiveCooperative(dir,m,new FixtureProvider(),options);
  if(outcome.reason==='quiescent-bounded-local-signed-receipts-verified')break;
  if(outcome.reason==='uncertain-live-submission-no-retry'&&outcome.evidence?.pending?.computedHash){
   const receipt=await rpc.call('eth_getTransactionReceipt',[outcome.evidence.pending.computedHash]);
   assert(receipt&&receipt.status==='0x1','Known pending must have actually landed in disposable fork');
   if(confirmationWaits===0){
    const cpBefore=loadState(dir),nonceBefore=await rpc.call('eth_getTransactionCount',[m.actors[outcome.evidence.pending.actor].address,'latest']);
    const blocked=await runLiveCooperative(dir,m,new FixtureProvider(),options);
    assert.equal(blocked.reason,'uncertain-live-submission-no-retry');
    assert.equal(loadState(dir).events.length,cpBefore.events.length);
    assert.equal(blocked.evidence.pending.computedHash,outcome.evidence.pending.computedHash);
    assert.equal(await rpc.call('eth_getTransactionCount',[m.actors[outcome.evidence.pending.actor].address,'latest']),nonceBefore);
   }
   confirmationWaits++;await fixtureTime('evm_mine');continue;
  }
  if(outcome.reason==='awaiting-real-vote-close'){
   voteWaits++;
   const e=outcome.evidence,p=e.records.filter(r=>r.kind==='project.propose').at(-1);
   const [end]=await readVote(voting,'proposalEndTimestamp',[p.proposalId]);
   let nowTs=Number(BigInt((await rpc.call('eth_getBlockByNumber',['latest',false])).timestamp));
   const beforeReview=Number(end)+1;
   if(nowTs<beforeReview)await fixtureTime('evm_increaseTime',[beforeReview-nowTs]);
   await fixtureTime('evm_mine');
   // Expired vote but review window has not elapsed: independent proof no
   // action or extra inference may occur before on-chain configured delay.
   nowTs=Number(BigInt((await rpc.call('eth_getBlockByNumber',['latest',false])).timestamp));
   if(nowTs<Number(end)+Number(delay)+1){
    const eventCount=loadState(dir).events.length;
    const waiting=await runLiveCooperative(dir,m,new FixtureProvider(),options);
    assert.equal(waiting.reason,'awaiting-real-vote-close');assert.equal(loadState(dir).events.length,eventCount);assert.equal(waiting.evidence.pending,null);
    reviewWaits++;
    await fixtureTime('evm_increaseTime',[Number(end)+Number(delay)+1-nowTs]);await fixtureTime('evm_mine');
   }
   continue;
  }
  console.log(JSON.stringify({failedReason:outcome.reason,signerStage:outcome.signerStage,records:outcome.evidence?.records?.length,hasSigned:!!outcome.evidence?.pending?.computedHash}));
  failDiagnostic(outcome);
  // Disposable read-only diagnostics distinguish a structural gate from a
  // nested fork RPC timeout without changing/retrying any signed operation.
  const current=loadState(dir),e=outcome.evidence;
  if(e?.pending?.computedHash){try{console.log(JSON.stringify({readOnlyPendingCheck:!!await reconcilePending(rpc,m,current,e,Date.now()+30_000)}));}catch(error){console.log('Local pending check: '+error.message);}}
  else if(e&&!e.pending){try{await preflightLive(rpc,m,current,e.records,{test:true});console.log('Local scope recheck passed');}catch(error){console.log('Local scope check: '+error.message);}}
  throw Error('Mixed-release fork signed lifecycle blocked');
 }
 assert.equal(outcome.reason,'quiescent-bounded-local-signed-receipts-verified');
 const end=loadEvidence(dir,loadState(dir),m);
 assert.equal(end.records.length,22);assert.equal(end.pending,null);
 assert.equal(new Set(end.records.map(r=>r.txHash)).size,22);
 assert.equal(end.records.filter(r=>r.awarded).length,2);
 assert.deepEqual(end.records.filter(r=>r.kind==='project.propose').map(r=>r.proposalId),['1','2']);
 assert.deepEqual(end.records.filter(r=>r.kind==='vote.execute').map(r=>BigInt(r.projectId)),[0n,1n]);
 assert.equal(confirmationWaits,22);assert.equal(voteWaits,2);assert.equal(reviewWaits,2);
 for(const [a,spec] of Object.entries(m.actors)){
  const journalPath=path.join(path.dirname(spec.profile),'submissions',`31337-${spec.address.toLowerCase()}.json`);
  assert.equal(readJson(journalPath).phase,'succeeded');
  assert.equal(BigInt(await rpc.call('eth_getTransactionCount',[spec.address,'latest'])),BigInt(spec.initialNonce)+BigInt(end.records.filter(r=>r.actor===a).length));
 }
 const file=path.join(base,'export.json'),restored=path.join(base,'restored');await exportState(dir,file);importState(file,restored,replay);
 assert.deepEqual(loadEvidence(restored,loadState(restored),m),end);
 assert.equal((await checkLiveScope(restored,m,{test:true})).status,'read-only-verified');
 stop(restored);assert.equal((await runLiveCooperative(restored,m,new FixtureProvider(),options)).reason,'owner-stopped');
 console.log(JSON.stringify({result:'MIXED RELEASE SIGNED FORK PASS',signedReceipts:end.records.length,distinctTransactions:new Set(end.records.map(r=>r.txHash)).size,awards:2,confirmationWaits,voteWaits,reviewWaits,actualTestNativeWei:end.records.reduce((x,r)=>x+BigInt(r.actualGasWei??0),0n).toString(),wallMs:Date.now()-start,scope:'disposable local fork only'}));
}finally{fs.rmSync(base,{recursive:true,force:true});}
function failDiagnostic(outcome){
 // Only bounded public stage labels, no profile paths, raw tx or keys.
 if(outcome.evidence?.pending)console.log(JSON.stringify({pendingKind:outcome.evidence.pending.kind,actor:outcome.evidence.pending.actor}));
}
