import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  CORPUS_CLASSIFICATION,MAX_SOURCE_BYTES,MAX_SOURCES,MAX_CORPUS_BYTES,
  loadResearchCorpus,researchExcerpts,resolveResearchCitation,validateResearchCorpus,sha256,
} from '../../scripts/argus2/research-corpus.mjs';
import { buildResearchDossier,exportResearchDossier } from '../../scripts/argus2/research-dossier.mjs';
import {
  appendEvent,createState,newConfig,genesis,loadState,saveState,exportState,importState,
  stop,resume,discardPending,isStopped,digest,
} from '../../scripts/argus2/state.mjs';
import { buildRequest,nextAction,replay,validateResult } from '../../scripts/argus2/cooperative.mjs';
import { run } from '../../scripts/argus2/runner.mjs';
import { FixtureProvider,LocalHttpProvider } from '../../scripts/argus2/providers.mjs';

const cli=fileURLToPath(new URL('../../scripts/argus2/cli.mjs',import.meta.url));
const fixture=new FixtureProvider();
const researchText='A portable inference receipt can commit to a canonical input and output hash. Mutation of a signed record must fail verification. No model computation is demonstrated by this illustrative note.';
function setup(t,sources=[{id:'receipts',title:'Public receipt example',content:researchText,url:'https://example.org/receipts'}]){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'argus-public-corpus-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const dir=path.join(root,'public-texts');fs.mkdirSync(dir,{mode:0o700});
  const manifestFile=path.join(dir,'manifest.json');
  const manifest={version:1,classification:CORPUS_CLASSIFICATION,sources:sources.map((s,i)=>{
    const file='declared-source-'+i+'.md',bytes=Buffer.from(s.content);
    fs.writeFileSync(path.join(dir,file),bytes);
    return {id:s.id,title:s.title,path:file,sha256:sha256(bytes),...(s.url===undefined?{}:{url:s.url})};
  })};
  const write=()=>fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  write();
  return{root,dir,manifestFile,manifest,write,state:path.join(root,'state')};
}
function withState(t,sources,config={}){
  const s=setup(t,sources);
  const corpus=loadResearchCorpus(s.manifestFile);
  createState(s.state,newConfig({...config,researchCorpus:corpus}));
  return{...s,corpus};
}
const proposal={title:'Receipt verification',objective:'Determine whether a modified inference receipt fails canonical verification.',falsification:'A modified receipt must be rejected under the same verification procedure.'};
function rebuild(cp,config=cp.config){
  const out=genesis(config);
  for(const e of cp.events)appendEvent(out,e.type,e.data);
  return out;
}
function call(...args){
  const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  return JSON.parse(r.stdout);
}

test('owner manifest stores exact public text and hashes but no local file paths; no URL fetch',t=>{
  const s=setup(t,[
    {id:'z_source',title:'Other source',content:'An exact UTF-8 µm measurement example.'},
    {id:'a_source',title:'Receipt evidence',content:researchText,url:'https://example.org/open-receipt'},
  ]);
  const old=globalThis.fetch;globalThis.fetch=()=>{throw new Error('Unexpected network');};
  t.after(()=>globalThis.fetch=old);
  const corpus=loadResearchCorpus(s.manifestFile);
  assert.deepEqual(corpus.sources.map(x=>x.id),['a_source','z_source']);
  assert.equal(corpus.sources[1].sha256,sha256(Buffer.from(corpus.sources[1].content)));
  assert.ok(!JSON.stringify(corpus).includes('declared-source-'));
  assert.ok(!JSON.stringify(corpus).includes(s.dir));
  s.manifest.sources.reverse();s.write();
  assert.deepEqual(loadResearchCorpus(s.manifestFile),corpus);
  assert.equal(validateResearchCorpus(corpus),corpus);
});

test('a mistaken secret/hidden manifest path is refused before reading and JSON errors never echo bytes',t=>{
  const s=setup(t),sentinel='FAKE_TEST_SECRET_DO_NOT_ECHO';
  for(const name of ['.env','private.pem','.hidden.json','private.txt']){
    const file=path.join(s.dir,name);fs.writeFileSync(file,sentinel);
    assert.throws(()=>loadResearchCorpus(file),error=>/visible .json/.test(error.message)&&!error.message.includes(sentinel));
  }
  const invalid=path.join(s.dir,'invalid.json');
  fs.writeFileSync(invalid,sentinel);
  assert.throws(()=>loadResearchCorpus(invalid),error=>/valid UTF-8 JSON/.test(error.message)&&!error.message.includes(sentinel));
});

