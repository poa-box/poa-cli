// Private subprocess: one scoped actor profile, one deterministic POP action.
// Never import this from the provider or expose it as a model tool. The host
// sends only the approved manifest/state reference, not arbitrary tx calldata.
import fs from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
import { loadEnvFiles } from '@poa-box/cli/lib/env-load';
import { createSigner } from '@poa-box/cli/lib/signer';
import { acquireSubmissionLock,loadSubmission,startSubmission,transitionJournal } from '@poa-box/cli/lib/submission-recovery';
import { createRequire } from 'node:module';
// Resolve the exact core dependency used by the installed CLI, not an
// independently versioned ambient recovery implementation.
const require=createRequire(import.meta.url);
const {submissionIntentKey}=createRequire(require.resolve('@poa-box/cli/lib/submission-recovery'))('@poa-box/core/execute/recovery');
import { loadState } from './state.mjs';
import { assert,eq,isHash,manifestApproval,validateLiveManifest,ScopedRpc,preflightLive } from './live-scope.mjs';
import { loadEvidence,persistEvidence,checkPendingForSigner,stopCheck,reconcilePending } from './live-evidence.mjs';

function validateProfile(spec,m,{settle=false}={}){
 const home=path.dirname(spec.profile), uid=process.getuid?.();
 const h=fs.lstatSync(home), p=fs.lstatSync(spec.profile);
 assert(uid!==undefined&&h.uid===uid&&p.uid===uid&&h.isDirectory()&&p.isFile()&&!(h.mode&0o077)&&!(p.mode&0o077)&&fs.realpathSync(home)===home&&fs.realpathSync(spec.profile)===spec.profile,'Explicit private actor profile required (0700 directory, 0600 regular .env, no symlink)');
 process.env.POP_AGENT_HOME=home;
 if(settle)return;
 process.env.POP_ENV_FILE=spec.profile;
 loadEnvFiles();
 assert(process.env.POP_DEFAULT_CHAIN===String(m.chainId)&&eq(process.env.POP_ADDRESS,spec.address)&&eq(process.env.POP_ORG_ID,m.orgId)&&process.env.POP_AGENT_HOME===home,'Explicit actor profile does not exactly bind approved address, chain, organization and private journal home');
 assert(process.env.POP_READONLY!=='1','Explicit actor profile is read-only');
}
function sameJournal(record,pending,m){
 return record&&record.scope.chainId===m.chainId&&eq(record.scope.accountAddress,m.actors[pending.actor].address)&&record.kind==='transaction'&&record.nonce===pending.nonce&&eq(record.computedHash,pending.computedHash)&&(!record.txHash||eq(record.txHash,pending.computedHash))&&!record.authorizationKey&&eq(record.scope.intentKey,submissionIntentKey([{to:pending.built.tx.to,data:pending.built.tx.data,value:'0'}]));
}

