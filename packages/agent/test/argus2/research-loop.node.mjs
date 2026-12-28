import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {newConfig,createState,loadState,saveState,digest,stop,resume,exportState,importState,discardPending,appendEvent} from '../../scripts/argus2/state.mjs';
import {buildRequest,nextAction,replay,validateResult,requestIdFor} from '../../scripts/argus2/cooperative.mjs';
import {FixtureProvider} from '../../scripts/argus2/providers.mjs';
import {run} from '../../scripts/argus2/runner.mjs';
import {buildResearchDossier} from '../../scripts/argus2/research-dossier.mjs';
import {loadResearchCorpus} from '../../scripts/argus2/research-corpus.mjs';

const fixture=new FixtureProvider(), LOOP={version:1}, BRAIN_LOOP={version:1,brainMemoryVersion:1}, TOOLS_LOOP={...BRAIN_LOOP,researchToolsVersion:1};
const cli=fileURLToPath(new URL('../../scripts/argus2/cli.mjs',import.meta.url));
const corpusFile=fileURLToPath(new URL('../../../../examples/argus2/public-research/manifest.json',import.meta.url));
function setup(t,options={}){
  const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'argus-loop-test-')));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const dir=path.join(base,'state');createState(dir,newConfig({researchLoop:LOOP,...options}));return{base,dir};
}
function override(fn){return {label:'scripted-graph-test-not-model',async generate(request){
  const response=await fixture.generate(request);
  return fn(request,response)??response;
}};}
function rehash(cp){
  let prev=cp.configHash;
  for(const e of cp.events){e.prevHash=prev;e.hash=digest({seq:e.seq,prevHash:e.prevHash,type:e.type,data:e.data});prev=e.hash;}
  return cp;
}
function act(cp,kind,project){return cp.events.find(e=>e.type==='action.applied'&&e.data.action.kind===kind&&e.data.action.project===project);}
function call(...args){const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);}

