import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { loopback,readBody,json } from './loopback-fixture.mjs';
import { LocalHttpProvider } from '../../scripts/argus2/providers.mjs';

const cli=fileURLToPath(new URL('../../scripts/argus2/cli.mjs',import.meta.url));
const proposal={title:'Direct loopback only',objective:'Check that a synthetic private research prompt stays on the intended model endpoint.',falsification:'Reject the mechanism if a proxy observes any request or changes the decision.'};
const request={action:{kind:'project.propose',actor:'argus_researcher',project:1,needsInference:true},system:'SYNTHETIC_PRIVATE_RESEARCH',input:'Fixture prompt only',maxOutputTokens:600};
const response=(extra={})=>({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(proposal)}}],usage:{prompt_tokens:11,completion_tokens:12},...extra});
function child(args,env){return new Promise((resolve,reject)=>{
  const p=spawn(process.execPath,[cli,...args],{env,stdio:['ignore','pipe','pipe']});
  let out='',err='';const timer=setTimeout(()=>p.kill('SIGKILL'),8000);
  p.stdout.on('data',c=>out+=c);p.stderr.on('data',c=>err+=c);p.on('error',reject);
  p.on('close',code=>{clearTimeout(timer);resolve({code,out,err});});
});}
test('real CLI local provider-check and run bypass ambient HTTP(S) proxy even with Node env-proxy enabled',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'argus-local-proxy-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const accepted={probe:0,inference:0},secret='SYNTHETIC_PRIVATE_RESEARCH';
  const intended=await loopback(t,async(req,res)=>{
    assert.equal(req.headers.authorization,undefined);assert.equal(req.headers.cookie,undefined);
    if(req.url==='/v1/models'&&req.method==='GET'){accepted.probe++;json(res,{data:[{id:'local-model'}]});return;}
    assert.equal(req.url,'/v1/chat/completions');assert.equal(req.method,'POST');accepted.inference++;
    const body=JSON.parse(await readBody(req));assert.equal(body.model,'local-model');assert.equal(body.max_tokens,600);
    assert.ok(body.messages[0].content.includes(secret));
    assert.ok(!JSON.stringify(body).includes('SYNTHETIC_KEY_DO_NOT_SEND'));assert.equal(Object.hasOwn(body,'tools'),false);
    json(res,response());
  });
  let proxyCalls=0,proxySawSecret=false;
  const proxy=await loopback(t,async(req,res)=>{proxyCalls++;proxySawSecret=(await readBody(req)).includes(secret);json(res,response())});
  const sockets=new Set();t.after(()=>{for(const s of sockets)s.destroy()});
  proxy.server.on('connect',(req,socket,head)=>{
    proxyCalls++;sockets.add(socket);socket.on('close',()=>sockets.delete(socket));
    // Accept a fake CONNECT tunnel; a regression through fetch would leak
    // this plaintext loopback body and could accept the forged decision.
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');let raw=Buffer.from(head);
    socket.on('data',chunk=>{
      raw=Buffer.concat([raw,chunk]);const split=raw.indexOf('\r\n\r\n');if(split<0)return;
      const first=raw.subarray(0,split).toString();const size=Number(first.match(/content-length: (\d+)/i)?.[1]??0);
      if(raw.length<split+4+size)return;proxySawSecret||=raw.subarray(split+4).toString().includes(secret);
      const body=JSON.stringify(first.startsWith('GET ')?{data:[{id:'local-model'}]}:response());
      socket.end('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: '+Buffer.byteLength(body)+'\r\nConnection: close\r\n\r\n'+body);
    });
  });
  const proxyURL=new URL(proxy.endpoint).origin;
  const env={HOME:root,PATH:process.env.PATH,NODE_USE_ENV_PROXY:'1',HTTP_PROXY:proxyURL,HTTPS_PROXY:proxyURL,http_proxy:proxyURL,https_proxy:proxyURL,NO_PROXY:'',no_proxy:'',ARGUS_PROVIDER_API_KEY:'SYNTHETIC_KEY_DO_NOT_SEND'};
  const state=path.join(root,'state'),config=path.join(root,'config.json');
  fs.writeFileSync(config,JSON.stringify({mission:'SYNTHETIC_PRIVATE_RESEARCH: verify direct local inference only.'}),{mode:0o600});
  const a=await child(['init','--state',state,'--config',config],env);assert.equal(a.code,0,a.err);
  const flags=['--state',state,'--provider','local-http','--endpoint',intended.endpoint,'--model','local-model'];
  const check=await child(['provider-check',...flags],env);assert.equal(check.code,0,check.err);
  assert.equal(JSON.parse(check.out).inferenceVerified,false);
  const run=await child(['run',...flags,'--steps','1'],env);assert.equal(run.code,0,run.err);
  assert.equal(JSON.parse(run.out).actionsThisRun,1);
  assert.deepEqual(accepted,{probe:1,inference:1});assert.equal(proxyCalls,0);assert.equal(proxySawSecret,false);
});
test('redirects are terminal HTTP errors and never contact redirect target',async t=>{
  let targetCalls=0;
  const target=await loopback(t,(_req,res)=>{targetCalls++;json(res,response())});
  const redirect=await loopback(t,(_req,res)=>{res.writeHead(307,{location:target.endpoint});res.end()});
  const p=new LocalHttpProvider({endpoint:redirect.endpoint,model:'local-model'});
  await assert.rejects(p.generate(request,{signal:AbortSignal.timeout(1000)}),/HTTP error/);
  await assert.rejects(p.probe(),/HTTP error/);assert.equal(targetCalls,0);
});
test('abort cancels hanging local server and a pre-aborted request never sends',async t=>{
  let calls=0,closed=false;let arrival;
  const started=new Promise(r=>arrival=r);
  const fixture=await loopback(t,(req,res)=>{calls++;req.resume();res.on('close',()=>{closed=true});arrival();});
  const p=new LocalHttpProvider({endpoint:fixture.endpoint,model:'local-model'});
  const early=new AbortController();early.abort();
  await assert.rejects(p.generate(request,{signal:early.signal}),/abort/i);assert.equal(calls,0);
  const c=new AbortController(),start=performance.now();
  const operation=p.generate(request,{signal:c.signal});await started;c.abort();
  await assert.rejects(operation,/abort/i);assert.ok(performance.now()-start<1000);
  for(let i=0;i<20&&!closed;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(closed,true);assert.equal(calls,1);
});
test('oversize declared or streaming response, interrupted JSON and invalid UTF-8 fail closed',async t=>{
  let mode='header';
  const fixture=await loopback(t,(req,res)=>{req.resume();
    if(mode==='header'){res.writeHead(200,{'content-length':'65537'});res.end('x');}
    else if(mode==='stream'){res.writeHead(200);res.write(Buffer.alloc(32769,65));res.end(Buffer.alloc(32769,65));}
    else if(mode==='truncated'){res.writeHead(200,{'content-length':'100','connection':'close'});res.end('{}');}
    else{res.writeHead(200);res.end(Buffer.from([0x7b,0xc0,0xaf,0x7d]));}
  });
  const p=new LocalHttpProvider({endpoint:fixture.endpoint,model:'local-model'});
  for(const [m,re] of [['header',/exceeds limit/],['stream',/exceeds limit/],['truncated',/interrupted|failed/],['utf8',/not valid JSON/]]){
    mode=m;await assert.rejects(p.generate(request,{signal:AbortSignal.timeout(2000)}),re);
  }
});
test('non-text response or tool/function/refusal payload cannot produce a decision',async t=>{
  let messagePatch={};
  const fixture=await loopback(t,(req,res)=>{req.resume();const r=response();Object.assign(r.choices[0].message,messagePatch);json(res,r)});
  const p=new LocalHttpProvider({endpoint:fixture.endpoint,model:'local-model'});
  for(const patch of [{tool_calls:[{}]},{function_call:{name:'transfer'}},{refusal:'refused'},{audio:{}},{role:'user'}]){
    messagePatch=patch;await assert.rejects(p.generate(request,{signal:AbortSignal.timeout(1000)}),/text-only/);
  }
});