async function main(){
 // Parent supplies a small JSON request by stdin; all output is fixed public
 // status only. Even error stacks from libraries could contain secrets.
 const request=JSON.parse(fs.readFileSync(0,'utf8'));
 const {dir,manifest:m,approval,test,deadline,mode}=request;
 assert(Object.keys(request).sort().join(',')==='approval,deadline,dir,manifest,mode,test'&&typeof test==='boolean'&&['submit','settle'].includes(mode)&&Number.isSafeInteger(deadline)&&path.isAbsolute(dir),'Invalid scoped signer request');
 assert(fs.existsSync(path.join(dir,'.run-lock')),'Scoped signer requires host state lock');
 const cp=loadState(dir);validateLiveManifest(m,cp,{test});
 assert(approval===manifestApproval(m),'Owner-reviewed manifest digest required');
 const e=loadEvidence(dir,cp,m);const pending=e.pending;
 assert(pending,'No pending research action');
 const spec=m.actors[pending.actor];
 // RPC is deliberately instantiated before any credential loading. No
 // provider-level transaction method or sponsored fallback is used.
 const rpc=new ScopedRpc(m.rpc,{test,deadline,allowRawSend:mode==='submit'});
 if(mode==='settle'){
  assert(pending.computedHash,'Missing signed transaction hash');
  const confirmed=await reconcilePending(rpc,m,cp,e,deadline);
  assert(confirmed,'Canonical confirmation not yet available');
  // Settlement needs only the existing private profile directory/journal.
  // No signer/key loading at all for this operation.
  validateProfile(spec,m,{settle:true});
  const release=acquireSubmissionLock(m.chainId,spec.address);
  try{
   const record=loadSubmission(m.chainId,spec.address);
   assert(sameJournal(record,pending,m),'Durable signer journal differs; use explicit owner reconciliation');
   assert(['submitting','submitted','unresolved','succeeded'].includes(record.phase),'Unexpected durable signer journal phase');
   if(record.phase!=='succeeded')transitionJournal(record,{type:'settle',status:'succeeded'});
   return {status:'settled',txHash:pending.computedHash};
  }finally{release();}
 }
 const p=await checkPendingForSigner(dir,m,cp,e,rpc,{test,deadline});
 validateProfile(spec,m,{settle:true});
 const release=acquireSubmissionLock(m.chainId,spec.address);
 let journal;let stage='journal-precheck';
 try{
  // Block unresolved earlier submissions before reading/constructing key.
  const prior=loadSubmission(m.chainId,spec.address);
  assert(!prior||['succeeded','failed','replaced','aborted'].includes(prior.phase),'Actor has unresolved CLI submission');
  validateProfile(spec,m);
  stage='signer';
  const {signer,address}=createSigner({chainId:m.chainId,rpcUrl:m.rpc,allowCustomChain:test});
  assert(eq(address,spec.address),'Actor key does not match reviewed address');
  const tx={chainId:m.chainId,type:2,to:p.built.tx.to,data:p.built.tx.data,value:0,
   nonce:Number(BigInt(p.nonce)),gasLimit:p.gasLimit,maxFeePerGas:p.maxFeePerGasWei,maxPriorityFeePerGas:p.maxPriorityFeePerGasWei,accessList:[]};
  // Do not sign/submit if another process used the dedicated actor or a
  // production binding changed while the profile was loaded.
  stage='scope-recheck';
  const binding=await preflightLive(rpc,m,cp,e.records,{test});
  stopCheck(dir,m,deadline);
  stage='journal-start';
  journal=startSubmission(m.chainId,address,{to:tx.to,data:tx.data,value:'0'});
  journal=transitionJournal(journal,{type:'signing'});
  stage='signature';
  const raw=await signer.signTransaction(tx);
  const parsed=ethers.utils.parseTransaction(raw),computedHash=ethers.utils.keccak256(raw);
  assert(isHash(computedHash)&&eq(parsed.from,address)&&eq(parsed.to,tx.to)&&eq(parsed.data,tx.data)&&parsed.value.isZero()&&parsed.type===2&&parsed.chainId===m.chainId&&parsed.nonce===tx.nonce&&parsed.gasLimit.eq(tx.gasLimit)&&parsed.maxFeePerGas.eq(tx.maxFeePerGas)&&parsed.maxPriorityFeePerGas.eq(tx.maxPriorityFeePerGas)&&parsed.accessList.length===0,'Signed envelope differs from reviewed action');
  stage='journal-prepare';
  journal=transitionJournal(journal,{type:'prepare',kind:'transaction',nonce:p.nonce,callKey:journal.scope.intentKey,computedHash,fromBlock:BigInt(binding.block).toString()});
  // Persist BOTH hashes before a single possible broadcast. A crash after
  // this point cannot cause a replay, even if the RPC acknowledgement is lost.
  stage='persist-signed-hash';
  e.pending.computedHash=computedHash;persistEvidence(dir,e);
  stopCheck(dir,m,deadline);
  stage='broadcast';
  journal=transitionJournal(journal,{type:'broadcast'});
  stopCheck(dir,m,deadline);
  stage='send';
  const ack=await rpc.call('eth_sendRawTransaction',[raw]);
  assert(eq(ack,computedHash),'RPC acknowledgement hash differs');
  stage='acknowledge';
  journal=transitionJournal(journal,{type:'acknowledge',txHash:computedHash});
  return {status:'submitted',txHash:computedHash};
 }catch{
  // A state transition or acknowledgement can fail even if the transaction
  // landed. Never resend, replace, refund or silently clear a pending record.
  if(journal&&['submitting','submitted','unresolved'].includes(journal.phase)){
   try{transitionJournal(journal,{type:'unresolved'});}catch{}
  }
  return {status:'blocked',stage};
 }finally{release();}
}
try{
 const result=await main();process.stdout.write(JSON.stringify(result)+'\n');
}catch{
 process.stdout.write('{"status":"blocked"}\n');
}
