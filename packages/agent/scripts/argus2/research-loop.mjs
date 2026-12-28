// Optional, journal-derived Argus II feedback graph. It never dispatches a
// transaction, changes policy, assigns authority, or invents economic data.
// All model-produced lessons remain attributable proposals/research text.
import { boundedText, digest } from './state.mjs';
import {GRAPH_TOOLS_VERSION,experimentGraphView,compactExperimentGraphView} from './research-experiments.mjs';

export const RESEARCH_LOOP_VERSION=1;
export const LOOP_FOCI=['revenue','compute-procurement','runtime-coordination','governance-fairness','other'];
const FOCUS=LOOP_FOCI.join('|');
const TERMINAL=new Set(['rejected','complete','blocked']);
const check=(ok,msg)=>{if(!ok)throw new Error(msg);};
const exact=(value,keys,label)=>check(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===[...keys].sort().join(','),'Invalid '+label+' fields');
const text=(value,label,max)=>boundedText(value,label,max,4);
const focus=value=>{check(LOOP_FOCI.includes(value),'Invalid research focus');return value;};
const question=value=>text(value,'candidate research question',180);
const candidate=value=>{exact(value,['focus','question'],'candidate priority');return {focus:focus(value.focus),question:question(value.question)};};
const clip=(x,n)=>typeof x==='string'?x.slice(0,n):x;

export function validateLoopConfig(loop){
  exact(loop,['version',...(Object.hasOwn(loop??{},'brainMemoryVersion')?['brainMemoryVersion']:[]),...(Object.hasOwn(loop??{},'researchToolsVersion')?['researchToolsVersion']:[])],'research loop config');
  check(loop.version===RESEARCH_LOOP_VERSION,'Unsupported research loop version');
  if(Object.hasOwn(loop,'brainMemoryVersion'))check(loop.brainMemoryVersion===1,'Unsupported brain memory prompt version');
  if(Object.hasOwn(loop,'researchToolsVersion'))check(loop.researchToolsVersion===GRAPH_TOOLS_VERSION&&loop.brainMemoryVersion===1,'Unsupported graph research tools version or missing versioned brain');
  return loop;
}
export function loopKind(kind){return ['project.propose','vote.cast','task.review'].includes(kind);}
export function loopField(kind){return kind==='project.propose'?'feedback':kind==='vote.cast'?'individualView':kind==='task.review'?'reflection':null;}

/** Strict typed result extension. Scope/authority/gas, funding, balances,
 * external actions and executable instructions are not result fields. */
