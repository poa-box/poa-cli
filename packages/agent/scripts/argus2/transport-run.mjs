// Engine contract for a vetted protocol transport. No agent or inference
// response can choose a transport or send calldata. Future owner-authorized
// transports must implement syncPrefix with the same receipt/state semantics.
import { loadState,isStopped,withCoordinatorLock } from './state.mjs';
import { replay } from './cooperative.mjs';
import { run } from './runner.mjs';

function hasExactVerifiedPrefix(cp,evidence){
  const actions=cp.events.filter(e=>e.type==='action.applied');
  return evidence&&evidence.pending===null&&Array.isArray(evidence.records)&&evidence.records.length===actions.length&&
    evidence.records.every((record,i)=>record.eventHash===actions[i].hash&&record.actor===actions[i].data.action.actor&&record.kind===actions[i].data.action.kind&&record.project===actions[i].data.action.project);
}
/**
 * Trusted host interface:
 * { kind, syncPrefix(dir,{maxActions,deadline,coordinatorToken}) -> {status,reason,evidence} }.
 * status "verified" means every applied deterministic action is confirmed by
 * the target's authoritative receipts/read-backs, not merely provider output.
 * "partial" means a bounded prefix was committed; all other statuses block
 * inference. A pending/uncertain dispatch MUST be journaled before sending
 * and never retried automatically. The transport owns signer isolation,
 * scope validation, output publication policy, exact transaction recovery,
 * zero external spend by default, and owner STOP before any dispatch.
 */
export async function runCooperativeWithTransport(dir,provider,transport,{steps=8,ownerDeadline=Infinity}={}){
  if(!transport||typeof transport.syncPrefix!=='function'||typeof transport.kind!=='string')throw new Error('Explicit vetted transport required');
  if(ownerDeadline!==Infinity&&(!Number.isSafeInteger(ownerDeadline)||ownerDeadline<=Date.now()))throw new Error('Owner transport deadline is invalid or expired');
  if(!Number.isSafeInteger(steps)||steps<1||steps>32)throw new Error('Transport steps must be 1–32');
  return withCoordinatorLock(dir,async coordinatorToken=>{
  let count=0,localPreview,localBlocker;
  const begin=Date.now(), initial=loadState(dir), maxWall=initial.config.limits.maxWallMs;
  const deadline=Math.min(begin+maxWall,ownerDeadline);
  while(count<steps&&Date.now()<deadline&&!isStopped(dir)){
    const prefix=await transport.syncPrefix(dir,{maxActions:1,deadline,coordinatorToken});
    if(prefix.localPreview)localPreview=prefix.localPreview;
    if(prefix.localBlocker)localBlocker=prefix.localBlocker;
    if(prefix.status==='partial'){count++;continue;}
    if(prefix.status!=='verified')return {reason:prefix.reason,evidence:prefix.evidence,steps:count,...(localPreview?{localPreview}:{}),...(localBlocker?{localBlocker}:{})};
    if(!hasExactVerifiedPrefix(loadState(dir),prefix.evidence))throw new Error('Transport did not prove the complete current action prefix');
    const state=replay(loadState(dir));
    if(state.completed)return {reason:'quiescent-'+transport.kind+'-receipts-verified',steps:count,state,evidence:prefix.evidence,...(localPreview?{localPreview}:{}),...(localBlocker?{localBlocker}:{})};
    if(state.pending)return {reason:'uncertain-inference-requires-owner-reconciliation',steps:count,state};
    if(isStopped(dir))break;
    const remaining=deadline-Date.now();if(remaining<=0)break;
    const decision=await run(dir,provider,{steps:1,wallBudgetMs:remaining,coordinatorToken});
    if(decision.actionsThisRun!==1)return {reason:decision.reason,steps:count,state:decision.state};
    // Never generate another decision from an unverified transaction or a
    // rehearsal-only project result. Reconcile through the configured chain.
    const receipt=await transport.syncPrefix(dir,{maxActions:1,deadline,coordinatorToken});
    if(receipt.localPreview)localPreview=receipt.localPreview;
    if(receipt.localBlocker)localBlocker=receipt.localBlocker;
    if(receipt.status!=='verified')return {reason:receipt.reason,steps:count,evidence:receipt.evidence,...(localPreview?{localPreview}:{}),...(localBlocker?{localBlocker}:{})};
    if(!hasExactVerifiedPrefix(loadState(dir),receipt.evidence))throw new Error('Transport returned incomplete post-action evidence');
    count++;
    if(decision.state.completed)return {reason:'quiescent-'+transport.kind+'-receipts-verified',steps:count,state:decision.state,evidence:receipt.evidence,...(localPreview?{localPreview}:{}),...(localBlocker?{localBlocker}:{})};
  }
  return {reason:isStopped(dir)?'owner-stopped':Date.now()>=deadline?'wall-time-limit':'step-limit',steps:count,state:replay(loadState(dir)),...(localPreview?{localPreview}:{}),...(localBlocker?{localBlocker}:{})};
  });
}
