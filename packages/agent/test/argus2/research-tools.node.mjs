import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { runResearchExperiment, formatResearchReport, MAX_INPUT_BYTES, MAX_REPORT_BYTES }
  from '../../scripts/argus2/research-tools.mjs';
import { loadResearchCorpus, researchExcerpts, resolveResearchCitation }
  from '../../scripts/argus2/research-corpus.mjs';

const cli = fileURLToPath(new URL('../../scripts/argus2/research-tools-cli.mjs', import.meta.url));
const example = name => JSON.parse(readFileSync(new URL('../../../../examples/argus2/research-experiments/' + name + '.json', import.meta.url)));
const cost = () => example('inference-cost-synthetic');
const ballots = () => example('ballot-rules-synthetic');
// These calculations are offline. Disable ambient proxy initialization for this
// subprocess only so Node 22's proxy warning cannot masquerade as CLI output.
// Separate transport tests still exercise NODE_USE_ENV_PROXY=1.
const runCli = (input, args = []) => spawnSync(process.execPath, [cli, ...args],
  { input, encoding: 'utf8', timeout: 4000, maxBuffer: 128 * 1024,
    env: { ...process.env, NODE_USE_ENV_PROXY: '0' } });
const reverseObjects = value => Array.isArray(value) ? value.map(reverseObjects) :
  value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([k,v]) => [k,reverseObjects(v)])) : value;

test('synthetic cost scenario: workload totals, exact costs, ceilings and missing context', () => {
  const report = runResearchExperiment(cost());
  assert.equal(report.evidenceClass, 'executed-local-deterministic-calculation');
  assert.equal(report.inputEvidence, 'synthetic-assumption');
  assert.equal(report.result.totalRequests, '1100');
  assert.equal(report.result.totalInputTokens, '1900000');
  assert.equal(report.result.totalOutputTokens, '600000');
  assert.deepEqual(report.result.quotes.map(q => [q.conditionalEstimateMicros, q.estimateWithinSuppliedCeiling, q.suppliedLimits]), [
    ['971000', false, 'within-supplied-limits'],
    ['910000', true, 'within-supplied-limits'],
    ['155000', true, 'exceeds-supplied-limit'],
  ]);
  assert.deepEqual(report.result.quotes[2].infeasibleBatches, ['review']);
});

test('integer micro-units round combined token cost once, never overflow, and do not infer caps', () => {
  const x = cost(); x.ceilingMicros = null;
  x.batches = [{ id:'one', requests:1, inputTokensPerRequest:1, outputTokensPerRequest:1 }];
  x.quotes = [{...x.quotes[0],inputMicrosPerMillionTokens:'1',outputMicrosPerMillionTokens:'1',
    perRequestMicros:'0',fixedWorkloadMicros:'0',maxInputTokensPerRequest:null,maxOutputTokensPerRequest:null}];
  const one = runResearchExperiment(x).result.quotes[0];
  assert.equal(one.tokenCostNumerator,'2'); assert.equal(one.tokenMicrosRoundedUp,'1');
  assert.equal(one.estimateWithinSuppliedCeiling,null); assert.equal(one.suppliedLimits,'limit-information-incomplete');
  x.batches[0] = { id:'large', requests:1_000_000, inputTokensPerRequest:1_000_000, outputTokensPerRequest:1_000_000 };
  x.quotes[0] = {...x.quotes[0],inputMicrosPerMillionTokens:'999999999999999',outputMicrosPerMillionTokens:'999999999999999',
    perRequestMicros:'999999999999999',fixedWorkloadMicros:'1'};
  assert.equal(runResearchExperiment(x).result.quotes[0].conditionalEstimateMicros,'2999999999999997000001');
});

