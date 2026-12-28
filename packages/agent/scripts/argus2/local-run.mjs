// Explicit local Anvil transport, never a production RPC adapter.
import { replayLocalChain } from './local-chain.mjs';
import { runCooperativeWithTransport } from './transport-run.mjs';

export function makeLocalTransport(fixture,{confirmLocalChain=false,advanceClock=false}={}) {
  if(!confirmLocalChain)throw new Error('Explicit --confirm-local-chain is required');
  return {kind:'local',async syncPrefix(dir,{maxActions,deadline,coordinatorToken}){
    const result=await replayLocalChain(dir,fixture,{confirmLocalChain,advanceClock,maxActions,deadline,coordinatorToken});
    return {...result,status:result.reason==='local-prefix-verified'?'verified':result.reason==='local-step-limit'?'partial':'blocked'};
  }};
}
export async function runLocalCooperative(dir,fixture,provider,options={}) {
  return runCooperativeWithTransport(dir,provider,makeLocalTransport(fixture,options),options);
}
