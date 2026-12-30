// End-to-end CLI tests use a disposable, self-signed TLS loopback mock and an
// artificial token. No external requests, real credentials or paid inference.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:https';
import { createState, loadState, newConfig, stop } from '../../scripts/argus2/state.mjs';
import { replay } from '../../scripts/argus2/cooperative.mjs';
import { validateRemoteEndpoint } from '../../scripts/argus2/providers-remote.mjs';

const mockKey='dummy-test-token-not-a-secret-0001';
const model='test-model/v1';
const entry=fileURLToPath(new URL('../../scripts/argus2/cli.mjs',import.meta.url));
const proposal={title:'Test protocol',objective:'Develop reproducible and independently reviewable evidence on a local model.',falsification:'Reject if the documented output does not reproduce under the controlled input.'};
const vote={choice:'approve',rationale:'The proposed falsification test is concrete and measurable.'};
function replyFor(body,overrides={}) {
  const result=body.messages[0].content.includes('Select a useful and falsifiable') ? proposal : vote;
  return {choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(result)}}],
    usage:{prompt_tokens:18,completion_tokens:24},...overrides};
}
function cli(args,env) {
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[entry,...args],{encoding:'utf8',env});
    let stdout='',stderr='';
    child.stdout.on('data',data=>stdout+=data.toString());
    child.stderr.on('data',data=>stderr+=data.toString());
    child.on('error',reject);
    child.on('close',code=>resolve({code,stdout,stderr}));
  });
}

async function setup(t,handler) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'argus2-remote-test-'));
  fs.chmodSync(root,0o700);
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const cert=path.join(root,'cert.pem'),key=path.join(root,'key.pem');
  // Generate per test; do not store a key in the repository.
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','2','-subj','/CN=localhost',
    '-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'});
  const calls=[];
  const server=createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},async (req,res)=>{
    let raw='';
    for await(const chunk of req)raw+=chunk.toString();
    const body=raw ? JSON.parse(raw) : null;
    const record={method:req.method,url:req.url,headers:req.headers,body};calls.push(record);
    const json=(payload)=>{if(!res.destroyed){res.setHeader('content-type','application/json');res.end(JSON.stringify(payload));}};
    if(handler)await handler({record,res,json,calls});
    else if(record.method==='GET')json({data:[{id:model}]});
    else json(replyFor(body));
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>{server.closeAllConnections?.();server.close(resolve);}));
  const endpoint='https://127.0.0.1:'+server.address().port+'/api/v1/chat/completions';
  // Do not inherit any provider/session credentials. The CA is trusted in
  // this test child only; prod always requires normal certificate validation.
  const env={PATH:process.env.PATH,NODE_EXTRA_CA_CERTS:cert,ARGUS_PROVIDER_API_KEY:mockKey};
  let serial=0;
  const state=(limits={},options={})=>{
    const dir=path.join(root,'state-'+(++serial));createState(dir,newConfig({limits,...options}));return dir;
  };
  const flags=['--provider','remote-http','--endpoint',endpoint,'--model',model,'--allow-external-inference'];
  const run=(dir,args=[],e=env)=>cli(['run','--state',dir,'--steps','1',...flags,...args],e);
  const probe=(dir,args=[],e=env)=>cli(['provider-check','--state',dir,...flags,...args],e);
  return {state,endpoint,env,flags,calls,run,probe};
}
function readResult(r) {
  assert.ok(!r.stdout.includes(mockKey)&&!r.stderr.includes(mockKey),'credential must not be printed');
  return JSON.parse(r.stdout);
}
function checkFailed(dir,r){
  const result=readResult(r);
  assert.equal(r.code,1);assert.equal(result.reason,'provider-failed');
  assert.equal(result.state.actions,0);assert.equal(result.state.providerCalls,1);
  assert.equal(result.state.usage.unknownCalls,1);
  assert.ok(!JSON.stringify(loadState(dir)).includes(mockKey));
}

test('remote URL is exact HTTPS only and credentials/queries/fragments/traversal are refused',()=>{
  for(const bad of [
    'http://host/v1/chat/completions','https://user:key@host/v1/chat/completions',
    'https://host/v1/chat/completions?key=test','https://host/v1/chat/completions#hidden',
    'https://host/v1/../chat/completions','https://host/v1/%2fchat/completions',
    'https://host/v1//chat/completions','https://host/v1/models',' https://host/v1/chat/completions',
    'https://host\\other/v1/chat/completions','https://host:65536/v1/chat/completions','https://2130706433/v1/chat/completions'
  ])assert.throws(()=>validateRemoteEndpoint(bad),/remote inference/i);
  assert.equal(validateRemoteEndpoint('https://host/api/v1/chat/completions'),'https://host/api/v1/chat/completions');
});