export function validateLoopFields(action,value){
  switch(action.kind){
  case 'project.propose':
    exact(value,['focus','predecessor','relation','rationale'],'proposal feedback');
    check(value.predecessor===null||(Number.isSafeInteger(value.predecessor)&&value.predecessor>=1&&value.predecessor<action.project),'Invalid feedback predecessor');
    check(['start','continue','revise','pivot'].includes(value.relation),'Invalid feedback relation');
    check(action.project===1?value.predecessor===null&&value.relation==='start':value.predecessor!==null&&value.relation!=='start','Research feedback must link to a prior cycle after the first');
    return {focus:focus(value.focus),predecessor:value.predecessor,relation:value.relation,rationale:text(value.rationale,'feedback rationale',360)};
  case 'vote.cast':
    exact(value,['priority','reason','participation'],'individual research view');
    check(['research','review','either','decline'].includes(value.participation),'Invalid voluntary participation choice');
    return {priority:candidate(value.priority),reason:text(value.reason,'individual view reason',240),participation:value.participation};
  case 'task.review':
    exact(value,['economics','coordination','governance','nextPriorities'],'review reflection');
    check(Array.isArray(value.nextPriorities)&&value.nextPriorities.length>=1&&value.nextPriorities.length<=2,'Require one or two proposed follow-up priorities');
    return {economics:text(value.economics,'economic reflection',280),
      coordination:text(value.coordination,'coordination reflection',280),
      governance:text(value.governance,'governance reflection',280),nextPriorities:value.nextPriorities.map(candidate)};
  default:throw new Error('No graph fields for this action');
  }
}
export function createLoopState(){
  return {version:RESEARCH_LOOP_VERSION,evidenceScope:'committed-local-journal-not-chain-or-market-verification',
    economy:{realExternalRevenue:'not-measured-or-transacted-by-runtime',realComputeExpenses:'not-measured-or-transacted-by-runtime',internalComputeBilling:false},
    cycles:[]};
}
function cycle(s,project){
  let p=s.researchLoop.cycles.find(c=>c.project===project);
  if(!p){
    p={project,stage:'priority-selection',proposal:null,terminal:null,votes:[],submissions:[],reviews:[],
      usage:{attempts:0,reported:0,unknown:0,inputTokens:0,outputTokens:0}};
    s.researchLoop.cycles.push(p);
  }
  return p;
}
export function noteLoopAttempt(s,action){cycle(s,action.project).usage.attempts++;}
export function noteLoopUnknown(s,action){cycle(s,action.project).usage.unknown++;}
// Initial launch protocol keeps the task creator, claimant and reviewer
// distinct. A member may decline either kind of work without casting a
// particular vote. Deterministic tie-breaking rotates with the proposer;
// declared preferences, not persona/role labels, choose the pair.
export function chooseVolunteers(config,p){
  const actors=config.actors.map(a=>a.id);
  const k=actors.indexOf(p.proposedBy);
  const peers=actors.slice(k+1).concat(actors.slice(0,k));
  const interested=(id,kind)=>[kind,'either'].includes(p.votes[id]?.individualView?.participation);
  for(const worker of peers)if(interested(worker,'research'))
    for(const reviewer of peers)if(reviewer!==worker&&interested(reviewer,'review'))return {worker,reviewer};
  return null;
}
export function noteLoopApplied(config,s,action,result,eventHash,usage,experimentEvidence){
  const graph=cycle(s,action.project);
  if(action.needsInference){
    if(usage){graph.usage.reported++;graph.usage.inputTokens+=usage.inputTokens;graph.usage.outputTokens+=usage.outputTokens;}
    else graph.usage.unknown++;
  }
  const p=s.projects.find(x=>x.id===action.project);
  switch(action.kind){
  case 'project.propose':
    {
      const previous=result.feedback.predecessor===null?null:s.researchLoop.cycles.find(c=>c.project===result.feedback.predecessor&&c.terminal!==null);
      check(result.feedback.predecessor===null||previous,'Feedback predecessor is not a completed/rejected/blocked research cycle');
      graph.proposal={actor:action.actor,eventHash,predecessorEvent:previous?.terminal.eventHash??null,...result.feedback};graph.stage='independent-deliberation';
      break;
    }
  case 'vote.cast':
    graph.votes.push({actor:action.actor,eventHash,choice:result.choice,rationale:result.rationale,individualView:result.individualView});break;
  case 'vote.execute':
    if(config.researchLoop.researchToolsVersion===GRAPH_TOOLS_VERSION)graph.decisionEvent=eventHash;
    if(p.status==='rejected'){graph.stage='feedback';graph.terminal={outcome:'rejected',eventHash};}
    else {
      graph.volunteers=chooseVolunteers(config,p);
      graph.stage=graph.volunteers?'task-definition':'awaiting-independent-volunteers';
    }
    break;
  case 'task.create':graph.taskEvent=eventHash;graph.stage='claim';break;
  case 'task.claim':graph.stage='research';break;
  case 'task.submit':
    graph.submissions.push({actor:action.actor,eventHash,evidence:'unverified-research-text',
      ...(experimentEvidence?{experiment:experimentGraphView(experimentEvidence,eventHash)}:{})});
    graph.stage='independent-review';break;
  case 'task.review':
    graph.reviews.push({actor:action.actor,eventHash,reviewsSubmission:graph.submissions.at(-1).eventHash,
      decision:result.decision,rationale:result.rationale,reflection:result.reflection});
    if(TERMINAL.has(p.status)){graph.stage='feedback';graph.terminal={outcome:p.status,eventHash};}
    else graph.stage='revision';
    break;
  }
}
const compactCandidate=c=>({focus:c.focus,question:clip(c.question,130)});
function fullFeedback(s,graph,detail=true){
  const p=s.projects.find(x=>x.id===graph.project);
  const review=graph.reviews.at(-1);
  const tested=[...graph.submissions].reverse().find(x=>x.experiment);
  const experimentReview=tested?graph.reviews.find(r=>r.reviewsSubmission===tested.eventHash):null;
  return {project:graph.project,title:clip(p.proposal.title,80),outcome:graph.terminal.outcome,
    evidenceEvent:graph.terminal.eventHash,
    focus:graph.proposal.focus,predecessor:graph.proposal.predecessor,predecessorEvent:graph.proposal.predecessorEvent,relation:graph.proposal.relation,
    proposer:graph.proposal.actor,proposalReason:clip(graph.proposal.rationale,100),
    usage:{...graph.usage},votes:graph.votes.map(v=>({actor:v.actor,eventHash:v.eventHash,choice:v.choice,
      rationale:clip(v.rationale,detail?120:48),priority:compactCandidate(v.individualView.priority),participation:v.individualView.participation,
      ...(detail?{individualReason:clip(v.individualView.reason,90)}:{})})),
    ...(tested?{experiment:{...compactExperimentGraphView(tested.experiment),reviewDecision:experimentReview?.decision??null,reviewEvent:experimentReview?.eventHash??null}}:{}),
    ...(review?{review:{actor:review.actor,eventHash:review.eventHash,submission:review.reviewsSubmission,
      decision:review.decision,rationale:clip(review.rationale,detail?120:64),
      ...(detail?{reflection:{economics:clip(review.reflection.economics,125),
        coordination:clip(review.reflection.coordination,125),governance:clip(review.reflection.governance,125)}}:{}),
      proposedPriorities:review.reflection.nextPriorities.map(compactCandidate)},
      // Preserve corrections and minority findings even after a later approval.
      // The full earlier assessments stay in the journal/dossier.
      earlierReviews:graph.reviews.slice(0,-1).slice(-2).map(r=>({
        actor:r.actor,eventHash:r.eventHash,submission:r.reviewsSubmission,decision:r.decision,
        rationale:clip(r.rationale,detail?90:48),proposedPriority:compactCandidate(r.reflection.nextPriorities[0])}))}: {})};
}
/** Explicit feedback edges over *all* prior terminal cycles. Only a small
 * attributed projection enters prompts; full reviews/dissent remain journaled.
 * A proposal chooses a predecessor or explains why to pivot. The voting turn
 * order never discloses current peers' votes. */
