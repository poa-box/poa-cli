// Private subprocess: one scoped actor profile, one deterministic POP action.
// Never import this from the provider or expose it as a model tool. The host
// sends only the approved manifest/state reference, not arbitrary tx calldata.
import fs from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
import { createSigner } from '@poa-box/cli/lib/signer';
import { acquireSubmissionLock,journalFile,startSubmission,transitionJournal } from '@poa-box/cli/lib/submission-recovery';
import { createRequire } from 'node:module';
// Resolve the exact core dependency used by the installed CLI, not an
// independently versioned ambient recovery implementation.
const require=createRequire(import.meta.url);
const {submissionIntentKey,normalizeSubmissionRecovery}=createRequire(require.resolve('@poa-box/cli/lib/submission-recovery'))('@poa-box/core/execute/recovery');
const {parse:parseEnv}=createRequire(require.resolve('@poa-box/cli/lib/env-load'))('dotenv');
import { loadState,digest } from './state.mjs';
import { assert,eq,isHash,manifestApproval,qty,validateLiveManifest,makeLiveRpc,preflightLive,verifyLiveChainIdentity } from './live-scope.mjs';
import { safeLocalBlocker } from './live-blocker.mjs';
import { loadEvidence,persistEvidence,checkPendingForSigner,stopCheck,reconcilePending,derivePending,verifyLivePrefix,applied } from './live-evidence.mjs';

const MAX_PROFILE_BYTES=65536;
const privateRegular=(p,uid)=>p.uid===uid&&p.isFile()&&p.nlink===1&&!(p.mode&0o077)&&p.size<=MAX_PROFILE_BYTES;
// Parse exactly the already checked inode. Never re-open via loadEnvFiles:
// a replaced path could otherwise redirect the credential read after lstat.
function readPrivateRegular(file,before,uid){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)|(fs.constants.O_NONBLOCK??0));
 try{
  const p=fs.fstatSync(fd);
  assert(privateRegular(p,uid)&&p.dev===before.dev&&p.ino===before.ino&&p.size===before.size,'Actor profile changed during check');
  const raw=Buffer.alloc(p.size+1);let n=0;
  while(n<raw.length){const count=fs.readSync(fd,raw,n,raw.length-n,null);if(!count)break;n+=count;}
  const end=fs.fstatSync(fd);
  assert(n===p.size&&privateRegular(end,uid)&&end.size===p.size&&end.mtimeMs===p.mtimeMs&&end.ctimeMs===p.ctimeMs,'Actor profile changed during check');
  return raw.subarray(0,n);
 }finally{fs.closeSync(fd);}
}
function validateProfile(spec,m,{settle=false}={}){
 const home=path.dirname(spec.profile), uid=process.getuid?.();
 const h=fs.lstatSync(home), p=fs.lstatSync(spec.profile);
 assert(uid!==undefined&&h.uid===uid&&h.isDirectory()&&!(h.mode&0o077)&&privateRegular(p,uid)&&fs.realpathSync(home)===home&&fs.realpathSync(spec.profile)===spec.profile,'Explicit private actor profile required (0700 directory, 0600 regular .env, no links, <=64 KiB)');
 process.env.POP_AGENT_HOME=home;
 if(settle)return;
 const parsed=parseEnv(readPrivateRegular(spec.profile,p,uid));
 assert(parsed.POP_DEFAULT_CHAIN===String(m.chainId)&&eq(parsed.POP_ADDRESS,spec.address)&&eq(parsed.POP_ORG_ID,m.orgId)&&(!parsed.POP_AGENT_HOME||parsed.POP_AGENT_HOME===home),'Explicit actor profile does not exactly bind approved address, chain, organization and private journal home');
 assert(!['1','true'].includes(String(parsed.POP_READONLY).toLowerCase())&&!['1','true'].includes(String(process.env.POP_READONLY).toLowerCase()),'Explicit actor profile is read-only');
 // Only the variables consumed by the scoped signer are installed. Preserve
 // the ordinary CLI signer checks without allowing unrelated profile settings
 // to override network/environment behavior in this private subprocess.
 for(const name of ['POP_PRIVATE_KEY','POP_ADDRESS','POP_ORG_ID','POP_DEFAULT_CHAIN']){
  assert(!process.env[name]||process.env[name]===parsed[name],'Conflicting inherited actor identity');
  if(parsed[name]!==undefined)process.env[name]=parsed[name];
 }
 process.env.POP_ENV_FILE=spec.profile;
}
// Private worker only: keep existing CLI recovery format and locking, but
// never follow journal aliases or accept a terminal journal for another actor.
// Missing submissions/ and journal are normal for a fresh local identity.
function privateJournalPath(spec,m){
 const home=path.dirname(spec.profile),uid=process.getuid(),dir=path.join(home,'submissions');
 const file=journalFile(m.chainId,spec.address);
 assert(file===path.join(dir,`${m.chainId}-${spec.address.toLowerCase()}.json`),'Actor journal path differs from reviewed scope');
 const statIfPresent=p=>{try{return fs.lstatSync(p);}catch(e){if(e.code==='ENOENT')return;throw e;}};
 const privateDir=(p,st)=>st.uid===uid&&st.isDirectory()&&!(st.mode&0o077)&&fs.realpathSync(p)===p;
 const d=statIfPresent(dir);if(!d)return {file,uid};
 assert(privateDir(dir,d),'Actor submission directory must be private and real');
 const lock=statIfPresent(file+'.lock');
 if(lock)assert(privateDir(file+'.lock',lock),'Actor submission lock must be private and real');
 const st=statIfPresent(file);
 if(st)assert(privateRegular(st,uid),'Actor journal must be a small owner-only regular file with no links');
 return {file,uid,st};
}
function loadPrivateSubmission(spec,m){
 const {file,uid,st}=privateJournalPath(spec,m);if(!st)return;
 const prior=normalizeSubmissionRecovery(JSON.parse(readPrivateRegular(file,st,uid).toString('utf8')));
 assert(prior.scope.chainId===m.chainId&&eq(prior.scope.accountAddress,spec.address),'Actor journal scope differs from reviewed actor');
 return prior;
}
function sameJournal(record,pending,m){
 return record&&record.scope.chainId===m.chainId&&eq(record.scope.accountAddress,m.actors[pending.actor].address)&&record.kind==='transaction'&&record.nonce===pending.nonce&&eq(record.computedHash,pending.computedHash)&&(!record.txHash||eq(record.txHash,pending.computedHash))&&!record.authorizationKey&&eq(record.scope.intentKey,submissionIntentKey([{to:pending.built.tx.to,data:pending.built.tx.data,value:'0'}]));
}