test('explicit remote choice requires consent and dedicated credential, without any fallback or dispatch',async t=>{
  const x=await setup(t),dir=x.state();
  const base=['run','--state',dir,'--steps','1',...x.flags.slice(0,-1)];
  let r=await cli(base,x.env);
  assert.equal(r.code,1);assert.match(r.stderr,/allow-external-inference/);
  const missing={PATH:x.env.PATH,NODE_EXTRA_CA_CERTS:x.env.NODE_EXTRA_CA_CERTS,OPENAI_API_KEY:mockKey};
  r=await x.run(dir,[],missing);assert.equal(r.code,1);assert.match(r.stderr,/ARGUS_PROVIDER_API_KEY/);
  r=await x.run(dir,['--token-limit-field','anything']);assert.equal(r.code,1);assert.match(r.stderr,/token-limit-field/);
  r=await x.run(dir,['--model','invalid model']);assert.equal(r.code,1);assert.match(r.stderr,/model name/);
  r=await cli(['run','--state',dir,'--allow-external-inference'],x.env);assert.equal(r.code,1);
  assert.equal(x.calls.length,0);assert.equal(replay(loadState(dir)).providerCalls,0);
});
test('model-list probe performs authenticated read only on the sibling route, no inference or usage claim',async t=>{
  const x=await setup(t),dir=x.state();
  const r=await x.probe(dir);assert.equal(r.code,0,r.stderr);
  const out=readResult(r);assert.equal(out.available,true);assert.equal(out.inferenceVerified,false);assert.equal(out.usageAndCostVerified,false);
  assert.equal(x.calls.length,1);assert.equal(x.calls[0].method,'GET');assert.equal(x.calls[0].url,'/api/v1/models');
  assert.equal(x.calls[0].headers.authorization,'Bearer '+mockKey);assert.equal(x.calls[0].body,null);
  assert.equal(replay(loadState(dir)).providerCalls,0);
  stop(dir);const refused=await x.probe(dir);assert.equal(refused.code,1);assert.equal(x.calls.length,1);
});
test('actual TLS generation sends no tools or credentials in prompts; cumulative limits survive invocations',async t=>{
  const x=await setup(t),dir=x.state({maxProviderCalls:2});
  const r=await x.run(dir);assert.equal(r.code,0,r.stderr);
  let out=readResult(r);assert.equal(out.state.actions,1);assert.equal(out.state.usage.inputTokens,18);assert.equal(out.state.usage.outputTokens,24);
  assert.equal(x.calls.length,1);const call=x.calls[0];
  assert.equal(call.method,'POST');assert.equal(call.url,'/api/v1/chat/completions');
  assert.equal(call.headers.authorization,'Bearer '+mockKey);
  assert.deepEqual(Object.keys(call.body).sort(),['max_completion_tokens','messages','model','n','response_format','store','stream']);
  assert.equal(call.body.model,model);assert.equal(call.body.max_completion_tokens,600);assert.equal(call.body.store,false);
  assert.deepEqual(call.body.messages.map(m=>m.role),['system','user']);
  assert.ok(!JSON.stringify(call.body).includes(mockKey));assert.ok(!JSON.stringify(loadState(dir)).includes(mockKey));
  assert.ok(!JSON.stringify(loadState(dir)).includes(x.endpoint));
  const next=await x.run(dir,['--steps','6','--token-limit-field','max_tokens']);assert.equal(next.code,0,next.stderr);
  out=readResult(next);assert.equal(out.reason,'provider-call-limit');assert.equal(out.state.actions,2);
  assert.equal(out.state.providerCalls,2);assert.equal(out.state.usage.reportedCalls,2);assert.equal(out.state.usage.outputTokens,48);
  assert.equal(x.calls.length,2);assert.equal(x.calls[1].body.max_tokens,600);assert.ok(!('max_completion_tokens' in x.calls[1].body));
  const again=await x.run(dir);assert.equal(again.code,0);assert.equal(readResult(again).reason,'provider-call-limit');assert.equal(x.calls.length,2);
});
test('strict response validation rejects tool/function calls, refusal, length, malformed schema, usage and credential echo',async t=>{
  let mutate;const x=await setup(t,({record,json,res})=>{
    const data=replyFor(record.body);const payload=mutate(data,res);
    if(payload!==undefined)json(payload);
  });
  const cases=[
    d=>({...d,choices:[...d.choices,...d.choices]}),
    d=>{d.choices[0].finish_reason='length';return d;},
    d=>{d.choices[0].message.role='user';return d;},
    d=>{d.choices[0].message.tool_calls=[{id:'call',function:{name:'steal'}}];return d;},
    d=>{d.choices[0].message.function_call={name:'steal'};return d;},
    d=>{d.choices[0].message.refusal='declined';return d;},
    d=>{d.choices[0].message.audio={id:'audio'};return d;},
    d=>{d.choices[0].message.content='not json';return d;},
    d=>{d.choices[0].message.content=JSON.stringify({...proposal,tool:'curl'});return d;},
    d=>{d.choices[0].message.content=JSON.stringify({...proposal,objective:'x'.repeat(1400)});return d;},
    d=>({...d,usage:null}),d=>({...d,usage:{prompt_tokens:-1,completion_tokens:25}}),
    d=>({...d,usage:{prompt_tokens:18,completion_tokens:601}}),
    d=>{d.choices[0].message.content=JSON.stringify({...proposal,objective:mockKey+' secret echo'});return d;},
    d=>{d.choices[0].message.content=JSON.stringify({...proposal,objective:mockKey+' escaped echo'}).replace(mockKey,'\\u0064'+mockKey.slice(1));return d;},
    d=>({...d,other:'x'.repeat(70_000)}),
    (_d,res)=>{res.statusCode=401;res.end(mockKey);return undefined;}
  ];
  for(const [i,fn] of cases.entries()){
    mutate=fn;const dir=x.state();const r=await x.run(dir);
    checkFailed(dir,r);assert.equal(x.calls.length,i+1,'one request, no retry');
  }
});
test('redirects are not followed even to same TLS mock and raw response never logged',async t=>{
  const x=await setup(t,({res,record})=>{
    if(record.url.endsWith('/chat/completions')){res.statusCode=302;res.setHeader('location','/redirect-target');res.end(mockKey);}
    else res.end('unexpected target');
  });
  const dir=x.state();checkFailed(dir,await x.run(dir));
  assert.equal(x.calls.length,1);assert.equal(x.calls[0].url,'/api/v1/chat/completions');
});
test('TLS validation cannot be disabled by NODE_TLS_REJECT_UNAUTHORIZED',async t=>{
  const x=await setup(t),dir=x.state();
  const e={PATH:x.env.PATH,ARGUS_PROVIDER_API_KEY:mockKey,NODE_TLS_REJECT_UNAUTHORIZED:'0'};
  checkFailed(dir,await x.run(dir,[],e));assert.equal(x.calls.length,0);
});
test('hard runner timeout cancels delayed remote response and counts the attempt',async t=>{
  const x=await setup(t,()=>{/* Intentionally no response. */});const dir=x.state({maxCallMs:1000});
  const start=Date.now();checkFailed(dir,await x.run(dir));assert.ok(Date.now()-start<5000);assert.equal(x.calls.length,1);
});
test('owner stop during remote inference persists pending reservation, blocks new calls',async t=>{
  let dir;const x=await setup(t,()=>stop(dir));dir=x.state();
  const r=await x.run(dir),out=readResult(r);
  assert.equal(r.code,0,r.stderr);assert.equal(out.reason,'owner-stopped-pending-inference');
  assert.equal(out.state.actions,0);assert.equal(out.state.providerCalls,1);assert.ok(out.state.pending);
  const later=await x.run(dir);assert.equal(later.code,0,later.stderr);assert.equal(readResult(later).reason,'owner-stopped');
  assert.equal(x.calls.length,1);
});

