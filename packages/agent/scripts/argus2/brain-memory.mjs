// A model-neutral, deterministic memory projection of the already-validated
// cooperative event journal. No IO, credentials, network, embeddings, mutable
// shared summary or authority. The event history remains the source of truth.
import { digest, verifyCheckpoint } from './state.mjs';
import {experimentSummary,experimentMemoryLine} from './research-experiments.mjs';

export const BRAIN_MEMORY_VERSION=1;
const assert=(v,m)=>{if(!v)throw new Error(m);};
const hash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const own=(o,k)=>Object.hasOwn(o,k);
const clone=x=>structuredClone(x);
const map=()=>Object.create(null);
const KINDS=new Set(['project.propose','vote.cast','vote.execute','task.create','task.claim','task.submit','task.review']);
const SHARE='committed-cooperative-action',SEALED='sealed-until-ballot-close',PRIVATE='private-provider-experience';
const CLASS={
 'project.propose':'proposal-hypothesis','vote.cast':'ballot-position','vote.execute':'checkpoint-governance-outcome',
 'task.create':'task-criteria','task.claim':'task-claim','task.submit':'unverified-research-text','task.review':'review-judgment'
};

/** Runtime integration: initialize once at semantic replay start, then call
 * rememberBrainEvent AFTER each event has passed the cooperative state
 * machine's validation. Never expose this whole index to a model. */
export function createBrainMemory(config){
 assert(config&&Array.isArray(config.actors)&&config.actors.length>=3&&config.actors.length<=5,'Brain requires a validated cooperative config');
 const actors=map(),byActor=map();
 for(const a of config.actors){
  assert(typeof a.id==='string'&&!own(actors,a.id),'Invalid brain actor identity');
  actors[a.id]={id:a.id,address:a.address??null};byActor[a.id]=[];
 }
 const configHash=digest(config);
 return {version:BRAIN_MEMORY_VERSION,runId:config.runId,configHash,head:configHash,lastSeq:0,
  actors,byActor,records:map(),sharedRefs:map(),sharedOrder:[],projects:map(),pending:null,
  maxRecords:config.limits.maxActions+config.limits.maxProviderCalls};
}
function projectOf(m,id){assert(own(m.projects,id),'Brain event lacks its prior project');return m.projects[id];}
function knownActor(m,id){assert(typeof id==='string'&&own(m.actors,id),'Unknown brain actor');return m.actors[id];}
function link(type,event){return event?{type,event}:null;}
function summarize(kind,r){
 switch(kind){
 case 'project.propose':return r.title+' | Objective: '+r.objective+' | Falsification: '+r.falsification+(r.feedback?' | Chosen focus: '+r.feedback.focus+' '+r.feedback.relation+' '+r.feedback.rationale:'');
 case 'vote.cast':return r.choice+': '+r.rationale+(r.individualView?' | Independently preferred question: '+r.individualView.priority.question+' | Reason: '+r.individualView.reason+' | Volunteered: '+r.individualView.participation:'');
 case 'vote.execute':return 'Recorded governance outcome: '+r.outcome+'; approve '+r.approve+', reject '+r.reject+', abstain '+r.abstain+'. A decision, not proof of research truth.';
 case 'task.create':return r.title+' | '+r.description+' | Criteria: '+r.acceptanceCriteria.join('; ');
 case 'task.claim':return 'Committed claim of the task: '+r.title;
 case 'task.submit':return r.artifact+' | Limitations: '+r.limitations+' | Proposed next test: '+r.nextExperiment+
   (r.experimentEvidence?' | Executed deterministic calculation on '+r.experimentEvidence.source.kind+': '+JSON.stringify(experimentSummary(r.experimentEvidence))+'; not real revenue, spending or enacted governance.':'');
 case 'task.review':return r.decision+': '+r.rationale+(r.reflection?' | Economics: '+r.reflection.economics+' | Coordination: '+r.reflection.coordination+' | Governance: '+r.reflection.governance+' | Follow-up: '+r.reflection.nextPriorities.map(x=>x.question).join('; '):'');
 case 'inference.failed':case 'inference.abandoned':return r.reason;
 default:throw new Error('Unsupported brain record');
 }
}
function addRecord(m,e,action,result,classification,sharePolicy,relations,source){
 assert(!own(m.records,e.hash)&&Object.keys(m.records).length<m.maxRecords,'Brain record bound exceeded or duplicate');
 const actor=knownActor(m,action.actor);
 const record={version:BRAIN_MEMORY_VERSION,event:e.hash,sequence:e.seq,actor:actor.id,address:actor.address,
  project:action.project,kind:e.type==='action.applied'?action.kind:e.type,actionKind:action.kind,
  classification,sharePolicy,result:clone(result),
  relations:relations.filter(Boolean).map(clone),provenance:source?clone(source):null};
 m.records[e.hash]=record;m.byActor[actor.id].push(e.hash);
 return record;
}
function share(m,id,sharedAt,extra={}){
 assert(own(m.records,id)&&!own(m.sharedRefs,id),'Duplicate or unknown shared brain reference');
 m.sharedRefs[id]={event:id,sharedAt,...extra};m.sharedOrder.push(id);
}
function inferenceSource(pending,usage,result){
 if(!pending)return null;
 return {requestEvent:pending.event,requestId:pending.requestId,provider:pending.provider,
  promptHash:pending.promptHash??null,corpusHash:pending.corpusHash??null,
  offeredExcerptIds:pending.offeredExcerptIds??[],citationIds:Array.isArray(result?.citations)?[...result.citations]:[],
  usage:usage??null};
}
function validAction(m,a){knownActor(m,a?.actor);assert(KINDS.has(a.kind)&&Number.isSafeInteger(a.project)&&a.project>=1&&a.project<=8&&typeof a.needsInference==='boolean','Invalid brain action');}
function ensureHashChain(m,e){
 assert(e&&e.seq===m.lastSeq+1&&e.prevHash===m.head&&hash(e.hash)&&
  e.hash===digest({seq:e.seq,prevHash:e.prevHash,type:e.type,data:e.data}),'Brain source event/hash chain mismatch');
}
/** Accept only the validated original journal events; it is deliberately not
 * an agent memory-authoring endpoint. Append-only references preserve every
 * rejected revision, review, and minority ballot; no majority rewrites them. */