// Local-only operator readiness check. Unlike submit, this creates no journal,
// signs nothing, loads no RPC or provider, and emits only a fixed stage.
function checkProfileReady(spec,m){
 let stage='profile';
 try{
  validateProfile(spec,m,{settle:true});
  stage='journal';
  const prior=loadPrivateSubmission(spec,m);
  assert(!prior||['succeeded','failed','replaced','aborted'].includes(prior.phase),'Actor has unresolved CLI submission');
  stage='profile';
  validateProfile(spec,m);
  stage='key';
  const wallet=new ethers.Wallet(process.env.POP_PRIVATE_KEY);
  assert(eq(wallet.address,spec.address),'Actor key does not match reviewed address');
  return {status:'ready'};
 }catch{return {status:'blocked',stage};}
}
async function main(){
 // Parent supplies a small JSON request by stdin; all output is fixed public
 // status only. Even error stacks from libraries could contain secrets.
 const request=JSON.parse(fs.readFileSync(0,'utf8'));
 const {dir,manifest:m,approval,test,deadline,mode}=request;
 if(['check-profile','check-renewal','check-migration'].includes(mode)){
  assert(Object.keys(request).sort().join(',')==='actor,approval,deadline,dir,manifest,mode,test'&&typeof test==='boolean'&&Number.isSafeInteger(deadline)&&Date.now()<deadline&&path.isAbsolute(dir),'Invalid actor readiness request');
  const cp=loadState(dir);validateLiveManifest(m,cp,{test});
  assert(approval===manifestApproval(m)&&Object.hasOwn(m.actors,request.actor),'Reviewed manifest and explicit actor required');
  const spec=m.actors[request.actor];
  if(mode==='check-profile')return checkProfileReady(spec,m);
  // Renewal is a private-journal-only readiness check, not signing/key
  // derivation. A terminal journal must match the last confirmed actor tx.
  assert(m.version===2&&m.transport.mode==='local-light'&&fs.existsSync(path.join(dir,'.run-lock')),'Renewal requires host state lock');
  const e=loadEvidence(dir,cp,m);
  assert(mode==='check-migration'||!e.pending,'Cannot renew with unsettled pending action');
  if(e.pending)assert(e.pending.computedHash,'Migration requires exact signed hash');
  validateProfile(spec,m,{settle:true});
  privateJournalPath(spec,m);
  const release=acquireSubmissionLock(m.chainId,spec.address);
  try{
   const prior=loadPrivateSubmission(spec,m);
   if(mode==='check-migration'&&e.pending?.actor===request.actor){
    assert(sameJournal(prior,e.pending,m)&&prior.fromBlock===e.pending.fromBlock&&['submitting','submitted','unresolved','succeeded','failed'].includes(prior.phase),'Pending actor journal differs from durable signed identity');
    return {status:'ready'};
   }
   assert(!prior||['succeeded','failed','replaced','aborted'].includes(prior.phase),'Actor has unresolved journal');
   const last=e.records.filter(r=>r.actor===request.actor&&r.txHash).at(-1);
   if(last)assert(prior&&prior.phase==='succeeded'&&prior.kind==='transaction'&&eq(prior.computedHash,last.txHash)&&prior.nonce===last.nonce&&!prior.authorizationKey,'Actor journal is not settled to the last verified transaction');
   return {status:'ready'};
  }finally{release();}
 }
 assert(Object.keys(request).sort().join(',')==='approval,deadline,dir,manifest,mode,test'&&typeof test==='boolean'&&['submit','settle'].includes(mode)&&Number.isSafeInteger(deadline)&&path.isAbsolute(dir),'Invalid scoped signer request');
 assert(fs.existsSync(path.join(dir,'.run-lock')),'Scoped signer requires host state lock');
 const cp=loadState(dir);validateLiveManifest(m,cp,{test});
 assert(approval===manifestApproval(m),'Owner-reviewed manifest digest required');
 const e=loadEvidence(dir,cp,m);const pending=e.pending;
 assert(pending,'No pending research action');
 const spec=m.actors[pending.actor];
 // RPC is deliberately instantiated before any credential loading. No
 // provider-level transaction method or sponsored fallback is used.
 const rpc=makeLiveRpc(m,{test,deadline,allowRawSend:mode==='submit'});
 if(mode==='settle'){
  assert(pending.computedHash,'Missing signed transaction hash');
  const confirmed=await reconcilePending(rpc,m,cp,e,deadline);
  assert(confirmed,'Canonical confirmation not yet available');
  const reverted=confirmed.failed==='reverted-consumed-nonce';
  // A mined revert consumes its nonce. Settle the private journal as failed,
  // but never advance the research prefix or authorize a retry.
  const outcome=reverted?'failed':'succeeded';
  // Settlement needs only the existing private profile directory/journal.
  // No signer/key loading at all for this operation.
  validateProfile(spec,m,{settle:true});
  privateJournalPath(spec,m);
  const release=acquireSubmissionLock(m.chainId,spec.address);
  try{
   const record=loadPrivateSubmission(spec,m);
   assert(sameJournal(record,pending,m),'Durable signer journal differs; use explicit owner reconciliation');
   assert(['submitting','submitted','unresolved',outcome].includes(record.phase),'Unexpected durable signer journal phase');
   if(rpc.localLive===true)assert(record.fromBlock===pending.fromBlock,'Durable signer journal starting block differs');
   if(record.phase!==outcome)transitionJournal(record,{type:'settle',status:outcome});
   return {status:'settled',txHash:pending.computedHash,...(reverted?{failed:'reverted-consumed-nonce'}:{})};
  }finally{release();}
 }
 // Legacy v1 keeps the existing prior-scope check. A local v2 request
 // must instead authenticate and re-derive under the authoritative actor lock.
 let p=rpc.localLive===true?null:await checkPendingForSigner(dir,m,cp,e,rpc,{test,deadline});
 validateProfile(spec,m,{settle:true});
 privateJournalPath(spec,m);
 const release=acquireSubmissionLock(m.chainId,spec.address);
 let journal;let stage='journal-precheck';
 try{
  // Block unresolved earlier submissions before reading/constructing key.
  const prior=loadPrivateSubmission(spec,m);
  assert(!prior||['succeeded','failed','replaced','aborted'].includes(prior.phase),'Actor has unresolved CLI submission');
  let binding;
  if(rpc.localLive===true){
   // Recheck current state/nonce and exact pinned call+estimate under the
   // actor lock before even opening the private key. The manifest alone is
   // not authorization; preflight also proves the local chain identity.
   stage='scope-recheck';
   // At most two read-only attempts if a new canonical header arrives.
   // No signed hash exists yet; other failures/reorgs are not retried.
   for(let attempt=0;;attempt++){
    binding=await preflightLive(rpc,m,cp,e.records,{test});
    try{
     p=await checkPendingForSigner(dir,m,cp,e,rpc,{test,deadline,binding});
     const {tip}=await verifyLiveChainIdentity(rpc,m);
     assert(eq(tip.number,binding.block)&&eq(tip.hash,binding.blockHash),'Signer binding head changed before exact simulation');
     break;
    }catch(err){
     if(attempt>=1||err.message!=='Signer binding head changed before exact simulation')throw err;
     stopCheck(dir,m,deadline);
    }
   }
   stopCheck(dir,m,deadline);
  }
  validateProfile(spec,m);
  stage='signer';
  // Local mode signs offline: no ethers provider connection, ENS resolution,
  // default network discovery or automatic broadcast paths can be used.
  const identity=rpc.localLive===true?(()=>{const signer=new ethers.Wallet(process.env.POP_PRIVATE_KEY);return {signer,address:signer.address};})():createSigner({chainId:m.chainId,rpcUrl:m.rpc,allowCustomChain:test});
  const {signer,address}=identity;
  assert(eq(address,spec.address),'Actor key does not match reviewed address');
  const tx={chainId:m.chainId,type:2,to:p.built.tx.to,data:p.built.tx.data,value:0,
   nonce:Number(BigInt(p.nonce)),gasLimit:p.gasLimit,maxFeePerGas:p.maxFeePerGasWei,maxPriorityFeePerGas:p.maxPriorityFeePerGasWei,accessList:[]};
  // Do not sign/submit if another process used the dedicated actor or a
  // production binding changed while the profile was loaded.
  stage='scope-recheck';
  if(!binding)binding=await preflightLive(rpc,m,cp,e.records,{test});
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
  e.pending.computedHash=computedHash;
  if(rpc.localLive===true){
   assert(isHash(binding.blockHash),'Missing authenticated starting block');
   e.pending.fromBlock=BigInt(binding.block).toString();
   e.pending.fromBlockHash=binding.blockHash;
  }
  persistEvidence(dir,e);
  stopCheck(dir,m,deadline);
  if(rpc.localLive===true){
   // Recheck freshness/finality/anchor and exact canonical signing head
   // after persisting the computed hash, before a possible relay. A changed
   // head blocks; signed evidence is NOT cleared or retried.
   stage='pre-relay-head';
   let {tip}=await verifyLiveChainIdentity(rpc,m);
   if(!eq(tip.number,binding.block)||!eq(tip.hash,binding.blockHash)){
    // A new descendant is not itself a reason to strand an already signed
    // action. Prove the signing block remains canonical, and exactly
    // re-verify the SAME signed nonce/calldata/gas/fee at a fresh pinned head.
    // One attempt only; no new signature, possible-send retry or replacement.
    const original=await rpc.call('eth_getBlockByNumber',[binding.block,false]);
    assert(original&&eq(original.hash,binding.blockHash),'Signing block reorged before relay');
    await verifyLivePrefix(rpc,m,cp,{...e,pending:null},deadline);
    const latest=await preflightLive(rpc,m,cp,e.records,{test});
    const refreshed=await derivePending(rpc,m,cp,e,applied(cp)[e.records.length],deadline,{binding:latest,exactGasLimit:p.gasLimit});
    assert(refreshed.built&&digest(refreshed.built)===digest(p.built),'Signed action changed before relay');
    for(const field of ['kind','actor','project','eventHash','nonce','maxFeePerGasWei','maxPriorityFeePerGasWei'])assert(refreshed[field]===p[field],'Signed action envelope changed before relay');
    assert(qty(refreshed.gasLimit)<=qty(p.gasLimit),'Reserved exact signed gas insufficient before relay');
    ({tip}=await verifyLiveChainIdentity(rpc,m));
    assert(eq(tip.number,latest.block)&&eq(tip.hash,latest.blockHash),'Signed action head changed again before relay');
   }
   stopCheck(dir,m,deadline);
  }
  stage='broadcast';
  journal=transitionJournal(journal,{type:'broadcast'});
  stopCheck(dir,m,deadline);
  stage='send';
  const ack=await rpc.call('eth_sendRawTransaction',[raw]);
  assert(eq(ack,computedHash),'RPC acknowledgement hash differs');
  stage='acknowledge';
  journal=transitionJournal(journal,{type:'acknowledge',txHash:computedHash});
  return {status:'submitted',txHash:computedHash};
 }catch(error){
  // A state transition or acknowledgement can fail even if the transaction
  // landed. Never resend, replace, refund or silently clear a pending record.
  if(journal&&['submitting','submitted','unresolved'].includes(journal.phase)){
   try{transitionJournal(journal,{type:'unresolved'});}catch{}
  }
  return {status:'blocked',stage,...(rpc.localLive===true?{localBlocker:safeLocalBlocker(error)??'local-signer-policy-blocked'}:{})};
 }finally{release();}
}
try{
 const result=await main();process.stdout.write(JSON.stringify(result)+'\n');
}catch(error){
 process.stdout.write(JSON.stringify({status:'blocked',...(safeLocalBlocker(error)?{localBlocker:safeLocalBlocker(error)}:{})})+'\n');
}
