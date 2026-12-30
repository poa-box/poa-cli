import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { deriveOrgId } from '@poa-box/core/tx/org';
import { loadIdentityMetadata,makePinInput,makeLiveSeed } from './prepare-argus2-launch-input.mjs';
import { DEFAULT_LIMITS,createState,newConfig,loadState,stop,isStopped } from '../../packages/agent/scripts/argus2/state.mjs';
import { FixtureProvider } from '../../packages/agent/scripts/argus2/providers.mjs';
import { run } from '../../packages/agent/scripts/argus2/runner.mjs';
import { loadResearchCorpus,sha256 } from '../../packages/agent/scripts/argus2/research-corpus.mjs';
import { REVIEWED_RELEASE } from '../../packages/agent/scripts/argus2/reviewed-release.mjs';
import { validateLiveManifest } from '../../packages/agent/scripts/argus2/live-scope.mjs';

const require=createRequire(import.meta.url);
const {makeConfig}=require('./make-argus2-config.cjs');
const entry=fileURLToPath(new URL('./prepare-argus2-launch-input.mjs',import.meta.url));
const addr=n=>'0x'+n.toString(16).padStart(40,'0');
const hash=n=>'0x'+n.toString(16).padStart(64,'0');
const ROOT_RPC='https://rpc.example.org/';
const T=604800000*3500+10000;
const pinValues={orgId:deriveOrgId('Argus II Fixture').orgId,genesisTxHash:hash(21),bootstrapVoteMinutes:10,
  epochCap:'3000000000000000000',maxAward:'1000000000000000000',
  bindingTiming:{minimumVoteMinutes:10,reviewDelaySeconds:60,executionWindowSeconds:3600}};
const liveValues={rpc:ROOT_RPC,registry:addr(100),bootstrapFinalizations:[hash(22),hash(23)],
  notBeforeMs:T,expiresAtMs:T+3600000,taskPayoutRaw:'1000000000000000000',
  maxTxGas:2000000,voteExecuteGas:1500000,maxFeePerGasWei:'3000000000',maxPriorityFeePerGasWei:'1000000000',
  maxTotalGasWei:'100000000000000000',maxActorGasWei:'40000000000000000',confirmations:12};
function setup(t,{username='founder-test_name',target='current-mirror'}={}){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'argus-launch-input-')));
  fs.chmodSync(root,0o700);t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const pub={name:'Argus II Fixture',deployerUsername:username,deployerAddress:addr(1),
    agents:[addr(2),addr(3),addr(4)],deploymentTarget:target,autoUpgrade:target==='current-mirror'};
  const runtime={org:pub.name,identities:['argus_researcher','argus_critic','argus_steward'].map((id,i)=>({
    id,persona:'Owner-reviewed research role '+i,address:pub.agents[i],
  })),mission:'Investigate falsifiable cooperative research, donated compute and independent review.',limits:{...DEFAULT_LIMITS},...(target==='release-static'?{researchLoop:{version:1,brainMemoryVersion:1,researchToolsVersion:1}}:{})};
  const pubFile=path.join(root,'public-manifest.json'),runtimeFile=path.join(root,'runtime-config.json');
  const save=()=>{fs.writeFileSync(pubFile,JSON.stringify(pub),{mode:0o600});fs.writeFileSync(runtimeFile,JSON.stringify(runtime),{mode:0o600});};
  save();
  const state=path.join(root,'state');createState(state,newConfig(runtime));
  return{root,pub,runtime,pubFile,runtimeFile,save,state,meta:loadIdentityMetadata(root)};
}
function exec(s,args){
  // A local preloader prevents an unnoticed fetch and demonstrates that
  // generating either file does not contact the supplied RPC.
  const preload=path.join(s.root,'no-network.mjs');
  if(!fs.existsSync(preload))fs.writeFileSync(preload,"globalThis.fetch=async()=>{process.stdout.write('FORBIDDEN_NETWORK_ATTEMPT\\n');throw Error('sandbox test');};\n");
  const r=spawnSync(process.execPath,['--import',preload,entry,...args],{
    env:{PATH:process.env.PATH,HOME:s.root,LANG:'C.UTF-8'},encoding:'utf8',
  });
  assert.ok(!r.stdout.includes('FORBIDDEN_NETWORK_ATTEMPT'));
  return r;
}
function pinArgs(s,out){return ['pin','--identity-root',s.root,'--org-id',pinValues.orgId,'--genesis-tx-hash',pinValues.genesisTxHash,
  '--bootstrap-vote-minutes','10','--epoch-cap-raw',pinValues.epochCap,'--max-award-raw',pinValues.maxAward,
  '--min-vote-minutes','10','--review-delay-seconds','60','--execution-window-seconds','3600','--out',out];}
