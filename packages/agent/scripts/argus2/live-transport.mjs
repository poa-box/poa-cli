// Disabled-by-default live transport candidate. No signing or profile access
// in this process. Only an explicitly owner-approved manifest can instantiate
// the bounded submit path. Providers cannot invoke the private signer worker.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadState,isStopped,withLock } from './state.mjs';
import { replay } from './cooperative.mjs';
import { assert,eq,manifestApproval,validateLiveManifest,ScopedRpc,preflightLive } from './live-scope.mjs';
import { EVIDENCE,applied,loadEvidence,persistEvidence,derivePending,reconcilePending,verifyLivePrefix,validateEvidence,stopCheck } from './live-evidence.mjs';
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
  p.stdin.end(JSON.stringify(request.mode==='check-profile'?request:body));
 });
}
export async function checkLiveScope(dir,m,{test=false,deadline=Date.now()+90_000}={}){
 const cp=loadState(dir);replay(cp);validateLiveManifest(m,cp,{test});
 const e=loadEvidence(dir,cp,m,{create:true});
 const rpc=new ScopedRpc(m.rpc,{test,deadline});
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
export function makeLiveTransport(m,{approveManifest,explicitExecute=false,test=false,localPreview=false}={}){
 assert(explicitExecute===true&&approveManifest===manifestApproval(m),'Explicit owner execution and exact reviewed manifest digest required');
 if(!test)assert(!['1','true'].includes(String(process.env.POP_READONLY).toLowerCase())&&!['1','true'].includes(String(process.env.POP_LOCAL_ONLY).toLowerCase()),'Read-only environment cannot run live research');
 let profilesChecked=false;
 return {kind:test?'bounded-local-signed':'bounded-live',async syncPrefix(dir,{maxActions=1,deadline=Infinity,coordinatorToken}={}){
  assert(Number.isSafeInteger(maxActions)&&maxActions>=1&&maxActions<=32,'Invalid sync action limit');
  return withLock(dir,async()=>{
   const cp=loadState(dir);replay(cp);validateLiveManifest(m,cp,{test});
   const bound=Math.min(deadline,m.limits.expiresAtMs,Date.now()+cp.config.limits.maxWallMs,Date.now()+90_000);
   const rpc=new ScopedRpc(m.rpc,{test,deadline:bound});
   let e=loadEvidence(dir,cp,m,{create:true});
   // Establish the live binding before any inference can generate a first
   // action. If a state file was already used for local rehearsal, refuse.
   if(!fs.existsSync(path.join(dir,EVIDENCE)))persistEvidence(dir,e);
   const events=applied(cp);
   let localPreviewResult;
   const finish=(status,reason)=>({status,reason,evidence:e,...(localPreviewResult?{localPreview:localPreviewResult}:{})});
   const reconcile=async()=>{
    e=loadEvidence(dir,cp,m);
    if(!e.pending?.computedHash)return false;
    const confirmed=await reconcilePending(rpc,m,cp,e,bound);
    if(!confirmed)return false;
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
    if(e.pending){if(!await reconcile())return finish('blocked','uncertain-live-submission-no-retry');}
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
     if(!await reconcile())return {...finish('blocked','uncertain-live-submission-no-retry'),signerStage:submission.stage??submission.status};
     count++;
    }
    // Entry or last reconciliation verified the complete exact prefix;
    // appended abstentions are no-send records checked against each event.
    return e.records.length===events.length?finish('verified','live-prefix-canonical-verified'):finish('partial','live-action-step-limit');
   }catch{
    // Reload anything the signer persisted before the failure. Error text
    // from a model/profile/RPC must not leak into outward reports.
    e=loadEvidence(dir,cp,m);
    return finish('blocked',e.pending?'live-reconciliation-failed-no-retry':'live-scope-or-prefix-blocked');
   }
  },coordinatorToken);
 }};
}
export async function runLiveCooperative(dir,manifest,provider,options){
 return runCooperativeWithTransport(dir,provider,makeLiveTransport(manifest,options),{...options,ownerDeadline:Math.min(options?.ownerDeadline??Infinity,manifest.limits.expiresAtMs)});
}
