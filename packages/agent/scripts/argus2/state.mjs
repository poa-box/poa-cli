// Portable, append-only Argus II rehearsal state. No wallet secrets are stored.
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { validateLoopConfig } from './research-loop.mjs';
import { validateResearchCorpus } from './research-corpus.mjs';

export const VERSION = 1;
export const DEFAULT_MISSION = 'Investigate accountable, portable AI research cooperatives: independent inference providers, durable memory and legitimate revenue experiments. Compute is donated, not bought or charged internally. Never perform real transactions, obtain credentials, bypass owner controls, or contact third parties. Research hypotheses, reproducible tests and proposals only.';
export const PERSONAS = [
  ['argus_researcher','Research lead: prioritize falsifiable technical mechanisms and useful public goods.'],
  ['argus_critic','Independent reviewer: seek counterexamples, misleading measurements and permissions gaps.'],
  ['argus_steward','Governance steward: insist on consent, proportional authority and transparent evidence.'],
  ['argus_systems','Systems engineer: prioritize reproducibility, portability and operational reliability.'],
  ['argus_economics','Economics researcher: distinguish genuine external demand from internal token transfers.'],
];
export const DEFAULT_LIMITS = Object.freeze({ maxProjects: 2, maxActions: 32, maxProviderCalls: 30, maxRevisions: 1, maxOutputTokens: 600, maxWallMs: 180000, maxCallMs: 45000 });
const LIMIT_RANGES = { maxProjects:[1,8], maxActions:[1,160], maxProviderCalls:[1,160], maxRevisions:[0,3], maxOutputTokens:[64,1800], maxWallMs:[1000,900000], maxCallMs:[1000,60000] };
const MAX_STATE_BYTES = 8 * 1024 * 1024;