function liveArgs(s,pin,out){return ['live-seed','--identity-root',s.root,'--state',s.state,'--pin-input',pin,
  '--registry',liveValues.registry,'--rpc',liveValues.rpc,
  '--setup-finalization',liveValues.bootstrapFinalizations[0],'--setup-finalization',liveValues.bootstrapFinalizations[1],
  '--not-before-ms',String(T),'--expires-at-ms',String(T+3600000),'--task-payout-raw',liveValues.taskPayoutRaw,
  '--max-tx-gas','2000000','--vote-execute-gas','1500000','--max-fee-per-gas-wei',liveValues.maxFeePerGasWei,
  '--max-priority-fee-per-gas-wei',liveValues.maxPriorityFeePerGasWei,'--max-total-gas-wei',liveValues.maxTotalGasWei,
  '--max-actor-gas-wei',liveValues.maxActorGasWei,'--confirmations','12','--out',out];}

test('actual CLI emits exact pin input matching founding charter and no key/profile access or network',t=>{
  const s=setup(t),out=path.join(s.root,'public-pin-input.json');
  // No actor profile dirs or .env files exist. Pure assembly still succeeds.
  assert.ok(s.runtime.identities.every(a=>!fs.existsSync(path.join(s.root,a.id))));
  const r=exec(s,pinArgs(s,out));assert.equal(r.status,0,r.stderr);
  assert.equal(JSON.parse(r.stdout).status,'local-input-created-unverified');
  const result=JSON.parse(fs.readFileSync(out));
  assert.deepEqual(result,makePinInput(s.meta,pinValues));
  assert.deepEqual(Object.keys(result).sort(),['orgId','genesisTxHash','founder','agents','roleName','threshold','maxMembers','vouchQuorum','bootstrapVoteMinutes','epochCap','maxAward','bindingTiming'].sort());
  // Existing founding config supplies the same policy, not an observed chain fact.
  const founding=makeConfig({...s.pub,deployerUsername:'fixture'});
  assert.equal(result.roleName,founding.roles[0].name);assert.equal(result.threshold,founding.hybridVoting.thresholdPct);
  assert.equal(result.maxMembers,founding.roles[0].maxMembers);assert.equal(result.vouchQuorum,founding.roles[0].vouching.quorum);
  assert.deepEqual(result.agents,founding.roles[0].distribution.additionalWearers);
  assert.equal(fs.statSync(out).mode&0o777,0o600);
  assert.equal(loadState(s.state).events.length,0);
});

test('actual live-seed CLI derives only actor profile paths and exact expected schema; evidence fields remain absent',t=>{
  const s=setup(t),pin=path.join(s.root,'pin.json'),out=path.join(s.root,'live-seed.json');
  assert.equal(exec(s,pinArgs(s,pin)).status,0);
  const r=exec(s,liveArgs(s,pin,out));assert.equal(r.status,0,r.stderr);
  const result=JSON.parse(fs.readFileSync(out));
  assert.deepEqual(result,makeLiveSeed(s.meta,s.state,JSON.parse(fs.readFileSync(pin)),liveValues));
  assert.deepEqual(Object.keys(result).sort(),['chainId','rpc','orgId','registry','actors','limits','bootstrapFinalizations'].sort());
  assert.equal(result.chainId,100);assert.deepEqual(result.bootstrapFinalizations,liveValues.bootstrapFinalizations);
  for(const a of s.runtime.identities){
    assert.deepEqual(result.actors[a.id],{address:a.address,profile:path.join(s.root,a.id,'.pop-agent','.env')});
    assert.ok(!fs.existsSync(result.actors[a.id].profile)); // No key reads/writes or existence requirement.
  }
  assert.equal(result.limits.maxActions,s.runtime.limits.maxActions);
  assert.equal(result.limits.maxProjects,s.runtime.limits.maxProjects);
  assert.equal(fs.statSync(out).mode&0o777,0o600);
  assert.ok(!('approval'in result)&&!('genesisHash'in result)&&!('issuance'in result)&&!('modules'in result));
  assert.equal(loadState(s.state).events.length,0);
});