test('actual owner chat CLI uses the same consent, TLS, credential protection, usage and reply schema boundary',async t=>{
 const chatEntry=fileURLToPath(new URL('../../scripts/argus2/owner-chat-cli.mjs',import.meta.url));
 let echo=false;
 const x=await setup(t,({record,json})=>{
  const input=JSON.parse(record.body.messages[1].content);
  assert.equal(input.actor,'argus_critic');
  json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({reply:echo?mockKey:'Advisory conversation only.'})}}],usage:{prompt_tokens:21,completion_tokens:11}});
 });
 const dir=x.state(),args=[chatEntry,'send','--state',dir,'--to','argus_critic','--message','How are you?','--json',...x.flags];
 const invoke=flags=>new Promise((resolve,reject)=>{
  const p=spawn(process.execPath,flags,{env:x.env});let stdout='',stderr='';
  p.stdout.on('data',d=>stdout+=d);p.stderr.on('data',d=>stderr+=d);
  p.on('error',reject);p.on('close',code=>resolve({code,stdout,stderr}));
 });
 const denied=await invoke(args.slice(0,-1));assert.equal(denied.code,1);assert.equal(x.calls.length,0);
 const r=await invoke(args),out=readResult(r);assert.equal(r.code,0,r.stderr);assert.equal(out.turn.responses[0].reply,'Advisory conversation only.');
 assert.equal(out.turn.responses[0].usage.outputTokens,11);assert.equal(x.calls.length,1);
 assert.equal(x.calls[0].headers.authorization,'Bearer '+mockKey);
 assert.ok(!JSON.stringify(x.calls[0].body).includes(mockKey));
 assert.equal(x.calls[0].body.store,false);assert.equal(Object.hasOwn(x.calls[0].body,'tools'),false);
 echo=true;const failed=await invoke(args),f=readResult(failed);assert.equal(failed.code,1);assert.equal(f.turn.responses[0].status,'unknown');assert.equal(x.calls.length,2);
 assert.ok(!fs.readFileSync(path.join(dir,'owner-chat','transcript.json'),'utf8').includes(mockKey));
 assert.equal(replay(loadState(dir)).providerCalls,0);
});