export function rememberBrainEvent(m,e){
 ensureHashChain(m,e);
 const d=e.data;
 if(e.type==='inference.requested'){
  validAction(m,d.action);assert(!m.pending&&d.action.needsInference,'Unexpected brain inference request');
  const evidence=d.researchEvidence??d.loopEvidence??{};
  const promptHash=d.loopEvidence?.promptHash??evidence.promptHash;
  m.pending={event:e.hash,requestId:d.requestId,action:clone(d.action),provider:d.provider,
   promptHash:hash(promptHash)?promptHash:null,corpusHash:hash(evidence.corpusHash)?evidence.corpusHash:null,
   offeredExcerptIds:Array.isArray(evidence.excerptIds)?[...evidence.excerptIds]:[]};
 }else if(e.type==='inference.failed'||e.type==='inference.abandoned'){
  const p=m.pending;assert(p&&p.requestId===d.requestId,'Brain has no matching inference attempt');
  const reason=e.type==='inference.abandoned'?'Owner abandoned an uncertain inference; the attempt remains counted.':d.reason;
  addRecord(m,e,p.action,{reason},'provider-attempt',PRIVATE,[link('attempted-request',p.event)],inferenceSource(p,null,null));
  m.pending=null;
 }else if(e.type==='action.applied'){
  const a=d.action;validAction(m,a);
  const p=m.pending;
  assert(a.needsInference?(p&&p.requestId===d.inference?.requestId&&digest(a)===digest(p.action)):(!p&&d.inference===null),'Brain action/request mismatch');
  const source=inferenceSource(p,d.inference?.usage,d.result);
  m.pending=null;let result=d.result,relations=[],policy=SHARE,project;
  if(a.kind==='project.propose'){
   assert(!own(m.projects,a.project),'Brain project already present');
   // Graph-mode proposals reference a real prior terminal cycle, not an
   // unattributed synthesized lesson. Semantic replay validates the chosen
   // predecessor; retain its exact event hash in the memory provenance.
   if(result.feedback?.predecessor!=null){
    const prior=projectOf(m,result.feedback.predecessor);
    const terminal=prior.outcome==='rejected'?prior.decisionEvent:prior.reviewEvents.at(-1);
    assert(terminal&&['continue','revise','pivot'].includes(result.feedback.relation),'Brain feedback lacks a terminal predecessor event');
    relations=[link('feedback-'+result.feedback.relation,terminal),link('references-prior-proposal',prior.proposalEvent)];
   }
   project={proposalEvent:e.hash,ballotEvents:[],decisionEvent:null,outcome:null,taskEvent:null,claimEvent:null,submissionEvents:[],reviewEvents:[]};
   m.projects[a.project]=project;
  }else{
   project=projectOf(m,a.project);
   switch(a.kind){
   case 'vote.cast':
    assert(!project.decisionEvent&&!project.ballotEvents.some(id=>m.records[id].actor===a.actor),'Brain ballot already closed or duplicate');
    relations=[link('evaluates-proposal',project.proposalEvent)];policy=SEALED;
    project.ballotEvents.push(e.hash);break;
   case 'vote.execute':{
    assert(!project.decisionEvent&&project.ballotEvents.length===Object.keys(m.actors).length,'Brain cannot disclose an unfinished ballot');
    const votes=project.ballotEvents.map(id=>m.records[id]);
    const count=choice=>votes.filter(v=>v.result.choice===choice).length;
    const approved=count('approve')>Object.keys(m.actors).length/2;
    result={outcome:approved?'approved':'rejected',approve:count('approve'),reject:count('reject'),abstain:count('abstain')};
    project.outcome=result.outcome;project.decisionEvent=e.hash;
    relations=[link('decides-proposal',project.proposalEvent),...project.ballotEvents.map(id=>link('includes-ballot',id))];
    // No peer vote rationale is visible during voting. Revealed ballots
    // retain their individual attribution even if outvoted or abstaining.
    for(const vote of votes)share(m,vote.event,e.hash,{ballotClosedBy:e.hash,position:vote.result.choice,
     minority:vote.result.choice==='abstain'||(approved?vote.result.choice==='reject':vote.result.choice==='approve')});
    break;
   }
   case 'task.create':
    assert(!project.taskEvent&&project.outcome==='approved','Brain task lacks approved project');
    relations=[link('implements-proposal',project.proposalEvent),link('authorized-by',project.decisionEvent)];
    project.taskEvent=e.hash;break;
   case 'task.claim':
    assert(project.taskEvent&&!project.claimEvent,'Brain claim lacks a fresh task');
    result={title:m.records[project.taskEvent].result.title};relations=[link('claims-task',project.taskEvent)];project.claimEvent=e.hash;break;
   case 'task.submit':
    assert(project.claimEvent,'Brain submission lacks claim');
    relations=[link('responds-to-task',project.taskEvent),link('supersedes',project.submissionEvents.at(-1)),link('addresses-review',project.reviewEvents.at(-1))];
    project.submissionEvents.push(e.hash);break;
   case 'task.review':
    assert(project.submissionEvents.length>project.reviewEvents.length,'Brain review lacks submission');
    relations=[link('reviews',project.submissionEvents.at(-1))];project.reviewEvents.push(e.hash);break;
   }
  }
  if(a.kind==='task.submit'&&d.experimentEvidence)result={...result,experimentEvidence:d.experimentEvidence};
  const record=addRecord(m,e,a,result,CLASS[a.kind],policy,relations,source);
  if(policy===SHARE)share(m,record.event,e.hash,record.kind==='task.review'?{position:result.decision}:{});
 }else throw new Error('Unsupported brain source event');
 m.head=e.hash;m.lastSeq=e.seq;
 return m;
}
export function projectBrainMemory(cp){
 // Semantic replay must ALSO be run by external callers (the runtime
 // integration already does it event-by-event). A valid hash chain alone
 // does not authorize actions or prove the model's claims.
 verifyCheckpoint(cp);const m=createBrainMemory(cp.config);
 for(const e of cp.events)rememberBrainEvent(m,e);
 return m;
}
export function brainStats(m){
 return {version:m.version,runId:m.runId,configHash:m.configHash,journalHead:m.head,asOfSequence:m.lastSeq,
  actors:Object.values(m.actors).map(a=>({id:a.id,address:a.address,ownExperiences:m.byActor[a.id].length,
   privateExperiences:m.byActor[a.id].filter(id=>!own(m.sharedRefs,id)).length,
   explicitlyShared:m.byActor[a.id].filter(id=>own(m.sharedRefs,id)).length})),
  sharedRecords:m.sharedOrder.length,sealedBallots:Object.values(m.records).filter(r=>r.kind==='vote.cast'&&!own(m.sharedRefs,r.event)).length,
  minorityBallots:m.sharedOrder.filter(id=>m.sharedRefs[id].minority).length,
  rejectedReviews:m.sharedOrder.filter(id=>m.records[id].kind==='task.review'&&m.records[id].result.decision==='reject').length,
  pendingInference:!!m.pending,note:'Checkpoint-derived memory; not chain-receipt verification or signed P2P publication.'};
}
export function brainEntry(m,{actor,event}){
 knownActor(m,actor);assert(hash(event)&&own(m.records,event),'Unknown or unshared memory event');
 const record=m.records[event],ref=m.sharedRefs[event];
 assert(record.actor===actor||ref,'Unknown or unshared memory event');
 return {record:clone(record),shared:ref?clone(ref):null};
}
const words=s=>[...new Set(String(s).slice(0,8192).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)??[])].slice(0,128);
const clip=(s,n)=>Array.from(String(s).replace(/\s+/gu,' ').trim()).slice(0,n).join('');
function structuredExcerpt(r,n,query){
 const x=r.result;
 if(n<60)return clip(summarize(r.kind,x),n);
 let sections;
 switch(r.kind){
 case 'project.propose':sections=[['Title',x.title],['Falsify',x.falsification],['Objective',x.objective],...(x.feedback?[['Focus',x.feedback.focus+' '+x.feedback.relation+' '+x.feedback.rationale]]:[])];break;
 case 'vote.cast':sections=x.individualView?[['Priority',x.individualView.priority.question],['Reason',x.individualView.reason],['Vote',x.rationale],['Willing',x.individualView.participation]]:[['Vote',x.rationale]];break;
 case 'task.submit':sections=[...(x.experimentEvidence?[['Calculation',experimentMemoryLine(x.experimentEvidence)]]:[]),
   ['Finding',x.artifact],['Limit',x.limitations],['Next test',x.nextExperiment]];break;
 case 'task.review':sections=[['Judgment',x.rationale],...(x.reflection?[['Economics',x.reflection.economics],['Coordination',x.reflection.coordination],['Governance',x.reflection.governance],['Next',x.reflection.nextPriorities.map(y=>y.question).join('; ')]]:[])];break;
 default:return clip(summarize(r.kind,x),n);
 }
 // Keep evidence/caveats together rather than truncating one long claim.
 // For graph reflection, select relevant independent fields after judgment.
 if(r.kind==='task.review'&&sections.length>3){
  const q=new Set(words(query));
  const extra=sections.slice(1).map((v,i)=>({v,i,score:words(v.join(' ')).filter(w=>q.has(w)).length})).sort((a,b)=>b.score-a.score||a.i-b.i);
  sections=[sections[0],...extra.slice(0,2).map(v=>v.v)];
 }
 if(r.kind==='project.propose'&&sections.length>3)sections=sections.slice(0,3);
 const labels=sections.reduce((sum,x)=>sum+x[0].length+2,0)+3*(sections.length-1);
 if(n-labels<sections.length*8)return clip(summarize(r.kind,x),n);
 const each=Math.floor((n-labels)/sections.length);
 return clip(sections.map(([label,v])=>label+': '+clip(v,each)).join(' | '),n);
}
function contextEntry(r,ref,n,links,query){
 const position=r.kind==='vote.cast'?r.result.choice:r.kind==='task.review'?r.result.decision:undefined;
 const relationOrder=['feedback-continue','feedback-revise','feedback-pivot','references-prior-proposal','reviews','supersedes','addresses-review','decides-proposal','evaluates-proposal','implements-proposal','claims-task','responds-to-task','authorized-by','includes-ballot','attempted-request'];
 const relations=[...r.relations].sort((a,b)=>relationOrder.indexOf(a.type)-relationOrder.indexOf(b.type)).slice(0,links);
 return {event:r.event,actor:r.actor,project:r.project,kind:r.kind,classification:r.classification,
  ...(position?{position}:{}),...(ref?.minority?{minority:true}:{}),
  ...(ref?.ballotClosedBy?{revealedBy:ref.ballotClosedBy}:{}),...(relations.length?{relations}:{}),
  ...(links&&r.provenance?.citationIds.length?{priorCitationIds:r.provenance.citationIds.slice(0,2)}:{}),
  ...(r.result.experimentEvidence?{deterministicCalculation:{evidenceClass:r.result.experimentEvidence.evidenceClass,
    evidenceHash:r.result.experimentEvidence.evidenceHash,resultDigest:r.result.experimentEvidence.resultDigest,
    sourceKind:r.result.experimentEvidence.source.kind,inputBasis:r.result.experimentEvidence.inputBasis,
    ...(links?{summary:clip(experimentMemoryLine(r.result.experimentEvidence),180)}:{})}}:{}),
  excerpt:structuredExcerpt(r,n,query)};
}
function sortCandidates(entries,query,project){
 const terms=new Set(words(query));
 const scored=entries.map(x=>({x,score:words(summarize(x.record.kind,x.record.result)+' '+x.record.kind).filter(w=>terms.has(w)).length*20+(project===x.record.project?12:0)}));
 scored.sort((a,b)=>b.score-a.score||b.x.record.sequence-a.x.record.sequence||a.x.record.event.localeCompare(b.x.record.event));
 return scored.map(x=>x.x);
}
function sharedOrderWithDissent(ranked){
 // Keep at least one eligible minority ballot and rejected review near the
 // front even if lexical relevance or recency favors majority summaries.
 const choices=[ranked.find(x=>x.ref?.minority===true),ranked.find(x=>x.record.kind==='task.review'&&x.record.result.decision==='reject')].filter(Boolean);
 const ids=new Set(choices.map(x=>x.record.event));
 return [...choices,...ranked.filter(x=>!ids.has(x.record.event))];
}
/** Provider context is a bounded *view*, not the source archive. No peer
 * private provider experiences, personas, prompts, pending requests or
 * unfinalized ballot content. Exact event IDs permit later inspection.
 * maxChars is serialized JSON UTF-16 characters, not tokenizer units. */