test('generated seed limits and actor identities are compatible with the actual canonical live manifest validator',t=>{
  const s=setup(t,{target:'release-static'}),pin=makePinInput(s.meta,pinValues),cp=loadState(s.state),seed=makeLiveSeed(s.meta,s.state,pin,{...liveValues,bootstrapFinalizations:[hash(22)]});
  // These deliberately synthetic observations test shape compatibility ONLY;
  // actual live-prepare must observe independently reviewed chain facts.
  const binding=(proxy,n)=>({proxy,proxyCodeHash:hash(n),beacon:addr(n+1),beaconCodeHash:hash(n+1),implementation:addr(n+2),implementationCodeHash:hash(n+2)});
  const manifest={version:1,purpose:'argus2-bounded-research',releaseSource:REVIEWED_RELEASE.source,
    configHash:cp.configHash,runId:cp.config.runId,chainId:seed.chainId,rpc:seed.rpc,genesisHash:hash(70),orgId:seed.orgId,
    registry:binding(seed.registry,1000),
    modules:Object.fromEntries(['authority','taskManager','voting','directVoting','executor','token'].map((k,i)=>[k,binding(addr(200+i),1100+i*10)])),
    actors:Object.fromEntries(Object.entries(seed.actors).map(([k,a])=>[k,{...a,initialNonce:'0'}])),
    limits:seed.limits,metadataPolicy:'fixed-labels-and-digest-only-no-publication',
    bootstrapFinalizations:seed.bootstrapFinalizations.map((txHash,i)=>({proposalId:String(i),txHash,blockHash:hash(80+i)})),
    issuance:{epoch:String(Math.floor(T/604800000)),epochCapRaw:pin.epochCap,delegatedCapRaw:pin.maxAward,initialUsedRaw:'0'}};
  const reviewed=REVIEWED_RELEASE.registry;manifest.genesisHash=REVIEWED_RELEASE.genesisHash;
 manifest.registry={...manifest.registry,proxy:reviewed.proxy,beacon:reviewed.root,proxyCodeHash:reviewed.proxyCodeHash,beaconCodeHash:reviewed.beaconCodeHash,implementation:reviewed.implementation,implementationCodeHash:reviewed.runtimeHash};
 for(const [k,x] of Object.entries(REVIEWED_RELEASE.modules))Object.assign(manifest.modules[k],{implementation:x.implementation,implementationCodeHash:x.runtimeHash,beaconCodeHash:x.localBeaconRuntimeHash});
 manifest.bootstrapFinalizations=manifest.bootstrapFinalizations.slice(0,1);
 assert.equal(validateLiveManifest(manifest,cp,{now:T+100}),manifest);
});

test('fresh corpus-enabled checkpoint remains compatible without exposing source content in seed',t=>{
  const s=setup(t),corpus=loadResearchCorpus(fileURLToPath(new URL('./public-research/manifest.json',import.meta.url)));
  const dir=path.join(s.root,'corpus-state');createState(dir,newConfig({...s.runtime,researchCorpus:corpus}));
  const pin=makePinInput(s.meta,pinValues),seed=makeLiveSeed(s.meta,dir,pin,liveValues);
  assert.equal(seed.orgId,pin.orgId);assert.ok(!JSON.stringify(seed).includes(corpus.hash));
  assert.ok(!Object.hasOwn(seed,'researchCorpus'));assert.equal(loadState(dir).config.researchCorpus.hash,corpus.hash);
});

