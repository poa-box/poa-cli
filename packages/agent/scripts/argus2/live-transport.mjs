// Disabled-by-default live transport candidate. No signing or profile access
// in this process. Only an explicitly owner-approved manifest can instantiate
// the bounded submit path. Providers cannot invoke the private signer worker.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadState,isStopped,withLock,digest } from './state.mjs';
import { replay } from './cooperative.mjs';
import { assert,eq,manifestApproval,validateLiveManifest,makeLiveRpc,preflightLive,qty,verifyLiveChainIdentity,pinLiveRpc } from './live-scope.mjs';
import { EVIDENCE,applied,loadEvidence,persistEvidence,derivePending,reconcilePending,verifyLivePrefix,validateEvidence,stopCheck } from './live-evidence.mjs';
import { safeLocalBlocker } from './live-blocker.mjs';
import { runCooperativeWithTransport } from './transport-run.mjs';

const WORKER=fileURLToPath(new URL('./live-signer.mjs',import.meta.url));
function worker(request){
 return new Promise(resolve=>{
  // Never inherit API keys, wallet keys, sponsor config, NODE_OPTIONS, proxy
  // credentials, provider credentials or working profile selection.
  const p=spawn(process.execPath,[WORKER],{env:{PATH:'/usr/bin:/bin',HOME:path.dirname(request.manifest.actors[request.actor].profile),LANG:'C.UTF-8'},stdio:['pipe','pipe','ignore'],cwd:path.dirname(WORKER)});
  const {actor,...body}=request;
  const remaining=Math.max(1,request.deadline-Date.now()), stop=setTimeout(()=>p.kill('SIGKILL'),remaining);
  let out='', oversized=false;
  p.stdout.on('data',chunk=>{out+=chunk.toString('utf8');if(out.length>1000){oversized=true;p.kill('SIGKILL');}});
  p.stdin.on('error',()=>{});
  p.on('error',()=>{clearTimeout(stop);resolve({status:'blocked'});});
  p.on('close',code=>{clearTimeout(stop);try{if(code!==0||oversized)throw Error();const result=JSON.parse(out);if(!['submitted','settled','ready','blocked'].includes(result.status))throw Error();resolve(result);}catch{resolve({status:'blocked'});}});
  p.stdin.end(JSON.stringify(['check-profile','check-renewal','check-migration'].includes(request.mode)?request:body));
 });
}
export async function checkLiveScope(dir,m,{test=false,deadline=Date.now()+90_000}={}){
 const cp=loadState(dir);replay(cp);validateLiveManifest(m,cp,{test});
 const e=loadEvidence(dir,cp,m,{create:true});
 const rpc=makeLiveRpc(m,{test,deadline});
 await verifyLivePrefix(rpc,m,cp,e,deadline);
 if(e.pending)return {status:'blocked',reason:'uncertain-live-action-read-only-reconciliation-required',approval:manifestApproval(m),evidence:e};
 const scope=await preflightLive(rpc,m,cp,e.records,{test});
 return {status:'read-only-verified',approval:manifestApproval(m),...scope,confirmedActions:e.records.length};
}
// Explicit owner-local startup check; separate from keyless checkLiveScope.
// Only sanitized short-lived per-actor workers read individual profiles.
export async function checkLiveProfiles(dir,m,{test=false,deadline=Date.now()+30_000}={}){
 const cp=loadState(dir);replay(cp);validateLiveManifest(m,cp,{test});
 const approval=manifestApproval(m);
 const results=await Promise.all(cp.config.actors.map(async ({id})=>{
  const answer=await worker({dir:path.resolve(dir),manifest:m,approval,test,deadline,mode:'check-profile',actor:id});
  return answer.status==='ready'?{id,status:'ready'}:{id,status:'blocked',stage:['profile','journal','key'].includes(answer.stage)?answer.stage:'worker'};
 }));
 return {status:results.every(x=>x.status==='ready')?'local-profiles-verified':'local-profiles-blocked',actors:results};
}
// Owner-only anchor renewal. The independently sourced replacement manifest
// is prepared/reviewed separately; this function never changes it. Change
// exactly the execution anchor while the old anchor and entire receipt prefix
// remain verifiable. A single atomic evidence write binds the new digest;
// a crash can only leave the old binding or the new reviewed binding.
export async function renewLiveAnchor(dir,oldM,newM,{previousApproval,approveManifest,deadline=Date.now()+90_000}={}){
 assert(oldM?.version===2&&newM?.version===2&&oldM.transport?.mode==='local-light'&&newM.transport?.mode==='local-light','Only local-light anchor renewal is supported');
 assert(previousApproval===manifestApproval(oldM)&&approveManifest===manifestApproval(newM),'Explicit prior and replacement manifest review required');
 const withoutAnchor=m=>({...m,transport:{...m.transport,anchor:null}});
 assert(digest(withoutAnchor(oldM))===digest(withoutAnchor(newM)),'Renewal may change only the independently reviewed anchor');
 assert(qty(newM.transport.anchor.number)>qty(oldM.transport.anchor.number)&&qty(newM.transport.anchor.timestamp)>qty(oldM.transport.anchor.timestamp),'Replacement anchor must advance');
 assert(!['1','true'].includes(String(process.env.POP_READONLY).toLowerCase())&&!['1','true'].includes(String(process.env.POP_LOCAL_ONLY).toLowerCase()),'Read-only environment cannot rebind evidence');
 return withLock(dir,async()=>{
  const cp=loadState(dir),state=replay(cp);
  validateLiveManifest(oldM,cp);validateLiveManifest(newM,cp);
  assert(fs.existsSync(path.join(dir,EVIDENCE)),'No prior bound live evidence; prepare a reviewed manifest instead');
  const e=loadEvidence(dir,cp,oldM);
  assert(!e.pending&&!state.pending&&e.records.length===applied(cp).length,'Uncertain or incomplete prefix may not be rebound');
  const audit=e.anchorRenewals??[];
  assert(Array.isArray(audit)&&audit.length<64,'Anchor renewal evidence limit reached');
  const oldRpc=makeLiveRpc(oldM,{deadline}),newRpc=makeLiveRpc(newM,{deadline});
  // Both anchors must be currently provable. Old pruned history is not
  // replaced by a local success flag or a new anchor assertion.
  await verifyLivePrefix(oldRpc,oldM,cp,e,deadline);
  await preflightLive(oldRpc,oldM,cp,e.records);
  const profiles=await Promise.all(cp.config.actors.map(({id})=>worker({dir:path.resolve(dir),manifest:oldM,approval:previousApproval,test:false,deadline,mode:'check-renewal',actor:id})));
  assert(profiles.every(x=>x.status==='ready'),'Private actor submission journal not settled exactly to known prefix');
  const rebound={...e,binding:approveManifest,anchorRenewals:[...audit,{previousApproval,approval:approveManifest,from:oldM.transport.anchor,to:newM.transport.anchor}]};
  validateEvidence(rebound,cp,newM);
  await verifyLivePrefix(newRpc,newM,cp,rebound,deadline);
  const scope=await preflightLive(newRpc,newM,cp,e.records);
  // Re-read old identity immediately before switching; no stale anchor
  // rebind on a canonicality change during the new-manifest checks.
  await preflightLive(oldRpc,oldM,cp,e.records);
  assert(Date.now()<deadline,'Anchor renewal exceeded time bound');
  persistEvidence(dir,rebound);
  return {status:'anchor-renewed',approval:approveManifest,confirmedActions:e.records.length,...scope};
 });
}
function locationFields(record){return Object.fromEntries(['blockNumber','blockHash','transactionIndex'].map(k=>[k,record[k]]));}
function assertOwnerRecovery(m,approval){
 assert(m?.version===2&&approval===manifestApproval(m),'Explicit reviewed local manifest required for recovery');
 assert(!['1','true'].includes(String(process.env.POP_READONLY).toLowerCase())&&!['1','true'].includes(String(process.env.POP_LOCAL_ONLY).toLowerCase()),'Read-only environment cannot change durable evidence');
}
function observedPending(e,confirmed){
 const pending={...e.pending,...locationFields(confirmed)};
 if(confirmed.failed==='reverted-consumed-nonce')pending.reverted={txHash:confirmed.txHash,...locationFields(confirmed),actualGasWei:confirmed.actualGasWei};
 return {...e,pending};
}
// Explicit owner recovery is intentionally not a run command: no new
// inference, action, key access, signature, relay or replacement is possible.
export async function recoverLocalAction(dir,m,{approveManifest,location,deadline=Date.now()+90_000}={}){
 assertOwnerRecovery(m,approveManifest);
 return withLock(dir,async()=>{
  const cp=loadState(dir);replay(cp);validateLiveManifest(m,cp);
  const e=loadEvidence(dir,cp,m);
  assert(e.pending?.computedHash,'Recovery requires an exact durable signed hash');
  const rpc=makeLiveRpc(m,{deadline});
  await verifyLivePrefix(rpc,m,cp,e,deadline);
  let candidate=e;
  if(location){
   assert(Object.keys(location).sort().join(',')==='blockHash,blockNumber,transactionIndex','Complete public block locator required');
   if(e.pending.blockNumber!==undefined)assert(digest(locationFields(e.pending))===digest(location),'Recorded location cannot be changed');
   candidate={...e,pending:{...e.pending,...location}};validateEvidence(candidate,cp,m);
  }
  const confirmed=await reconcilePending(rpc,m,cp,candidate,deadline);
  if(!confirmed)return {status:'blocked',reason:'uncertain-live-submission-no-retry'};
  // Only after independently proving the exact signed envelope, inclusion,
  // receipt status and expected effects (or authenticated revert) persist a
  // known locator, not before.
  const observed=observedPending(e,confirmed);validateEvidence(observed,cp,m);persistEvidence(dir,observed);
  const failed=confirmed.failed==='reverted-consumed-nonce';
  const next=failed?null:{...observed,records:[...observed.records,confirmed],pending:null};
  if(next){validateEvidence(next,cp,m);await verifyLivePrefix(rpc,m,cp,next,deadline);}
  const answer=await worker({dir:path.resolve(dir),manifest:m,approval:approveManifest,test:false,deadline,mode:'settle',actor:e.pending.actor});
  assert(answer.status==='settled'&&eq(answer.txHash,e.pending.computedHash)&&Boolean(answer.failed)===failed,'Private journal settlement unavailable; exact pending evidence retained');
  if(failed)return {status:'recovered-revert',reason:'live-reverted-consumed-nonce',txHash:e.pending.computedHash};
  await preflightLive(rpc,m,cp,next.records);
  persistEvidence(dir,next);
  return {status:'recovered',txHash:confirmed.txHash,confirmedActions:next.records.length,source:m.transport.mode};
 });
}
// One-way, explicit owner recovery onto an independently approved owned full
// node. The light client's old anchor may be pruned, but the new node must
// prove that same anchor and every original receipt before any rebind. A
// pending signed action is preserved, even if authenticated on the new node;
// recover-local must settle it separately. No absence-based migration.
export async function migrateLiveToFull(dir,oldM,newM,{previousApproval,approveManifest,deadline=Date.now()+90_000}={}){
 assertOwnerRecovery(oldM,previousApproval);assertOwnerRecovery(newM,approveManifest);
 assert(oldM.transport?.mode==='local-light'&&newM.transport?.mode==='local-full','Only explicit light-to-owned-full migration is supported');
 const scope=m=>({...m,transport:null,rpc:null});
 assert(digest(scope(oldM))===digest(scope(newM)),'Migration cannot change action authority, actor custody, budgets or limits');
 assert(!process.env.POP_GNOSIS_RPC&&!process.env.POP_RPC_URL,'Unset ambient RPC overrides for independent manifest migration');
 return withLock(dir,async()=>{
  const cp=loadState(dir),state=replay(cp);validateLiveManifest(oldM,cp);validateLiveManifest(newM,cp);
  assert(!state.pending&&fs.existsSync(path.join(dir,EVIDENCE)),'Migration requires existing research evidence and no uncertain inference');
  const e=loadEvidence(dir,cp,oldM),audit=e.transportMigrations??[];
  assert(Array.isArray(audit)&&audit.length<8,'Transport migration evidence limit reached');
  assert(e.pending?e.pending.computedHash&&e.records.length+1===applied(cp).length:e.records.length===applied(cp).length,'Migration cannot discard incomplete or uncertain account state');
  const rpc=makeLiveRpc(newM,{deadline});
  const identity=await verifyLiveChainIdentity(rpc,newM),oldAnchor=oldM.transport.anchor,tag='0x'+BigInt(oldAnchor.number).toString(16);
  const anchor=await rpc.call('eth_getBlockByNumber',[tag,false]);
  assert(anchor&&eq(anchor.hash,oldAnchor.hash)&&eq(anchor.stateRoot,oldAnchor.stateRoot)&&BigInt(anchor.number)===qty(oldAnchor.number)&&BigInt(anchor.timestamp)===qty(oldAnchor.timestamp)&&BigInt(anchor.number)<=BigInt(identity.finalized.number),'Owned node does not prove the original light-chain anchor');
  let rebound={...e,binding:approveManifest,transportMigrations:[...audit,{previousApproval,approval:approveManifest,from:'local-light',to:'local-full',anchor:oldAnchor}]};
  validateEvidence(rebound,cp,newM);await verifyLivePrefix(rpc,newM,cp,rebound,deadline);
  let provedPending;
  if(e.pending){
   const confirmed=await reconcilePending(rpc,newM,cp,rebound,deadline);
   assert(confirmed,'No authenticated pending inclusion on owned node; remain bound and uncertain');
   provedPending=confirmed;
   rebound=observedPending(rebound,confirmed);validateEvidence(rebound,cp,newM);
   if(confirmed.failed==='reverted-consumed-nonce'){
    // No new action is possible from an authenticated revert. Prove scope
    // and consumed nonce separately rather than mislabel it a success.
    const checked=await preflightLive(rpc,newM,cp,e.records,{checkPendingNonces:false});
    const checkedTip=await rpc.call('eth_getBlockByNumber',[checked.block,false]);
    assert(checkedTip&&eq(checkedTip.hash,checked.blockHash),'Reverted migration scope changed');
    const pinned=pinLiveRpc(rpc,checkedTip,newM);
    for(const [actor,spec] of Object.entries(newM.actors)){
     const expected=qty(spec.initialNonce)+BigInt(e.records.filter(r=>r.actor===actor&&r.txHash).length)+(actor===e.pending.actor?1n:0n);
     const [count,pendingCount]=await Promise.all([pinned.call('eth_getTransactionCount',[spec.address,checked.block]),rpc.call('eth_getTransactionCount',[spec.address,'pending'])]);
     assert(BigInt(count)===expected&&BigInt(pendingCount)===expected,'Authenticated actor nonce differs after reverted migration');
    }
   }else{
    const proved={...rebound,records:[...rebound.records,confirmed],pending:null};validateEvidence(proved,cp,newM);await verifyLivePrefix(rpc,newM,cp,proved,deadline);await preflightLive(rpc,newM,cp,proved.records);
   }
  }else await preflightLive(rpc,newM,cp,e.records);
  // The private actor journal remains bound to the exact signer identity,
  // nonce, intent and computed hash; verify it without opening any key.
  const checks=await Promise.all(cp.config.actors.map(({id})=>worker({dir:path.resolve(dir),manifest:oldM,approval:previousApproval,test:false,deadline,mode:'check-migration',actor:id})));
  assert(checks.every(x=>x.status==='ready'),'Private actor journals differ from exact evidence');
  const end=await rpc.call('eth_getBlockByNumber',[tag,false]);
  assert(end&&eq(end.hash,oldAnchor.hash)&&eq(end.stateRoot,oldAnchor.stateRoot)&&Date.now()<deadline,'Original anchor unavailable or migration expired');
  await verifyLivePrefix(rpc,newM,cp,rebound,deadline);
  if(provedPending){
   const rechecked=await reconcilePending(rpc,newM,cp,rebound,deadline);
   assert(rechecked&&digest(rechecked)===digest(provedPending),'Pending inclusion changed during migration; keep original binding');
  }
  assert(Date.now()<deadline,'Migration exceeded time bound');
  persistEvidence(dir,rebound);
  return {status:'transport-migrated',approval:approveManifest,source:'local-full',confirmedActions:rebound.records.length,pending:!!rebound.pending};
 });
}
export function makeLiveTransport(m,{approveManifest,explicitExecute=false,test=false,localPreview=false}={}){
 assert(explicitExecute===true&&approveManifest===manifestApproval(m),'Explicit owner execution and exact reviewed manifest digest required');
 assert(!(localPreview&&m.version===2),'A manifest-bound local run already performs exact local simulation; no secondary preview endpoint');
 if(!test)assert(!['1','true'].includes(String(process.env.POP_READONLY).toLowerCase())&&!['1','true'].includes(String(process.env.POP_LOCAL_ONLY).toLowerCase()),'Read-only environment cannot run live research');
 let profilesChecked=false;
 return {kind:test?'bounded-local-signed':'bounded-live',async syncPrefix(dir,{maxActions=1,deadline=Infinity,coordinatorToken}={}){
  assert(Number.isSafeInteger(maxActions)&&maxActions>=1&&maxActions<=32,'Invalid sync action limit');
  return withLock(dir,async()=>{
   const cp=loadState(dir);replay(cp);validateLiveManifest(m,cp,{test});
   const bound=Math.min(deadline,m.limits.expiresAtMs,Date.now()+cp.config.limits.maxWallMs,Date.now()+90_000);
   const rpc=makeLiveRpc(m,{test,deadline:bound});
   let e=loadEvidence(dir,cp,m,{create:true});
   // Establish the live binding before any inference can generate a first
   // action. If a state file was already used for local rehearsal, refuse.
   if(!fs.existsSync(path.join(dir,EVIDENCE)))persistEvidence(dir,e);
   const events=applied(cp);
   let localPreviewResult;
   const finish=(status,reason)=>({status,reason,evidence:e,...(localPreviewResult?{localPreview:localPreviewResult}:{})});
   let failedRevert=false;
   const reconcile=async()=>{
    e=loadEvidence(dir,cp,m);
    if(!e.pending?.computedHash)return false;
    const confirmed=await reconcilePending(rpc,m,cp,e,bound);
    if(!confirmed)return false;
    if(confirmed.failed==='reverted-consumed-nonce'){
     assert(rpc.localLive===true,'Unexpected reverted legacy receipt');
     // Persist the authenticated location and gas even if worker settlement
     // is interrupted. It remains pending/terminal and never counts as a
     // verified applied action. Restart independently re-proves it.
     const reverted=Object.fromEntries(['txHash','blockHash','blockNumber','transactionIndex','actualGasWei'].map(k=>[k,confirmed[k]]));
     const failure={...e,pending:{...e.pending,blockNumber:reverted.blockNumber,blockHash:reverted.blockHash,transactionIndex:reverted.transactionIndex,reverted}};
     validateEvidence(failure,cp,m);persistEvidence(dir,failure);e=failure;
     const answer=await worker({dir:path.resolve(dir),manifest:m,approval:approveManifest,test,deadline:bound,mode:'settle',actor:e.pending.actor});
     failedRevert=answer.status==='settled'&&eq(answer.txHash,e.pending.computedHash)&&answer.failed==='reverted-consumed-nonce';
     return false;
    }
    // Persist the confirmed location before private journal settlement.
    // Restart can recover from authenticated block body without hash index.
    if(rpc.localLive===true){
     const observed={...e,pending:{...e.pending,blockNumber:confirmed.blockNumber,blockHash:confirmed.blockHash,transactionIndex:confirmed.transactionIndex}};
     validateEvidence(observed,cp,m);persistEvidence(dir,observed);e=observed;
    }
    const next={...e,records:[...e.records,confirmed],pending:null};
    validateEvidence(next,cp,m);
    // Reconstruct the exact typed action from original events before settling
    // the independent signer journal, including imported pending records.
    await verifyLivePrefix(rpc,m,cp,next,bound);
    // Owner-approved signer journal is independent of portable state. Do
    // not move to another action until both records agree and settle.
    const answer=await worker({dir:path.resolve(dir),manifest:m,approval:approveManifest,test,deadline:bound,mode:'settle',actor:e.pending.actor});
    if(answer.status!=='settled'||!eq(answer.txHash,e.pending.computedHash))return false;
    await preflightLive(rpc,m,cp,next.records,{test});
    persistEvidence(dir,next);e=next;
    return true;
   };
   try{
    await verifyLivePrefix(rpc,m,cp,e,bound);
    // Reconciliation already checked the new exact prefix and fresh scope.
    // Otherwise check scope now before any inference/reservation.
    if(e.pending){if(!await reconcile())return finish('blocked',failedRevert?'live-reverted-consumed-nonce':'uncertain-live-submission-no-retry');}
    else await preflightLive(rpc,m,cp,e.records,{test});
    if(isStopped(dir))return finish('blocked','owner-stopped');
    // Check every actor before the first new inference/reservation in this
    // invocation. A resumed signed pending transaction is always reconciled
    // first, since settlement does not need a credential. The actual signer
    // still independently reloads and validates each profile before signing.
    if(!profilesChecked){
     const profiles=await checkLiveProfiles(dir,m,{test,deadline:bound});
     if(profiles.status!=='local-profiles-verified')return finish('blocked','live-actor-profiles-blocked');
     profilesChecked=true;
    }
    let count=0;
    for(const event of events.slice(e.records.length)){
     if(count>=maxActions)break;
     stopCheck(dir,m,bound);
     assert(e.records.length<m.limits.maxActions,'Approved action cap exhausted');
     // Every event is deterministic policy output, not externally supplied
     // arbitrary calldata. Every transaction gets separate scope validation.
     if(localPreview){
      // Optional extra READ-ONLY gate for the actual typed task loop. It is
      // not a transport replacement: the original HTTPS gate, estimate,
      // reservation, signer and receipt checks below remain unchanged.
      // No fallback to public RPC from the LOCAL invocation itself.
      const {simulateGraphAction}=await import('./local-gnosis-simulate.mjs');
      const preview=await simulateGraphAction({m,cp,evidence:e,actor:event.data.action.actor,input:{version:1,eventHash:event.hash},deadline:bound});
      localPreviewResult={status:preview.status,actor:event.data.action.actor,...(preview.block?{block:preview.block}:{})};
      if(preview.status==='waiting-for-vote-close')return {...finish('blocked','awaiting-real-vote-close'),earliest:preview.earliest};
      if(!['simulated','no-transaction'].includes(preview.status))return finish('blocked','local-preview-blocked');
     }
     const pending=await derivePending(rpc,m,cp,e,event,bound);
     if(pending.wait)return {...finish('blocked','awaiting-real-vote-close'),earliest:pending.earliest};
     if(pending.skip){
      const a=event.data.action;
      e.records.push({kind:a.kind,actor:a.actor,project:a.project,eventHash:event.hash,skipped:'abstention-no-ballot'});
      validateEvidence(e,cp,m);persistEvidence(dir,e);count++;continue;
     }
     // Reserve worst-case native gas and action count BEFORE child process
     // can sign. Never remove a pending record based on timeouts or STOP.
     const next={...e,pending};
     validateEvidence(next,cp,m);persistEvidence(dir,next);e=next;
     stopCheck(dir,m,bound);
     const submission=await worker({dir:path.resolve(dir),manifest:m,approval:approveManifest,test,deadline:bound,mode:'submit',actor:pending.actor});
     // The worker durably saves the signed hash before broadcast. Ignore
     // its acknowledgement as proof; independently check receipt/state.
     if(!await reconcile())return {...finish('blocked',failedRevert?'live-reverted-consumed-nonce':'uncertain-live-submission-no-retry'),signerStage:submission.stage??submission.status,...(rpc.localLive===true&&submission.localBlocker?{localBlocker:submission.localBlocker}:{})};
     count++;
    }
    // Entry or last reconciliation verified the complete exact prefix;
    // appended abstentions are no-send records checked against each event.
    return e.records.length===events.length?finish('verified','live-prefix-canonical-verified'):finish('partial','live-action-step-limit');
   }catch(error){
    // Reload anything the signer persisted before the failure. Error text
    // from a model/profile/RPC must not leak into outward reports.
    e=loadEvidence(dir,cp,m);
    return {...finish('blocked',e.pending?'live-reconciliation-failed-no-retry':'live-scope-or-prefix-blocked'),...(rpc.localLive===true?{localBlocker:safeLocalBlocker(error)??'local-scope-policy-blocked'}:{})};
   }
  },coordinatorToken);
 }};
}
export async function runLiveCooperative(dir,manifest,provider,options){
 return runCooperativeWithTransport(dir,provider,makeLiveTransport(manifest,options),{...options,ownerDeadline:Math.min(options?.ownerDeadline??Infinity,manifest.limits.expiresAtMs)});
}