test('actual CLI graph corpus run, feedback link, correction and portable dossier',t=>{
  const {base}=setup(t),dir=path.join(base,'actual'),file=path.join(base,'portable.json'),restored=path.join(base,'restored');
  const init=call('init','--state',dir,'--research-loop','--corpus-manifest',corpusFile);
  assert.deepEqual(init.researchLoop,TOOLS_LOOP);
  const result=call('run','--state',dir,'--steps','32');
  assert.equal(result.reason,'quiescent');assert.equal(result.state.actions,22);
  assert.equal(result.state.brain.sharedRecords,22);assert.equal(result.state.brain.minorityBallots,2);assert.equal(result.state.brain.rejectedReviews,2);
  assert.ok(!Object.hasOwn(result.state,'brainMemory'));
  const {cycles,economy}=result.state.researchLoop;
  assert.deepEqual(cycles.map(c=>[c.project,c.proposal.predecessor,c.proposal.relation,c.terminal.outcome]),
    [[1,null,'start','complete'],[2,1,'revise','complete']]);
  assert.equal(cycles[0].proposal.predecessorEvent,null);
  assert.equal(cycles[1].proposal.predecessorEvent,cycles[0].terminal.eventHash);
  assert.equal(economy.internalComputeBilling,false);
  assert.equal(economy.realExternalRevenue,'not-measured-or-transacted-by-runtime');
  assert.equal(cycles.reduce((n,c)=>n+c.usage.attempts,0),18);
  assert.ok(cycles.every(c=>c.usage.unknown===9&&c.usage.reported===0));
  const cp=loadState(dir);
  for(const cycle of cycles){
    assert.deepEqual(cycle.reviews.map(r=>r.decision),['reject','approve']);
    assert.ok(cycle.reviews.every((r,i)=>r.reviewsSubmission===cycle.submissions[i].eventHash&&r.actor!==cycle.submissions[i].actor));
    assert.ok(cycle.votes.some(v=>v.choice==='reject'));
    assert.equal(new Set(cycle.votes.map(v=>v.actor)).size,3);
    for(const value of [cycle.proposal.eventHash,cycle.terminal.eventHash,...cycle.reviews.map(r=>r.eventHash)])assert.ok(cp.events.some(e=>e.hash===value));
  }
  assert.equal(cp.events.filter(e=>e.type==='inference.requested'&&e.data.loopEvidence).length,18);
  call('stop','--state',dir);call('export','--state',dir,'--file',file);
  assert.equal(call('import','--state',restored,'--file',file).stopped,true);
  assert.deepEqual(call('status','--state',restored).state.researchLoop,result.state.researchLoop);
  assert.deepEqual(call('status','--state',restored).state.brain,result.state.brain);
  assert.equal(call('run','--state',restored,'--steps','32').reason,'owner-stopped');
  const first=path.join(base,'dossier'),second=path.join(base,'dossier-restored');
  call('research-dossier','--state',dir,'--output-dir',first);
  call('research-dossier','--state',restored,'--output-dir',second);
  assert.deepEqual(fs.readFileSync(path.join(first,'dossier.json')),fs.readFileSync(path.join(second,'dossier.json')));
  const manifest=JSON.parse(fs.readFileSync(path.join(first,'dossier.json')));
  assert.deepEqual(manifest.researchLoop,result.state.researchLoop);
  assert.deepEqual(manifest.brain,result.state.brain);
  assert.ok(manifest.records.every(r=>r.evidenceClass==='scripted-fixture-not-research'));
});
test('prior rejected proposal, forked agenda, and independent individual views enter the next graph',async t=>{
  const {dir}=setup(t,{limits:{maxProjects:3,maxActions:40,maxProviderCalls:36}});
  const seen=[];
  const provider=override((q,r)=>{
    const body=JSON.parse(q.input);seen.push({action:q.action,body});
    assert.ok(q.system.includes('own experience'));
    const a=q.action;
    if(a.kind==='vote.cast'&&a.project===1)r.result={...r.result,choice:'reject',rationale:'I independently reject this proposal because its evidence is inadequate.'};
    if(a.kind==='project.propose'&&a.project===3)r.result.feedback={focus:'governance-fairness',predecessor:1,relation:'pivot',
      rationale:'Revisit earlier rejected evidence from a governance fairness perspective instead of treating the latest approval as truth.'};
    return r;
  });
  const result=await run(dir,provider,{steps:40});
  assert.equal(result.reason,'quiescent');
  assert.deepEqual(result.state.researchLoop.cycles.map(c=>[c.terminal.outcome,c.proposal.predecessor,c.proposal.focus]),
    [['rejected',null,'compute-procurement'],['complete',1,'runtime-coordination'],['complete',1,'governance-fairness']]);
  const next=seen.find(s=>s.action.kind==='project.propose'&&s.action.project===2).body.researchLoop;
  assert.equal(next.priorFeedback[0].outcome,'rejected');
  assert.equal(next.priorFeedback[0].votes.length,3);
  assert.ok(next.priorFeedback[0].votes.every(v=>v.choice==='reject'&&v.rationale.includes('independently')&&/^[a-f0-9]{64}$/.test(v.eventHash)));
  const third=seen.find(s=>s.action.kind==='project.propose'&&s.action.project===3);
  assert.deepEqual(third.body.researchLoop.priorCycleIndex.map(c=>c.project),[1,2]);
  assert.ok(third.body.researchLoop.priorFeedback.some(c=>c.review?.reflection.governance));
  assert.ok(third.body.researchLoop.priorFeedback.some(c=>c.earlierReviews?.some(r=>r.decision==='reject'&&/^[a-f0-9]{64}$/.test(r.eventHash))));
  const task=seen.find(s=>s.action.kind==='task.create'&&s.action.project===3).body.researchLoop;
  assert.deepEqual(task.priorFeedback.map(c=>c.project),[1]);
  assert.equal(task.currentFeedback.predecessor,1);
  // No current ballot's peer rationale or willingness is included before the
  // actor decides. Own history only contains the requesting actor's past.
  for(const vote of seen.filter(e=>e.action.kind==='vote.cast')){
    assert.ok(!Object.hasOwn(vote.body,'votes'));
    assert.ok(!vote.body.researchLoop.priorFeedback.some(c=>c.project===vote.action.project));
    assert.ok(!Object.hasOwn(vote.body.researchLoop,'currentProcess'));
    assert.ok(vote.body.ownHistory.every(e=>e.project<vote.action.project));
  }
});
test('members choose research vs review independently of fixed personas and contrary votes',async t=>{
  const {dir}=setup(t,{limits:{maxProjects:1}});
  const provider=override((q,r)=>{
    if(q.action.kind==='vote.cast'){
      r.result.individualView.participation=q.action.actor==='argus_critic'?'review':q.action.actor==='argus_steward'?'research':'decline';
      if(q.action.actor==='argus_critic')r.result.choice='reject';
    }
    return r;
  });
  const result=await run(dir,provider,{steps:32}),p=result.state.projects[0];
  assert.equal(result.reason,'quiescent');
  assert.deepEqual(result.state.researchLoop.cycles[0].volunteers,{worker:'argus_steward',reviewer:'argus_critic'});
  assert.equal(p.task.assignee,'argus_steward');
  assert.ok(p.task.reviews.every(r=>r.actor==='argus_critic'));
  assert.equal(p.votes.argus_critic.choice,'reject');
});
test('approved but no independent volunteer pair remains idle without cancellation or forced work',async t=>{
  const {dir}=setup(t);
  const provider=override((q,r)=>{if(q.action.kind==='vote.cast')r.result.individualView.participation='decline';return r;});
  let result=await run(dir,provider,{steps:32});
  assert.equal(result.reason,'awaiting-independent-volunteers');assert.equal(result.state.actions,5);
  assert.equal(result.state.projects[0].status,'approved');assert.equal(result.state.projects[0].task,null);
  const graph=result.state.researchLoop.cycles[0];assert.equal(graph.stage,'awaiting-independent-volunteers');assert.equal(graph.volunteers,null);assert.equal(graph.terminal,null);
  const head=result.checkpointHead;
  result=await run(dir,{label:'must-not-call',generate(){throw Error('unexpected inference');}},{steps:32});
  assert.equal(result.reason,'awaiting-independent-volunteers');assert.equal(result.actionsThisRun,0);assert.equal(result.checkpointHead,head);
});
test('fixed launch limits and explicit STOP remain authoritative in graph mode',async t=>{
  const {dir}=setup(t,{limits:{maxProjects:8,maxActions:6,maxProviderCalls:30}});
  const result=await run(dir,fixture,{steps:32});
  assert.equal(result.reason,'action-limit');assert.equal(result.state.actions,6);
  stop(dir);assert.equal((await run(dir,fixture)).reason,'owner-stopped');
  await resume(dir);assert.equal((await run(dir,fixture)).reason,'action-limit');
  assert.equal(loadState(dir).config.limits.maxActions,6);
});
test('reported token use attributable to each cycle; no fake cash/cost model',async t=>{
  const {dir}=setup(t,{limits:{maxProjects:2}});
  const provider=override((q,r)=>{r.usage={inputTokens:7,outputTokens:11,source:'provider-reported'};return r;});
  const {state}=await run(dir,provider,{steps:32});
  assert.ok(state.researchLoop.cycles.every(c=>c.usage.attempts===9&&c.usage.reported===9&&c.usage.unknown===0&&c.usage.inputTokens===63&&c.usage.outputTokens===99));
  assert.equal(state.usage.inputTokens,126);assert.equal(state.usage.outputTokens,198);
  assert.ok(!Object.hasOwn(state.researchLoop.economy,'revenueUsd'));
  assert.equal(state.researchLoop.economy.realComputeExpenses,'not-measured-or-transacted-by-runtime');
});
test('failed inference is counted and explicit abandonment preserves unknown attempt',async t=>{
  const {dir}=setup(t,{limits:{maxProviderCalls:2}});
  const failed=await run(dir,{label:'fixture-failure',async generate(){throw Error('synthetic failed provider');}});
  assert.equal(failed.reason,'provider-failed');assert.equal(failed.state.researchLoop.cycles[0].usage.attempts,1);
  assert.equal(failed.state.researchLoop.cycles[0].usage.unknown,1);
  const cp=loadState(dir),state=replay(cp),action=nextAction(cp.config,state),req=buildRequest(cp.config,state,action);
  appendEvent(cp,'inference.requested',{requestId:requestIdFor(cp.config,state,action),action,provider:'fixture-interrupted',loopEvidence:req.loopEvidence});
  saveState(dir,cp);assert.equal((await run(dir,fixture)).reason,'uncertain-inference-requires-owner-reconciliation');
  assert.equal(replay(loadState(dir)).researchLoop.cycles[0].usage.attempts,2);
  await discardPending(dir,replay);
  const exhausted=await run(dir,fixture);
  assert.equal(exhausted.reason,'provider-call-limit');assert.equal(exhausted.state.researchLoop.cycles[0].usage.unknown,2);
});
test('rehashed false graph provenance and invalid predecessor are rejected by semantic replay',async t=>{
  const {dir}=setup(t);await run(dir,fixture,{steps:32});
  const cp=loadState(dir),tampered=structuredClone(cp);
  const second=act(tampered,'project.propose',2);second.data.result.feedback.predecessor=2;
  rehash(tampered);assert.throws(()=>replay(tampered),/predecessor/);
  const promptTampered=structuredClone(cp),request=promptTampered.events.find(e=>e.type==='inference.requested'&&e.data.action.project===2);
  request.data.loopEvidence.priorCycles=[];rehash(promptTampered);
  assert.throws(()=>replay(promptTampered),/loop prompt evidence mismatch/);
  const noFeedback=structuredClone(cp);delete act(noFeedback,'project.propose',1).data.result.feedback;
  rehash(noFeedback);assert.throws(()=>replay(noFeedback),/structured feedback/);
});
test('strict result shape: no unauthorized authority, payment, network or new action',async t=>{
  const {dir}=setup(t),cp=loadState(dir),a=nextAction(cp.config,replay(cp)),q=buildRequest(cp.config,replay(cp),a),r=(await fixture.generate(q)).result;
  assert.throws(()=>validateResult(a,{...r,revenueUsd:200},null,true),/fields/);
  assert.throws(()=>validateResult(a,{...r,feedback:{...r.feedback,executeCommand:'curl anything'}},null,true),/fields/);
  assert.throws(()=>validateResult(a,r,null,false),/Graph fields/);
  assert.throws(()=>validateResult(a,{...r,feedback:{...r.feedback,predecessor:1,relation:'continue'}},null,true),/predecessor/);
  const vote={kind:'vote.cast',actor:'argus_critic',project:1,needsInference:true};
  assert.throws(()=>validateResult(vote,{choice:'approve',rationale:'Approve working safely.',individualView:{priority:{focus:'revenue',question:'What is a legitimate market?'},reason:'Review external evidence.',participation:'force-other-agent'}},null,true),/voluntary participation/);
  assert.throws(()=>validateResult({kind:'treasury.transfer'},{},null,true),/Unsupported action/);
});
test('legacy config/checkpoint shape stays unchanged; graph config cannot smuggle extra policy',async t=>{
  const {dir}=setup(t,{researchLoop:undefined});const result=await run(dir,fixture,{steps:32});
  const cp=loadState(dir);
  assert.equal(result.state.actions,22);assert.ok(!Object.hasOwn(cp.config,'researchLoop'));assert.ok(!Object.hasOwn(result.state,'researchLoop'));
  assert.ok(cp.events.filter(e=>e.type==='inference.requested').every(e=>!Object.hasOwn(e.data,'loopEvidence')));
  assert.throws(()=>newConfig({researchLoop:{version:2}}),/Unsupported research loop version/);
  assert.throws(()=>newConfig({researchLoop:{version:1,autoSpend:true}}),/research loop config/);
});
test('eight-cycle bounded graph and corpus prompts remain replayable, independent review links intact',async t=>{
  const researchCorpus=loadResearchCorpus(corpusFile),{dir}=setup(t,{researchCorpus,limits:{maxProjects:8,maxActions:120,maxProviderCalls:110}});
  let maxPrompt=0,calls=0;
  const provider=override((q,r)=>{
    calls++;maxPrompt=Math.max(maxPrompt,q.system.length+q.input.length);
    assert.ok(q.system.length+q.input.length<=14000);
    if(q.action.kind==='project.propose'&&q.action.project>1){
      const cycles=JSON.parse(q.input).researchLoop.priorCycleIndex;
      assert.equal(cycles.length,q.action.project-1);
      r.result.feedback={...r.result.feedback,predecessor:1,relation:'pivot',focus:'other',rationale:'Test a different falsifiable hypothesis traced to the first project.'};
    }
    return r;
  });
  const result=await run(dir,provider,{steps:120});
  assert.equal(result.reason,'quiescent');assert.equal(result.state.actions,88);assert.equal(calls,72);
  assert.equal(result.state.researchLoop.cycles.length,8);assert.ok(maxPrompt>5000);
  const dossier=buildResearchDossier(loadState(dir));
  assert.equal(dossier.manifest.researchLoop.cycles.length,8);assert.equal(dossier.manifest.records.length,72);
  assert.ok(dossier.manifest.records.filter(r=>r.kind==='independent-review').every(r=>r.reviewOf));
});