test('a large legitimate corpus checkpoint uses the bounded state reader, not the public JSON limit',t=>{
  const s=setup(t),sourceDir=path.join(s.root,'public');fs.mkdirSync(sourceDir,{mode:0o700});
  const text='Public evidence notes about canonical receipt verification and portability. '.repeat(300).slice(0,16*1024);
  const sources=[];
  for(let i=0;i<5;i++){
    const file='source'+i+'.md';fs.writeFileSync(path.join(sourceDir,file),text);
    sources.push({id:'source'+i,title:'Public source '+i,path:file,sha256:sha256(Buffer.from(text))});
  }
  const manifest=path.join(sourceDir,'manifest.json');
  fs.writeFileSync(manifest,JSON.stringify({version:1,classification:'public-owner-supplied',sources}));
  const dir=path.join(s.root,'large-state');createState(dir,newConfig({...s.runtime,researchCorpus:loadResearchCorpus(manifest)}));
  assert.ok(fs.statSync(path.join(dir,'checkpoint.json')).size>65536);
  const seed=makeLiveSeed(s.meta,dir,makePinInput(s.meta,pinValues),liveValues);
  assert.ok(!JSON.stringify(seed).includes(text.slice(0,100)));
});

test('checkpoint must be owner-only regular nonlinked before any read',t=>{
  const s=setup(t),pin=makePinInput(s.meta,pinValues),checkpoint=path.join(s.state,'checkpoint.json'),saved=path.join(s.root,'saved-checkpoint.json');
  fs.renameSync(checkpoint,saved);
  fs.symlinkSync(saved,checkpoint);
  assert.throws(()=>makeLiveSeed(s.meta,s.state,pin,liveValues),/private regular file/);
  fs.unlinkSync(checkpoint);fs.linkSync(saved,checkpoint);
  assert.throws(()=>makeLiveSeed(s.meta,s.state,pin,liveValues),/private regular file/);
  fs.unlinkSync(checkpoint);fs.renameSync(saved,checkpoint);
  fs.chmodSync(checkpoint,0o644);assert.throws(()=>makeLiveSeed(s.meta,s.state,pin,liveValues),/private regular file/);
  fs.chmodSync(checkpoint,0o600);assert.doesNotThrow(()=>makeLiveSeed(s.meta,s.state,pin,liveValues));
});

test('accepts actual 1–64 ASCII normalized public username syntax, preserves the org name',t=>{
  for(const username of ['a','Z-1','Long_Name-With-Hyphens_'.padEnd(64,'a')]){
    const s=setup(t,{username});
    assert.equal(s.meta.org,s.pub.name);assert.ok(!Object.hasOwn(makePinInput(s.meta,pinValues),'deployerUsername'));
  }
  for(const username of ['','a b','a@b','é','a'.repeat(65)]){
    const s=setup(t);s.pub.deployerUsername=username;s.save();
    assert.throws(()=>loadIdentityMetadata(s.root),/username/);
  }
});

test('identity manifests must agree exactly, reject unknown fields and non-mirror path',t=>{
  for(const mutate of [
    s=>{s.pub.agents[0]=s.pub.deployerAddress;},
    s=>{s.pub.agents[1]=s.pub.agents[0];},
    s=>{s.runtime.identities[0].address=addr(99);},
    s=>{s.runtime.identities[0].id='../founder';},
    s=>{[s.runtime.identities[0],s.runtime.identities[1]]=[s.runtime.identities[1],s.runtime.identities[0]];},
    s=>{s.runtime.org='Different organization';},
    s=>{s.pub.deploymentTarget='candidate-local';s.pub.autoUpgrade=false;},
    s=>{delete s.runtime.limits.maxActions;},
    s=>{s.pub.privateKey='fake-not-read';},
  ]){
    const s=setup(t);mutate(s);s.save();assert.throws(()=>loadIdentityMetadata(s.root));
  }
});