test('independent per-request rational sum agrees for 100 seeded workloads', () => {
  let seed = 123456789;
  const rand = n => { seed = (Math.imul(seed,1664525)+1013904223)>>>0; return seed % n; };
  for(let i=0;i<100;i++){
    const x=cost();x.batches=Array.from({length:3},(_,j)=>({id:'batch-'+j,
      requests:1+rand(10),inputTokensPerRequest:rand(2000),outputTokensPerRequest:rand(1000)}));
    x.quotes=[{...x.quotes[0],inputMicrosPerMillionTokens:String(rand(100000)),
      outputMicrosPerMillionTokens:String(rand(100000)),perRequestMicros:String(rand(100)),fixedWorkloadMicros:String(rand(1000))}];
    const q=x.quotes[0], denominator=1_000_000;
    // Independent small-integer reference: enumerate each request instead of
    // aggregating the token counts. Numerator stays exactly representable here.
    let numerator=0, fees=Number(q.fixedWorkloadMicros);
    for(const b of x.batches)for(let k=0;k<b.requests;k++){
      numerator+=b.inputTokensPerRequest*Number(q.inputMicrosPerMillionTokens);
      numerator+=b.outputTokensPerRequest*Number(q.outputMicrosPerMillionTokens);
      fees+=Number(q.perRequestMicros);
    }
    assert.equal(runResearchExperiment(x).result.quotes[0].conditionalEstimateMicros,String(Math.ceil(numerator/denominator)+fees));
  }
});

test('synthetic ballot scenario compares abstention rules and preserves undefined approval', () => {
  const result=runResearchExperiment(ballots()).result;
  assert.deepEqual(result.ruleSummary.map(r=>[r.approved,r.noQuorum,r.noDefinedApproval,r.thresholdNotMet,r.outcomeDifferencesFromFirstRule]),
    [[2,1,0,3,0],[3,1,1,1,2],[1,2,0,3,2]]);
  const yesAbstain=result.ballots.find(b=>b.id==='yes-abstain').comparisons;
  assert.deepEqual(yesAbstain.map(v=>v.outcome),['threshold-not-met','approved','no-quorum']);
  assert.equal(yesAbstain[1].removalSensitivity.length,2);
});

test('exhaustive independent reference: 64 profiles x 4 equal-member quorum policies, including removal sensitivity', () => {
  const x=ballots();x.rules.push({id:'tight-quorum',quorumBps:6667,approvalBps:5000,
    approvalDenominator:'participating',approvalComparison:'strictly-greater'});
  const options=['approve','reject','abstain',null];
  const reference=(selected,rule)=>{
    const n=x.members.length, observed=selected.filter(Boolean), yes=observed.filter(v=>v==='approve').length;
    if(observed.length/n<rule.quorumBps/10000)return 'no-quorum';
    const denominator=rule.approvalDenominator==='eligible'?n:
      rule.approvalDenominator==='participating'?observed.length:observed.filter(v=>v!=='abstain').length;
    if(!denominator)return 'no-defined-approval';
    const approved=rule.approvalComparison==='at-least'?yes/denominator>=rule.approvalBps/10000:yes/denominator>rule.approvalBps/10000;
    return approved?'approved':'threshold-not-met';
  };
  let checked=0;
  for(const a of options)for(const b of options)for(const c of options){
    const selected=[a,b,c],votes=selected.flatMap((choice,i)=>choice?[{member:x.members[i],choice}]:[]);
    x.ballots=[{id:'counterfactual',votes}];
    const row=runResearchExperiment(x).result.ballots[0];
    for(const [i,rule] of x.rules.entries()){
      const expected=reference(selected,rule), got=row.comparisons[i];assert.equal(got.outcome,expected);
      const removed=selected.flatMap((choice,j)=>{
        if(!choice)return [];
        const without=selected.map((v,k)=>k===j?null:v), outcomeWithoutVote=reference(without,rule);
        return outcomeWithoutVote===expected?[]:[{member:x.members[j],outcomeWithoutVote}];
      });assert.deepEqual(got.removalSensitivity,removed);checked++;
    }
  }
  assert.equal(checked,256);
});

