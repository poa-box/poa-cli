// Optional graph-local execution of two reviewed, pure deterministic
// calculators. A model selects a small scenario, never submits a result,
// price verification, operation, account, shell command or destination.
import {runResearchExperiment,RESEARCH_TOOL_VERSION} from './research-tools.mjs';
import {digest} from './state.mjs';

export const GRAPH_TOOLS_VERSION=1;
export const MAX_GRAPH_EXPERIMENT_INPUT_BYTES=1800;
export const MAX_GRAPH_EXPERIMENT_REPORT_BYTES=8192;
export const MAX_GRAPH_EXPERIMENT_VIEW_BYTES=3600;
const check=(condition,message)=>{if(!condition)throw new Error(message);};
function exact(value,keys,label){
  check(value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value))
    &&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k)),'Invalid '+label+' fields');
}
const bytes=v=>Buffer.byteLength(JSON.stringify(v),'utf8');
function boundReport(report){
  check(bytes(report)<=MAX_GRAPH_EXPERIMENT_REPORT_BYTES,'Graph experiment report exceeds bounded size');
  return report;
}
function assertSmall(input){
  if(input.kind==='inference-cost-comparison')check(input.batches.length<=2&&input.quotes.length<=3,'Graph cost experiment allows at most two batches and three assumed quotes');
  else check(input.members.length<=5&&input.ballots.length<=2&&input.rules.length<=3,'Graph ballot experiment allows at most five members, two ballots and three rules');
}
export function normalizeExperimentRequest(raw){
  // A missing/null request is a deliberate decision to do no calculation.
  if(raw===null||raw===undefined)return null;
  check(bytes(raw)<=MAX_GRAPH_EXPERIMENT_INPUT_BYTES,'Graph experiment request exceeds bounded size');
  if(raw.mode==='synthetic'){
    exact(raw,['mode','input'],'synthetic experiment request');
    check(raw.input?.inputEvidence==='synthetic-assumption','Model-specified prices, votes and workloads must be synthetic assumptions, never operator evidence');
    const report=boundReport(runResearchExperiment(raw.input));
    assertSmall(report.input);
    return {mode:'synthetic',input:report.input};
  }
  if(raw.mode==='current-ballot'){
    exact(raw,['mode','rules'],'current ballot experiment request');
    check(Array.isArray(raw.rules)&&raw.rules.length>=1&&raw.rules.length<=3,'Graph ballot experiment allows one to three counterfactual rules');
    // Validate the caller's rule fields without trusting it with any current
    // voters/choices. The actual input is bound by the host during execution.
    const report=runResearchExperiment({version:RESEARCH_TOOL_VERSION,kind:'ballot-rule-comparison',
      inputEvidence:'synthetic-assumption',members:['example-a','example-b'],ballots:[{id:'example',votes:[]}],rules:raw.rules});
    return {mode:'current-ballot',rules:report.input.rules};
  }
  throw new Error('Unsupported graph experiment mode');
}
export function executeGraphExperiment(raw,config,state,action){
  const request=normalizeExperimentRequest(raw);
  if(!request)return null;
  check(config.researchLoop?.researchToolsVersion===GRAPH_TOOLS_VERSION&&action.kind==='task.submit','Research experiment not authorized for this action/configuration');
  let input,source;
  if(request.mode==='synthetic'){
    input=request.input;
    source={kind:'model-specified-synthetic-scenario',note:'All prices, votes, workloads and rules in this scenario are assumptions, not verified market facts or expenditures.'};
  }else{
    const p=state.projects.find(p=>p.id===action.project),g=state.researchLoop.cycles.find(c=>c.project===action.project);
    const actors=config.actors.map(a=>a.id);
    check(p?.status==='working'&&p.task?.status==='claimed'&&g?.decisionEvent&&g.proposal?.eventHash&&g.votes.length===actors.length,
      'Current-ballot experiment requires the committed finalized project ballot');
    const votes=actors.map(member=>{
      const vote=p.votes[member],record=g.votes.find(v=>v.actor===member);
      check(vote&&record&&vote.choice===record.choice&&typeof record.eventHash==='string','Committed ballot record does not match current project');
      return {member,choice:vote.choice};
    });
    input={version:RESEARCH_TOOL_VERSION,kind:'ballot-rule-comparison',inputEvidence:'synthetic-assumption',members:actors,
      ballots:[{id:'current-project',votes}],rules:request.rules};
    source={kind:'committed-current-ballot-counterfactual',project:action.project,proposalEvent:g.proposal.eventHash,
      decisionEvent:g.decisionEvent,voteEvents:g.votes.map(v=>({actor:v.actor,eventHash:v.eventHash})),
      note:'Recorded choices come from the validated local journal; only comparison rules are hypothetical. This is not an independently verified chain receipt or an enacted governance change.'};
  }
  const report=boundReport(runResearchExperiment(input));
  assertSmall(report.input);
  const inputBasis=request.mode==='current-ballot'?'committed-local-choices-counterfactual-rules':'synthetic-assumptions';
  const record={version:GRAPH_TOOLS_VERSION,actor:action.actor,project:action.project,source,inputBasis,...report};
  const evidence={...record,evidenceHash:digest(record)};
  // Refuse a calculation too large to offer an exact compact review view,
  // rather than accepting an experiment whose key assumptions cannot be read.
  check(bytes(experimentReviewView(evidence,'f'.repeat(64)))<=MAX_GRAPH_EXPERIMENT_VIEW_BYTES,'Graph experiment exceeds bounded review context; use a smaller scenario');
  return evidence;
}
export function experimentSummary(evidence){
  const r=evidence.result;
  if(evidence.input.kind==='inference-cost-comparison')return {kind:evidence.input.kind,currency:r.currency,
    totalRequests:r.totalRequests,totalInputTokens:r.totalInputTokens,totalOutputTokens:r.totalOutputTokens,
    assumedCeilingMicros:r.suppliedCeilingMicros,quotes:r.quotes.map(q=>({id:q.id,conditionalEstimateMicros:q.conditionalEstimateMicros,
      tokenMicrosRoundedUp:q.tokenMicrosRoundedUp,requestMicros:q.requestMicros,fixedMicros:q.fixedMicros,
      suppliedLimits:q.suppliedLimits,infeasibleBatches:q.infeasibleBatches,estimateWithinSuppliedCeiling:q.estimateWithinSuppliedCeiling}))};
  return {kind:evidence.input.kind,eligibleMembers:r.eligibleMembers,ruleSummary:r.ruleSummary,
    ballots:r.ballots.map(b=>({id:b.id,comparisons:b.comparisons.map(c=>({rule:c.rule,approvalFraction:c.approvalFraction,
      outcome:c.outcome,quorumMet:c.quorumMet,removalSensitivity:c.removalSensitivity}))}))};
}
export function experimentMemoryLine(evidence){
  const output=experimentSummary(evidence);
  if(output.kind==='inference-cost-comparison')return 'Synthetic '+output.currency+' micro-unit estimates: '+output.quotes.map(q=>q.id+'='+q.conditionalEstimateMicros).join(', ')+'; not real billing.';
  return (evidence.inputBasis==='committed-local-choices-counterfactual-rules'?'Committed local choices, hypothetical rules: ':'Synthetic ballots and rules: ')+
    output.ballots.map(b=>b.id+' '+b.comparisons.map(c=>c.rule+'='+c.outcome).join(', ')).join('; ')+'; no enacted rule.';
}
const CAVEAT='Executed local arithmetic only; assumptions are not verified prices, income, real compute spend, moral fairness, production governance or proof of external demand.';
export function experimentReviewView(evidence,submissionEvent){
  return {evidenceClass:evidence.evidenceClass,evidenceHash:evidence.evidenceHash,inputDigest:evidence.inputDigest,resultDigest:evidence.resultDigest,
    actor:evidence.actor,submissionEvent,source:evidence.source,inputBasis:evidence.inputBasis,inputEvidence:evidence.inputEvidence,input:evidence.input,
    output:experimentSummary(evidence),caveat:CAVEAT};
}
export function experimentGraphView(evidence,submissionEvent){
  return {actor:evidence.actor,submissionEvent,evidenceClass:evidence.evidenceClass,evidenceHash:evidence.evidenceHash,
    inputDigest:evidence.inputDigest,resultDigest:evidence.resultDigest,sourceKind:evidence.source.kind,inputBasis:evidence.inputBasis,
    output:experimentSummary(evidence),caveat:CAVEAT};
}
export function compactExperimentGraphView(view){
  const out=view.output;
  return {actor:view.actor,submissionEvent:view.submissionEvent,evidenceClass:view.evidenceClass,evidenceHash:view.evidenceHash,
    sourceKind:view.sourceKind,inputBasis:view.inputBasis,resultDigest:view.resultDigest,output:out.kind==='inference-cost-comparison'
      ?{kind:out.kind,currency:out.currency,quotes:out.quotes.map(q=>({id:q.id,conditionalEstimateMicros:q.conditionalEstimateMicros,suppliedLimits:q.suppliedLimits}))}
      :{kind:out.kind,ruleSummary:out.ruleSummary},caveat:view.caveat};
}
// Instructions are compact; exact field names match the reviewed module.
// The current-ballot path never lets the model invent member/choice data.
export const EXPERIMENT_INSTRUCTIONS=` You may optionally run ONE small deterministic arithmetic experiment by adding an experiment field to your task.submit result. Omit it (or null) when not useful. The host, not you, computes the result and records exact inputs and outputs; don't claim a result was obtained until you see it in a subsequent record. Two modes:
{"mode":"current-ballot","rules":[{"id":"name","quorumBps":integer,"approvalBps":integer,"approvalDenominator":"eligible|participating|non-abstaining","approvalComparison":"at-least|strictly-greater"}]} (one to three rules; current choices automatically from finalized local journal).
{"mode":"synthetic","input":{"version":1,"kind":"inference-cost-comparison","inputEvidence":"synthetic-assumption","currency":"USD","batches":[{"id":"work","requests":integer,"inputTokensPerRequest":integer,"outputTokensPerRequest":integer}],"quotes":[{"id":"assumed","inputMicrosPerMillionTokens":"decimal integer","outputMicrosPerMillionTokens":"decimal integer","perRequestMicros":"decimal integer","fixedWorkloadMicros":"decimal integer","maxInputTokensPerRequest":integer|null,"maxOutputTokensPerRequest":integer|null}],"ceilingMicros":"decimal integer"|null}} (at most two batches, three assumed quotes). All monetary numbers are micro-units, never actual price quotes, revenue or spending authority. You can also supply a synthetic ballot-rule-comparison input with version:1,inputEvidence:"synthetic-assumption",members:[IDs],ballots:[{id,votes:[{member,choice:"approve|reject|abstain"}]}],rules:[same rule fields]. Max five members, two ballots, three rules. No real transaction, code execution, tool path, network or external claim. Explain assumptions, limitations and a meaningful falsification test; only the host can attest to the executed arithmetic.`;
export const EXPERIMENT_CONTEXT_NOTICE=' Deterministic experimentEvidence is host-computed local arithmetic bound to the attributed submission. Its exact normalized input and conditional comparative output are offered for independent critique; distinguish current journal facts from hypothetical rules, and hypothetical prices/workloads from actual markets. Never call a conditional estimate revenue, actual cost, external demand, verified inference, fair governance or an enacted decision. If required assumptions/outputs are shortened for context, reject the incomplete review and request a smaller experiment.';