test('pin input requires explicit actual nonzero hash fields and bounded issuance/timing, no defaults',t=>{
  const s=setup(t);
  for(const mutate of [
    v=>{v.orgId=hash(0);},v=>{v.orgId=hash(99);},v=>{v.genesisTxHash='fake';},v=>{v.epochCap='3000000000000000001';},
    v=>{v.maxAward='1000000000000000001';},v=>{v.epochCap='1';},v=>{v.maxAward='1e18';},
    v=>{v.bootstrapVoteMinutes=9;},v=>{v.bindingTiming.minimumVoteMinutes=0;},
    v=>{v.bindingTiming.reviewDelaySeconds=-1;},v=>{v.bindingTiming.executionWindowSeconds=599;},
    v=>{v.bindingTiming=null;},v=>{delete v.maxAward;},
  ]){const v=structuredClone(pinValues);mutate(v);assert.throws(()=>makePinInput(s.meta,v));}
});

test('live seed rejects changed pin identities/charter, setup hash reuse and unbounded approval values',t=>{
  const s=setup(t),pin=makePinInput(s.meta,pinValues);
  for(const mutate of [v=>{v.orgId=hash(99);},v=>{v.agents=[addr(90),addr(3),addr(4)];},v=>{v.founder=addr(90);},v=>{v.threshold=60;},v=>{v.vouchQuorum=0;},v=>{v.bindingTiming=null;}]){
    const prior=structuredClone(pin);mutate(prior);assert.throws(()=>makeLiveSeed(s.meta,s.state,prior,liveValues));
  }
  for(const mutate of [
    v=>{v.bootstrapFinalizations=[];},v=>{v.bootstrapFinalizations=[pin.genesisTxHash];},
    v=>{v.bootstrapFinalizations=[hash(0)];},v=>{v.bootstrapFinalizations=[hash(22),hash(22)];},
    v=>{v.bootstrapFinalizations=Array.from({length:9},(_,i)=>hash(100+i));},
    v=>{v.rpc='https://rpc.example.org/token-secret';},v=>{v.rpc='https://user:secret@rpc.example.org/';},
    v=>{v.registry=s.pub.agents[0];},v=>{v.expiresAtMs=v.notBeforeMs;},
    v=>{v.expiresAtMs=v.notBeforeMs+86400001;},v=>{v.notBeforeMs=604800000*3501-500;v.expiresAtMs=v.notBeforeMs+1500;},
    v=>{v.maxTxGas=8000001;},v=>{v.voteExecuteGas=499999;},v=>{v.voteExecuteGas=v.maxTxGas+1;},
    v=>{v.maxFeePerGasWei='1000000000001';},v=>{v.maxPriorityFeePerGasWei='3000000001';},
    v=>{v.maxTotalGasWei='1000000000000000001';},v=>{v.maxActorGasWei='100000000000000001';},
    v=>{v.maxActorGasWei='1';},v=>{v.confirmations=11;},v=>{v.taskPayoutRaw='1000000000000000001';},
    v=>{delete v.confirmations;},
  ]){const v=structuredClone(liveValues);mutate(v);assert.throws(()=>makeLiveSeed(s.meta,s.state,pin,v));}
  const tooSmall=makePinInput(s.meta,{...pinValues,epochCap:'1000000000000000000'});
  assert.throws(()=>makeLiveSeed(s.meta,s.state,tooSmall,liveValues),/awards exceed/);
});

test('fresh checkpoint and exact runtime config required; STOP remains set and evidence markers cannot be bypassed',async t=>{
  const s=setup(t),pin=makePinInput(s.meta,pinValues);
  stop(s.state);assert.doesNotThrow(()=>makeLiveSeed(s.meta,s.state,pin,liveValues));
  assert.equal(isStopped(s.state),true);
  fs.symlinkSync(path.join(s.root,'missing'),path.join(s.state,'live-chain-evidence.json'));
  assert.throws(()=>makeLiveSeed(s.meta,s.state,pin,liveValues),/fresh unlocked runtime/);
  fs.unlinkSync(path.join(s.state,'live-chain-evidence.json'));
  fs.mkdirSync(path.join(s.state,'.run-lock'));
  assert.throws(()=>makeLiveSeed(s.meta,s.state,pin,liveValues),/fresh unlocked runtime/);
  fs.rmdirSync(path.join(s.state,'.run-lock'));
  const other=path.join(s.root,'another-state');createState(other,newConfig({...s.runtime,mission:'Different mission'}));
  assert.throws(()=>makeLiveSeed(s.meta,other,pin,liveValues),/does not match/);
  const used=path.join(s.root,'used-state');createState(used,newConfig(s.runtime));
  await run(used,new FixtureProvider(),{steps:1});
  assert.throws(()=>makeLiveSeed(s.meta,used,pin,liveValues),/fresh unlocked runtime/);
});

