// Combined corpus/hosted/live safeguards. No external requests or mainnet tx.
// The HTTPS provider is a local mock with an artificial test credential.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn,execFileSync } from 'node:child_process';
import { createServer } from 'node:https';
import { loadResearchCorpus,sha256 } from '../../scripts/argus2/research-corpus.mjs';
import { buildResearchDossier } from '../../scripts/argus2/research-dossier.mjs';
import { createState,newConfig,loadState,exportState,importState,digest,stop,isStopped } from '../../scripts/argus2/state.mjs';
import { FixtureProvider } from '../../scripts/argus2/providers.mjs';
import { run } from '../../scripts/argus2/runner.mjs';
import { replay } from '../../scripts/argus2/cooperative.mjs';

const cli=fileURLToPath(new URL('../../scripts/argus2/cli.mjs',import.meta.url));
const publicText='Public test text: an independently verified inference receipt must reject a changed canonical input.';
function setup(t){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'argus-corpus-transport-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const sources=path.join(root,'public');fs.mkdirSync(sources);
  const source=path.join(sources,'summary.md'),manifest=path.join(sources,'manifest.json');
  fs.writeFileSync(source,publicText);
  fs.writeFileSync(manifest,JSON.stringify({version:1,classification:'public-owner-supplied',sources:[
    {id:'receipt',title:'Public receipt evidence',path:'summary.md',url:'https://example.org/receipt',sha256:sha256(Buffer.from(publicText))}
  ]}));
  const dir=path.join(root,'state');
  createState(dir,newConfig({researchCorpus:loadResearchCorpus(manifest)}));
  return{root,dir,sources};
}
function invoke(args,env){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[cli,...args],{env});
    let out='',error='';
    child.stdout.on('data',c=>out+=c);child.stderr.on('data',c=>error+=c);
    child.once('error',reject);child.once('close',code=>resolve({code,out,error}));
  });
}
test('live-bound corpus survives portable export/import without enabling rehearsal inference or discarding pending receipt evidence',async t=>{
  const {root,dir}=setup(t);
  const fixture=new FixtureProvider();await run(dir,fixture,{steps:1});
  const state=loadState(dir),event=state.events.find(e=>e.type==='action.applied');
  const body={version:1,configHash:state.configHash,binding:'test-only-live-manifest',
    records:[],pending:{eventHash:event.hash,kind:event.data.action.kind,actor:event.data.action.actor,project:event.data.action.project}};
  const evidence={...body,checksum:digest(body)};
  fs.writeFileSync(path.join(dir,'live-chain-evidence.json'),JSON.stringify(evidence),{mode:0o600});
  await assert.rejects(run(dir,fixture,{steps:1}),/Live-bound/);
  stop(dir);
  const portable=path.join(root,'portable.json'),restored=path.join(root,'restored');
  await exportState(dir,portable);importState(portable,restored,replay);
  assert.equal(isStopped(restored),true);
  assert.equal(loadState(restored).config.researchCorpus.hash,state.config.researchCorpus.hash);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(restored,'live-chain-evidence.json'))),evidence);
  await assert.rejects(run(restored,fixture,{steps:1}),/Live-bound/);
  const dossier=buildResearchDossier(loadState(restored),{stopped:true});
  assert.equal(dossier.manifest.evidenceScope,'committed-local-journal-only');
  assert.equal(dossier.manifest.ownerStopped,true);
  assert.equal(dossier.artifacts.size,1);
});

test('explicitly authorized remote provider handles corpus citations over actual TLS loopback without exposing key/file paths',async t=>{
  const {root,dir,sources}=setup(t);
  const cert=path.join(root,'cert.pem'),key=path.join(root,'key.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','2','-subj','/CN=localhost',
    '-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'});
  const dummy='dummy-corpus-test-bearer-1234567890';
  const calls=[];
  const model='corpus-test-model';
  const server=createServer({cert:fs.readFileSync(cert),key:fs.readFileSync(key)},async(req,res)=>{
    let text='';for await(const chunk of req)text+=chunk;
    const payload=JSON.parse(text),body=JSON.parse(payload.messages[1].content);
    calls.push({path:req.url,auth:req.headers.authorization,payload,body});
    const citations=[body.publicResearch.excerpts[0].id];
    const result={title:'Receipt evidence',objective:'Determine whether a changed canonical input invalidates the documented receipt.',
      falsification:'Reject the proposed binding if the same receipt verifies after input mutation.',citations};
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(result)}}],
      usage:{prompt_tokens:41,completion_tokens:23}}));
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(r=>{server.closeAllConnections?.();server.close(r);}));
  const endpoint='https://127.0.0.1:'+server.address().port+'/v1/chat/completions';
  const flags=['run','--state',dir,'--provider','remote-http','--endpoint',endpoint,'--model',model,'--steps','1'];
  const env={PATH:process.env.PATH,NODE_EXTRA_CA_CERTS:cert,ARGUS_PROVIDER_API_KEY:dummy};
  const denied=await invoke(flags,env);assert.equal(denied.code,1);assert.match(denied.error,/allow-external-inference/);
  assert.equal(calls.length,0);assert.equal(replay(loadState(dir)).providerCalls,0);
  const accepted=await invoke([...flags,'--allow-external-inference'],env);
  assert.equal(accepted.code,0,accepted.error);
  const output=JSON.parse(accepted.out);
  assert.equal(output.state.actions,1);assert.equal(output.state.usage.inputTokens,41);
  assert.deepEqual(output.state.projects[0].proposal.citations,['receipt:0']);
  assert.equal(calls.length,1);
  const call=calls[0];assert.equal(call.auth,'Bearer '+dummy);assert.equal(call.path,'/v1/chat/completions');
  assert.equal(call.body.publicResearch.excerpts[0].text,publicText);
  assert.ok(!JSON.stringify(call.payload).includes(dummy)&&!JSON.stringify(call.payload).includes(sources));
  assert.ok(!Object.hasOwn(call.payload,'tools'));
  const checkpoint=loadState(dir);
  assert.ok(!JSON.stringify(checkpoint).includes(dummy)&&!JSON.stringify(checkpoint).includes(endpoint));
  const dossier=buildResearchDossier(checkpoint),record=dossier.manifest.records[0];
  assert.equal(record.evidenceClass,'provider-generated-unverified');
  assert.deepEqual(record.citationIds,['receipt:0']);
});