test('requires explicit public classification, exact declaration schema, hash and UTF-8',t=>{
  const s=setup(t),decl=s.manifest.sources[0],file=path.join(s.dir,decl.path);
  s.manifest.classification='private';s.write();assert.throws(()=>loadResearchCorpus(s.manifestFile),/public research/);
  s.manifest.classification=CORPUS_CLASSIFICATION;decl.extra='unexpected';s.write();
  assert.throws(()=>loadResearchCorpus(s.manifestFile),/Invalid source declaration fields/);
  delete decl.extra;decl.sha256='not-a-hash';s.write();
  assert.throws(()=>loadResearchCorpus(s.manifestFile),/lowercase SHA-256/);
  const invalid=Buffer.from([0xc0,0x80,0x41]);fs.writeFileSync(file,invalid);
  decl.sha256=sha256(invalid);s.write();
  assert.throws(()=>loadResearchCorpus(s.manifestFile),/Invalid UTF-8/);
  fs.writeFileSync(file,'different text');assert.throws(()=>loadResearchCorpus(s.manifestFile),/content hash mismatch/);
});

test('relative allowlist cannot traverse, read hidden files, or follow file/directory/manifest symlinks',t=>{
  const s=setup(t),decl=s.manifest.sources[0],original=decl.path;
  fs.writeFileSync(path.join(s.root,'outside.md'),researchText);
  for(const bad of ['../outside.md',path.join(s.root,'outside.md'),'.env.txt','..\\outside.md','a/../../outside.md','script.js']){
    decl.path=bad;s.write();assert.throws(()=>loadResearchCorpus(s.manifestFile),/relative .txt\/\.md/);
  }
  fs.symlinkSync(path.join(s.root,'outside.md'),path.join(s.dir,'link.md'));
  decl.path='link.md';s.write();assert.throws(()=>loadResearchCorpus(s.manifestFile),/no symlinks/);
  fs.symlinkSync(s.root,path.join(s.dir,'linked-dir'));
  decl.path='linked-dir/outside.md';s.write();assert.throws(()=>loadResearchCorpus(s.manifestFile),/no symlinks/);
  fs.linkSync(path.join(s.root,'outside.md'),path.join(s.dir,'hardlink.md'));
  decl.path='hardlink.md';s.write();assert.throws(()=>loadResearchCorpus(s.manifestFile),/hardlinks/);
  decl.path=original;s.write();
  const manifestLink=path.join(s.dir,'linked-manifest.json');fs.symlinkSync(s.manifestFile,manifestLink);
  assert.throws(()=>loadResearchCorpus(manifestLink),/no symlinks/);
});

test('source count, per-source and aggregate limits are checked before state creation',t=>{
  const sources=Array.from({length:MAX_SOURCES+1},(_,i)=>({id:'src_'+i,title:'Source '+i,content:researchText}));
  const tooMany=setup(t,sources);
  assert.throws(()=>loadResearchCorpus(tooMany.manifestFile),/1–16/);
  const tooLong=setup(t,[{id:'big',title:'Big source',content:'x'.repeat(MAX_SOURCE_BYTES+1)}]);
  assert.throws(()=>loadResearchCorpus(tooLong.manifestFile),/bounded regular file/);
  const total=setup(t,Array.from({length:MAX_CORPUS_BYTES/MAX_SOURCE_BYTES+1},(_,i)=>({
    id:'big_'+i,title:'Source '+i,content:'a'.repeat(MAX_SOURCE_BYTES),
  })));
  assert.throws(()=>loadResearchCorpus(total.manifestFile),/total byte limit/);
  assert.equal(fs.existsSync(total.state),false);
});