test('no overwrite, public-only input paths and parser errors never print mistaken secret bytes',t=>{
  const s=setup(t),out=path.join(s.root,'pin.json'),sentinel='FAKE_TEST_SECRET_VALUE_DO_NOT_ECHO';
  fs.writeFileSync(out,'keep');const blocked=exec(s,pinArgs(s,out));
  assert.notEqual(blocked.status,0);assert.equal(fs.readFileSync(out,'utf8'),'keep');
  const link=path.join(s.root,'link.json');fs.symlinkSync(out,link);
  assert.notEqual(exec(s,pinArgs(s,link)).status,0);assert.equal(fs.readFileSync(out,'utf8'),'keep');
  const envFile=path.join(s.root,'.env');fs.writeFileSync(envFile,sentinel,{mode:0o600});
  const newOut=path.join(s.root,'seed.json');
  const bad=exec(s,liveArgs(s,envFile,newOut));assert.notEqual(bad.status,0);assert.ok(!bad.stderr.includes(sentinel));assert.ok(!fs.existsSync(newOut));
  const broken=path.join(s.root,'broken.json');fs.writeFileSync(broken,sentinel,{mode:0o600});
  const parse=exec(s,liveArgs(s,broken,newOut));assert.notEqual(parse.status,0);assert.ok(!parse.stderr.includes(sentinel));
  const duplicated=exec(s,[...pinArgs(s,newOut),'--epoch-cap-raw','1']);assert.notEqual(duplicated.status,0);
  const extra=exec(s,[...pinArgs(s,newOut),'--execute-reviewed',sentinel]);assert.notEqual(extra.status,0);assert.ok(!extra.stderr.includes(sentinel));
  const missing=pinArgs(s,newOut);missing.splice(missing.indexOf('--max-award-raw'),2);
  assert.notEqual(exec(s,missing).status,0);assert.ok(!fs.existsSync(newOut));
});

test('refuses linked/unsafe manifest files and nonprivate identity roots without any profile access',t=>{
  const s=setup(t),saved=path.join(s.root,'original.json');
  fs.renameSync(s.pubFile,saved);fs.symlinkSync(saved,s.pubFile);
  assert.throws(()=>loadIdentityMetadata(s.root),/no links/);
  fs.unlinkSync(s.pubFile);fs.linkSync(saved,s.pubFile);
  assert.throws(()=>loadIdentityMetadata(s.root),/no links/);
  fs.unlinkSync(s.pubFile);fs.renameSync(saved,s.pubFile);
  fs.chmodSync(s.pubFile,0o644);assert.throws(()=>loadIdentityMetadata(s.root),/owner-only/);
  fs.chmodSync(s.pubFile,0o600);fs.chmodSync(s.root,0o755);
  assert.throws(()=>loadIdentityMetadata(s.root),/owner-only/);fs.chmodSync(s.root,0o700);
  assert.ok(s.runtime.identities.every(a=>!fs.existsSync(path.join(s.root,a.id))));
});