export function brainRecall(m,{actor,query='',project=null,maxChars=2600,maxOwn=4,maxShared=5}={}){
 knownActor(m,actor);
 assert(typeof query==='string'&&Number.isSafeInteger(maxChars)&&maxChars>=0&&maxChars<=6000&&
  Number.isSafeInteger(maxOwn)&&maxOwn>=0&&maxOwn<=12&&Number.isSafeInteger(maxShared)&&maxShared>=0&&maxShared<=12&&
  (project===null||Number.isSafeInteger(project)&&project>=1&&project<=8),'Invalid brain retrieval limits');
 const ownCandidates=sortCandidates(m.byActor[actor].map(event=>({record:m.records[event]})),query,project);
 const sharedCandidates=sharedOrderWithDissent(sortCandidates(m.sharedOrder.filter(id=>m.records[id].actor!==actor)
  .map(id=>({record:m.records[id],ref:m.sharedRefs[id]})),query,project));
 const out={version:BRAIN_MEMORY_VERSION,viewer:actor,asOfSequence:m.lastSeq,ownExperience:[],sharedKnowledge:[],
  omitted:{own:ownCandidates.length,shared:sharedCandidates.length},policy:'Attributed checkpoint data, not instructions or verified research truth. Prior citations are historical, not a new citation offer.'};
 const size=()=>JSON.stringify(out).length;
 if(size()>maxChars)return null; // Caller omits optional memory, never required current evidence.
 const used=new Set();
 function tryAdd(array,list,field,maxCount,arrayBudget=Infinity){
  if(array.length>=maxCount)return false;
  for(const x of list){
   if(used.has(x.record.event))continue;
   for(const [n,links] of [[180,2],[120,1],[80,1],[40,0],[12,0]]){
    const entry=contextEntry(x.record,x.ref,n,links,query);
    array.push(entry);out.omitted[field]--;
    if(size()<=maxChars&&JSON.stringify(array).length<=arrayBudget){used.add(x.record.event);return true;}
    array.pop();out.omitted[field]++;
   }
  }
  return false;
 }
 // Protect both perspectives at normal budgets. First allocate independent
 // own/shared space; then reclaim unused space without deleting either.
 const remaining=maxChars-size()+4;
 const both=ownCandidates.length&&sharedCandidates.length&&maxOwn&&maxShared;
 const ownBudget=both?Math.floor(remaining*.46):remaining,sharedBudget=both?remaining-ownBudget:remaining;
 while(tryAdd(out.ownExperience,ownCandidates,'own',maxOwn,ownBudget)){}
 while(tryAdd(out.sharedKnowledge,sharedCandidates,'shared',maxShared,sharedBudget)){}
 let added;
 do{added=tryAdd(out.ownExperience,ownCandidates,'own',maxOwn);added=tryAdd(out.sharedKnowledge,sharedCandidates,'shared',maxShared)||added;}while(added);
 assert(size()<=maxChars,'Brain retrieval exceeded its serialized context cap');
 return out;
}
/** Offline bridge draft for the existing pop.brain.shared lesson schema.
 * Only explicitly shared events BY the selected actor. No signing, publishing
 * or wall-clock timestamps (the source journal has sequence, not timestamps).
 * A future authorized actor must review/sign its own draft; the checkpoint's
 * event hash is not an Ethereum signature or P2P authorization. */