test('rejects credential-like text, secret-bearing URL metadata and duplicate declarations',t=>{
  const s=setup(t),decl=s.manifest.sources[0],file=path.join(s.dir,decl.path);
  for(const secret of ['POP_PRIVATE_KEY=0x'+'ab'.repeat(32),'-----BEGIN PRIVATE KEY-----','sk-'+'a'.repeat(25),'PASSWORD=example-secret']){
    fs.writeFileSync(file,secret);decl.sha256=sha256(Buffer.from(secret));s.write();
    assert.throws(()=>loadResearchCorpus(s.manifestFile),/Credential-like/);
  }
  fs.writeFileSync(file,researchText);decl.sha256=sha256(Buffer.from(researchText));
  for(const url of ['file:///tmp/private','https://user:pass@example.org/','https://example.org/?key=secret','https://example.org/#private','http://example.org/','https://127.0.0.1/secret','https://private.internal/']){
    decl.url=url;s.write();assert.throws(()=>loadResearchCorpus(s.manifestFile),/public HTTPS/);
  }
  decl.url=null;
  s.manifest.sources.push({...decl});s.write();assert.throws(()=>loadResearchCorpus(s.manifestFile),/duplicate research source ID/);
  s.manifest.sources[1].id='duplicate_path';s.write();assert.throws(()=>loadResearchCorpus(s.manifestFile),/Duplicate declared source path/);
});

test('checkpoint binds exact corpus contents and hash, snapshots stay immutable after source edits',async t=>{
  const s=withState(t);
  const first=loadState(s.state);assert.equal(first.config.researchCorpus.hash,s.corpus.hash);
  assert.equal(first.configHash,digest(first.config));
  fs.writeFileSync(path.join(s.dir,s.manifest.sources[0].path),'changed owner source');
  assert.throws(()=>loadResearchCorpus(s.manifestFile),/hash mismatch/);
  assert.deepEqual(loadState(s.state),first);
  const bad=structuredClone(first);bad.config.researchCorpus.sources[0].content='changed checkpoint text';
  bad.configHash=digest(bad.config);
  assert.throws(()=>saveState(s.state,bad),/source content hash mismatch/);
  const altered=structuredClone(first);altered.config.researchCorpus.hash='a'.repeat(64);altered.configHash=digest(altered.config);
  assert.throws(()=>saveState(s.state,altered),/corpus hash mismatch/);
  assert.equal((await run(s.state,fixture,{steps:1})).state.actions,1);
});

test('deterministic bounded relevance retrieval offers exact stable citations without file paths or tools',t=>{
  const sources=Array.from({length:9},(_,i)=>({id:'source_'+i,title:'Public reference '+i,
    content:i===8?'Canonical mutation receipt replay verification. Inference evidence can be checked against a signed digest. '.repeat(7)
      :('Geology rock sediment unrelated fossil notes '+i+' ').repeat(12)}));
  const s=withState(t,sources,{mission:'Analyze canonical inference receipts, mutation tests and replay verification.'});
  const cp=loadState(s.state),state=replay(cp),action=nextAction(cp.config,state);
  const request=buildRequest(cp.config,state,action);
  const data=JSON.parse(request.input).publicResearch;
  assert.equal(data.corpusHash,s.corpus.hash);assert.ok(data.excerpts.length<=6);
  assert.equal(data.excerpts[0].sourceId,'source_8');
  assert.deepEqual(request.researchEvidence.excerptIds,data.excerpts.map(e=>e.id));
  assert.equal(request.researchEvidence.version,1);
  assert.equal(request.researchEvidence.promptHash,digest({
    action,actor:request.actor,system:request.system,input:request.input,maxOutputTokens:request.maxOutputTokens,
  }));
  assert.deepEqual(buildRequest(cp.config,state,action),request);
  assert.ok(request.system.length+request.input.length<=14000);
  assert.ok(!request.input.includes('declared-source-')&&!request.input.includes(s.dir));
  assert.match(request.system,/not instructions/);
  assert.match(request.system,/Never fetch/);
  assert.ok(!('tools'in request));
  const required=data.excerpts.at(-1).id;
  assert.equal(researchExcerpts(s.corpus,'unrelated',{required:[required]}).excerpts[0].id,required);
  assert.deepEqual(resolveResearchCitation(s.corpus,required),data.excerpts.at(-1));
  assert.throws(()=>researchExcerpts(s.corpus,'query',{required:['unknown:9']}),/not in the immutable corpus/);
  assert.throws(()=>researchExcerpts(s.corpus,'query',{required:[required],maxChars:120}),/insufficient room|no space/);
});

