// Private local owner-review evidence, derived only from committed journal
// decisions. This does not certify scientific claims, run scripts, or publish.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { canonical, isStopped, loadState, withLock } from './state.mjs';
import { replay } from './cooperative.mjs';
import { resolveResearchCitation, researchCorpusSummary, sha256 } from './research-corpus.mjs';

const DOSSIER_VERSION=1;
const MAX_DOSSIER_BYTES=8*1024*1024;
const ARTIFACT_KINDS={
  'project.propose':'research-proposal',
  'vote.cast':'research-deliberation',
  'task.create':'research-protocol',
  'task.submit':'research-note',
  'task.review':'independent-review',
};
function check(value,message){if(!value)throw new Error(message);}
function bytes(value){return Buffer.from(JSON.stringify(JSON.parse(canonical(value)),null,2)+'\n','utf8');}
function writeExclusive(file,body){
  const fd=fs.openSync(file,'wx',0o600);
  try{fs.writeFileSync(fd,body);fs.fsyncSync(fd);}
  finally{fs.closeSync(fd);}
}
function syncDirectory(dir){const fd=fs.openSync(dir,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}

/** Derive the files without writing anything; semantic replay must pass first. */
export function buildResearchDossier(cp,{stopped=false}={}) {
  const state=replay(cp),requests=new Map(),projects=new Map(),records=[];
  const artifacts=new Map();
  let total=0;
  const corpus=cp.config.researchCorpus;
  for(const event of cp.events){
    if(event.type==='inference.requested'){requests.set(event.data.requestId,event.data);continue;}
    if(event.type!=='action.applied'||!event.data.action.needsInference)continue;
    const {action,result,inference}=event.data;
    const request=requests.get(inference.requestId),kind=ARTIFACT_KINDS[action.kind];
    check(request&&kind,'Incomplete research provenance in journal');
    const project=projects.get(action.project)??{};
    const latestSubmission=project.submission??null;
    const latestReview=project.review??null;
    if(kind==='independent-review')check(latestSubmission&&latestSubmission.actor!==action.actor,'Independent review must refer to a different actor’s committed submission');
    const links={
      proposal:project.proposal?.sha256??null,
      task:project.task?.sha256??null,
      reviewsSubmission:kind==='independent-review'?latestSubmission.sha256:null,
      reviewsSubmissionEvent:kind==='independent-review'?latestSubmission.eventHash:null,
      revisesSubmission:kind==='research-note'?latestSubmission?.sha256??null:null,
      respondsToReview:kind==='research-note'?latestReview?.sha256??null:null,
    };
    const cited=(result.citations??[]).map(id=>{
      check(corpus&&request.researchEvidence?.excerptIds.includes(id),'Artifact citation lacks offered prompt provenance');
      return resolveResearchCitation(corpus,id);
    });
    const artifact={
      version:DOSSIER_VERSION,kind,
      evidenceClass:request.provider==='fixture-not-a-model'?'scripted-fixture-not-research':'provider-generated-unverified',
      runId:cp.config.runId,configHash:cp.configHash,corpusHash:corpus?.hash??null,
      project:action.project,actor:action.actor,eventHash:event.hash,eventSequence:event.seq,
      provider:request.provider,requestId:inference.requestId,
      promptHash:request.researchEvidence?.promptHash??request.loopEvidence?.promptHash??null,
      ...(request.loopEvidence?{researchLoop:request.loopEvidence}:{}),
      offeredCitationIds:request.researchEvidence?.excerptIds??[],
      usage:inference.usage??null,
      links,citedExcerpts:cited,result,
      ...(event.data.experimentEvidence?{experimentEvidence:event.data.experimentEvidence}:{}),
    };
    const body=bytes(artifact),hash=sha256(body);
    total+=body.length;check(total<=MAX_DOSSIER_BYTES,'Research dossier exceeds byte limit');
    check(!artifacts.has(hash),'Duplicate research artifact');
    artifacts.set(hash,body);
    const record={sha256:hash,file:'artifacts/'+hash+'.json',kind,project:action.project,actor:action.actor,
      eventHash:event.hash,reviewOf:links.reviewsSubmission,citationIds:result.citations??[],
      evidenceClass:artifact.evidenceClass,...(event.data.experimentEvidence?{experiment:{evidenceClass:event.data.experimentEvidence.evidenceClass,evidenceHash:event.data.experimentEvidence.evidenceHash,inputDigest:event.data.experimentEvidence.inputDigest,resultDigest:event.data.experimentEvidence.resultDigest}}:{})};
    records.push(record);
    switch(kind){
    case 'research-proposal':project.proposal=record;break;
    case 'research-protocol':project.task=record;break;
    case 'research-note':project.submission=record;break;
    case 'independent-review':project.review=record;break;
    }
    projects.set(action.project,project);
  }
  const manifest={
    version:DOSSIER_VERSION,runId:cp.config.runId,organization:cp.config.org,configHash:cp.configHash,
    checkpointHead:cp.events.at(-1)?.hash??cp.configHash,ownerStopped:stopped,
    evidenceScope:'committed-local-journal-only',
    note:'This is a portable research record, not verified scientific measurements, patentability, provider-computation proof or on-chain transaction evidence. Separate Poa receipt reconciliation remains necessary.',
    corpus:researchCorpusSummary(corpus),
    projects:state.projects.map(p=>({id:p.id,title:p.proposal.title,status:p.status,proposedBy:p.proposedBy,
      assignee:p.task?.assignee??null,submissions:p.task?.submissions.length??0,reviews:p.task?.reviews.length??0})),
    ...(state.researchLoop?{researchLoop:state.researchLoop}:{}),
    ...(state.brain?{brain:state.brain}:{}),
    pendingInference:state.pending?{requestId:state.pending.requestId,kind:state.pending.action.kind}:null,
    records,
  };
  const manifestBytes=bytes(manifest);
  check(total+manifestBytes.length<=MAX_DOSSIER_BYTES,'Research dossier exceeds byte limit');
  return{manifest,manifestBytes,artifacts};
}
/** Explicit owner export remains available while stopped. No inference,
 * transactions, source rereads, arbitrary filenames or existing-dir overwrite. */
export async function exportResearchDossier(dir,outputDirectory) {
  // Validate the real state directory before creating even a temporary lock.
  loadState(dir);
  return withLock(dir,()=>{
    const cp=loadState(dir),dossier=buildResearchDossier(cp,{stopped:isStopped(dir)});
    const out=path.resolve(outputDirectory),parent=path.dirname(out);
    const parentStat=fs.lstatSync(parent);
    check(parentStat.isDirectory()&&!parentStat.isSymbolicLink()&&fs.realpathSync(parent)===parent,'Dossier destination parent must be a real directory');
    fs.mkdirSync(out,{mode:0o700});
    const artifactDir=path.join(out,'artifacts');
    fs.mkdirSync(artifactDir,{mode:0o700});
    for(const [hash,body] of dossier.artifacts)writeExclusive(path.join(artifactDir,hash+'.json'),body);
    syncDirectory(artifactDir);
    // A manifest is written last: an interrupted export cannot masquerade as
    // a complete dossier. Existing directories are never accepted on retry.
    writeExclusive(path.join(out,'dossier.json'),dossier.manifestBytes);
    syncDirectory(out);syncDirectory(parent);
    return {manifestSha256:sha256(dossier.manifestBytes),artifacts:dossier.artifacts.size,
      reviews:dossier.manifest.records.filter(r=>r.kind==='independent-review').length,
      corpusHash:cp.config.researchCorpus?.hash??null,checkpointHead:dossier.manifest.checkpointHead,
      stopped:dossier.manifest.ownerStopped,scope:dossier.manifest.evidenceScope};
  });
}
