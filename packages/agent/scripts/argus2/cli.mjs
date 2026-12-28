#!/usr/bin/env node
import { parseArgs } from 'node:util';
import * as path from 'node:path';
import {
  createState,loadState,newConfig,readJson,stop,resume,exportState,importState,discardPending,isStopped,
} from './state.mjs';
import { replay } from './cooperative.mjs';
import { run } from './runner.mjs';
import { FixtureProvider,LocalHttpProvider } from './providers.mjs';
import { RemoteHttpProvider } from './providers-remote.mjs';
import { planPoa,discoverCapabilities,auditPlan } from './poa-plan.mjs';
import { loadResearchCorpus,researchCorpusSummary } from './research-corpus.mjs';
import { validateLoopConfig } from './research-loop.mjs';
import { exportResearchDossier } from './research-dossier.mjs';

const HELP=`Argus II — bounded research rehearsal (this command has no live chain; optional hosted inference may incur charges)

  init --state DIR [--org NAME] [--members 3..5] [--config FILE] [--corpus-manifest PUBLIC_FILE] [--research-loop]
  run --state DIR [--steps N] [--provider fixture|local-http|remote-http] [--endpoint URL --model NAME]
    remote-http additionally requires --allow-external-inference [--token-limit-field max_completion_tokens|max_tokens]
  provider-check --state DIR [--provider local-http|remote-http] --endpoint URL --model NAME
    remote-http additionally requires --allow-external-inference [--token-limit-field max_completion_tokens|max_tokens]
  status --state DIR
  stop --state DIR
  resume --state DIR
  abandon-pending --state DIR
  export --state DIR --file NEW_FILE
  research-dossier --state DIR --output-dir NEW_DIR
  import --state NEW_DIR --file FILE
  poa-plan --state DIR [--cli /absolute/path/to/poa-cli/dist/index.js]
  chain-verify --state DIR --fixture FILE
  chain-replay --state DIR --fixture FILE --confirm-local-chain [--steps N] [--advance-test-clock]
  local-run --state DIR --fixture FILE --confirm-local-chain [--steps N] [--advance-test-clock] [--provider fixture|local-http|remote-http] [--endpoint URL --model NAME]
    remote-http additionally requires --allow-external-inference [--token-limit-field max_completion_tokens|max_tokens]

The versioned --research-loop enables adaptive feedback, attributed brain and optional deterministic research tools.
The optional public corpus is explicitly supplied by the owner and hash-verified at init.
Research dossiers are private local journal evidence, never published or executed.
Default run uses a deterministic fixture; it is NOT an AI model or on-chain execution.
Explicit local-http uses an owner-operated loopback model endpoint, no keys.
Explicit remote-http uses owner-selected HTTPS, ARGUS_PROVIDER_API_KEY and a
per-invocation opt-in to external research data transfer and possible charges.
Do not use subscription sessions or existing API credentials implicitly.
chain-replay is optional and only works with an independently provisioned,
scope-verified fresh Anvil chain 31337. It executes only the rehearsal's fixed
Poa lifecycle and verifies actual receipts. The separate experimental owner
command live-cli.mjs requires independently reviewed scope and explicit
execution/gas authorization; it never runs through this rehearsal command.`;
function int(s,def,name){
  if(s===undefined)return def;
  if(!/^[0-9]+$/.test(s)||!Number.isSafeInteger(Number(s)))throw new Error('Invalid '+name);
  return Number(s);
}
const opts={
 state:{type:'string'},org:{type:'string'},members:{type:'string'},config:{type:'string'},
 steps:{type:'string'},provider:{type:'string'},endpoint:{type:'string'},model:{type:'string'},
 file:{type:'string'},cli:{type:'string'},fixture:{type:'string'},
 'corpus-manifest':{type:'string'},'output-dir':{type:'string'},'research-loop':{type:'boolean'},
 'confirm-local-chain':{type:'boolean'},'advance-test-clock':{type:'boolean'},
 'allow-external-inference':{type:'boolean'},'token-limit-field':{type:'string'},
};
const flags={
 init:['state','org','members','config','corpus-manifest','research-loop'],run:['state','steps','provider','endpoint','model','allow-external-inference','token-limit-field'],
 'provider-check':['state','provider','endpoint','model','allow-external-inference','token-limit-field'],status:['state'],stop:['state'],resume:['state'],'abandon-pending':['state'],export:['state','file'],import:['state','file'],
 'research-dossier':['state','output-dir'],'poa-plan':['state','cli'],'chain-verify':['state','fixture'],'chain-replay':['state','fixture','steps','confirm-local-chain','advance-test-clock'],
 'local-run':['state','fixture','steps','confirm-local-chain','advance-test-clock','provider','endpoint','model','allow-external-inference','token-limit-field'],
};
function selectProvider(values,{probe=false}={}){
  const kind=values.provider??(probe?'local-http':'fixture');
  if(kind==='remote-http')return new RemoteHttpProvider({endpoint:values.endpoint,model:values.model,
    tokenLimitField:values['token-limit-field'],allowExternalInference:values['allow-external-inference']===true});
  if(values['allow-external-inference']!==undefined||values['token-limit-field']!==undefined)
    throw new Error('External inference flags only permitted with --provider remote-http');
  if(kind==='local-http')return new LocalHttpProvider({endpoint:values.endpoint,model:values.model});
  if(kind==='fixture'&&!probe){
    if(values.endpoint||values.model)throw new Error('Fixture cannot accept an endpoint or model');
    return new FixtureProvider();
  }
  throw new Error('Unknown provider; no arbitrary command/provider plugin execution');
}
async function main(argv){
  if(argv.length===0||argv[0]==='--help'||argv[0]==='help'){console.log(HELP);return;}
  const command=argv[0];if(!Object.hasOwn(flags,command))throw new Error('Unknown Argus II command');
  const {values}=parseArgs({args:argv.slice(1),options:opts,strict:true,allowPositionals:false});
  for(const k of Object.keys(values))if(!flags[command].includes(k))throw new Error('Flag not permitted for '+command+': '+k);
  if(!values.state)throw new Error('--state is required; no shared HOME default');
  const dir=path.resolve(values.state);let result;
  const need=k=>{if(!values[k])throw new Error('--'+k+' is required');return path.resolve(values[k]);};
  switch(command){
  case 'init':{
    if(values.config&&(values.org||values.members))throw new Error('Use either --config or --org/--members');
    let options=values.config?readJson(need('config')):{org:values.org,members:int(values.members,3,'members')};
    const allowed=['org','members','mission','identities','limits','researchLoop'];
    if(Object.keys(options).some(k=>!allowed.includes(k)))throw new Error('Unexpected init config field');
    if(values['research-loop']){
      if(Object.hasOwn(options,'researchLoop'))validateLoopConfig(options.researchLoop);
      options={...options,researchLoop:{version:1,brainMemoryVersion:1,researchToolsVersion:1}};
    }
    if(values['corpus-manifest'])options={...options,researchCorpus:loadResearchCorpus(need('corpus-manifest'))};
    const cp=createState(dir,newConfig(options));
    result={version:cp.version,runId:cp.config.runId,mode:cp.config.mode,actors:cp.config.actors.map(({id,address})=>({id,address})),limits:cp.config.limits,
      ...(cp.config.researchCorpus?{researchCorpus:researchCorpusSummary(cp.config.researchCorpus)}:{}),
      ...(cp.config.researchLoop?{researchLoop:cp.config.researchLoop}:{})};
    break;
  }
  case 'run':case 'local-run':{
    const provider=selectProvider(values);
    if(command==='local-run'){
      const {runLocalCooperative}=await import('./local-run.mjs');
      result=await runLocalCooperative(dir,readJson(need('fixture')),provider,{confirmLocalChain:values['confirm-local-chain']===true,advanceClock:values['advance-test-clock']===true,steps:int(values.steps,8,'steps')});
    }else result=await run(dir,provider,{steps:int(values.steps,8,'steps')});
    break;
  }
  case 'provider-check':{loadState(dir);if(isStopped(dir))throw new Error('Owner stop is set');result=await selectProvider(values,{probe:true}).probe();break;}
  case 'status':{
    const cp=loadState(dir);result={stopped:isStopped(dir),mode:cp.config.mode,runId:cp.config.runId,actors:cp.config.actors.map(({id,address})=>({id,address})),limits:cp.config.limits,state:replay(cp),...(cp.config.researchCorpus?{researchCorpus:researchCorpusSummary(cp.config.researchCorpus)}:{})};break;
  }
  case 'stop':stop(dir);result={stopped:true};break;
  case 'resume':await resume(dir);result={stopped:false,note:'No work is automatically scheduled; invoke run explicitly.'};break;
  case 'abandon-pending':await discardPending(dir,replay);result={abandoned:true,note:'Unknown attempt remains counted. A new run must be explicitly requested.'};break;
  case 'export':result=await exportState(dir,need('file'));break;
  case 'research-dossier':result=await exportResearchDossier(dir,need('output-dir'));break;
  case 'import':{const cp=importState(need('file'),dir,replay);result={runId:cp.config.runId,events:cp.events.length,stopped:isStopped(dir)};break;}
  case 'poa-plan':{result=planPoa(loadState(dir));if(values.cli)result.manifestAudit=auditPlan(result,discoverCapabilities(need('cli')));break;}
  case 'chain-verify':{const {validateFixture,preflightLocal,LoopbackRpc}=await import('./local-chain.mjs');const fixture=validateFixture(readJson(need('fixture')),loadState(dir));result=await preflightLocal(new LoopbackRpc(fixture.rpc),fixture);break;}
  case 'chain-replay':{
    const {replayLocalChain}=await import('./local-chain.mjs');
    result=await replayLocalChain(dir,readJson(need('fixture')),{confirmLocalChain:values['confirm-local-chain']===true,advanceClock:values['advance-test-clock']===true,maxActions:int(values.steps,1,'steps')});
    break;
  }
  default:throw new Error('Unknown command');
  }
  console.log(JSON.stringify(result,null,2));
  if(result.reason==='provider-failed'||result.reason?.includes('uncertain')||result.manifestAudit?.pass===false)process.exitCode=1;
}
main(process.argv.slice(2)).catch(error=>{console.error(error?.message??'Argus II error');process.exitCode=1;});