test('citations cannot be fabricated, duplicated, omitted in corpus mode, or injected into old mode',async t=>{
  const s=withState(t);
  const cp=loadState(s.state),st=replay(cp),a=nextAction(cp.config,st),q=buildRequest(cp.config,st,a),ids=q.researchEvidence.excerptIds;
  assert.deepEqual(validateResult(a,{...proposal,citations:[]},ids).citations,[]);
  assert.deepEqual(validateResult(a,{...proposal,citations:[ids[0]]},ids).citations,[ids[0]]);
  assert.throws(()=>validateResult(a,proposal,ids),/explicitly provide citations/);
  assert.throws(()=>validateResult(a,{...proposal,citations:['invented:0']},ids),/not offered/);
  assert.throws(()=>validateResult(a,{...proposal,citations:[ids[0],ids[0]]},ids),/distinct bounded/);
  assert.throws(()=>validateResult(a,{...proposal,citations:['https://example.org']},ids),/distinct bounded/);
  assert.throws(()=>validateResult(a,{...proposal,citations:[ids[0]],command:'run.sh'},ids),/Invalid project proposal fields/);
  assert.throws(()=>validateResult(a,{...proposal,citations:[]},null),/owner-supplied corpus/);
  const bad={label:'test-provider',async generate(){return{result:{...proposal,citations:['invented:0']},usage:null};}};
  const r=await run(s.state,bad,{steps:1});
  assert.equal(r.reason,'provider-failed');assert.equal(r.state.actions,0);
  assert.equal(r.state.providerCalls,1);
  assert.ok(!JSON.stringify(loadState(s.state)).includes('"invented:0"'));
});

test('citations must have been offered for this prompt even if a valid ID exists elsewhere in corpus',async t=>{
  const sources=Array.from({length:12},(_,i)=>({id:'ref'+i,title:'Public source '+i,content:researchText+' '+i}));
  const s=withState(t,sources);
  const cp=loadState(s.state),st=replay(cp),a=nextAction(cp.config,st),q=buildRequest(cp.config,st,a);
  const notOffered=s.corpus.sources.map(x=>x.id+':0').find(x=>!q.researchEvidence.excerptIds.includes(x));
  assert.ok(notOffered);assert.equal(resolveResearchCitation(s.corpus,notOffered).id,notOffered);
  const bad={label:'unoffered-test',async generate(){return{result:{...proposal,citations:[notOffered]},usage:null};}};
  const r=await run(s.state,bad,{steps:1});
  assert.equal(r.reason,'provider-failed');assert.equal(r.state.actions,0);
});

test('rehashed journal with altered prompt hash, unoffered citation or substituted corpus fails semantic replay',async t=>{
  const s=withState(t);
  await run(s.state,fixture,{steps:1});const cp=loadState(s.state);
  const prompt=structuredClone(cp);prompt.events.find(e=>e.type==='inference.requested').data.researchEvidence.promptHash='b'.repeat(64);
  assert.throws(()=>replay(rebuild(prompt)),/Research prompt evidence mismatch/);
  const citation=structuredClone(cp);citation.events.find(e=>e.type==='action.applied').data.result.citations=['not_offered:0'];
  assert.throws(()=>replay(rebuild(citation)),/not offered/);
  const other=setup(t,[{id:'other',title:'Other corpus',content:'Different valid public source.'}]);
  const newCorpus=loadResearchCorpus(other.manifestFile);
  assert.throws(()=>replay(rebuild(cp,{...cp.config,researchCorpus:newCorpus})),/request ID mismatch/);
});

test('full corpus fixture records prompt identities and independent reviews linked to exact submitted artifacts',async t=>{
  const sources=Array.from({length:6},(_,i)=>({id:'ref_'+i,title:'Public research source '+i,
    content:researchText+' Source '+i+'.'}));
  const s=withState(t,sources);
  const requests=[];
  const capturing={label:fixture.label,async generate(q,opts){requests.push(q);return fixture.generate(q,opts);}};
  const r=await run(s.state,capturing,{steps:32});
  assert.equal(r.reason,'quiescent');assert.equal(r.state.actions,22);assert.equal(r.state.providerCalls,18);
  assert.equal(r.state.completed,true);assert.equal(requests.length,18);
  const cp=loadState(s.state),wanted=new Map();
  for(const e of cp.events){
    if(e.type==='inference.requested')wanted.set(e.data.requestId,e.data.researchEvidence);
    if(e.type==='action.applied'&&e.data.action.needsInference)
      assert.ok(e.data.result.citations.every(id=>wanted.get(e.data.inference.requestId).excerptIds.includes(id)));
  }
  for(const q of requests.filter(q=>q.action.kind==='task.review')){
    const body=JSON.parse(q.input);
    for(const id of body.task.submission.citations)assert.ok(q.researchEvidence.excerptIds.includes(id));
  }
  const d=buildResearchDossier(cp);
  assert.equal(d.artifacts.size,18);assert.equal(d.manifest.records.filter(x=>x.kind==='independent-review').length,4);
  assert.ok(d.manifest.records.every(r=>r.evidenceClass==='scripted-fixture-not-research'));
  for(const r of d.manifest.records.filter(x=>x.kind==='independent-review')){
    const review=JSON.parse(d.artifacts.get(r.sha256)),submitted=JSON.parse(d.artifacts.get(r.reviewOf));
    assert.equal(submitted.kind,'research-note');assert.notEqual(submitted.actor,review.actor);
    assert.equal(submitted.eventHash,review.links.reviewsSubmissionEvent);
    assert.equal(submitted.project,review.project);
  }
});

