import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createState,newConfig,loadState,exportState,importState,digest,appendEvent,saveState,discardPending } from '../../scripts/argus2/state.mjs';
import { replay,nextAction,requestIdFor } from '../../scripts/argus2/cooperative.mjs';
import { run } from '../../scripts/argus2/runner.mjs';
import { FixtureProvider } from '../../scripts/argus2/providers.mjs';
import { createBrainMemory,rememberBrainEvent,projectBrainMemory,brainStats,brainEntry,brainRecall,sharedLessonDrafts } from '../../scripts/argus2/brain-memory.mjs';
const fixture=new FixtureProvider();
const names=['argus_researcher','argus_critic','argus_steward'];
const marker={
 argus_researcher:'Researcher independently sees distinct mechanism alpha and wants to test it.',
 argus_critic:'Critic minority objection beta: causal counterexample must be preserved.',
 argus_steward:'Steward independent governance perspective gamma with consent caveat.'
};
const provider=label=>({label,async generate(request,opts){
 if(request.action.kind==='vote.cast')return {result:{choice:request.action.actor===names[1]?'reject':'approve',rationale:marker[request.action.actor]},usage:null};
 return fixture.generate(request,opts);
}});
function setup(t,limits={}){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'argus2-brain-test-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const dir=path.join(base,'state');createState(dir,newConfig({limits:{maxProjects:1,maxActions:16,...limits}}));
 return {base,dir};
}
function project(dir){const cp=loadState(dir);replay(cp);return projectBrainMemory(cp);}
const find=(m,predicate)=>Object.values(m.records).find(predicate);
const cli=fileURLToPath(new URL('../../scripts/argus2/brain-cli.mjs',import.meta.url));
function invoke(dir,args){
 // No ambient provider or signing variables; actual executable entrypoint.
 return spawnSync(process.execPath,[cli,...args,'--state',dir],{env:{PATH:'/usr/bin:/bin',HOME:os.tmpdir(),LANG:'C.UTF-8'},encoding:'utf8',timeout:5000});
}
test('sealed ballots retain own perspective; peers and unsigned sharing cannot see votes until actual finalization',async t=>{
 const {dir}=setup(t);
 await run(dir,provider('fixture-independent-a'),{steps:2});
 let m=project(dir);
 const vote=find(m,r=>r.kind==='vote.cast');
 assert.equal(vote.actor,names[0]);
 assert.equal(brainStats(m).sealedBallots,1);
 assert.equal(brainEntry(m,{actor:names[0],event:vote.event}).record.result.rationale,marker[names[0]]);
 assert.throws(()=>brainEntry(m,{actor:names[1],event:vote.event}),/unshared/);
 const peer=brainRecall(m,{actor:names[1],query:'alpha mechanism',project:1,maxChars:2600});
 assert(!JSON.stringify(peer).includes(marker[names[0]]));
 assert(!sharedLessonDrafts(m,{actor:names[0]}).document.lessons.some(l=>l.id.endsWith(vote.event)));
 await run(dir,provider('fixture-independent-a'),{steps:2}); // all votes, not vote.execute
 m=project(dir);assert.equal(brainStats(m).sealedBallots,3);
 assert.throws(()=>brainEntry(m,{actor:names[2],event:find(m,r=>r.kind==='vote.cast'&&r.actor===names[1]).event}),/unshared/);
 await run(dir,provider('fixture-independent-a'),{steps:1}); // deterministic finalization
 m=project(dir);const stats=brainStats(m);assert.equal(stats.sealedBallots,0);assert.equal(stats.minorityBallots,1);
 const minority=find(m,r=>r.kind==='vote.cast'&&r.actor===names[1]);
 const revealed=brainEntry(m,{actor:names[0],event:minority.event});
 assert.equal(revealed.record.result.rationale,marker[names[1]]);assert.equal(revealed.shared.minority,true);
 assert.equal(revealed.shared.ballotClosedBy,find(m,r=>r.kind==='vote.execute').event);
 const recall=brainRecall(m,{actor:names[0],query:'unrelated priority',project:1,maxChars:1600});
 assert(recall.ownExperience.length>0&&recall.sharedKnowledge.length>0);
 assert(recall.sharedKnowledge.some(r=>r.event===minority.event&&r.minority===true));
 assert(!recall.ownExperience.some(r=>r.actor!==names[0]));
 assert(!recall.sharedKnowledge.some(r=>r.actor===names[0]));
 assert(JSON.stringify(recall).length<=1600);
});
test('retains both rejected and revised artifacts with explicit review/supersession provenance; no agreement-as-truth',async t=>{
 const {dir}=setup(t);await run(dir,provider('independent-a'),{steps:16});
 const m=project(dir),p=m.projects[1];
 assert.equal(p.submissionEvents.length,2);assert.equal(p.reviewEvents.length,2);
 const [first,revision]=p.submissionEvents.map(id=>m.records[id]),[critique,acceptance]=p.reviewEvents.map(id=>m.records[id]);
 assert.equal(critique.result.decision,'reject');assert.equal(acceptance.result.decision,'approve');
 assert(first.event!==revision.event);assert.equal(first.classification,'unverified-research-text');
 assert.equal(revision.classification,'unverified-research-text');assert.equal(acceptance.classification,'review-judgment');
 assert(critique.relations.some(l=>l.type==='reviews'&&l.event===first.event));
 assert(revision.relations.some(l=>l.type==='supersedes'&&l.event===first.event));
 assert(revision.relations.some(l=>l.type==='addresses-review'&&l.event===critique.event));
 assert(acceptance.relations.some(l=>l.type==='reviews'&&l.event===revision.event));
 assert(first.provenance.requestEvent&&first.provenance.requestId&&first.provenance.provider==='independent-a');
 assert.equal(brainStats(m).rejectedReviews,1);
 for(const id of [...p.submissionEvents,...p.reviewEvents])assert(brainEntry(m,{actor:names[0],event:id}).shared);
 const drafts=sharedLessonDrafts(m,{actor:first.actor});assert(drafts.unsigned&&!drafts.publicationAuthorized);
 assert(drafts.document.lessons.some(l=>l.id==='argus2-'+first.event));assert(drafts.document.lessons.some(l=>l.id==='argus2-'+revision.event));
 // No fake wall clock or signature is manufactured for old journal events.
 assert(drafts.document.lessons.every(l=>!Object.hasOwn(l,'timestamp')&&!Object.hasOwn(l,'sig')&&l.provenance.actorId===first.actor));
});
test('private provider failures and owner-abandoned uncertain attempts survive separately without shared leakage',async t=>{
 const {dir}=setup(t);const cp=loadState(dir),s=replay(cp),a=nextAction(cp.config,s);
 // Semantic journal's actual reserved inference path, then explicit owner
 // abandonment rather than replay. No provider was contacted.
 const requestId=requestIdFor(cp.config,s,a);
 appendEvent(cp,'inference.requested',{requestId,action:a,provider:'uncertain-test-provider'});saveState(dir,cp);replay(loadState(dir));
 await discardPending(dir,replay);
 await run(dir,{label:'failing-private-provider',generate:async()=>{throw Error('unavailable');}},{steps:1});
 const m=project(dir),privateRecords=Object.values(m.records);
 assert.equal(privateRecords.length,2);assert(privateRecords.every(r=>r.actor===names[0]&&r.classification==='provider-attempt'));
 assert.equal(brainStats(m).sharedRecords,0);
 const owner=brainRecall(m,{actor:names[0],query:'provider attempt',maxChars:2600});
 const other=brainRecall(m,{actor:names[1],query:'provider attempt',maxChars:2600});
 assert.equal(owner.ownExperience.length,2);assert.equal(other.ownExperience.length+other.sharedKnowledge.length,0);
 for(const r of privateRecords)assert.throws(()=>brainEntry(m,{actor:names[1],event:r.event}),/unshared/);
 assert.equal(sharedLessonDrafts(m,{actor:names[0]}).document.lessons.length,0);
});
test('memory is deterministic across portable restart/provider replacement, no mutable sidecar/source checkpoint rewrite',async t=>{
 const {dir,base}=setup(t,{maxProjects:2,maxActions:32});
 await run(dir,provider('provider-first'),{steps:11});const before=loadState(dir),m1=project(dir);
 const first=m1.byActor[names[0]].slice(),beforeRecall=brainRecall(m1,{actor:names[0],query:'research',maxChars:2600});
 const portable=path.join(base,'portable.json'),restored=path.join(base,'restored');
 await exportState(dir,portable);importState(portable,restored,replay);
 const restoredMemory=project(restored);
 assert.deepEqual(brainRecall(restoredMemory,{actor:names[0],query:'research',maxChars:2600}),beforeRecall);
 assert.deepEqual(sharedLessonDrafts(restoredMemory,{actor:names[1]}),sharedLessonDrafts(m1,{actor:names[1]}));
 assert.equal(digest(loadState(dir)),digest(before)); // legacy config and hash unchanged
 await run(restored,provider('provider-replacement'),{steps:16});
 const m2=project(restored);
 assert.deepEqual(m2.byActor[names[0]].slice(0,first.length),first);
 assert(Object.values(m2.records).some(r=>r.provenance?.provider==='provider-first'));
 assert(Object.values(m2.records).some(r=>r.provenance?.provider==='provider-replacement'));
 assert.equal(brainStats(m2).minorityBallots,2);
 for(const id of first)assert.deepEqual(m2.records[id],m1.records[id]);
 const bytes=JSON.stringify(m2);
 for(const budget of [0,1,160,250,400,800,1600,2600,6000]){
  const view=brainRecall(m2,{actor:names[0],query:'mechanism falsification evidence',project:2,maxChars:budget,maxOwn:12,maxShared:12});
  if(view!==null)assert(JSON.stringify(view).length<=budget);
 }
 assert.equal(JSON.stringify(m2),bytes,'Recall cannot mutate source memory');
});
test('incremental event/hash-chain projection equals reconstruction and rejects tampered/reordered sources',async t=>{
 const {dir}=setup(t);await run(dir,provider('stable-provider'),{steps:11});
 const cp=loadState(dir),memory=createBrainMemory(cp.config);
 for(const e of cp.events)rememberBrainEvent(memory,e);
 assert.deepEqual(memory,projectBrainMemory(cp));
 const tampered=structuredClone(cp.events[0]);tampered.data.provider='wrong';
 assert.throws(()=>rememberBrainEvent(createBrainMemory(cp.config),tampered),/hash chain/);
 assert.throws(()=>rememberBrainEvent(memory,cp.events.at(-1)),/hash chain/);
});
test('actual brain CLI read-only actor view, strict options, drafts conform to original P2P lesson schema',async t=>{
 const {dir}=setup(t);await run(dir,provider('entry-test'),{steps:2});
 const original=fs.readFileSync(path.join(dir,'checkpoint.json')),files=fs.readdirSync(dir).sort();
 const m=project(dir),vote=find(m,r=>r.kind==='vote.cast');
 const status=invoke(dir,['status']);assert.equal(status.status,0,status.stderr);assert.equal(JSON.parse(status.stdout).sealedBallots,1);
 const recall=invoke(dir,['recall','--actor',names[1],'--query','alpha','--max-chars','1600']);assert.equal(recall.status,0,recall.stderr);
 assert(!JSON.stringify(JSON.parse(recall.stdout)).includes(marker[names[0]]));
 const denied=invoke(dir,['entry','--actor',names[1],'--event',vote.event]);assert.equal(denied.status,1);assert(!denied.stdout.includes(marker[names[0]]));
 const own=invoke(dir,['entry','--actor',names[0],'--event',vote.event]);assert.equal(own.status,0);assert.equal(JSON.parse(own.stdout).record.event,vote.event);
 const bad=invoke(dir,['status','--query','must-not-be-used']);assert.equal(bad.status,1);
 const drafts=invoke(dir,['drafts','--actor',names[0]]);assert.equal(drafts.status,0,drafts.stderr);const bundle=JSON.parse(drafts.stdout);
 assert(bundle.unsigned&&!bundle.publicationAuthorized);
 assert.equal(bundle.document.lessons.length,1); // only explicitly shared proposal
 // Execute the existing original brain validator offline from reviewed TS
 // source using the installed project dev compiler; no Helia, peer, key or
 // signing/publishing setup. This keeps the test portable across Node18+.
 const require=createRequire(import.meta.url),ts=require('typescript');
 const schemaSource=fs.readFileSync(fileURLToPath(new URL('../../src/lib/brain-schemas.ts',import.meta.url)),'utf8');
 const compiled=ts.transpileModule(schemaSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 const mod={exports:{}};new Function('module','exports','require',compiled)(mod,mod.exports,require);
 assert.equal(mod.exports.validateBrainDocShape(bundle.docId,bundle.document).ok,true);
 assert.deepEqual(fs.readFileSync(path.join(dir,'checkpoint.json')),original);
 assert.deepEqual(fs.readdirSync(dir).sort(),files);
});

test('corpus provenance retains exact requested prompt hash and offered/cited source IDs without granting new citations',async t=>{
 const {loadResearchCorpus}=await import('../../scripts/argus2/research-corpus.mjs');
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'argus2-brain-citation-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const corpus=loadResearchCorpus(fileURLToPath(new URL('../../../../examples/argus2/public-research/manifest.json',import.meta.url)));
 const dir=path.join(base,'state');createState(dir,newConfig({researchCorpus:corpus,limits:{maxProjects:1,maxActions:16}}));
 await run(dir,new FixtureProvider(),{steps:1});
 const cp=loadState(dir),m=project(dir),request=cp.events.find(e=>e.type==='inference.requested'),record=find(m,r=>r.kind==='project.propose');
 assert.equal(record.provenance.corpusHash,corpus.hash);assert.equal(record.provenance.promptHash,request.data.researchEvidence.promptHash);
 assert.deepEqual(record.provenance.offeredExcerptIds,request.data.researchEvidence.excerptIds);
 assert.deepEqual(record.provenance.citationIds,record.result.citations);
 assert(record.provenance.citationIds.every(id=>record.provenance.offeredExcerptIds.includes(id)));
 const recall=brainRecall(m,{actor:names[1],query:'research receipt',project:1,maxChars:2600});
 assert(recall.sharedKnowledge.some(r=>r.event===record.event&&r.priorCitationIds.length>0));
 assert.match(recall.policy,/historical, not a new citation offer/);
 assert.equal(record.classification,'proposal-hypothesis');
});