test('semantic replay rejects provider-reported usage exceeding committed cap in both modes',async t=>{
  for(const loop of [LOOP,undefined]){
    const {dir}=setup(t,{researchLoop:loop,limits:{maxOutputTokens:64}});
    const result=await run(dir,fixture,{steps:1});
    assert.equal(result.state.actions,1);
    const cp=loadState(dir);
    const e=act(cp,'project.propose',1);
    e.data.inference.usage={inputTokens:4,outputTokens:65,source:'provider-reported'};
    rehash(cp);assert.throws(()=>replay(cp),/committed output token ceiling/);
    // The runner also counts a failed custom-provider result, rather than
    // persisting a claimed over-budget action.
    const failure=await run(dir,override((q,r)=>{r.usage={inputTokens:4,outputTokens:65,source:'provider-reported'};return r;}),{steps:1});
    assert.equal(failure.reason,'provider-failed');assert.equal(failure.state.actions,1);
    assert.equal(failure.state.providerCalls,2);
  }
});

test('max-length legal active text compacts deterministically without deadlock or blessing incomplete review',async t=>{
  for(const corpus of [undefined,loadResearchCorpus(corpusFile)]){
    const {dir}=setup(t,{researchCorpus:corpus,limits:{maxProjects:1,maxOutputTokens:1800,maxRevisions:1}});
    const large=(n)=>'Experimental \"evidence\": 🧪 caveat and reproducibility. '.repeat(n).slice(0,n);
    const seen=[];
    const provider=override((q,r)=>{
      const a=q.action,b=JSON.parse(q.input);seen.push({a,b,q});
      assert.ok(q.system.length+q.input.length<=14000);
      if(a.kind==='project.propose'){
        r.result.objective=large(1300);r.result.falsification=large(1000);r.result.feedback.rationale=large(360);
      }else if(a.kind==='task.create'){
        r.result.description=large(1200);r.result.acceptanceCriteria=Array.from({length:5},()=>large(350));
      }else if(a.kind==='task.submit'){
        const revise=b.task.review!==null;
        if(!revise){r.result.artifact=large(3500);r.result.limitations=large(1000);r.result.nextExperiment=large(1000);}
        if(corpus&&q.researchEvidence)r.result.citations=q.researchEvidence.excerptIds.slice(0,4);
      }else if(a.kind==='task.review'&&b.activeEvidenceProjection?.reviewIncomplete){
        // Reject the incomplete projection and ask for a shorter submission.
        r.result.decision='reject';r.result.rationale='The bounded excerpt omitted current evidence; provide a concise complete submission.';
      }
      return r;
    });
    const result=await run(dir,provider,{steps:32});
    assert.equal(result.reason,'quiescent');assert.ok(['complete','blocked'].includes(result.state.projects[0].status));
    const firstReview=seen.find(x=>x.a.kind==='task.review');
    assert.ok(firstReview.b.activeEvidenceProjection,'large active data required an explicit projection');
    const projection=firstReview.b.activeEvidenceProjection;
    const cp=loadState(dir),submitted=act(cp,'task.submit',1),created=act(cp,'task.create',1);
    assert.equal(projection.sourceEvents.submission,submitted.hash);
    assert.equal(projection.sourceEvents.task,created.hash);
    assert.ok(projection.shortened.length>0);
    assert.ok(firstReview.b.task.submission.limitations&&firstReview.b.task.submission.nextExperiment);
    assert.equal(firstReview.b.task.acceptanceCriteria.length,5);
    if(corpus)assert.ok(submitted.data.result.citations.every(id=>firstReview.q.researchEvidence.excerptIds.includes(id)));
    if(projection.reviewIncomplete){
      assert.equal(firstReview.q.loopEvidence.reviewIncomplete,true);
      assert.equal(act(cp,'task.review',1).data.result.decision,'reject');
      const tampered=structuredClone(cp),review=act(tampered,'task.review',1);review.data.result.decision='approve';
      rehash(tampered);assert.throws(()=>replay(tampered),/incomplete active evidence/);
    }
    assert.deepEqual(replay(cp).researchLoop,result.state.researchLoop);
  }
});