test('release-static setup and live-seed entrypoints preserve explicit target, one exact setup receipt and reject legacy substitution',t=>{
 const s=setup(t,{target:'release-static'}),out=path.join(s.root,'setup.json'),live=path.join(s.root,'live.json');
 const args=pinArgs(s,out);args[0]='setup';
 const r=exec(s,args);assert.equal(r.status,0,r.stderr);
 const pin=JSON.parse(fs.readFileSync(out));assert.equal(pin.deploymentTarget,'release-static');assert.deepEqual(pin,makePinInput(s.meta,pinValues));
 const la=liveArgs(s,out,live);la[la.indexOf('--pin-input')]='--setup-input';const idx=la.lastIndexOf('--setup-finalization');la.splice(idx,2);
 assert.equal(exec(s,la).status,0);const seed=JSON.parse(fs.readFileSync(live));assert.deepEqual(seed.bootstrapFinalizations,[liveValues.bootstrapFinalizations[0]]);
 assert.throws(()=>makeLiveSeed(s.meta,s.state,pin,liveValues),/exactly one/);
 const legacy={...pin};delete legacy.deploymentTarget;assert.throws(()=>makeLiveSeed(s.meta,s.state,legacy,{...liveValues,bootstrapFinalizations:[hash(22)]}));
 const wrong={...pin,deploymentTarget:'current-mirror'};assert.throws(()=>makeLiveSeed(s.meta,s.state,wrong,{...liveValues,bootstrapFinalizations:[hash(22)]}));
});

test('new direct Static inputs require exact graph+brain recipe and bind it to a fresh checkpoint; explicitly legacy mirror remains graphless',t=>{
 const s=setup(t,{target:'release-static'});assert.deepEqual(s.meta.researchLoop,{version:1,brainMemoryVersion:1,researchToolsVersion:1});
 const orig=s.runtime.researchLoop;
 for(const bad of [undefined,{version:1},{version:1,brainMemoryVersion:2},{version:1,brainMemoryVersion:1},{version:1,brainMemoryVersion:1,researchToolsVersion:2},{version:1,brainMemoryVersion:1,researchToolsVersion:1,extra:true}]){
  if(bad===undefined)delete s.runtime.researchLoop;else s.runtime.researchLoop=bad;s.save();assert.throws(()=>loadIdentityMetadata(s.root));
 }
 s.runtime.researchLoop=orig;s.save();
 const pin=makePinInput(loadIdentityMetadata(s.root),pinValues),vs={...liveValues,bootstrapFinalizations:[hash(22)]};
 const graphless=path.join(s.root,'graphless');createState(graphless,newConfig({...s.runtime,researchLoop:undefined}));
 assert.throws(()=>makeLiveSeed(s.meta,graphless,pin,vs),/does not match/);
 const different=path.join(s.root,'graph-only');createState(different,newConfig({...s.runtime,researchLoop:{version:1}}));
 assert.throws(()=>makeLiveSeed(s.meta,different,pin,vs),/does not match/);
 assert.doesNotThrow(()=>makeLiveSeed(s.meta,s.state,pin,vs));
});

