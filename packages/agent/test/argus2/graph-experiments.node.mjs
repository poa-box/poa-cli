import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {newConfig,createState,loadState,digest,exportState,importState,stop,resume} from '../../scripts/argus2/state.mjs';
import {run} from '../../scripts/argus2/runner.mjs';
import {FixtureProvider} from '../../scripts/argus2/providers.mjs';
import {replay,nextAction,buildRequest,validateResult} from '../../scripts/argus2/cooperative.mjs';
import {normalizeExperimentRequest,experimentReviewView,MAX_GRAPH_EXPERIMENT_VIEW_BYTES} from '../../scripts/argus2/research-experiments.mjs';
import {runResearchExperiment} from '../../scripts/argus2/research-tools.mjs';
import {projectBrainMemory,brainEntry,brainRecall} from '../../scripts/argus2/brain-memory.mjs';
import {buildResearchDossier} from '../../scripts/argus2/research-dossier.mjs';
import {loadResearchCorpus} from '../../scripts/argus2/research-corpus.mjs';

const TOOLS={version:1,brainMemoryVersion:1,researchToolsVersion:1}, BRAIN={version:1,brainMemoryVersion:1};
const fixture=new FixtureProvider();
const cli=fileURLToPath(new URL('../../scripts/argus2/cli.mjs',import.meta.url));
const corpusFile=fileURLToPath(new URL('../../../../examples/argus2/public-research/manifest.json',import.meta.url));
const rules=[{id:'full-electorate',quorumBps:10000,approvalBps:5000,approvalDenominator:'eligible',approvalComparison:'strictly-greater'},
  {id:'three-quarters',quorumBps:6000,approvalBps:7500,approvalDenominator:'eligible',approvalComparison:'at-least'}];
const currentBallot={mode:'current-ballot',rules};
const syntheticCost={mode:'synthetic',input:{version:1,kind:'inference-cost-comparison',inputEvidence:'synthetic-assumption',currency:'USD',
  batches:[{id:'one',requests:10,inputTokensPerRequest:1000,outputTokensPerRequest:100}],
  quotes:[{id:'assumed-a',inputMicrosPerMillionTokens:'1000000',outputMicrosPerMillionTokens:'2000000',perRequestMicros:'0',fixedWorkloadMicros:'0',maxInputTokensPerRequest:2000,maxOutputTokensPerRequest:500},
    {id:'assumed-b',inputMicrosPerMillionTokens:'1500000',outputMicrosPerMillionTokens:'1000000',perRequestMicros:'20',fixedWorkloadMicros:'0',maxInputTokensPerRequest:2000,maxOutputTokensPerRequest:500}],ceilingMicros:'20000'}};
function setup(t,options={}){const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'argus-exp-test-')));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));const dir=path.join(base,'state');createState(dir,newConfig({researchLoop:TOOLS,...options}));return {base,dir};}
function override(fn){return {label:'synthetic-experiment-scripted-not-model',async generate(q){const r=await fixture.generate(q);return fn(q,r)??r;}};}
function call(...args){const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);}
function rehash(cp){let prev=cp.configHash;for(const e of cp.events){e.prevHash=prev;e.hash=digest({seq:e.seq,prevHash:e.prevHash,type:e.type,data:e.data});prev=e.hash;}return cp;}
function actions(cp,kind){return cp.events.filter(e=>e.type==='action.applied'&&e.data.action.kind===kind);}
function experiments(cp){return actions(cp,'task.submit').filter(e=>e.data.experimentEvidence);}
function assertExactEvidence(e){
  const {evidenceHash,...body}=e.data.experimentEvidence;
  assert.equal(evidenceHash,digest(body));
  const report=runResearchExperiment(body.input);
  assert.equal(body.evidenceClass,'executed-local-deterministic-calculation');
  assert.equal(report.inputDigest,body.inputDigest);assert.equal(report.resultDigest,body.resultDigest);
  assert.deepEqual(report.result,body.result);assert.equal(body.actor,e.data.action.actor);assert.equal(body.project,e.data.action.project);
}

