import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createState,newConfig,loadState,digest,writeAtomic,stop} from '../../scripts/argus2/state.mjs';
import {run} from '../../scripts/argus2/runner.mjs';
import {FixtureProvider} from '../../scripts/argus2/providers.mjs';
import {ownerChatSnapshot,ownerChatHistory,sendOwnerChat} from '../../scripts/argus2/owner-chat.mjs';
import {loopback,readBody,json} from './loopback-fixture.mjs';

const cli=fileURLToPath(new URL('../../scripts/argus2/owner-chat-cli.mjs',import.meta.url));
const actors=['argus_researcher','argus_critic','argus_steward'];
function setup(t,limits={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'argus-owner-chat-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const state=path.join(root,'state');createState(state,newConfig({researchLoop:{version:1,brainMemoryVersion:1,researchToolsVersion:1},limits}));
 return {root,state};
}
function invoke(state,args,input,extraEnv={}){
 return new Promise((resolve,reject)=>{
  const p=spawn(process.execPath,[cli,...args,'--state',state],{env:{PATH:process.env.PATH,HOME:os.tmpdir(),...extraEnv},stdio:['pipe','pipe','pipe']});
  let out='',err='';
  p.stdout.on('data',b=>out+=b);p.stderr.on('data',b=>err+=b);
  p.on('error',reject);p.stdin.on('error',()=>{});
  p.on('close',code=>resolve({code,out,err}));
  p.stdin.end(input);
 });
}
function complete(reply,usage={prompt_tokens:50,completion_tokens:15}){
 return {choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({reply})}}],usage};
}
function readTurns(state){return ownerChatHistory(state).turns;}
const fixture=new FixtureProvider();
test('real CLI broadcasts once with independent replies; private chats and peer replies never leak, and checkpoint remains unchanged',async t=>{
 const {state}=setup(t);
 await run(state,fixture,{steps:5}); // actual fixture research, governance closure
 const cp=fs.readFileSync(path.join(state,'checkpoint.json'));
 const calls=[];
 const endpoint=await loopback(t,async(req,res)=>{
  assert.equal(req.method,'POST');const body=JSON.parse(await readBody(req));
  assert.equal(Object.hasOwn(body,'tools'),false);assert.equal(body.stream,false);assert.equal(body.max_tokens,600);
  const input=JSON.parse(body.messages[1].content);
  assert.ok(body.messages[0].content.includes('not a voting member'));
  assert.ok(body.messages[0].content.includes('NOT a governance proposal'));
  calls.push(input);
  json(res,complete('reply-'+input.actor+'-'+calls.length));
 });
 const provider=['--provider','local-http','--model','local-model','--endpoint',endpoint.endpoint];
 const env={POP_PRIVATE_KEY:'SYNTHETIC_DO_NOT_SEND_WALLET_KEY'};
 let r=await invoke(state,['send','--to',actors[0],'--message','private-question-for-researcher','--json',...provider],undefined,env);
 assert.equal(r.code,0,r.err);
 r=await invoke(state,['send','--to','all','--stdin','--json',...provider],'group-question',env);
 assert.equal(r.code,0,r.err);
 const result=JSON.parse(r.out);
 assert.deepEqual(result.turn.recipients,actors);
 assert.deepEqual(result.turn.responses.map(r=>r.actor),actors);
 assert.equal(calls.length,4);
 const group=calls.slice(1);
 assert.equal(new Set(group.map(x=>x.snapshot.head)).size,1);
 assert.ok(group[0].conversation.some(x=>x.message==='private-question-for-researcher'));
 for(const view of group.slice(1)){
  assert.ok(!JSON.stringify(view).includes('private-question-for-researcher'));
  assert.ok(!JSON.stringify(view).includes('reply-argus_researcher'));
 }
 assert.ok(group.every(x=>x.brainRecall?.viewer===x.actor));
 assert.ok(!JSON.stringify(group).includes(env.POP_PRIVATE_KEY));
 const next=await invoke(state,['send','--to',actors[1],'--message','follow-up','--json',...provider]);
 assert.equal(next.code,0,next.err);
 assert.ok(calls.at(-1).conversation.some(x=>x.reply==='reply-argus_critic-3'));
 assert.ok(!JSON.stringify(calls.at(-1).conversation).includes('reply-argus_steward-4'));
 assert.deepEqual(fs.readFileSync(path.join(state,'checkpoint.json')),cp);
 assert.equal(readTurns(state).length,3);
 assert.equal(readTurns(state)[1].responses[0].usage.outputTokens,15);
 assert.equal(fs.statSync(path.join(state,'owner-chat')).mode&0o777,0o700);
 assert.equal(fs.statSync(path.join(state,'owner-chat','transcript.json')).mode&0o777,0o600);
 const filtered=await invoke(state,['history','--to',actors[1],'--json']);
 assert.equal(filtered.code,0,filtered.err);
 assert.ok(!filtered.out.includes('private-question-for-researcher'));
 assert.ok(!filtered.out.includes('reply-argus_steward'));
});
test('active coordinator does not lock chat; uncertain and still-sealed ballots excluded from snapshot',async t=>{
 const {state}=setup(t);
 await run(state,fixture,{steps:3}); // proposal and two ballots, still sealed
 const cp=loadState(state),events=cp.events.filter(e=>e.type==='action.applied');
 const mk=e=>({kind:e.data.action.kind,actor:e.data.action.actor,project:e.data.action.project,eventHash:e.hash});
 const evidence={version:1,configHash:cp.configHash,binding:'a'.repeat(64),records:events.slice(0,2).map(mk),pending:mk(events[2])};
 const file=path.join(state,'live-chain-evidence.json');writeAtomic(file,{...evidence,checksum:digest(evidence)});
 // The chat command only reads the stable journal; existing live/coordinator
 // locks are untouched. Receipt proof is NOT revalidated by chat.
 fs.mkdirSync(path.join(state,'.cooperative-lock'),{mode:0o700});fs.mkdirSync(path.join(state,'.run-lock'),{mode:0o700});
 const before=fs.readFileSync(file),beforeCp=fs.readFileSync(path.join(state,'checkpoint.json'));
 const view=ownerChatSnapshot(state);
 assert.equal(view.head,events[1].hash);assert.equal(view.scope,'recorded-live-prefix');
 const requests=[];
 const p={label:'synthetic-provider',async chat(req){requests.push(JSON.parse(req.input));return {result:{reply:'independent reply'},usage:null};}};
 const outcome=await sendOwnerChat(state,p,{to:'all',message:'How are decisions going?'});
 assert.equal(outcome.turn.responses.length,3);
 assert.ok(requests.every(x=>x.snapshot.head===events[1].hash));
 assert.ok(requests.every(x=>!x.brainRecall?.ownExperience.some(e=>e.kind==='vote.cast')));
 assert.ok(requests.every(x=>!x.brainRecall?.sharedKnowledge.some(e=>e.kind==='vote.cast')));
 assert.equal(fs.existsSync(path.join(state,'.cooperative-lock')),true);assert.equal(fs.existsSync(path.join(state,'.run-lock')),true);
 assert.deepEqual(fs.readFileSync(file),before);assert.deepEqual(fs.readFileSync(path.join(state,'checkpoint.json')),beforeCp);
});
test('failed/malformed response is journaled unknown, fanout halts, history survives and no implicit retry',async t=>{
 const {state}=setup(t);let calls=0;
 const endpoint=await loopback(t,async(req,res)=>{
  await readBody(req);calls++;
  const result=complete('good');
  if(calls===2)result.choices[0].message.content=JSON.stringify({reply:'bad',action:'vote'});
  json(res,result);
 });
 const args=['send','--to','all','--message','hello','--provider','local-http','--model','model','--endpoint',endpoint.endpoint,'--json'];
 const result=await invoke(state,args);assert.equal(result.code,1);
 assert.deepEqual(JSON.parse(result.out).turn.responses.map(x=>x.status),['replied','unknown','not-attempted']);
 assert.equal(calls,2);
 assert.equal(readTurns(state)[0].responses[1].usage,null);
 assert.equal(readTurns(state)[0].responses[1].reply,null);
 assert.match(readTurns(state)[0].responses[1].requestHash,/^[a-f0-9]{64}$/);
 const history=await invoke(state,['history','--json']);assert.equal(history.code,0);assert.equal(calls,2);
 assert.equal(JSON.parse(history.out).turns[0].responses[2].requestHash,null);
});
test('STOP cancels an in-flight send, leaves history readable, and blocks subsequent new sends; a lock blocks other chat writers',async t=>{
 const {state}=setup(t);let calls=0,entered;
 const started=new Promise(r=>entered=r);
 const provider={label:'synthetic-hanging',async chat(){calls++;entered();return new Promise(()=>{});}};
 const pending=sendOwnerChat(state,provider,{to:'all',message:'question'});
 await started;
 await assert.rejects(sendOwnerChat(state,fixture,{to:'all',message:'other'}),/Another chat/);
 stop(state);const result=await pending;
 assert.equal(calls,1);assert.deepEqual(result.turn.responses.map(r=>r.status),['unknown','not-attempted','not-attempted']);
 await assert.rejects(sendOwnerChat(state,fixture,{to:actors[0],message:'no'}),/STOP/);
 assert.equal((await invoke(state,['history','--json'])).code,0);
});
test('corrupt transcript, symlink, or config mismatch blocks all provider dispatch; fixture visibly marked',async t=>{
 const {state,root}=setup(t);
 const args=['send','--to',actors[0],'--message','question','--provider','fixture','--json'];
 const first=await invoke(state,args);assert.equal(first.code,0,first.err);
 assert.equal(JSON.parse(first.out).turn.provider,'fixture-not-a-model');
 const file=path.join(state,'owner-chat','transcript.json'),before=fs.readFileSync(file);
 const changed=JSON.parse(before);changed.turns[0].message='tampered';fs.writeFileSync(file,JSON.stringify(changed));
 assert.equal((await invoke(state,args)).code,1);
 fs.writeFileSync(file,before);
 const separate=path.join(root,'unrelated');fs.writeFileSync(separate,before,{mode:0o600});fs.unlinkSync(file);fs.symlinkSync(separate,file);
 assert.equal((await invoke(state,args)).code,1);
 assert.deepEqual(fs.readFileSync(separate),before);
});
test('unsafe wallet-like prompt, invalid recipient, missing or unapproved provider and extra flags refuse before dispatch',async t=>{
 const {state}=setup(t);
 const invalid=[
  ['send','--to','unknown','--provider','fixture','--message','hello'],
  ['send','--to','all','--message','hello'],
  ['send','--to','all','--provider','fixture','--message','POP_PRIVATE_KEY=not-a-key'],
  ['send','--to','all','--provider','remote-http','--endpoint','https://example.org/v1/chat/completions','--model','example','--message','hello'],
  ['send','--to','all','--provider','fixture','--message','hello','--stdin'],
  ['send','--to','all','--provider','fixture','--message','hello','--allow-external-inference'],
  ['history','--provider','fixture']
 ];
 for(const args of invalid){const r=await invoke(state,args);assert.equal(r.code,1,args.join(' '));}
 assert.equal(readTurns(state).length,0);
});