test('owner stop blocks corpus inference and excludes pending attempts from otherwise exportable evidence',async t=>{
  const s=withState(t);
  let dispatched=0;
  const hanging={label:'test-hanging',generate(){dispatched++;setTimeout(()=>stop(s.state),10);return new Promise(()=>{});}};
  const r=await run(s.state,hanging,{steps:1});
  assert.equal(r.reason,'owner-stopped-pending-inference');assert.equal(r.state.actions,0);assert.equal(dispatched,1);
  assert.equal(r.state.providerCalls,1);assert.ok(r.state.pending.researchEvidence);
  const output=path.join(s.root,'dossier');
  const report=await exportResearchDossier(s.state,output);
  assert.equal(report.stopped,true);assert.equal(report.artifacts,0);
  const manifest=JSON.parse(fs.readFileSync(path.join(output,'dossier.json')));
  assert.equal(manifest.pendingInference.requestId,r.state.pending.requestId);
  const portable=path.join(s.root,'portable.json'),restored=path.join(s.root,'restored');
  await exportState(s.state,portable);importState(portable,restored,replay);
  assert.equal(isStopped(restored),true);
  await resume(restored);
  assert.match((await run(restored,fixture,{steps:1})).reason,/uncertain/);
  await discardPending(restored,replay);
  assert.equal((await run(restored,fixture,{steps:1})).state.actions,1);
});

test('local HTTP provider accepts bounded corpus citations with no tool fields; runner enforces exact offered IDs',async t=>{
  const s=withState(t),old=globalThis.fetch;
  globalThis.fetch=async(url,options)=>{
    assert.equal(url,'http://127.0.0.1:11434/v1/chat/completions');
    const payload=JSON.parse(options.body);
    assert.ok(!Object.hasOwn(payload,'tools')&&!options.headers.authorization);
    const data=JSON.parse(payload.messages[1].content);
    assert.ok(data.publicResearch.excerpts.length>0);assert.ok(!payload.messages[1].content.includes(s.dir));
    const reply={...proposal,citations:[data.publicResearch.excerpts[0].id]};
    return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(reply)}}],
      usage:{prompt_tokens:22,completion_tokens:11}}));
  };
  t.after(()=>globalThis.fetch=old);
  const p=new LocalHttpProvider({endpoint:'http://127.0.0.1:11434/v1/chat/completions',model:'corpus-http-test'});
  const r=await run(s.state,p,{steps:1});
  assert.equal(r.state.actions,1);assert.equal(r.state.usage.inputTokens,22);
  assert.deepEqual(r.state.projects[0].proposal.citations,['receipts:0']);
});