test('actual CLI two cycles execute both calculators, preserve precise inputs/results and portable evidence',t=>{
  const {base}=setup(t),dir=path.join(base,'cli'),file=path.join(base,'portable'),restored=path.join(base,'restored');
  const init=call('init','--state',dir,'--research-loop','--corpus-manifest',corpusFile);
  assert.deepEqual(init.researchLoop,TOOLS);
  const result=call('run','--state',dir,'--steps','32');
  assert.equal(result.reason,'quiescent');assert.equal(result.state.actions,22);
  const cp=loadState(dir),all=actions(cp,'task.submit'),calcs=experiments(cp);
  assert.equal(all.length,4);assert.equal(calcs.length,2); // tool use is voluntary; no forced revision experiment
  calcs.forEach(assertExactEvidence);
  const ballot=calcs[0].data.experimentEvidence,cost=calcs[1].data.experimentEvidence;
  assert.equal(ballot.inputBasis,'committed-local-choices-counterfactual-rules');
  assert.equal(ballot.source.kind,'committed-current-ballot-counterfactual');
  assert.equal(ballot.source.voteEvents.length,3);
  const votes=actions(cp,'vote.cast').filter(e=>e.data.action.project===1);
  assert.deepEqual(ballot.input.members,cp.config.actors.map(a=>a.id));
  assert.deepEqual(ballot.input.ballots[0].votes,votes.map(e=>({member:e.data.action.actor,choice:e.data.result.choice})));
  assert.deepEqual(ballot.source.voteEvents,votes.map(e=>({actor:e.data.action.actor,eventHash:e.hash})));
  assert.equal(ballot.source.decisionEvent,actions(cp,'vote.execute')[0].hash);
  assert.deepEqual(ballot.result.ballots[0].comparisons.map(c=>c.outcome),['approved','threshold-not-met']);
  assert.equal(cost.inputBasis,'synthetic-assumptions');
  assert.equal(cost.input.inputEvidence,'synthetic-assumption');assert.equal(cost.source.kind,'model-specified-synthetic-scenario');
  assert.deepEqual(cost.result.quotes.map(q=>q.conditionalEstimateMicros),['12000','16200']);
  assert.equal(result.state.researchLoop.economy.realExternalRevenue,'not-measured-or-transacted-by-runtime');
  assert.equal(result.state.researchLoop.economy.realComputeExpenses,'not-measured-or-transacted-by-runtime');
  assert.equal(result.state.researchLoop.cycles[0].submissions[0].experiment.evidenceHash,ballot.evidenceHash);
  assert.ok(!Object.hasOwn(result.state.researchLoop.cycles[0].submissions[1],'experiment'));
  const memory=projectBrainMemory(cp),brain=brainEntry(memory,{actor:calcs[0].data.action.actor,event:calcs[0].hash}).record;
  assert.equal(brain.result.experimentEvidence.evidenceHash,ballot.evidenceHash);
  const recall=brainRecall(memory,{actor:calcs[0].data.action.actor,query:'executed deterministic calculation current ballot counterfactual governance approval rule',project:1,maxChars:6000,maxOwn:12,maxShared:5});
  const remembered=recall.ownExperience.find(r=>r.event===calcs[0].hash);
  assert.equal(remembered?.deterministicCalculation?.evidenceHash,ballot.evidenceHash);
  assert.ok(remembered.deterministicCalculation.summary.includes('approved'));
  call('stop','--state',dir);call('export','--state',dir,'--file',file);call('import','--state',restored,'--file',file);
  assert.deepEqual(experiments(loadState(restored)),calcs);assert.deepEqual(call('status','--state',restored).state.researchLoop,result.state.researchLoop);
  const d1=path.join(base,'dossier'),d2=path.join(base,'dossier-restored');
  call('research-dossier','--state',dir,'--output-dir',d1);call('research-dossier','--state',restored,'--output-dir',d2);
  assert.deepEqual(fs.readFileSync(path.join(d1,'dossier.json')),fs.readFileSync(path.join(d2,'dossier.json')));
  const manifest=JSON.parse(fs.readFileSync(path.join(d1,'dossier.json'))),records=manifest.records.filter(r=>r.experiment);
  assert.equal(records.length,2);
  for(const record of records){const artifact=JSON.parse(fs.readFileSync(path.join(d1,record.file)));assert.equal(artifact.experimentEvidence.evidenceHash,record.experiment.evidenceHash);}
});
test('reviewer sees exact host arithmetic, next cycle can retain it, and a terminal experiment does not block new agenda',async t=>{
  const {dir}=setup(t,{researchCorpus:loadResearchCorpus(corpusFile),limits:{maxRevisions:0}});
  const seen=[];
  const provider=override((q,r)=>{
    const b=JSON.parse(q.input),a=q.action;seen.push({q,b,a});
    if(a.kind==='task.review')r.result.decision=b.activeEvidenceProjection?.reviewIncomplete?'reject':'approve';
    return r;
  });
  const result=await run(dir,provider,{steps:32});
  assert.equal(result.reason,'quiescent');assert.equal(result.state.projects.length,2);
  const cp=loadState(dir),calc=experiments(cp)[0],review=seen.find(x=>x.a.kind==='task.review'&&x.a.project===1);
  assert.deepEqual(review.b.task.submission.experimentEvidence,experimentReviewView(calc.data.experimentEvidence,calc.hash));
  assert.ok(Buffer.byteLength(JSON.stringify(review.b.task.submission.experimentEvidence))<=MAX_GRAPH_EXPERIMENT_VIEW_BYTES);
  assert.equal(review.b.task.submission.evidence,'unverified-research-text');
  assert.equal(review.b.task.submission.experimentEvidence.evidenceClass,'executed-local-deterministic-calculation');
  const next=seen.find(x=>x.a.kind==='project.propose'&&x.a.project===2);
  const retained=next.b.researchLoop.priorFeedback.find(c=>c.project===1)?.experiment;
  assert.equal(retained.evidenceHash,calc.data.experimentEvidence.evidenceHash);assert.equal(retained.submissionEvent,calc.hash);
  assert.equal(retained.inputBasis,'committed-local-choices-counterfactual-rules');
  assert.ok(seen.every(x=>x.q.system.length+x.q.input.length<=14000));
});
test('no experiment is a legitimate choice; old graph+brain and legacy recipes cannot add an experiment',async t=>{
  const {dir}=setup(t);
  const provider=override((q,r)=>{if(q.action.kind==='task.submit')delete r.result.experiment;return r;});
  const result=await run(dir,provider,{steps:32});
  assert.equal(result.reason,'quiescent');assert.equal(experiments(loadState(dir)).length,0);
  assert.equal(result.state.actions,22);
  for(const researchLoop of [BRAIN,undefined]){
    const legacy=setup(t,{researchLoop}).dir;
    const old=await run(legacy,fixture,{steps:32});assert.equal(old.reason,'quiescent');
    assert.equal(experiments(loadState(legacy)).length,0);
    assert.ok(actions(loadState(legacy),'task.submit').every(e=>!Object.hasOwn(e.data.result,'experiment')));
  }
  const act={kind:'task.submit',actor:'argus_researcher',project:1,needsInference:true};
  const note={artifact:'A hypothesis, not external evidence.',limitations:'Not yet tested.',nextExperiment:'Check an exact deterministic baseline.',experiment:syntheticCost};
  assert.throws(()=>validateResult(act,note,null,true,false),/versioned task submission/);
  assert.throws(()=>newConfig({researchLoop:{version:1,researchToolsVersion:1}}),/missing versioned brain/);
  assert.throws(()=>newConfig({researchLoop:{...TOOLS,researchToolsVersion:2}}),/research tools version/);
});
test('host recomputes exact deterministic output and source, rejecting rehashed forged or omitted evidence',async t=>{
  const {dir}=setup(t);await run(dir,fixture,{steps:32});
  const cp=loadState(dir),calcs=experiments(cp);
  for(const mutate of [
    e=>{e.data.experimentEvidence.result.ruleSummary[0].approved=99;},
    e=>{e.data.experimentEvidence.source.voteEvents[0].eventHash='f'.repeat(64);},
    e=>{e.data.experimentEvidence.actor='other-actor';},
    e=>{delete e.data.experimentEvidence;},
    e=>{e.data.result.experiment.rules[0].approvalBps=9000;},
  ]){
    const altered=structuredClone(cp),e=experiments(altered)[0];mutate(e);
    if(e.data.experimentEvidence){const {evidenceHash,...body}=e.data.experimentEvidence;e.data.experimentEvidence.evidenceHash=digest(body);}
    rehash(altered);assert.throws(()=>replay(altered),/experiment evidence mismatch/);
  }
  const forged=structuredClone(cp),det=actions(forged,'task.claim')[0];det.data.experimentEvidence=calcs[0].data.experimentEvidence;
  rehash(forged);assert.throws(()=>replay(forged),/Unexpected deterministic experiment evidence/);
});
test('strict bounded requests reject fabricated measured/operator prices, alternate ballot electorates, unsafe fields and oversized shape',async t=>{
  const {dir}=setup(t);
  assert.throws(()=>normalizeExperimentRequest({mode:'current-ballot',rules,ballots:[]}),/fields/);
  assert.throws(()=>normalizeExperimentRequest({mode:'current-ballot',rules:[{...rules[0],action:'transfer'}]}),/fields/);
  assert.throws(()=>normalizeExperimentRequest({mode:'synthetic',input:{...syntheticCost.input,inputEvidence:'operator-supplied-unverified'}}),/synthetic assumptions/);
  assert.throws(()=>normalizeExperimentRequest({mode:'synthetic',input:{...syntheticCost.input,quoteUrl:'https://example.com'}}),/fields/);
  assert.throws(()=>normalizeExperimentRequest({mode:'synthetic',input:{...syntheticCost.input,currency:'A'.repeat(4000)}}),/bounded size/);
  assert.throws(()=>normalizeExperimentRequest({mode:'synthetic',input:{...syntheticCost.input,batches:[{...syntheticCost.input.batches[0],requests:1_000_001}]}}),/requests/);
  const provider=override((q,r)=>{if(q.action.kind==='task.submit')r.result.experiment={mode:'current-ballot',rules,member:'fake'};return r;});
  const failure=await run(dir,provider,{steps:32});
  assert.equal(failure.reason,'provider-failed');assert.equal(failure.state.actions,7);
  assert.equal(actions(loadState(dir),'task.submit').length,0);assert.equal(failure.state.usage.unknownCalls,6);
});
test('long escaped active inputs and mandatory citations either fit exact tool review or explicitly reject incomplete evidence',async t=>{
  const {dir}=setup(t,{researchCorpus:loadResearchCorpus(corpusFile),limits:{maxProjects:1,maxOutputTokens:1800,maxRevisions:0}});
  const seen=[];
  const large=n=>'Escaped \\"experimental\\": 🧪 evidence and limitations. '.repeat(n).slice(0,n);
  const provider=override((q,r)=>{
    const a=q.action,b=JSON.parse(q.input);seen.push({a,b,q});assert.ok(q.system.length+q.input.length<=14000);
    if(a.kind==='project.propose'){r.result.objective=large(1300);r.result.falsification=large(1000);}
    if(a.kind==='task.create'){r.result.description=large(1200);r.result.acceptanceCriteria=Array.from({length:5},()=>large(350));}
    if(a.kind==='task.submit'){r.result.artifact=large(3500);r.result.limitations=large(1000);r.result.nextExperiment=large(1000);r.result.experiment=currentBallot;r.result.citations=q.researchEvidence.excerptIds.slice(0,4);}
    if(a.kind==='task.review')r.result.decision=b.activeEvidenceProjection?.reviewIncomplete?'reject':'approve';
    return r;
  });
  const result=await run(dir,provider,{steps:32});
  assert.equal(result.reason,'quiescent');
  const cp=loadState(dir),calc=experiments(cp)[0],review=seen.find(x=>x.a.kind==='task.review');
  assertExactEvidence(calc);
  assert.ok(calc.data.result.citations.every(id=>review.q.researchEvidence.excerptIds.includes(id)));
  assert.ok(review.b.task.submission.experimentEvidence);
  assert.equal(review.b.task.submission.experimentEvidence.evidenceHash,calc.data.experimentEvidence.evidenceHash);
  if(review.b.activeEvidenceProjection?.reviewIncomplete){
    assert.equal(actions(cp,'task.review')[0].data.result.decision,'reject');
    const altered=structuredClone(cp);actions(altered,'task.review')[0].data.result.decision='approve';rehash(altered);
    assert.throws(()=>replay(altered),/incomplete active evidence/);
  }
});

