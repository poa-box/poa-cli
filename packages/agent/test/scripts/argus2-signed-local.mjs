// Integration harness only: requires argus-local.sh's disposable unforked
// Anvil. No wallet discovery, no remote RPC, no production addresses/keys.
import { REVIEWED_RELEASE } from '../../scripts/argus2/reviewed-release.mjs';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { createState,newConfig,PERSONAS,loadState,readJson,exportState,importState,stop } from '../../scripts/argus2/state.mjs';
import { replay } from '../../scripts/argus2/cooperative.mjs';
import { ScopedRpc,captureContractBinding,manifestApproval,preflightLive,ZERO } from '../../scripts/argus2/live-scope.mjs';
import { checkLiveScope,runLiveCooperative,makeLiveTransport } from '../../scripts/argus2/live-transport.mjs';
import { FixtureProvider } from '../../scripts/argus2/providers.mjs';
import { prepareLiveManifest } from '../../scripts/argus2/live-prepare.mjs';
import { loadEvidence,reconcilePending } from '../../scripts/argus2/live-evidence.mjs';
const raw=readJson(process.env.ARGUS_LOCAL_MANIFEST);
assert.equal(raw.chainId,31337);
const rpc=new ScopedRpc(raw.rpc,{test:true,deadline:Date.now()+900_000});
assert.match(await rpc.call('web3_clientVersion'),/anvil/i);
assert.equal(Number(BigInt(await rpc.call('eth_chainId'))),31337);
assert.equal((await rpc.call('eth_getBlockByNumber',['0x0',false])).hash,raw.genesisHash);
let seq=0; // test fixture setup/time control, never used by host transport.
async function testRpc(method,params=[]){
 assert.match(raw.rpc,/^http:\/\/127\.0\.0\.1:[0-9]+\/$/);
 const response=await fetch(raw.rpc,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++seq,method,params})});
 const result=await response.json();if(result.error)throw Error(method+': '+result.error.message);return result.result;
}
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'argus2-signed-test-'));
const counts={total:0,methods:{}};
const proxy=http.createServer(async(req,res)=>{
 try{const parts=[];for await(const chunk of req)parts.push(chunk);const body=Buffer.concat(parts);const method=JSON.parse(body.toString()).method;counts.total++;counts.methods[method]=(counts.methods[method]??0)+1;
 const response=await fetch(raw.rpc,{method:'POST',headers:{'content-type':'application/json'},body});res.writeHead(response.status,{'content-type':'application/json'});res.end(await response.text());
 }catch{res.writeHead(500);res.end();}
});
await new Promise(r=>proxy.listen(0,'127.0.0.1',r));
const proxyRpc='http://127.0.0.1:'+proxy.address().port+'/';
try {
 const setupBallot=process.env.ARGUS_SIGNED_SETUP_BALLOT==='1';
 const bootstrapFinalizations=[];
 const receiptFor=async txHash=>{let receipt;for(let i=0;i<40;i++){receipt=await rpc.call('eth_getTransactionReceipt',[txHash]);if(receipt)break;await new Promise(r=>setTimeout(r,100));}assert.equal(receipt?.status,'0x1');return receipt;};
 const timing=new ethers.utils.Interface(['function setBindingTiming(uint32,uint32,uint32)']);
 if(setupBallot){
  // Independently exercised real governance setup (disposable test chain
  // only), not an action the research transport may ever propose/execute.
  const V=new ethers.utils.Interface([
   'function createProposal(bytes,bytes32,uint32,uint8,(address target,uint256 value,bytes data)[][],uint256[])',
   'function vote(uint256,uint8[],uint8[])','function announceWinner(uint256)',
   'event ProposalExecuted(uint256 indexed id,uint256 indexed winningIdx,uint256 numCalls)'
  ]);
  const E=new ethers.utils.Interface(['function checkedCall(address,bytes,bytes32) payable']);
  const call=E.encodeFunctionData('checkedCall',[raw.modules.voting,timing.encodeFunctionData('setBindingTiming',[10,0,3600]),ethers.utils.keccak256('0x')]);
  const send=async(actor,method,args)=>receiptFor(await testRpc('eth_sendTransaction',[{from:raw.actors[actor],to:raw.modules.voting,data:V.encodeFunctionData(method,args),gas:'0x1e8480'}]));
  await send('argus_researcher','createProposal',[ethers.utils.toUtf8Bytes('Fixture setup: reviewed finite vote window'),ZERO,10,2,[[[raw.modules.executor,0,call]],[]],[]]);
  await send('argus_researcher','vote',[0,[0],[100]]);
  await send('argus_steward','vote',[0,[0],[100]]);
  await testRpc('evm_increaseTime',[601]);await testRpc('evm_mine',[]);
  const finalized=await send('argus_steward','announceWinner',[0]);
  assert(finalized.logs.some(log=>{try{return V.parseLog(log).name==='ProposalExecuted';}catch{return false;}}),'Actual bootstrap governance execution');
  await testRpc('evm_mine',[]);
  bootstrapFinalizations.push({proposalId:'0',txHash:finalized.transactionHash,blockHash:finalized.blockHash});
 }else{
  // Fixture defaults allow zero window. Test-only impersonation for the
  // portable fresh-genesis benchmark, never real authorization.
  await testRpc('anvil_setBalance',[raw.modules.executor,'0x56bc75e2d63100000']);
  await testRpc('anvil_impersonateAccount',[raw.modules.executor]);
  await receiptFor(await testRpc('eth_sendTransaction',[{from:raw.modules.executor,to:raw.modules.voting,data:timing.encodeFunctionData('setBindingTiming',[10,0,3600])}]));
  await testRpc('anvil_stopImpersonatingAccount',[raw.modules.executor]);
 }
 const logs=await testRpc('eth_getLogs',[{fromBlock:'0x1',toBlock:'latest',topics:[ethers.utils.id('OrgRegistered(bytes32,address,bytes,bytes32)'),raw.orgId]}]);
 assert.equal(logs.length,1,'Unique local registry');
 const dir=path.join(temp,'state'), config=newConfig({identities:PERSONAS.slice(0,3).map(([id,persona])=>({id,persona,address:raw.actors[id]})),limits:{maxProjects:1,maxWallMs:600_000,maxActions:16}});
 const cp=createState(dir,config);
 const actorSpecs={};
 // Only the public, well-known default Anvil TEST mnemonic and accounts
 // generated by this disposable local fixture. Never read host .env or keys.
 for(const [i,a] of cp.config.actors.entries()){
  const wallet=ethers.Wallet.fromMnemonic('test test test test test test test test test test test junk',`m/44'/60'/0'/0/${i+1}`);
  assert.equal(wallet.address.toLowerCase(),a.address.toLowerCase());
  const home=path.join(temp,a.id);fs.mkdirSync(home,{mode:0o700});
  const profile=path.join(home,'.env');
  fs.writeFileSync(profile,`POP_PRIVATE_KEY=${wallet.privateKey}\nPOP_ADDRESS=${wallet.address}\nPOP_DEFAULT_CHAIN=31337\nPOP_ORG_ID=${raw.orgId}\n`,{mode:0o600,flag:'wx'});
  actorSpecs[a.id]={address:a.address,profile,initialNonce:BigInt(await rpc.call('eth_getTransactionCount',[a.address,'latest'])).toString()};
 }
 const modules={};
 for(const [k,v] of Object.entries(raw.modules))modules[k]=await captureContractBinding(rpc,v);
 const registry=await captureContractBinding(rpc,logs[0].address);
 const RI=new ethers.utils.Interface(['function getOrgContract(bytes32,bytes32) view returns(address)']);
 const [dd]=RI.decodeFunctionResult('getOrgContract',await rpc.call('eth_call',[{to:registry.proxy,data:RI.encodeFunctionData('getOrgContract',[raw.orgId,ethers.utils.id('DirectDemocracyVoting')])},'latest']));
 modules.directVoting=await captureContractBinding(rpc,dd);
 const now=Date.now();
 const block=await rpc.call('eth_getBlockByNumber',['latest',false]);
 const epoch=BigInt(block.timestamp)/604800n;
 // Use actual local test clock and a bounded authorization wholly within
 // the current issuance epoch.
 const expiry=Math.min(now+60*60_000,Number((epoch+1n)*604800000n-1n));
 const manifest={version:1,purpose:'argus2-bounded-research',releaseSource:REVIEWED_RELEASE.source,configHash:cp.configHash,runId:cp.config.runId,chainId:31337,rpc:proxyRpc,genesisHash:(await rpc.call('eth_getBlockByNumber',['0x0',false])).hash,orgId:raw.orgId,registry,modules,actors:actorSpecs,limits:{notBeforeMs:now-1000,expiresAtMs:expiry,maxActions:16,maxProjects:1,taskPayoutRaw:'1000000000000000000',maxTxGas:8_000_000,voteExecuteGas:1_500_000,maxFeePerGasWei:'3000000000',maxPriorityFeePerGasWei:'1000000000',maxTotalGasWei:'100000000000000000',maxActorGasWei:'40000000000000000',confirmations:setupBallot?2:1},metadataPolicy:'fixed-labels-and-digest-only-no-publication',bootstrapFinalizations,issuance:{epoch:epoch.toString(),epochCapRaw:'10000000000000000000',delegatedCapRaw:'2000000000000000000',initialUsedRaw:'0'}};
 for(const [k,sig] of [['authority','function subjectCount() view returns(uint256)'],['executor','function pendingCallerChange() view returns(address,uint256,uint256)'],['taskManager','function getLensData(uint8,bytes) view returns(bytes)']]){const I=new ethers.utils.Interface([sig]),f=Object.keys(I.functions)[0],v=await rpc.call('eth_call',[{to:raw.modules[k],data:I.encodeFunctionData(f,k==='taskManager'?[11,'0x']:[])},'latest']);console.log(k+' '+f+' '+JSON.stringify(I.decodeFunctionResult(f,v).map(x=>x.toString())));}
 await preflightLive(rpc,manifest,cp,[],{test:true});
 const seed={chainId:manifest.chainId,rpc:manifest.rpc,orgId:manifest.orgId,registry:manifest.registry.proxy,actors:Object.fromEntries(Object.entries(manifest.actors).map(([k,{address,profile}])=>[k,{address,profile}])),limits:manifest.limits,bootstrapFinalizations:bootstrapFinalizations.map(x=>x.txHash)};
 const prepared=await prepareLiveManifest(dir,seed,{test:true});assert.equal(prepared.approval,manifestApproval(manifest),'Read-only manifest capture matches independent fixture capture');
 assert.equal((await checkLiveScope(dir,manifest,{test:true})).status,'read-only-verified');
 assert.throws(()=>makeLiveTransport(manifest,{test:true}),/Explicit owner/);
 const approval=manifestApproval(manifest),options={test:true,explicitExecute:true,approveManifest:approval,steps:16};
 let confirmationWaits=0;
 const drive=async()=>{
  for(let i=0;i<32;i++){
   const result=await runLiveCooperative(dir,manifest,new FixtureProvider(),options);
   if(!setupBallot||result.reason!=='uncertain-live-submission-no-retry'||!result.evidence?.pending?.computedHash)return result;
   // A second explicit run before enough confirmation depth must not sign,
   // resend or generate another inference even though this tx has landed.
   const receipt=await rpc.call('eth_getTransactionReceipt',[result.evidence.pending.computedHash]);
   assert(receipt&&receipt.status==='0x1');
   if(confirmationWaits===0){
    const sent=counts.methods.eth_sendRawTransaction,events=loadState(dir).events.length;
    const blocked=await runLiveCooperative(dir,manifest,new FixtureProvider(),options);
    assert.equal(blocked.reason,'uncertain-live-submission-no-retry');assert.equal(counts.methods.eth_sendRawTransaction,sent);assert.equal(loadState(dir).events.length,events);
   }
   confirmationWaits++;
   // Only the fixture mine operation supplies the extra test confirmation.
   await testRpc('evm_mine',[]);
  }
  throw Error('Too many explicit confirmation checks');
 };
 const perfStart=Date.now(),rpcStart=counts.total;
 let outcome=await drive();
 console.log(JSON.stringify({reason:outcome.reason,steps:outcome.steps,records:outcome.evidence?.records.length,pending:outcome.evidence?.pending?.eventHash??null,signed:!!outcome.evidence?.pending?.computedHash,stage:outcome.signerStage}));
 if(outcome.reason!=='awaiting-real-vote-close'){
  const pending=outcome.evidence?.pending;
  if(pending?.computedHash){const tx=await rpc.call('eth_getTransactionByHash',[pending.computedHash]);console.log(JSON.stringify({fields:Object.keys(tx),chainId:tx.chainId,type:tx.type,gas:tx.gas,fee:tx.maxFeePerGas,priority:tx.maxPriorityFeePerGas,pendingGas:pending.gasLimit,receiptStatus:(await rpc.call('eth_getTransactionReceipt',[pending.computedHash])).status}));try{console.log(JSON.stringify({manualReconcile:await reconcilePending(rpc,manifest,loadState(dir),outcome.evidence,Date.now()+60_000)}));}catch(error){console.log('local receipt reconcile error: '+error.message);}}
  for(const [a,spec] of Object.entries(actorSpecs)){const journalPath=path.join(path.dirname(spec.profile),'submissions',`31337-${spec.address.toLowerCase()}.json`);console.log(JSON.stringify({actor:a,phase:fs.existsSync(journalPath)?readJson(journalPath).phase:null,nonce:await rpc.call('eth_getTransactionCount',[spec.address,'latest'])}));}
 }
 assert.equal(outcome.reason,'awaiting-real-vote-close');
 assert.equal(outcome.evidence.records.length,4);
 console.log(JSON.stringify({phase:'proposal-and-votes',wallMs:Date.now()-perfStart,rpcCalls:counts.total-rpcStart}));const phase2=Date.now(),phase2Calls=counts.total;
 // Only the independent disposable fixture advances the local test clock,
 // demonstrating the adapter waits for real voting time itself.
 await testRpc('evm_increaseTime',[601]);await testRpc('evm_mine',[]);
 outcome=await drive();
 const end=loadEvidence(dir,loadState(dir),manifest);
 console.log(JSON.stringify({reason:outcome.reason,steps:outcome.steps,records:end.records.length,pending:!!end.pending,awards:end.records.filter(r=>r.awarded).length,nativeGasWei:end.records.reduce((n,r)=>n+BigInt(r.actualGasWei??0),0n).toString()}));
 assert.equal(outcome.reason,'quiescent-bounded-local-signed-receipts-verified');
 assert.equal(end.records.length,11);assert.equal(end.pending,null);
 assert.equal(new Set(end.records.map(r=>r.txHash)).size,11);
 assert.equal(end.records.filter(r=>r.awarded).length,1);
 assert.equal(end.records.find(r=>r.kind==='project.propose').proposalId,setupBallot?'1':'0');
 if(setupBallot)assert.equal(confirmationWaits,11,'Every signed action waits for the second confirmation');
 for(const [a,spec] of Object.entries(actorSpecs)){
  const journalPath=path.join(path.dirname(spec.profile),'submissions',`31337-${spec.address.toLowerCase()}.json`);
  assert.equal(readJson(journalPath).phase,'succeeded');
  assert.equal(BigInt(await rpc.call('eth_getTransactionCount',[spec.address,'latest'])),BigInt(spec.initialNonce)+BigInt(end.records.filter(r=>r.actor===a).length));
 }
 const file=path.join(temp,'export.json'),restored=path.join(temp,'restored');
 await exportState(dir,file);importState(file,restored,replay);
 assert.deepEqual(loadEvidence(restored,loadState(restored),manifest),end);
 assert.equal((await checkLiveScope(restored,manifest,{test:true})).status,'read-only-verified');
 stop(restored);
 const halted=await runLiveCooperative(restored,manifest,new FixtureProvider(),options);
 assert.equal(halted.reason,'owner-stopped');
 console.log(JSON.stringify({phase:'execution-and-task',wallMs:Date.now()-phase2,rpcCalls:counts.total-phase2Calls,normalTotalRpc:counts.total-rpcStart,normalWallMs:Date.now()-perfStart,bootstrapFinalizations:bootstrapFinalizations.length,confirmationWaits,methods:counts.methods}));
 console.log('SIGNED LOCAL INTEGRATION PASS — real EOA transaction, exact receipt and state, CLI journal, export, STOP');
} finally {proxy.closeAllConnections();await new Promise(r=>proxy.close(r));fs.rmSync(temp,{recursive:true,force:true});}