test('strict schema refuses unknown fields, invalid inputs and duplicate member votes', () => {
  const invalidCosts=[
    x=>x.apiKey='synthetic-marker',x=>x.inputEvidence='verified-revenue',
    x=>x.quotes[0].inputMicrosPerMillionTokens='-1',x=>x.quotes[0].fixedWorkloadMicros='1.25',
    x=>x.quotes[0].id='sk-synthetic-secret-like',x=>x.batches[0].requests=0,
    x=>x.batches[0].inputTokensPerRequest=Infinity,x=>x.quotes[0].id=x.quotes[1].id,
    x=>x.quotes[0].maxInputTokensPerRequest=0,x=>x.batches=Array(7).fill(x.batches[0]),
  ];
  for(const mutate of invalidCosts){const x=cost();mutate(x);assert.throws(()=>runResearchExperiment(x));}
  const invalidBallots=[
    x=>x.members.push(x.members[0]),x=>x.ballots[0].votes.push({member:'outsider',choice:'approve'}),
    x=>x.ballots[1].votes[0].member='outsider',x=>x.ballots[1].votes[0].choice='weighted',
    x=>x.ballots[1].votes[0].member=x.ballots[1].votes[1].member,
    x=>x.rules[0].approvalBps=10001,x=>x.rules[0].quorumBps=-1,x=>x.rules[0].approvalDenominator='all-wallets',
    x=>x.rules[0].spend=true,x=>x.ballots[0].votes[0].weight=10,
  ];
  for(const mutate of invalidBallots){const x=ballots();mutate(x);assert.throws(()=>runResearchExperiment(x));}
});

test('same normalized input reproduces exact calculation and SHA-256; order of object keys irrelevant', () => {
  for(const x of [cost(),ballots()]){
    const first=runResearchExperiment(x), second=runResearchExperiment(reverseObjects(x));
    assert.deepEqual(first,second);assert.deepEqual(runResearchExperiment(first.input),first);
    assert.match(first.inputDigest,/^[a-f0-9]{64}$/);assert.match(first.resultDigest,/^[a-f0-9]{64}$/);
    const changed=structuredClone(x);changed.inputEvidence='operator-supplied-unverified';
    const altered=runResearchExperiment(changed);assert.notEqual(first.inputDigest,altered.inputDigest);
    assert.equal(first.resultDigest,altered.resultDigest);
  }
});

test('actual CLI stdin/stdout is deterministic, refuses unknown flags and malformed/oversized bytes without echo', () => {
  for(const x of [cost(),ballots()]){
    const response=runCli(JSON.stringify(x));assert.equal(response.status,0,response.stderr);
    assert.deepEqual(JSON.parse(response.stdout), runResearchExperiment(x));assert.equal(response.stderr,'');
    const md=runCli(JSON.stringify(x),['--markdown']);assert.equal(md.status,0,md.stderr);
    assert.equal(md.stdout,formatResearchReport(runResearchExperiment(x),'markdown'));
    assert.ok(Buffer.byteLength(md.stdout)<=MAX_REPORT_BYTES);
  }
  for(const [input,args] of [['SENSITIVE_SYNTHETIC_SENTINEL',[]],[Buffer.from([0xff,0xfe]),[]],
    ['x'.repeat(MAX_INPUT_BYTES+1),[]],[JSON.stringify(cost()),['--file','x']],
    [JSON.stringify({...cost(),unexpected:'SENSITIVE_SYNTHETIC_SENTINEL'}),[]]]){
    const refusal=runCli(input,args);assert.equal(refusal.status,1,refusal.stderr);
    assert.equal(refusal.stdout,'');assert.doesNotMatch(refusal.stderr,/SENSITIVE_SYNTHETIC_SENTINEL/);
  }
});

test('an explicitly declared synthetic report is accepted as immutable corpus evidence and citations resolve', t => {
  const dir=mkdtempSync(join(tmpdir(),'argus-research-tools-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const report=formatResearchReport(runResearchExperiment(cost()),'markdown');
  const reportPath=join(dir,'cost-report.md');writeFileSync(reportPath,report);
  const sha256=createHash('sha256').update(report).digest('hex');
  const manifestPath=join(dir,'manifest.json');
  writeFileSync(manifestPath,JSON.stringify({version:1,classification:'public-owner-supplied',sources:[
    {id:'synthetic-cost-report',title:'Synthetic executed cost comparison',path:'cost-report.md',sha256}
  ]}));
  const corpus=loadResearchCorpus(manifestPath);
  const evidence=researchExcerpts(corpus,'synthetic conditional cost comparison workload');
  assert.ok(evidence.excerpts.length>0);assert.equal(evidence.corpusHash,corpus.hash);
  assert.ok(evidence.excerpts.some(ex=>ex.text.includes('synthetic-assumption')));
  for(const ex of evidence.excerpts)assert.equal(resolveResearchCitation(corpus,ex.id).sha256,sha256);
  writeFileSync(reportPath,report.replace('971000','971001'));
  assert.throws(()=>loadResearchCorpus(manifestPath),/hash mismatch/);
});