test('new launch recipe injects bounded distinct actor experience and released dissent, not peer private ballots',async t=>{
  const {dir,base}=setup(t,{researchLoop:BRAIN_LOOP,researchCorpus:loadResearchCorpus(corpusFile)});
  const seen=[];
  const provider=override((q,r)=>{
    const b=JSON.parse(q.input),a=q.action;
    if(a.kind==='vote.cast'&&a.project===1){
      r.result.rationale='Own individual ballot '+a.actor+' with unique evidence-based reasons.';
    }
    seen.push({a,b,q});return r;
  });
  const first=await run(dir,provider,{steps:11});assert.equal(first.state.brain.sharedRecords,11);
  const checkpoint=loadState(dir),state=replay(checkpoint),next=nextAction(checkpoint.config,state);
  assert.equal(next.kind,'project.propose');assert.equal(next.project,2);
  const req=buildRequest(checkpoint.config,state,next),b=JSON.parse(req.input);
  assert.ok(b.brainRecall&&b.brainRecall.viewer===next.actor);
  assert.ok(b.brainRecall.ownExperience.length>0);
  assert.ok(b.brainRecall.sharedKnowledge.length>0);
  const file=path.join(base,'portable'),restored=path.join(base,'restored');
  await exportState(dir,file);importState(file,restored,replay);
  const copy=loadState(restored),copyState=replay(copy),copyReq=buildRequest(copy.config,copyState,nextAction(copy.config,copyState));
  assert.deepEqual(copyReq,req); // exact prompt recipe and provenance
  const result=await run(restored,provider,{steps:32});
  assert.equal(result.reason,'quiescent');assert.equal(result.state.brain.sharedRecords,22);
  assert.ok(!Object.keys(result.state).includes('brainMemory'));
  for(const x of seen){
    const memory=x.b.brainRecall;
    if(!memory)continue;
    assert.ok(JSON.stringify(memory).length<=1600);assert.ok(x.q.system.length+x.q.input.length<=14000);
    assert.ok(memory.ownExperience.every(r=>r.actor===x.a.actor));
    assert.ok(memory.sharedKnowledge.every(r=>r.actor!==x.a.actor));
    if(x.a.kind==='vote.cast')assert.ok(memory.sharedKnowledge.every(r=>r.kind!=='vote.cast'||r.project!==x.a.project));
  }
  const later=seen.find(x=>x.a.kind==='project.propose'&&x.a.project===2).b.brainRecall;
  assert.ok(later.ownExperience.some(r=>r.project===1));
  assert.ok(later.sharedKnowledge.some(r=>r.project===1));
  assert.equal(result.state.brain.minorityBallots,2);
  assert.equal(result.state.brain.rejectedReviews,2);
  assert.throws(()=>newConfig({researchLoop:{version:1,brainMemoryVersion:999}}),/brain memory prompt version/);
});
