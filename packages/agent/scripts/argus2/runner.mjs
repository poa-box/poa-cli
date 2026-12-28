// Only one process owns a rehearsal at a time. Inference is reserved BEFORE
// dispatch. An uncertain response is never retried automatically.
import fs from 'node:fs';
import path from 'node:path';
import { appendEvent, isStopped, loadState,saveState,withLock } from './state.mjs';
import { apply,buildRequest,nextAction,replay,requestIdFor,validateResult,validateUsage } from './cooperative.mjs';

function sanitizedFailure(error) {
  // Never record/echo raw provider errors (may contain prompts, tokens or URLs).
  return error?.name==='AbortError'||error?.name==='TimeoutError'?'provider canceled or timed out':'provider response failed validation or request failed';
}
export async function run(dir,provider,{steps=8,wallBudgetMs,coordinatorToken}={}) {
  if(!Number.isSafeInteger(steps)||steps<1||steps>160)throw new Error('Steps must be 1–160');
  if(wallBudgetMs!==undefined&&(!Number.isSafeInteger(wallBudgetMs)||wallBudgetMs<1))throw new Error('Invalid remaining wall budget');
  return withLock(dir,async()=>{
    if(fs.existsSync(path.join(dir,'live-chain-evidence.json'))&&!coordinatorToken)throw new Error('Live-bound state requires verified cooperative transport; no standalone inference');
    let cp=loadState(dir);let s=replay(cp);
    const wall=Math.min(wallBudgetMs??Infinity,cp.config.limits.maxWallMs);
    const started=Date.now();let done=0;
    const idle=()=>s.researchLoop?.cycles.at(-1)?.stage==='awaiting-independent-volunteers'?'awaiting-independent-volunteers':'quiescent';
    const finish=(reason)=>({reason,actionsThisRun:done,state:s,checkpointHead:cp.events.at(-1)?.hash??cp.configHash});
    if(isStopped(dir))return finish('owner-stopped');
    if(s.pending)return finish('uncertain-inference-requires-owner-reconciliation');
    while(done<steps){
      if(isStopped(dir))return finish('owner-stopped');
      if(Date.now()-started>=wall)return finish('wall-time-limit');
      if(s.actions>=cp.config.limits.maxActions)return finish('action-limit');
      const action=nextAction(cp.config,s);
      if(!action)return finish(idle());
      if(action.needsInference){
        if(s.providerCalls>=cp.config.limits.maxProviderCalls)return finish('provider-call-limit');
        // No IO before validating the deterministic action and fixed prompt.
        const request=buildRequest(cp.config,s,action);
        const requestId=requestIdFor(cp.config,s,action);
        appendEvent(cp,'inference.requested',{requestId,action,provider:provider.label,
          ...(request.researchEvidence?{researchEvidence:request.researchEvidence}:{}),
          ...(request.loopEvidence?{loopEvidence:request.loopEvidence}:{})});
        s=replay(cp);
        saveState(dir,cp);
        // Owner can create STOP while the generation is in flight. Check before
        // dispatch and again AFTER it returns, before any action mutation.
        if(isStopped(dir))return finish('owner-stopped-pending-inference');
        const timeout=Math.min(cp.config.limits.maxCallMs,wall-(Date.now()-started));
        if(timeout<=0)return finish('wall-time-limit-pending-inference');
        const controller=new AbortController();
        const timer=setTimeout(()=>controller.abort(),timeout);
        const poll=setInterval(()=>{if(isStopped(dir))controller.abort();},50);
        const abort=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}));
        try{
          // Bound runtime wait even if a custom test provider ignores abort.
          const response=await Promise.race([provider.generate(request,{signal:controller.signal}),abort]);
          if(isStopped(dir))return finish('owner-stopped-pending-inference');
          if(controller.signal.aborted||Date.now()-started>=wall)return finish('wall-time-limit-pending-inference');
          const result=validateResult(action,response.result,request.researchEvidence?.excerptIds??null,!!cp.config.researchLoop,cp.config.researchLoop?.researchToolsVersion===1);
          const usage=validateUsage(response.usage);
          // Apply on a detached copy; partial validation cannot corrupt current
          // persisted state. Commit result and action together in one atomic file.
          const next=structuredClone(cp);
          const nextState=apply(next,action,result,{requestId,usage});
          saveState(dir,next);cp=next;s=nextState;done++;
        } catch(error) {
          if(isStopped(dir))return finish('owner-stopped-pending-inference');
          const failure=structuredClone(cp);
          appendEvent(failure,'inference.failed',{requestId,reason:sanitizedFailure(error)});
          const checked=replay(failure);
          // If fs persistence itself failed, a previous action commit may be
          // uncertain. Fail rather than overwriting it with an older journal.
          const disk=loadState(dir);
          if(disk.events.at(-1)?.hash!==cp.events.at(-1)?.hash)throw new Error('Checkpoint changed during action; reconcile from disk');
          saveState(dir,failure);cp=failure;s=checked;
          return finish('provider-failed');
        } finally{clearInterval(poll);clearTimeout(timer);}
      }else{
        if(isStopped(dir))return finish('owner-stopped');
        const next=structuredClone(cp),nextState=apply(next,action,{});
        saveState(dir,next);cp=next;s=nextState;done++;
      }
    }
    return finish(nextAction(cp.config,s)===null&&s.actions<cp.config.limits.maxActions?idle():'step-limit');
  },coordinatorToken);
}