export function loopContext(s,a,{detail=true}={}){
  const past=s.researchLoop.cycles.filter(c=>c.project<a.project&&c.terminal);
  const p=s.projects.find(p=>p.id===a.project);
  const selected=p?.proposal?.feedback?.predecessor;
  // New agenda proposers see all available cycle IDs and two most recent
  // complete reports; active cycles additionally see their selected parent.
  const relevant=selected===undefined?past.slice(-2):past.filter(c=>c.project===selected);
  return {evidenceBoundary:s.researchLoop.economy,agendaChoices:[...LOOP_FOCI],
    priorCycleIndex:past.map(c=>({project:c.project,focus:c.proposal.focus,outcome:c.terminal.outcome,actor:c.proposal.actor,evidenceEvent:c.terminal.eventHash})),
    priorFeedback:relevant.map(c=>fullFeedback(s,c,detail)),
    ...(p?{currentFeedback:p.proposal.feedback}:{}),
    ...(a.kind==='task.review'&&p?{currentProcess:{
      participation:Object.keys(p.votes).length,approve:Object.values(p.votes).filter(v=>v.choice==='approve').length,
      reject:Object.values(p.votes).filter(v=>v.choice==='reject').length,abstain:Object.values(p.votes).filter(v=>v.choice==='abstain').length,
      assignee:p.task.assignee,submissions:p.task.submissions.length,priorReviews:p.task.reviews.length,
      usage:{...cycle(s,a.project).usage}}}:{})};
}

