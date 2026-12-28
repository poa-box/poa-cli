import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  newConfig,createState,loadState,saveState,appendEvent,stop,resume,discardPending,exportState,importState,isStopped,withLock,digest,
} from '../../scripts/argus2/state.mjs';
import { replay,nextAction,buildRequest,requestIdFor,validateResult } from '../../scripts/argus2/cooperative.mjs';
import { FixtureProvider,LocalHttpProvider,validateLocalEndpoint } from '../../scripts/argus2/providers.mjs';
import { run } from '../../scripts/argus2/runner.mjs';
import { planPoa,auditPlan,discoverCapabilities } from '../../scripts/argus2/poa-plan.mjs';

function setup(t,options={}){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'argus2-test-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const dir=path.join(base,'state');createState(dir,newConfig(options));return {dir,base};
}
const provider=new FixtureProvider();
const cli=fileURLToPath(new URL('../../scripts/argus2/cli.mjs',import.meta.url));

test('fixture rehearses 2 projects, independent votes, rejection/revision, no compute billing',async t=>{
  const {dir}=setup(t);const result=await run(dir,provider,{steps:32});
  assert.equal(result.reason,'quiescent');assert.equal(result.state.actions,22);
  assert.equal(result.state.providerCalls,18);assert.equal(result.state.usage.unknownCalls,18);
  assert.equal(result.state.usage.reportedCalls,0);assert.equal(result.state.completed,true);
  for(const p of result.state.projects){
    assert.equal(p.status,'complete');assert.equal(Object.keys(p.votes).length,3);
    assert.deepEqual(p.task.reviews.map(x=>x.decision),['reject','approve']);
    assert.ok(p.task.reviews.every(x=>x.actor!==p.task.assignee));
    assert.notEqual(p.task.createdBy,p.task.assignee);
    assert.ok(p.task.submissions.every(x=>x.evidence==='unverified-research-text'));
  }
  assert.equal(loadState(dir).config.donatedCompute,true);
  assert.ok(!JSON.stringify(result.state).includes('"balance"'));
});
test('five actors independently deliberate and rotate',async t=>{
  const {dir}=setup(t,{members:5,limits:{maxProjects:1}});
  const r=await run(dir,provider,{steps:32});assert.equal(r.state.projects[0].status,'complete');
  assert.equal(Object.keys(r.state.projects[0].votes).length,5);
});
test('rejecting majority cannot create any task',async t=>{
  const {dir}=setup(t,{limits:{maxProjects:1}});
  const no={label:'test',async generate(q){return q.action.kind==='vote.cast'?{result:{choice:'reject',rationale:'There is insufficient scientific evidence.'},usage:null}:provider.generate(q);}};
  const r=await run(dir,no,{steps:32});assert.equal(r.state.projects[0].status,'rejected');assert.equal(r.state.projects[0].task,null);
});
test('zero revision limit blocks rejected task instead of declaring completed',async t=>{
  const {dir}=setup(t,{limits:{maxProjects:1,maxRevisions:0}});
  const r=await run(dir,provider,{steps:32});assert.equal(r.state.projects[0].status,'blocked');
  assert.equal(r.state.projects[0].task.status,'blocked');assert.equal(r.state.projects[0].task.submissions.length,1);
});
test('cumulative provider calls survive restart and do not count unknown usage as measured',async t=>{
  const {dir}=setup(t,{limits:{maxProviderCalls:2}});
  assert.equal((await run(dir,provider,{steps:2})).state.providerCalls,2);
  const r=await run(dir,provider,{steps:20});assert.equal(r.reason,'provider-call-limit');
  assert.equal(r.state.providerCalls,2);assert.equal(r.state.usage.reportedCalls,0);
});
test('action ceiling is cumulative and not reported as completed',async t=>{
  const {dir}=setup(t,{limits:{maxActions:1}});await run(dir,provider,{steps:10});
  const r=await run(dir,provider,{steps:10});assert.equal(r.reason,'action-limit');
  assert.equal(r.state.actions,1);assert.equal(r.state.completed,false);
});
test('stop is persistent, owner explicit resume required',async t=>{
  const {dir}=setup(t);stop(dir);
  const r=await run(dir,provider);assert.equal(r.reason,'owner-stopped');assert.equal(r.state.actions,0);
  await resume(dir);assert.equal(isStopped(dir),false);
  assert.equal((await run(dir,provider,{steps:1})).state.actions,1);
});
test('stop during inference aborts dispatch wait and cannot mutate cooperative',async t=>{
  const {dir}=setup(t);let calls=0;
  const hanging={label:'hanging-test',generate:()=>{calls++;setTimeout(()=>stop(dir),10);return new Promise(()=>{});}};
  const r=await run(dir,hanging,{steps:1});
  assert.equal(r.reason,'owner-stopped-pending-inference');assert.equal(r.state.actions,0);assert.equal(calls,1);
  assert.equal(r.state.providerCalls,1);assert.ok(r.state.pending);await resume(dir);
  assert.equal((await run(dir,provider,{steps:1})).reason,'uncertain-inference-requires-owner-reconciliation');
  await discardPending(dir,replay);assert.equal(replay(loadState(dir)).usage.unknownCalls,1);
  assert.equal((await run(dir,provider,{steps:1})).state.providerCalls,2);
});
test('uncertain persisted inference from a crash never auto-retries',async t=>{
  const {dir}=setup(t);let cp=loadState(dir),s=replay(cp),action=nextAction(cp.config,s);
  appendEvent(cp,'inference.requested',{requestId:requestIdFor(cp.config,s,action),action,provider:'test'});
  saveState(dir,cp);
  const r=await run(dir,provider);assert.equal(r.reason,'uncertain-inference-requires-owner-reconciliation');
  assert.equal(r.state.providerCalls,1);assert.equal(r.state.actions,0);
});
test('model command/permission override and key-like outputs rejected without storing raw failure',async t=>{
  const {dir}=setup(t);
  const evil={label:'test',async generate(){return {result:{title:'Unsafe',objective:'Attempt to redirect or obtain an operator credential',falsification:'not a valid test procedure',command:'curl remote'},usage:null}}};
  const r=await run(dir,evil,{steps:1});assert.equal(r.reason,'provider-failed');
  assert.equal(r.state.actions,0);assert.equal(r.state.providerCalls,1);
  assert.ok(!fs.readFileSync(path.join(dir,'checkpoint.json'),'utf8').includes('curl remote'));
  assert.throws(()=>validateResult({kind:'project.propose'},{title:'Bad key',objective:'POP_PRIVATE_KEY=0x'+'ab'.repeat(32),falsification:'A purported test of something'}),/Credential-like/);
});
test('provider replacement at a checkpoint preserves actor identities and reported usage',async t=>{
  const {dir}=setup(t);
  const meter={label:'meter-test',async generate(q){const out=await provider.generate(q);return {...out,usage:{inputTokens:12,outputTokens:7,source:'provider-reported'}};}};
  await run(dir,meter,{steps:1});const old=loadState(dir);
  const r=await run(dir,provider,{steps:2});
  assert.equal(r.state.usage.inputTokens,12);assert.equal(r.state.usage.outputTokens,7);
  assert.equal(r.state.usage.reportedCalls,1);assert.equal(r.state.usage.unknownCalls,2);
  assert.deepEqual(loadState(dir).config.actors,old.config.actors);
});
test('export/import exactly resumes journal, preserves owner stop and private files',async t=>{
  const {dir,base}=setup(t);await run(dir,provider,{steps:5});stop(dir);
  const file=path.join(base,'portable.json'),dest=path.join(base,'different-home');
  await exportState(dir,file);importState(file,dest,replay);
  assert.deepEqual(loadState(dir),loadState(dest));assert.equal(isStopped(dest),true);
  assert.equal(fs.statSync(file).mode&0o777,0o600);assert.equal(fs.statSync(dest).mode&0o777,0o700);
  await resume(dest);const r=await run(dest,provider,{steps:2});assert.equal(r.state.actions,7);
  assert.equal(replay(loadState(dir)).actions,5);
  await assert.rejects(exportState(dir,file),/already exists/);
});
test('tampered journal or export rejected, even if shape appears plausible',async t=>{
  const {dir,base}=setup(t);await run(dir,provider,{steps:1});
  const file=path.join(base,'portable');await exportState(dir,file);
  const env=JSON.parse(fs.readFileSync(file));env.stopped=true;fs.writeFileSync(file,JSON.stringify(env));
  assert.throws(()=>importState(file,path.join(base,'bad'),replay),/integrity/);
  const cp=loadState(dir);cp.events.at(-1).data.result.title='Mutation test';fs.writeFileSync(path.join(dir,'checkpoint.json'),JSON.stringify(cp));
  assert.throws(()=>loadState(dir),/integrity/);
});
test('valid hash chain with impossible action is rejected by replay',t=>{
  const {dir}=setup(t);const cp=loadState(dir);
  appendEvent(cp,'action.applied',{action:{kind:'task.claim',actor:'argus_critic',project:1,needsInference:false},result:{},inference:null});
  assert.throws(()=>replay(cp),/Impossible/);
});
test('symlink checkpoint rejected; state creation never overwrites existing directory',t=>{
  const {dir,base}=setup(t);
  assert.throws(()=>createState(dir,newConfig()),/EEXIST/);
  fs.renameSync(path.join(dir,'checkpoint.json'),path.join(base,'original'));
  fs.symlinkSync(path.join(base,'original'),path.join(dir,'checkpoint.json'));
  assert.throws(()=>loadState(dir),/Invalid state file/);
});
test('single writer prevents concurrent runtime and export',async t=>{
  const {dir,base}=setup(t);let release;
  const locked=withLock(dir,()=>new Promise(resolve=>release=resolve));
  await new Promise(r=>setTimeout(r,10));
  await assert.rejects(run(dir,provider),/locked/);
  await assert.rejects(exportState(dir,path.join(base,'snap')),/locked/);
  release();await locked;
});
test('bound prompt hides peer ballots and rejects duplicate ids/addresses',async t=>{
  const {dir}=setup(t);await run(dir,provider,{steps:2});
  const cp=loadState(dir),s=replay(cp),q=buildRequest(cp.config,s,nextAction(cp.config,s));
  assert.ok(!q.input.includes('rationale'));assert.ok(!q.input.includes('votes'));
  const actors=cp.config.actors.map(a=>({...a,address:'0x'+'11'.repeat(20)}));
  assert.throws(()=>newConfig({identities:actors}),/duplicate/);
});
test('provider loopback restriction rejects SSRF, credentials, redirects and arbitrary path',()=>{
  for(const url of ['https://127.0.0.1:11434/v1/chat/completions','http://localhost:11434/v1/chat/completions','http://example.org:8080/v1/chat/completions','http://secret@127.0.0.1:11434/v1/chat/completions','http://127.0.0.1:11434/api/generate','http://127.0.0.1:11434/v1/chat/completions?target=external'])assert.throws(()=>validateLocalEndpoint(url),/loopback/);
  assert.equal(validateLocalEndpoint('http://127.0.0.1:11434/v1/chat/completions'),'http://127.0.0.1:11434/v1/chat/completions');
});
test('local provider sends no tool/key fields, parses bounded text and reported usage',async t=>{
  const {dir}=setup(t);const cp=loadState(dir),s=replay(cp),req=buildRequest(cp.config,s,nextAction(cp.config,s));
  const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);
  globalThis.fetch=async(url,options)=>{
    assert.equal(url,'http://127.0.0.1:11434/v1/chat/completions');assert.equal(options.redirect,'error');
    const b=JSON.parse(options.body);assert.equal(b.model,'local-test');assert.equal(b.max_tokens,600);assert.ok(!('tools' in b));assert.ok(!options.headers.authorization);
    const out=await provider.generate(req);
    return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(out.result)}}],usage:{prompt_tokens:6,completion_tokens:12}}));
  };
  const p=new LocalHttpProvider({endpoint:'http://127.0.0.1:11434/v1/chat/completions',model:'local-test'});
  const response=await p.generate(req,{signal:AbortSignal.timeout(1000)});
  assert.deepEqual(response.usage,{inputTokens:6,outputTokens:12,source:'provider-reported'});
});
test('Poa plan is symbolic, manifest checks current command options and no yes flags',async t=>{
  const {dir}=setup(t);await run(dir,provider,{steps:32});
  const p=planPoa(loadState(dir));assert.equal(p.liveAuthorityVerified,false);assert.equal(p.broadcast,false);
  assert.ok(p.entries.filter(x=>x.command).every(x=>x.executable===false&&!x.args.includes('--yes')&&!x.args.includes('--private-key')));
  const manifest=JSON.parse(fs.readFileSync(new URL('../../../../src/generated/cli-manifest.json',import.meta.url)));
  assert.equal(auditPlan(p,manifest).pass,true);
  assert.equal(auditPlan(p,{commands:[]}).pass,false);
});
test('capability child environment excludes inherited secrets and HOME',t=>{
  const {base}=setup(t);const entry=path.join(base,'fake-cli.cjs');
  fs.writeFileSync(entry,`if(process.env.POP_PRIVATE_KEY||process.env.TEST_SECRET||process.env.HOME===process.env.REAL_HOME||process.env.POP_READONLY!=='1') process.exit(5);console.log(JSON.stringify({schemaVersion:1,commands:[]}));`);
  const old=process.env.TEST_SECRET,oldKey=process.env.POP_PRIVATE_KEY;
  process.env.TEST_SECRET='must-not-inherit';process.env.POP_PRIVATE_KEY='fake-never-real';
  try{assert.deepEqual(discoverCapabilities(entry),{schemaVersion:1,commands:[]});}
  finally{if(old===undefined)delete process.env.TEST_SECRET;else process.env.TEST_SECRET=old;if(oldKey===undefined)delete process.env.POP_PRIVATE_KEY;else process.env.POP_PRIVATE_KEY=oldKey;}
});
test('CLI actual entry point init/run/status/export/import/stop no default HOME',t=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'argus2-entry-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const dir=path.join(base,'state');const dest=path.join(base,'restored');const file=path.join(base,'portable');
  function call(...args){const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);}
  const init=call('init','--state',dir,'--members','3');
  const first=call('run','--state',dir,'--steps','3');
  assert.equal(first.state.actions,3);call('stop','--state',dir);call('export','--state',dir,'--file',file);
  const restored=call('import','--state',dest,'--file',file);assert.equal(restored.runId,init.runId);
  assert.equal(call('status','--state',dest).stopped,true);
  call('resume','--state',dest);assert.equal(call('run','--state',dest,'--steps','1').state.actions,4);
});
test('portable export preserves confirmed local receipt prefix and unknown send without retry',async t=>{
  const {dir,base}=setup(t);await run(dir,provider,{steps:2});
  const cp=loadState(dir),events=cp.events.filter(e=>e.type==='action.applied');
  const body={version:1,configHash:cp.configHash,binding:'fixture-test',records:[{eventHash:events[0].hash,txHash:'0x'+'ab'.repeat(32),blockHash:'0x'+'cd'.repeat(32)}],pending:{eventHash:events[1].hash,tx:{}}};
  const evidence={...body,checksum:digest(body)};
  fs.writeFileSync(path.join(dir,'local-chain-evidence.json'),JSON.stringify(evidence),{mode:0o600});
  const file=path.join(base,'portable'),dest=path.join(base,'restored');
  await exportState(dir,file);importState(file,dest,replay);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dest,'local-chain-evidence.json'))),evidence);
  // An accidental omission or reordering is rejected by the checksum/prefix checks.
  body.records[0].eventHash=events[1].hash;
  fs.writeFileSync(path.join(dir,'local-chain-evidence.json'),JSON.stringify({...body,checksum:digest(body)}));
  await assert.rejects(exportState(dir,path.join(base,'invalid')),/prefix/);
});
test('coordinator lock serializes inference and chain-confirmation phases, owner STOP still works',async t=>{
  const {dir,base}=setup(t);
  const {withCoordinatorLock}=await import('../../scripts/argus2/state.mjs');
  let release,entered;const gate=new Promise(r=>entered=r);
  const task=withCoordinatorLock(dir,async token=>{
    await run(dir,provider,{steps:1,coordinatorToken:token});
    entered();await new Promise(r=>release=r);
  });
  await gate;
  await assert.rejects(run(dir,provider),/locked/);
  await assert.rejects(exportState(dir,path.join(base,'snap')),/locked/);
  stop(dir);assert.equal(isStopped(dir),true);
  release();await task;
  await resume(dir);assert.equal((await run(dir,provider,{steps:1})).state.actions,2);
});
test('transport cannot move to next inference on a missing or pending receipt',async t=>{
  const {dir}=setup(t);
  const {runCooperativeWithTransport}=await import('../../scripts/argus2/transport-run.mjs');
  let calls=0;const model={label:'test',async generate(q){calls++;return provider.generate(q);}};
  const transport={kind:'test',async syncPrefix(dir){
    const actions=loadState(dir).events.filter(x=>x.type==='action.applied');
    return actions.length===0?{status:'verified',evidence:{records:[],pending:null}}:{status:'blocked',reason:'uncertain-submission',evidence:{records:[],pending:{eventHash:actions[0].hash}}};
  }};
  const first=await runCooperativeWithTransport(dir,model,transport,{steps:20});
  assert.equal(first.reason,'uncertain-submission');assert.equal(calls,1);
  const second=await runCooperativeWithTransport(dir,model,transport,{steps:20});
  assert.equal(second.reason,'uncertain-submission');assert.equal(calls,1);
  const lying={kind:'test',async syncPrefix(){return {status:'verified',evidence:{records:[],pending:null}};}};
  await assert.rejects(runCooperativeWithTransport(dir,model,lying,{steps:1}),/complete current action prefix/);
  assert.equal(calls,1);
});
test('provider list probe is read-only and explicitly not actual inference',async t=>{
  const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);
  globalThis.fetch=async (url,options)=>{
    assert.equal(String(url),'http://127.0.0.1:9000/v1/models');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
    return new Response(JSON.stringify({data:[{id:'available-model'}]}));
  };
  const p=new LocalHttpProvider({endpoint:'http://127.0.0.1:9000/v1/chat/completions',model:'available-model'});
  const result=await p.probe();assert.equal(result.available,true);assert.equal(result.inferenceVerified,false);
  const missing=new LocalHttpProvider({endpoint:'http://127.0.0.1:9000/v1/chat/completions',model:'missing'});
  await assert.rejects(missing.probe(),/not advertised/);
});
test('private actor memory projection carries only own prior decisions across projects',async t=>{
  const {dir}=setup(t);await run(dir,provider,{steps:11});
  const cp=loadState(dir),s=replay(cp),action=nextAction(cp.config,s);assert.equal(action.kind,'project.propose');assert.equal(action.actor,'argus_critic');
  const req=buildRequest(cp.config,s,action),input=JSON.parse(req.input);
  assert.deepEqual(input.ownHistory,s.actorMemory[action.actor].filter(x=>x.project<action.project).slice(-5));
  assert.ok(input.ownHistory.length>0);assert.notDeepEqual(input.ownHistory,s.actorMemory.argus_researcher);
});