function assert(condition, message) { if (!condition) throw new Error(message); }
export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k)+':'+canonical(value[k])).join(',') + '}';
}
export function digest(value) { return createHash('sha256').update(canonical(value)).digest('hex'); }
export function boundedText(s, label, max = 3000, min = 1) {
  assert(typeof s === 'string' && s.trim().length >= min && s.length <= max && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(s), 'Invalid '+label);
  // A model may accidentally echo a credential-like value. Do not persist it.
  assert(!/\b(?:0x[0-9a-fA-F]{64}|sk-[\w-]{16,}|gh[pousr]_[\w]{20,}|(?:POP_PRIVATE_KEY|API_KEY|SECRET_ACCESS_KEY)\s*=\s*\S+)/u.test(s), 'Credential-like content is not allowed in '+label);
  return s.trim();
}
function exactKeys(o, keys, label) {
  assert(o && typeof o === 'object' && !Array.isArray(o), 'Invalid '+label);
  assert(Object.keys(o).sort().join(',') === [...keys].sort().join(','), 'Unexpected or missing fields in '+label);
}
export function newConfig({ org = 'Argus II', members = 3, limits = {}, mission = DEFAULT_MISSION, identities, researchCorpus, researchLoop, runId = randomUUID() } = {}) {
  if (!Number.isInteger(members) || members < 3 || members > 5) throw new Error('Require 3–5 independent actors.');
  const actors = identities ?? PERSONAS.slice(0,members).map(([id,persona])=>({id,persona,address:null}));
  const config = { version: VERSION, runId, org, mission, actors, limits: { ...DEFAULT_LIMITS, ...limits }, mode: 'local-rehearsal', donatedCompute: true,
    ...(researchCorpus===undefined?{}:{researchCorpus}), ...(researchLoop===undefined?{}:{researchLoop}) };
  validateConfig(config); return config;
}
export function validateConfig(c) {
  // Old checkpoints (no public corpus) retain their exact schema and hash.
  exactKeys(c,['version','runId','org','mission','actors','limits','mode','donatedCompute',
    ...(Object.hasOwn(c??{},'researchCorpus')?['researchCorpus']:[]),
    ...(Object.hasOwn(c??{},'researchLoop')?['researchLoop']:[])],'config');
  if(Object.hasOwn(c,'researchCorpus'))validateResearchCorpus(c.researchCorpus);
  if(Object.hasOwn(c,'researchLoop'))validateLoopConfig(c.researchLoop);
  assert(c.version===VERSION && c.mode==='local-rehearsal' && c.donatedCompute===true,'Unsupported state version or mode');
  assert(typeof c.runId==='string' && /^[a-zA-Z0-9_-]{8,80}$/.test(c.runId),'Invalid run ID');
  boundedText(c.org,'organization',120); boundedText(c.mission,'mission',4000);
  assert(Array.isArray(c.actors) && c.actors.length>=3 && c.actors.length<=5,'Require 3–5 distinct actors');
  let ids=new Set(), addresses=new Set();
  for(const a of c.actors) {
    exactKeys(a,['id','persona','address'],'actor');
    assert(typeof a.id==='string' && /^[a-z][a-z0-9_]{2,31}$/.test(a.id) && !ids.has(a.id),'Invalid or duplicate actor ID');
    ids.add(a.id); boundedText(a.persona,'persona',800);
    if(a.address!==null) {
      assert(typeof a.address==='string' && /^0x[0-9a-fA-F]{40}$/.test(a.address) && !/^0x0{40}$/.test(a.address) && !addresses.has(a.address.toLowerCase()),'Invalid or duplicate public actor address');
      addresses.add(a.address.toLowerCase());
    }
  }
  exactKeys(c.limits,Object.keys(LIMIT_RANGES),'limits');
  for(const [key,[low,high]] of Object.entries(LIMIT_RANGES)) assert(Number.isSafeInteger(c.limits[key]) && c.limits[key]>=low && c.limits[key]<=high,'Invalid limit: '+key);
  return c;
}
export function genesis(config) {
  validateConfig(config);
  return { version: VERSION, config, configHash: digest(config), events:[] };
}
function eventHash(event) { return digest({ seq:event.seq, prevHash:event.prevHash, type:event.type, data:event.data }); }
export function appendEvent(checkpoint,type,data) {
  const prevHash=checkpoint.events.at(-1)?.hash ?? checkpoint.configHash;
  const e={seq:checkpoint.events.length+1,prevHash,type,data};
  e.hash=eventHash(e); checkpoint.events.push(e); return e;
}
export function verifyCheckpoint(cp) {
  exactKeys(cp,['version','config','configHash','events'],'checkpoint');
  validateConfig(cp.config);
  assert(cp.version===VERSION && cp.configHash===digest(cp.config) && Array.isArray(cp.events),'Checkpoint configuration integrity failure');
  assert(cp.events.length<=3*(cp.config.limits.maxActions+cp.config.limits.maxProviderCalls)+10,'Checkpoint event limit exceeded');
  let prev=cp.configHash;
  for (const [i,e] of cp.events.entries()) {
    exactKeys(e,['seq','prevHash','type','data','hash'],'event');
    assert(e.seq===i+1 && e.prevHash===prev && e.hash===eventHash(e),'Checkpoint journal integrity failure at event '+(i+1));
    prev=e.hash;
  }
  return cp;
}
export function readJson(file) {
  const stat=fs.lstatSync(file);
  assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.size<=MAX_STATE_BYTES,'Invalid state file');
  return JSON.parse(fs.readFileSync(file,'utf8'));
}
function syncDir(dir) { const fd=fs.openSync(dir,'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
export function writeAtomic(file, value) {
  const dir=path.dirname(file);
  const temp=path.join(dir,'.checkpoint-'+randomUUID()+'.tmp');
  const fd=fs.openSync(temp,'wx',0o600);
  try {
    const body=JSON.stringify(value,null,2)+'\n';
    assert(Buffer.byteLength(body)<=MAX_STATE_BYTES,'State exceeds maximum size');
    fs.writeFileSync(fd,body);
    fs.fsyncSync(fd);
  } catch(e){try{fs.unlinkSync(temp);}catch{}throw e;}
  finally { fs.closeSync(fd); }
  try { fs.renameSync(temp,file); syncDir(dir); }
  catch(e){try{fs.unlinkSync(temp);}catch{}throw e;}
}
export function createState(dir, config) {
  // Exclusive new directory means we never overwrite any existing identity/brain.
  fs.mkdirSync(dir,{mode:0o700});
  writeAtomic(path.join(dir,'checkpoint.json'),genesis(config));
  return loadState(dir);
}
export function loadState(dir) {
  const stat=fs.lstatSync(dir);
  assert(stat.isDirectory()&&!stat.isSymbolicLink(),'State must be a real directory');
  return verifyCheckpoint(readJson(path.join(dir,'checkpoint.json')));
}
export function saveState(dir,cp) { verifyCheckpoint(cp); writeAtomic(path.join(dir,'checkpoint.json'),cp); }
function coordinatorAuthorized(dir, token) {
  const marker=path.join(dir,'.cooperative-lock');
  if(!fs.existsSync(marker))return token===undefined;
  // A coordinator in its creation/cleanup window must still block ordinary
  // operations. The token is never included in checkpoints or model prompts.
  if(!token)return false;
  try{return fs.readFileSync(path.join(marker,'token'),'utf8')===token;}catch{return false;}
}
export function withLock(dir, fn, coordinatorToken) {
  if(!coordinatorAuthorized(dir,coordinatorToken))throw new Error('State is locked by an active cooperative transport');
  const lock=path.join(dir,'.run-lock');
  try { fs.mkdirSync(lock,{mode:0o700}); }
  catch(e) { if(e?.code==='EEXIST') throw new Error('State is locked. Verify the old runner is stopped before explicit recovery; never remove a live lock.'); throw e; }
  try {
    if(!coordinatorAuthorized(dir,coordinatorToken))throw new Error('State is locked by an active cooperative transport');
    fs.writeFileSync(path.join(lock,'owner'),String(process.pid)+'\n',{mode:0o600, flag:'wx'});
  }
  catch(e){fs.rmSync(lock,{recursive:true,force:true});throw e;}
  return Promise.resolve().then(fn).finally(()=>fs.rmSync(lock,{recursive:true,force:true}));
}
export function withCoordinatorLock(dir,fn){
  loadState(dir);
  const lock=path.join(dir,'.cooperative-lock'),token=randomUUID();
  try{fs.mkdirSync(lock,{mode:0o700});}
  catch(e){if(e?.code==='EEXIST')throw new Error('State is locked by another cooperative transport');throw e;}
  try{
    if(fs.existsSync(path.join(dir,'.run-lock')))throw new Error('State has an active runner; wait for it to stop');
    fs.writeFileSync(path.join(lock,'token'),token,{mode:0o600,flag:'wx'});
    fs.writeFileSync(path.join(lock,'owner'),String(process.pid)+'\n',{mode:0o600,flag:'wx'});
  }catch(e){fs.rmSync(lock,{recursive:true,force:true});throw e;}
  return Promise.resolve().then(()=>fn(token)).finally(()=>fs.rmSync(lock,{recursive:true,force:true}));
}
export function isStopped(dir) { return fs.existsSync(path.join(dir,'STOP')); }
export function stop(dir) {
  loadState(dir);
  try { fs.writeFileSync(path.join(dir,'STOP'),'Owner stop requested.\n',{flag:'wx',mode:0o600}); syncDir(dir); }
  catch(e){if(e?.code!=='EEXIST')throw e;}
}
export async function resume(dir) {
  await withLock(dir,()=>{loadState(dir);if(isStopped(dir)){fs.unlinkSync(path.join(dir,'STOP'));syncDir(dir);}});
}
export async function discardPending(dir,replay) {
  return withLock(dir,()=>{
    const cp=loadState(dir);const state=replay(cp);
    if(!state.pending) throw new Error('No unresolved inference attempt');
    // Never pretend it did not consume compute or automatically repeat it.
    appendEvent(cp,'inference.abandoned',{requestId:state.pending.requestId});
    saveState(dir,cp); return cp;
  });
}
function verifyChainEvidence(evidence,cp) {
  if(evidence===null)return null;
  const {checksum,...body}=evidence;
  const actions=cp.events.filter(e=>e.type==='action.applied');
  assert(checksum===digest(body)&&body.version===VERSION&&body.configHash===cp.configHash
    &&Array.isArray(body.records)&&body.records.length<=actions.length,'Invalid local chain evidence');
  for(const [i,r] of body.records.entries())assert(r.eventHash===actions[i].hash,'Local receipt prefix does not match checkpoint');
  if(body.pending)assert(body.pending.eventHash===actions[body.records.length]?.hash,'Pending local action does not match journal');
  return evidence;
}
export async function exportState(dir,file) {
  return withLock(dir,()=>{
    const cp=loadState(dir);
    assert(!fs.existsSync(file),'Export destination already exists');
    const evidencePath=path.join(dir,'local-chain-evidence.json');
    const chainEvidence=fs.existsSync(evidencePath)?verifyChainEvidence(readJson(evidencePath),cp):null;
    const livePath=path.join(dir,'live-chain-evidence.json');
    const liveChainEvidence=fs.existsSync(livePath)?verifyChainEvidence(readJson(livePath),cp):null;
    assert(!(chainEvidence&&liveChainEvidence),'Cannot export mixed local and live evidence');
    // Preserve the exact transaction/receipt prefix and any uncertain local
    // action. Omitting it would silently replay transactions after migration.
    const body={version:VERSION,checkpoint:cp,stopped:isStopped(dir),chainEvidence,...(liveChainEvidence?{liveChainEvidence}:{})};
    // Exclusive destination for portable export, no clobber and no secret files.
    const fd=fs.openSync(file,'wx',0o600);
    try { fs.writeFileSync(fd,JSON.stringify({...body,checksum:digest(body)},null,2)+'\n'); fs.fsyncSync(fd); }
    catch(e){try{fs.unlinkSync(file);}catch{}throw e;}
    finally { fs.closeSync(fd); }
    syncDir(path.dirname(file)); return {checksum:digest(body),events:cp.events.length};
  });
}
export function importState(file,dir,replay) {
  const env=readJson(file);
  exactKeys(env,['version','checkpoint','stopped','chainEvidence','checksum',...(Object.hasOwn(env,'liveChainEvidence')?['liveChainEvidence']:[])],'export');
  const {checksum,...body}=env;
  assert(env.version===VERSION && typeof env.stopped==='boolean' && checksum===digest(body),'Portable checkpoint integrity failure');
  const cp=verifyCheckpoint(env.checkpoint); replay(cp);
  const evidence=verifyChainEvidence(env.chainEvidence,cp);
  const live=Object.hasOwn(env,'liveChainEvidence')?verifyChainEvidence(env.liveChainEvidence,cp):null;
  assert(!(evidence&&live),'Cannot import mixed local and live evidence');
  fs.mkdirSync(dir,{mode:0o700});
  if(env.stopped) fs.writeFileSync(path.join(dir,'STOP'),'Imported owner stop.\n',{mode:0o600,flag:'wx'});
  if(evidence)writeAtomic(path.join(dir,'local-chain-evidence.json'),evidence);
  if(live)writeAtomic(path.join(dir,'live-chain-evidence.json'),live);
  writeAtomic(path.join(dir,'checkpoint.json'),cp);
  return cp;
}