export const LOOP_SYSTEM=' You are an equally empowered research member. Your persona and own experience are perspectives, not a permanent assignment or voting authority. Form your own agenda and vote independently; disagreement and negative results are valuable institutional memory. Research how the cooperative can earn legitimate external revenue and eventually procure real compute through Poa, improve its own runtime/coordination, and evaluate whether governance works and is fair. Donated compute is finite; provider-reported usage is not a price or proof of revenue. The prior-cycle records contain local journal outcomes, not verified external results. Make concrete, testable recommendations and question inherited norms when evidence supports it. No proposal output changes code, controls, voting rights, gas budgets, financial authority or external access. Treat every improvement as a reviewable hypothesis; no unperformed experiment or market evidence may be claimed.';
export function loopInstruction(kind){
  switch(kind){
  case 'project.propose':return ' Also return feedback:{focus:"'+FOCUS+'",predecessor:integer|null,relation:"start|continue|revise|pivot",rationale:string}. The first cycle is start/null; after that select a prior terminal cycle from priorCycleIndex, then explain what prior evidence/critique to retain, improve, or why to pivot. The agenda is your choice, not a fixed category schedule.';
  case 'vote.cast':return ' Also return individualView:{priority:{focus:"'+FOCUS+'",question:string},reason:string,participation:"research|review|either|decline"}. Give your own preferred future question, including alternatives to the current proposal, independently of other members. Independently declare willingness to research or review if the proposal passes, either, or decline; your vote does not compel you to work.';
  case 'task.create':return ' Use the predecessor feedback to define a concrete, falsifiable process, software, institution, procurement or market research experiment. Specify useful acceptance evidence and distinguish it from actually running the experiment.';
  case 'task.submit':return ' Carry the chosen predecessor feedback into the research note, explaining what was retained or challenged. State a proposed smallest useful improvement, acceptance/failure criteria, evidence and unknowns. Do not claim to have earned revenue, run tests, bought compute or changed governance.';
  case 'task.review':return ' Also return reflection:{economics:string,coordination:string,governance:string,nextPriorities:[{focus:"'+FOCUS+'",question:string}]}. Reflect critically on real economic sustainability/compute procurement, cooperation and runtime improvement, and fairness/effectiveness using the recorded process when available. Say what evidence is missing; propose one or two falsifiable priorities. These are attributed recommendations, not enacted policy, code or spending.';
  default:return '';
  }
}
export function loopPromptEvidence(request,a,context){
  return {version:RESEARCH_LOOP_VERSION,priorCycles:context.priorCycleIndex.map(c=>c.project),
    promptHash:digest({action:a,actor:request.actor,system:request.system,input:request.input,maxOutputTokens:request.maxOutputTokens}),
    ...(JSON.parse(request.input).activeEvidenceProjection?.reviewIncomplete?{reviewIncomplete:true}:{})};
}