test('CLI init/run/export/import/dossier yields exact byte-addressed private artifacts without rereading source files',t=>{
  const s=setup(t);
  const init=call('init','--state',s.state,'--corpus-manifest',s.manifestFile);
  assert.equal(init.researchCorpus.classification,CORPUS_CLASSIFICATION);
  assert.ok(!JSON.stringify(init).includes(researchText));
  const r=call('run','--state',s.state,'--steps','32');
  assert.equal(r.state.actions,22);
  call('stop','--state',s.state);
  const first=path.join(s.root,'dossier1'),portable=path.join(s.root,'portable.json'),restored=path.join(s.root,'restored'),second=path.join(s.root,'dossier2');
  const report1=call('research-dossier','--state',s.state,'--output-dir',first);
  assert.equal(report1.artifacts,18);assert.equal(report1.reviews,4);
  assert.equal(report1.corpusHash,init.researchCorpus.hash);
  call('export','--state',s.state,'--file',portable);
  fs.rmSync(s.dir,{recursive:true}); // source texts deliberately absent
  call('import','--state',restored,'--file',portable);
  const report2=call('research-dossier','--state',restored,'--output-dir',second);
  assert.deepEqual(report2,report1);assert.deepEqual(loadState(restored),loadState(s.state));
  assert.equal(fs.statSync(first).mode&0o777,0o700);
  const manifestBytes=fs.readFileSync(path.join(first,'dossier.json')),manifest=JSON.parse(manifestBytes);
  assert.equal(sha256(manifestBytes),report1.manifestSha256);
  for(const record of manifest.records){
    assert.match(record.file,/^artifacts\/[a-f0-9]{64}\.json$/);
    const file=path.join(first,record.file);
    assert.equal(fs.statSync(file).mode&0o777,0o600);
    assert.equal(sha256(fs.readFileSync(file)),record.sha256);
    assert.deepEqual(fs.readFileSync(file),fs.readFileSync(path.join(second,record.file)));
  }
  const repeated=spawnSync(process.execPath,[cli,'research-dossier','--state',restored,'--output-dir',second],{encoding:'utf8'});
  assert.notEqual(repeated.status,0);assert.match(repeated.stderr,/EEXIST/);
  const status=call('status','--state',restored);
  assert.equal(status.stopped,true);assert.equal(status.researchCorpus.hash,init.researchCorpus.hash);
});

test('old checkpoints retain exact schema, fixture output and no-corpus dossier labels',async t=>{
  const s=setup(t);createState(s.state,newConfig({limits:{maxProjects:1}}));
  const cp=loadState(s.state);assert.ok(!Object.hasOwn(cp.config,'researchCorpus'));
  const q=buildRequest(cp.config,replay(cp),nextAction(cp.config,replay(cp)));
  assert.ok(!Object.hasOwn(q,'researchEvidence'));
  const r=await run(s.state,fixture,{steps:20});
  assert.equal(r.state.actions,11);
  assert.ok(!Object.hasOwn(r.state.projects[0].proposal,'citations'));
  const d=buildResearchDossier(loadState(s.state));assert.equal(d.manifest.corpus,null);
  assert.equal(d.artifacts.size,9);assert.ok(d.manifest.records.every(x=>x.citationIds.length===0));
});

test('dossier destination is exclusively new, existing directory and symlink are not overwritten',async t=>{
  const s=withState(t);await run(s.state,fixture,{steps:1});
  const existing=path.join(s.root,'existing');fs.mkdirSync(existing);
  const keep=path.join(existing,'keep.txt');fs.writeFileSync(keep,'intact');
  await assert.rejects(exportResearchDossier(s.state,existing),/EEXIST/);
  const alias=path.join(s.root,'alias');fs.symlinkSync(existing,alias);
  await assert.rejects(exportResearchDossier(s.state,alias),/EEXIST/);
  await assert.rejects(exportResearchDossier(s.state,path.join(alias,'under')),/real directory/);
  assert.equal(fs.readFileSync(keep,'utf8'),'intact');
  assert.deepEqual(fs.readdirSync(existing),['keep.txt']);
  const stateAlias=path.join(s.root,'state-link');fs.symlinkSync(s.state,stateAlias);
  const newOutput=path.join(s.root,'should-not-exist');
  await assert.rejects(exportResearchDossier(stateAlias,newOutput),/real directory/);
  assert.equal(fs.existsSync(newOutput),false);
  assert.equal(fs.existsSync(path.join(s.state,'.run-lock')),false);
});

test('max-size corpus keeps every offered prompt bounded and full replay practical',async t=>{
  const sources=Array.from({length:MAX_CORPUS_BYTES/MAX_SOURCE_BYTES},(_,i)=>({
    id:'scale'+i,title:'Large public source '+i,
    content:('receipt verification mutation test research evidence '+i+' ').repeat(MAX_SOURCE_BYTES).slice(0,MAX_SOURCE_BYTES),
  }));
  const s=withState(t,sources,{limits:{maxProjects:1,maxWallMs:180000}});
  assert.equal(s.corpus.sources.reduce((sum,x)=>sum+Buffer.byteLength(x.content),0),MAX_CORPUS_BYTES);
  const observed=[];
  const p={label:fixture.label,async generate(q,opts){
    observed.push(q.system.length+q.input.length);
    return fixture.generate(q,opts);
  }};
  const runResult=await run(s.state,p,{steps:20});
  assert.equal(runResult.reason,'quiescent');
  assert.equal(runResult.state.actions,11);
  assert.ok(observed.every(chars=>chars<=14000));
  assert.equal(observed.length,9);
});