test('bounded timeout even on provider that ignores abort; later explicit send has fresh independent request',async t=>{
 const {state}=setup(t,{maxCallMs:1000});let calls=0;
 const hanging={label:'ignores-abort-fixture',async chat(){calls++;return new Promise(()=>{});}};
 const start=Date.now(),out=await sendOwnerChat(state,hanging,{to:'all',message:'question'});
 assert.ok(Date.now()-start<4000);
 assert.equal(calls,1);assert.deepEqual(out.turn.responses.map(r=>r.status),['unknown','not-attempted','not-attempted']);
 const next=await sendOwnerChat(state,fixture,{to:actors[1],message:'Different explicitly requested question'});
 assert.equal(next.turn.responses[0].status,'replied');assert.notEqual(next.turn.id,out.turn.id);assert.equal(calls,1);
});
test('group fanout freezes checkpoint and independent requests even if a separate research run advances mid-send',async t=>{
 const {state}=setup(t);const firstHead=loadState(state).configHash,heads=[];
 const p={label:'synthetic-provider',async chat(request){const body=JSON.parse(request.input);heads.push(body.snapshot.head);if(heads.length===1)await run(state,fixture,{steps:1});return {result:{reply:'independent observation'},usage:null};}};
 const out=await sendOwnerChat(state,p,{to:'all',message:'status?'});
 assert.deepEqual(heads,[firstHead,firstHead,firstHead]);
 assert.equal(out.turn.snapshot.head,firstHead);assert.notEqual(loadState(state).events.at(-1).hash,firstHead);
 assert.ok(out.turn.responses.every(r=>r.status==='replied'));
 assert.equal(ownerChatSnapshot(state).sequence,2);
});