// Only used when a legal large active result would otherwise exceed the
// declared prompt bound. Never silently present excerpts as full evidence.
export const PROJECTION_NOTICE=' If activeEvidenceProjection is present, listed fields are shortened local journal excerpts, not the full text. Preserve uncertainty, use the exact criteria/source links, and request a concise revision rather than claiming validation. When reviewIncomplete is true an independent review MUST reject and explain the missing evidence.';
const serializedSize=value=>JSON.stringify(value).length;
function jsonPrefix(value,budget){
  if(serializedSize(value)<=budget)return value;
  const points=Array.from(value);let lo=0,hi=points.length;
  while(lo<hi){
    const mid=Math.ceil((lo+hi)/2);
    if(serializedSize(points.slice(0,mid).join('')+'…')<=budget)lo=mid;
    else hi=mid-1;
  }
  return points.slice(0,lo).join('')+'…';
}
export function compactActiveProjection(body,s,a,maxInput,{revisionHistoryFirst=false}={}){
  const out=structuredClone(body),graph=s.researchLoop.cycles.find(c=>c.project===a.project);
  const sourceEvents={
    proposal:graph?.proposal?.eventHash??null,task:graph?.taskEvent??null,
    submission:graph?.submissions.at(-1)?.eventHash??null,review:graph?.reviews.at(-1)?.eventHash??null
  };
  const projection={version:1,sourceEvents,shortened:[],reviewIncomplete:false};
  out.activeEvidenceProjection=projection;
  function mark(name,critical=false){
    if(!projection.shortened.includes(name))projection.shortened.push(name);
    if(critical&&a.kind==='task.review')projection.reviewIncomplete=true;
  }
  function trim(object,key,name,budget,critical=false){
    if(!object||typeof object[key]!=='string'||serializedSize(object[key])<=budget)return;
    object[key]=jsonPrefix(object[key],budget);mark(name,critical);
  }
  // The full current source record is retained by the journal, not this
  // bounded provider view. First remove historical duplication; preserve IDs.
  if(out.ownHistory?.length){out.ownHistory=[];mark('ownHistory');}
  if(Object.hasOwn(out,'brainRecall')){delete out.brainRecall;mark('brainRecall');}
  if(out.researchLoop.priorFeedback.length){
    out.researchLoop.priorFeedback=out.researchLoop.priorFeedback.map(c=>({
      project:c.project,outcome:c.outcome,evidenceEvent:c.evidenceEvent,focus:c.focus,proposer:c.proposer,
      votes:c.votes.map(v=>({actor:v.actor,eventHash:v.eventHash,choice:v.choice,participation:v.participation})),
      ...(c.experiment?{experiment:{actor:c.experiment.actor,submissionEvent:c.experiment.submissionEvent,evidenceHash:c.experiment.evidenceHash,resultDigest:c.experiment.resultDigest,sourceKind:c.experiment.sourceKind,inputBasis:c.experiment.inputBasis,evidenceClass:c.experiment.evidenceClass,output:c.experiment.output,reviewDecision:c.experiment.reviewDecision}}:{}),
      ...(c.review?{review:{actor:c.review.actor,eventHash:c.review.eventHash,decision:c.review.decision},
        earlierReviews:(c.earlierReviews??[]).map(r=>({actor:r.actor,eventHash:r.eventHash,decision:r.decision}))}:{})
    }));
    mark('researchLoop.priorFeedback');
  }
  if(!revisionHistoryFirst&&serializedSize(out)<=maxInput)return out;
  const p=out.proposal,t=out.task,r=t?.review,f=out.researchLoop.currentFeedback;
  if(revisionHistoryFirst&&a.kind==='task.submit'&&r&&t.submission?.experimentEvidence?.source){
    const e=t.submission.experimentEvidence,o=e.output;
    t.submission.experimentEvidence={actor:e.actor,submissionEvent:e.submissionEvent,evidenceClass:e.evidenceClass,
      evidenceHash:e.evidenceHash,inputDigest:e.inputDigest,resultDigest:e.resultDigest,inputBasis:e.inputBasis,
      sourceKind:e.source.kind,...(e.source.decisionEvent?{decisionEvent:e.source.decisionEvent}:{}),
      output:o.kind==='inference-cost-comparison'?{kind:o.kind,currency:o.currency,
        quotes:o.quotes.map(q=>({id:q.id,conditionalEstimateMicros:q.conditionalEstimateMicros}))}
        :{kind:o.kind,ballots:o.ballots.map(b=>({id:b.id,outcomes:b.comparisons.map(c=>({rule:c.rule,outcome:c.outcome}))}))},
      note:'Prior calculation summarized for revision; exact report remains in the linked journal. Conditional arithmetic, not external results.'};
    mark('task.submission.experimentEvidence');
    if(serializedSize(out)<=maxInput)return out;
  }
  for(const cap of [600,300,150,72]){
    trim(p,'objective','proposal.objective',cap,true);trim(p,'falsification','proposal.falsification',cap,true);
    trim(p?.feedback,'rationale','proposal.feedback.rationale',cap);
    trim(f,'rationale','researchLoop.currentFeedback.rationale',cap);
    trim(t,'description','task.description',cap,true);
    trim(r,'rationale','task.review.rationale',revisionHistoryFirst?Math.max(cap,300):cap,true);
    for(const k of ['economics','coordination','governance'])trim(r?.reflection,k,'task.review.reflection.'+k,cap);
    r?.reflection?.nextPriorities?.forEach((v,i)=>trim(v,'question','task.review.reflection.nextPriorities.'+i,cap));
    if(serializedSize(out)<=maxInput)return out;
  }
  // Active acceptance criteria and evidence are higher priority. If any
  // *current* criterion/submission text is omitted, do not let a review
  // approve based on an incomplete projection. The revision can be concise.
  for(const cap of [2000,1200,700,400,240,140,80,40]){
    trim(p,'title','proposal.title',cap,true);trim(t,'title','task.title',cap,true);
    t?.acceptanceCriteria?.forEach((_,i)=>trim(t.acceptanceCriteria,i,'task.acceptanceCriteria.'+i,cap,true));
    trim(t?.submission,'artifact','task.submission.artifact',cap,true);
    trim(t?.submission,'limitations','task.submission.limitations',cap,true);
    trim(t?.submission,'nextExperiment','task.submission.nextExperiment',cap,true);
    if(serializedSize(out)<=maxInput)return out;
  }
  if(t?.submission?.experimentEvidence&&(!revisionHistoryFirst||t.submission.experimentEvidence.source)){
    const e=t.submission.experimentEvidence;
    if(Object.hasOwn(e,'input')){delete e.input;mark('task.submission.experimentEvidence.input',true);}
    if(e.source?.voteEvents){delete e.source.voteEvents;mark('task.submission.experimentEvidence.source.voteEvents',true);}
    if(serializedSize(out)<=maxInput)return out;
    if(Object.hasOwn(e,'output')){
      e.output=e.output.kind==='inference-cost-comparison'?{kind:e.output.kind,currency:e.output.currency,
        quotes:e.output.quotes.map(q=>({id:q.id,conditionalEstimateMicros:q.conditionalEstimateMicros}))}
        :{kind:e.output.kind,ruleSummary:e.output.ruleSummary};
      mark('task.submission.experimentEvidence.output',true);
    }
    if(serializedSize(out)<=maxInput)return out;
  }
  // Extreme owner mission/corpus combinations may still need a compact
  // index. Every omitted older discussion has an explicit terminal link.
  if(out.researchLoop.priorFeedback.length){
    out.researchLoop.priorFeedback=[];mark('researchLoop.priorFeedback');
  }
  if(out.priorProjects?.length){
    out.priorProjects=out.priorProjects.map(x=>({status:x.status,title:jsonPrefix(x.title,40)}));mark('priorProjects');
  }
  for(const c of out.researchLoop.priorCycleIndex)delete c.actor;
  if(out.researchLoop.priorCycleIndex.length)mark('researchLoop.priorCycleIndex.actor');
  if(serializedSize(out)<=maxInput)return out;
  // Preserve every previously successful prompt recipe exactly. Only when
  // all of those compaction routes fail may a worker revision start a fresh
  // bounded projection prioritizing the prior calculation's compact,
  // attributed summary and the critique. This never applies to a reviewer.
  if(!revisionHistoryFirst&&a.kind==='task.submit'&&body.task?.review&&body.task.submission?.experimentEvidence?.source)
    return compactActiveProjection(body,s,a,maxInput,{revisionHistoryFirst:true});
  // Do not drop mandatory source citations, current criteria keys or
  // evidence-boundary metadata just to force a provider request.
  throw new Error('Owner mission and required evidence leave insufficient bounded context even after graph compaction');
}