function ownedSeedFixture(t){
  const s=setup(t,{target:'release-static'}),pin=makePinInput(s.meta,pinValues),owned=require('./operator-rpc-sources.cjs'),{staticManifest:m}=require('./prepare-argus2-pin-plan.cjs');
  const rpcPolicy=owned.validatePolicy({version:1,mode:'operator-independent',independenceAttested:true,sources:[
    {id:'full-a',endpoint:'http://127.0.0.1:18545',nodeId:'host-a',kind:'full-node'},
    {id:'full-b',endpoint:'http://127.0.0.1:28545',nodeId:'host-b',kind:'full-node'}]},{checkEnvironment:false});
  const n=50049505,tick=Math.floor(Date.now()/1000),executionAnchor={number:String(n),hash:hash(123),stateRoot:hash(124),timestamp:String(tick),provenance:'operator-independent:'+rpcPolicy.policyDigest};
  const hex=n=>'0x'+n.toString(16),anchor={number:hex(n),hash:executionAnchor.hash,timestamp:hex(tick)};
  const release={registry:m.implementationRegistry,roots:Object.entries(m.activeRoots).map(([name,x])=>({name,...x})),code:Object.entries(m.candidateCode).map(([name,x])=>({name,...x})),factories:m.factoryPointers,liquidity:{initialized:true,deposit:'10',claims:'1',solidarity:'2'}};
  const releaseReport={status:'STATIC_RELEASE_READ_ONLY_VERIFIED',chainId:100,source:REVIEWED_RELEASE.source,rpcPolicy,anchor,executionAnchor,release};
  const setupFinalizationReport={status:'STATIC_SETUP_FINALIZATION_READ_ONLY_VERIFIED',chainId:100,source:REVIEWED_RELEASE.source,rpcPolicy,anchor,orgId:pin.orgId,genesisTxHash:pin.genesisTxHash,proposal:{id:'0'},finalization:{txHash:hash(22),blockNumber:hex(n-1),blockHash:hash(55),actor:s.pub.agents[0],transactionIndex:'7'},current:{issuance:[pin.epochCap,pin.maxAward,'0'],timing:Object.values(pin.bindingTiming)}};
  const values={...liveValues,bootstrapFinalizations:[hash(22)],rpc:'http://127.0.0.1:8545',releaseReport,setupFinalizationReport,
    transport:{mode:'local-light',clientRevision:'c753f37f95c889beeb88b770d5cc2b0a714bda1f',checkpointRoot:hash(45),anchor:executionAnchor}};
  return {s,pin,values};
}
test('owned light and full launch seeds use reviewed exact locator and explicit transport',t=>{
  const {s,pin,values}=ownedSeedFixture(t),light=makeLiveSeed(s.meta,s.state,pin,values);
  assert.deepEqual(light.transport,values.transport);
  assert.deepEqual(light.bootstrapFinalizations,[{txHash:hash(22),blockNumber:'50049504',blockHash:hash(55),transactionIndex:'7'}]);
  const full=makeLiveSeed(s.meta,s.state,pin,{...values,rpc:'http://127.0.0.1:18545',transport:{mode:'local-full',provenance:'operator-owned:full-a'}});
  assert.deepEqual(full.transport,{mode:'local-full',provenance:'operator-owned:full-a'});
  for(const mutate of [
    v=>{v.rpc='https://rpc.example.com'},v=>{v.rpc='http://localhost:8545'},
    v=>{v.setupFinalizationReport.finalization.transactionIndex='0x7'},
    v=>{v.setupFinalizationReport.orgId=hash(999)},v=>{v.bootstrapFinalizations=[hash(24)]},
    v=>{v.transport.checkpointRoot=v.transport.anchor.hash},v=>{v.transport.clientRevision='unreviewed'},
    v=>{v.transport.anchor.timestamp='100';v.releaseReport.anchor.timestamp='0x64'},
    v=>{v.releaseReport.rpcPolicy.policyDigest='invalid'},v=>{v.releaseReport.release.roots=[]},
    v=>{v.transport={mode:'local-full',provenance:'operator-owned:full-a'}},
  ]){const candidate=structuredClone(values);mutate(candidate);assert.throws(()=>makeLiveSeed(s.meta,s.state,pin,candidate));}
});
test('actual offline CLI creates v2 seed from three owner-only reviewed artifacts, refuses partial flags',t=>{
 const {s,pin,values}=ownedSeedFixture(t),p=path.join(s.root,'setup-input.json'),out=path.join(s.root,'v2-seed.json');
 const save=(name,object)=>{const f=path.join(s.root,name);fs.writeFileSync(f,JSON.stringify(object),{mode:0o600});return f;};
 save('setup-input.json',pin);
 const args=liveArgs(s,p,out),si=args.indexOf('--setup-finalization');args.splice(si+2,2);
 args[args.indexOf('--rpc')+1]=values.rpc;
 const flags=['--transport-policy',save('transport.json',values.transport),'--setup-finalization-report',save('setup-report.json',values.setupFinalizationReport),'--release-report',save('release-report.json',values.releaseReport)];
 const failure=exec(s,[...args,...flags.slice(0,2)]);assert.notEqual(failure.status,0);assert.ok(!fs.existsSync(out));
 const r=exec(s,[...args,...flags]);assert.equal(r.status,0,r.stderr);
 assert.deepEqual(JSON.parse(fs.readFileSync(out)),makeLiveSeed(s.meta,s.state,pin,values));assert.equal(fs.statSync(out).mode&0o777,0o600);
 assert.ok(s.runtime.identities.every(a=>!fs.existsSync(path.join(s.root,a.id))));
});