test('long prior experiment plus four citations can revise to complete work without a bounded-prompt deadlock',async t=>{
  const {dir}=setup(t,{researchCorpus:loadResearchCorpus(corpusFile),limits:{maxProjects:1,maxOutputTokens:1800,maxRevisions:1}});
  let firstReview,revision;
  const long=(n,w)=>w.repeat(Math.ceil(n/w.length)).slice(0,n);
  const provider=override((q,r)=>{
    assert(q.system.length+q.input.length<=14000);
    const b=JSON.parse(q.input),a=q.action;
    if(a.kind==='task.create'){
      r.result.description=long(1200,'Precise constraints and scope "quoted". ');
      r.result.acceptanceCriteria=Array(5).fill(long(350,'Criterion "strict" with evidence 🧪. '));
    }
    if(a.kind==='task.submit'&&!b.task.review){
      r.result.artifact=long(3500,'Hypothetical "not measured" 🧪. ');
      r.result.limitations=long(1000,'No measured actual result. ');
      r.result.nextExperiment=long(1000,'Propose future verified test. ');
      r.result.experiment=currentBallot;r.result.citations=q.researchEvidence.excerptIds.slice(0,4);
    }else if(a.kind==='task.submit'){
      revision={q,b};
      delete r.result.experiment;
      r.result.artifact='Concise revision: the recorded ballot arithmetic differs between two assumed thresholds. Full external demand remains unmeasured; use the exact prior calculation and review to develop a falsifiable next test.';
      r.result.limitations='Counterfactual local arithmetic does not prove fairness, revenue, or enacted governance.';
      r.result.nextExperiment='Compare independent decision evidence and review the exact validation criteria.';
      r.result.citations=q.researchEvidence.excerptIds.slice(0,1);
    }
    if(a.kind==='task.review'){
      if(!firstReview)firstReview={q,b};
      if(q.loopEvidence.reviewIncomplete){r.result.decision='reject';r.result.rationale='Current evidence was incomplete in the bounded view; request a concise revision.';}
    }
    return r;
  });
  const result=await run(dir,provider,{steps:32});
  assert.equal(result.reason,'quiescent');assert.equal(result.state.projects[0].status,'complete');
  assert.equal(result.state.projects[0].task.submissions.length,2);assert.equal(result.state.projects[0].task.reviews.length,2);
  const cp=loadState(dir),calc=experiments(cp)[0];
  assert.ok(calc.data.result.citations.every(id=>firstReview.q.researchEvidence.excerptIds.includes(id)));
  const p=result.state.projects[0];
  const required=[...new Set([...(p.task.reviews[0].citations??[]),...(p.task.submissions[0].citations??[]),...(p.task.citations??[]),...(p.proposal.citations??[])])].slice(0,4);
  assert.ok(required.every(id=>revision.q.researchEvidence.excerptIds.includes(id)));
  assert.ok(revision.b.task.review.rationale.includes('concise revision'));
  assert.equal(revision.b.task.submission.experimentEvidence.evidenceHash,calc.data.experimentEvidence.evidenceHash);
  assert.equal(revision.b.task.submission.experimentEvidence.inputBasis,'committed-local-choices-counterfactual-rules');
  assert.equal(revision.b.task.submission.experimentEvidence.submissionEvent,calc.hash);
  assert.ok(revision.b.activeEvidenceProjection?.shortened.includes('task.submission.experimentEvidence'));
  assert.ok(!revision.q.loopEvidence.reviewIncomplete);
});
