#!/usr/bin/env node
// Deliberately separate operator command; never installed as an agent tool.
import { parseArgs } from 'node:util';
import path from 'node:path';
import fs from 'node:fs';
import { loadState,readJson,isStopped } from './state.mjs';
import { checkLiveScope,checkLiveProfiles,runLiveCooperative } from './live-transport.mjs';
import { selectLiveProvider } from './live-provider.mjs';
import { prepareLiveManifest } from './live-prepare.mjs';
import { manifestApproval,validateLiveManifest } from './live-scope.mjs';

const help=`Experimental Argus II operator-only bounded Gnosis research transport
  prepare --state DIR --seed FILE --out NEW_MANIFEST
  check --state DIR --manifest FILE
  check-profiles --state DIR --manifest FILE
  run --state DIR --manifest FILE --execute-reviewed DIGEST --endpoint URL --model NAME [--provider local-http|remote-http] [--steps 1..32] [--follow-minutes 1..720] [--local-preview]
    remote-http also needs --allow-external-inference [--token-limit-field max_completion_tokens|max_tokens]

prepare captures the read-only on-chain scope to a private new candidate file.
Observed code hashes are NOT independent proof of a reviewed source build.
check is read-only: verifies chain, exact contract code, static beacons, org,
authority and fee/award scope. It never opens a profile or signs.
check-profiles separately verifies local keys, custody paths and submission
journals in isolated workers: no RPC, sign, inference, or state writes.
An owner MUST
independently review the deployment/code hashes and manifest before using run.
run is disabled without the exact reviewed chain digest and explicit model.
--local-preview adds a read-only exact local simulation before EACH live
transaction. It never replaces the separately verified live HTTPS gates.
An unavailable or failed local preview blocks that action.
Hosted inference independently requires per-invocation external data/cost
consent and the dedicated ARGUS_PROVIDER_API_KEY. No real API purchase or
credential search is performed; the owner supplies donated compute.
It executes only bounded, zero-value research lifecycle calls; gas costs real
native currency. No real compute purchase, publication, sponsor or funding.
Until independently reviewed and deployed bindings match, do not enable.
If a pending send is uncertain, never replay or replace it; resume by exact
canonical receipt only. Explicit --follow-minutes polls vote close/known hash
without sending duplicates, then continues until the owner time bound or STOP.
No work is scheduled outside that invocation.
`;
async function main(argv){
 if(!argv.length||['help','--help'].includes(argv[0])){console.log(help);return;}
 // Explicit local-only mode is incompatible with all ordinary live actions,
 // including read-only HTTPS preparation/check and private profile probes.
 if(['1','true'].includes(String(process.env.POP_LOCAL_ONLY).toLowerCase()))throw new Error('Local-only environment cannot enter live transport');
 const cmd=argv[0],{values}=parseArgs({args:argv.slice(1),strict:true,allowPositionals:false,options:{state:{type:'string'},seed:{type:'string'},out:{type:'string'},manifest:{type:'string'},'execute-reviewed':{type:'string'},endpoint:{type:'string'},model:{type:'string'},steps:{type:'string'},'follow-minutes':{type:'string'},provider:{type:'string'},'allow-external-inference':{type:'boolean'},'token-limit-field':{type:'string'},'local-preview':{type:'boolean'}}});
 if(!values.state)throw new Error('Explicit --state required');
 const dir=path.resolve(values.state);
 if(cmd==='prepare'){
  if(!values.seed||!values.out||Object.keys(values).some(k=>!['state','seed','out'].includes(k)))throw new Error('Use prepare with explicit state, seed and new output');
  const out=path.resolve(values.out);if(fs.existsSync(out))throw new Error('Manifest destination exists');
  const {manifest,approval,check}=await prepareLiveManifest(dir,readJson(path.resolve(values.seed)));
  const fd=fs.openSync(out,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(manifest,null,2)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  console.log(JSON.stringify({status:'candidate-not-authorized',approval,check},null,2));return;
 }
 if(!['check','check-profiles','run'].includes(cmd)||!values.manifest||values.seed||values.out)throw new Error('Use check/check-profiles/run with explicit --state and --manifest');
 const m=readJson(path.resolve(values.manifest));
 if(cmd==='check'){
  if(Object.keys(values).some(k=>!['state','manifest'].includes(k)))throw new Error('check accepts only state and manifest');
  // Avoid printing pending calldata, actor profile paths, RPC URI, or
  // private research context. The owner can inspect local JSON themselves.
  const result=await checkLiveScope(dir,m);
  const {evidence,...publicResult}=result;
  console.log(JSON.stringify(publicResult,null,2));if(result.status!=='read-only-verified')process.exitCode=1;
  return;
 }
 if(cmd==='check-profiles'){
  if(Object.keys(values).some(k=>!['state','manifest'].includes(k)))throw new Error('check-profiles accepts only state and manifest');
  const result=await checkLiveProfiles(dir,m);
  console.log(JSON.stringify(result,null,2));if(result.status!=='local-profiles-verified')process.exitCode=1;
  return;
 }
 if(['1','true'].includes(String(process.env.POP_READONLY).toLowerCase())||['1','true'].includes(String(process.env.POP_LOCAL_ONLY).toLowerCase()))throw new Error('Read-only environment cannot run live research');
 if(values['execute-reviewed']!==manifestApproval(m)||!values.endpoint||!values.model)throw new Error('Review exact digest, explicit model and endpoint before any execution');
 // The coordinator/model process must not carry inherited wallet selection
 // or a founder key. Only the private signer loads the exact actor profile.
 if(['POP_PRIVATE_KEY','POP_ENV_FILE','POP_PROFILE_FILE'].some(k=>Object.hasOwn(process.env,k)))throw new Error('Clear inherited wallet key and profile environment before live run');
 validateLiveManifest(m,loadState(dir));const steps=values.steps===undefined?8:Number(values.steps);
 if(!Number.isSafeInteger(steps)||steps<1||steps>32)throw new Error('Steps must be 1–32');
 if(values['local-preview']){const {localPolicy}=await import('./local-gnosis-rpc.mjs');localPolicy();}
 const provider=selectLiveProvider(values);
 const follow=values['follow-minutes']===undefined?null:Number(values['follow-minutes']);
 if(follow!==null&&(!Number.isSafeInteger(follow)||follow<1||follow>720))throw new Error('Follow minutes must be 1–720');
 const ownerDeadline=Math.min(m.limits.expiresAtMs,follow===null?Infinity:Date.now()+follow*60_000);
 let result;
 do{
  result=await runLiveCooperative(dir,m,provider,{explicitExecute:true,approveManifest:values['execute-reviewed'],steps,ownerDeadline,localPreview:values['local-preview']===true});
  console.log(JSON.stringify({reason:result.reason,steps:result.steps,confirmed:result.evidence?.records.length,pending:!!result.evidence?.pending,...(result.localPreview?{localPreview:result.localPreview}:{})},null,2));
  if(follow===null||isStopped(dir)||Date.now()>=ownerDeadline)break;
  // An exact known signed hash can be polled, never a new dispatch while
  // that hash is unresolved. Other uncertainty requires human inspection.
  const wait=result.reason==='awaiting-real-vote-close'||(result.reason==='uncertain-live-submission-no-retry'&&!!result.evidence?.pending?.computedHash);
  const advance=['step-limit','wall-time-limit'].includes(result.reason)&&result.steps>0;
  if(!wait&&!advance)break;
  if(wait){const until=Math.min(ownerDeadline,Date.now()+15_000);while(Date.now()<until&&!isStopped(dir))await new Promise(r=>setTimeout(r,Math.min(1000,until-Date.now())));}
 }while(Date.now()<ownerDeadline&&!isStopped(dir));
 if(!['quiescent-bounded-live-receipts-verified','step-limit','owner-stopped'].includes(result.reason))process.exitCode=1;
}
main(process.argv.slice(2)).catch(()=>{
 // No raw errors or stacks can contain provider or signer credentials.
 console.error('Live operator command blocked. Check manifest, scope, explicit approval, private state and current receipts. No fallback.');
 process.exitCode=1;
});