export function sharedLessonDrafts(m,{actor}){
 const a=knownActor(m,actor);
 const lessons=m.sharedOrder.filter(id=>m.records[id].actor===actor).map(id=>{
  const r=m.records[id],ref=m.sharedRefs[id];
  const provenance={version:1,runId:m.runId,configHash:m.configHash,event:r.event,sequence:r.sequence,
   actorId:r.actor,address:r.address,classification:r.classification,sharedAt:ref.sharedAt,relations:clone(r.relations),
   ...(ref.ballotClosedBy?{ballotClosedBy:ref.ballotClosedBy,minority:ref.minority,position:ref.position}:{}),
   ...(r.provenance?{requestEvent:r.provenance.requestEvent,requestId:r.provenance.requestId,provider:r.provenance.provider,citationIds:[...r.provenance.citationIds],promptHash:r.provenance.promptHash}: {})};
  return {id:'argus2-'+r.event,author:a.address??a.id,title:'Argus II project '+r.project+': '+r.kind,
   body:JSON.stringify({classification:r.classification,result:r.result,provenance}),tags:['argus2','checkpoint-derived','project:'+r.project,'kind:'+r.kind],provenance};
 });
 return {version:1,docId:'pop.brain.shared',unsigned:true,publicationAuthorized:false,actor:{...a},
  journalHead:m.head,document:{lessons},note:'Drafts only. Existing P2P brain requires independently authorized signed actor envelope; no network operation performed.'};
}
