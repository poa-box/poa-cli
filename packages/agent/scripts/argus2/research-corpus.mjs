// Owner-supplied public evidence only. A model never receives a file path,
// filesystem capability, script runner or network fetcher.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { isIP } from 'node:net';

export const CORPUS_VERSION=1;
export const CORPUS_CLASSIFICATION='public-owner-supplied';
export const MAX_SOURCES=16;
export const MAX_SOURCE_BYTES=16*1024;
export const MAX_CORPUS_BYTES=128*1024;
export const MAX_CITATIONS=4;
const MAX_EXCERPTS=6;
export const MAX_EXCERPT_CONTEXT=5200;
const MAX_MANIFEST_BYTES=32*1024;
const CHUNK_CHARS=900;
const ID=/^[a-z][a-z0-9_-]{0,31}$/;
export const CITATION_ID=/^[a-z][a-z0-9_-]{0,31}:[0-9]{1,6}$/;
const HEX_HASH=/^[a-f0-9]{64}$/;
const SECRET_LIKE=/(?:-----BEGIN(?: [A-Z]+)* PRIVATE KEY-----|\b(?:0x[0-9a-fA-F]{64}|sk-[\w-]{16,}|gh[pousr]_[\w]{20,}|AKIA[A-Z0-9]{16}|(?:POP_PRIVATE_KEY|PRIVATE_KEY|API_KEY|SECRET_ACCESS_KEY|PASSWORD|MNEMONIC)\s*[:=]\s*\S+))/u;
const CONTROL=/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u;
function check(value,message){if(!value)throw new Error(message);}
function fields(value,names,label){
  check(value&&typeof value==='object'&&!Array.isArray(value)
    &&Object.keys(value).sort().join(',')===[...names].sort().join(','),'Invalid '+label+' fields');
}
export function sha256(bytes){return createHash('sha256').update(bytes).digest('hex');}
function checkText(text,label,maxBytes) {
  check(typeof text==='string'&&text.trim().length>0
    &&Buffer.byteLength(text,'utf8')<=maxBytes&&!CONTROL.test(text)
    &&(typeof text.isWellFormed!=='function'||text.isWellFormed()),'Invalid '+label);
  check(!SECRET_LIKE.test(text),'Credential-like content is not allowed in '+label);
  return text;
}
function checkUrl(url) {
  if(url===null)return;
  check(typeof url==='string'&&url.length<=1024,'Invalid source URL metadata');
  checkText(url,'source URL metadata',2048);
  let u;
  try{u=new URL(url);}catch{throw new Error('Invalid source URL metadata');}
  // A citation locator is descriptive only; URLs are never fetched here.
  check(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash
    &&u.hostname.includes('.')&&!isIP(u.hostname)&&!u.hostname.endsWith('.local')&&!u.hostname.endsWith('.internal')&&!u.hostname.endsWith('.localhost'),'Source URL metadata must be public HTTPS without credentials or query/fragment');
}
function sourceMeta(source){const {id,title,url,sha256}=source;return{id,title,url,sha256};}
function hashCorpus(sources){
  // Stable sorted metadata, each hash verified against exact UTF-8 text bytes.
  return sha256(JSON.stringify({version:CORPUS_VERSION,classification:CORPUS_CLASSIFICATION,
    sources:sources.map(sourceMeta)}));
}
export function validateResearchCorpus(corpus) {
  fields(corpus,['version','classification','sources','hash'],'research corpus');
  check(corpus.version===CORPUS_VERSION&&corpus.classification===CORPUS_CLASSIFICATION
    &&Array.isArray(corpus.sources)&&corpus.sources.length>=1&&corpus.sources.length<=MAX_SOURCES,'Invalid public research corpus');
  let total=0,previous='';
  for(const s of corpus.sources) {
    fields(s,['id','title','url','sha256','content'],'research source');
    check(typeof s.id==='string'&&ID.test(s.id)&&s.id>previous,'Research source IDs must be unique and sorted');
    previous=s.id;
    checkText(s.title,'public source title',240);
    checkUrl(s.url);
    checkText(s.content,'public source text',MAX_SOURCE_BYTES);
    const length=Buffer.byteLength(s.content,'utf8');
    total+=length;
    check(total<=MAX_CORPUS_BYTES,'Research corpus exceeds total byte limit');
    check(typeof s.sha256==='string'&&HEX_HASH.test(s.sha256)&&s.sha256===sha256(Buffer.from(s.content,'utf8')),'Research source content hash mismatch');
  }
  check(typeof corpus.hash==='string'&&HEX_HASH.test(corpus.hash)&&corpus.hash===hashCorpus(corpus.sources),'Research corpus hash mismatch');
  return corpus;
}
function readRegular(file,maxBytes) {
  const before=fs.lstatSync(file);
  check(before.isFile()&&!before.isSymbolicLink()&&before.nlink===1&&before.size<=maxBytes,'Research input must be a bounded regular file (no symlinks or hardlinks)');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)|(fs.constants.O_NONBLOCK??0));
  try{
    const opened=fs.fstatSync(fd);
    check(opened.isFile()&&opened.nlink===1&&opened.dev===before.dev&&opened.ino===before.ino&&opened.size<=maxBytes,'Research input changed or is not a bounded regular file');
    const bytes=Buffer.alloc(maxBytes+1);let offset=0;
    while(offset<bytes.length){
      const read=fs.readSync(fd,bytes,offset,bytes.length-offset,null);
      if(!read)break;
      offset+=read;
    }
    check(offset<=maxBytes&&offset===opened.size&&fs.fstatSync(fd).size===opened.size,'Research input changed or exceeded byte limit');
    return bytes.subarray(0,offset);
  }finally{fs.closeSync(fd);}
}
function decode(bytes,label) {
  let decoded;
  try{decoded=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{throw new Error('Invalid UTF-8 '+label);}
  return decoded;
}
function sourcePath(root,relative) {
  check(typeof relative==='string'&&relative.length<=240,'Invalid public source path');
  const parts=relative.split('/');
  check(parts.length<=8&&parts.every(p=>/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(p)&&p!=='.'&&p!=='..')
    &&/\.(?:txt|md)$/i.test(parts.at(-1)),'Public source path must be relative .txt/.md beneath the manifest; no traversal or hidden paths');
  let current=root;
  for(const [i,part] of parts.entries()){
    current=path.join(current,part);
    const st=fs.lstatSync(current);
    check(!st.isSymbolicLink()&&(i===parts.length-1?st.isFile():st.isDirectory()),'Public source path must contain only real files and directories (no symlinks)');
  }
  check(fs.realpathSync(current)===current,'Public source resolved outside its declared path');
  return current;
}
/** Imports exactly the owner's declared files, without following links or fetching URLs.
 * Files are text extracts already obtained by the owner, never executable input. */
export function loadResearchCorpus(manifestFile) {
  check(typeof manifestFile==='string'&&manifestFile.length>0,'Invalid corpus manifest path');
  const full=path.resolve(manifestFile),name=path.basename(full);
  // An accidental .env/PEM path is not a corpus declaration; refuse it
  // before reading any bytes. Never echo parse errors, which can contain
  // a sample of the input itself.
  check(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,98}\.json$/i.test(name),'Corpus manifest must be a visible .json file');
  let root,raw;
  try{
    root=fs.realpathSync(path.dirname(full));
    raw=readRegular(path.join(root,name),MAX_MANIFEST_BYTES);
  }catch{throw new Error('Unable to read bounded regular public corpus manifest (no symlinks or hardlinks)');}
  let manifest;
  try{manifest=JSON.parse(decode(raw,'public corpus manifest'));}
  catch{throw new Error('Public corpus manifest must contain valid UTF-8 JSON');}
  fields(manifest,['version','classification','sources'],'corpus manifest');
  check(manifest.version===CORPUS_VERSION&&manifest.classification===CORPUS_CLASSIFICATION
    &&Array.isArray(manifest.sources)&&manifest.sources.length>=1&&manifest.sources.length<=MAX_SOURCES,'Require 1–16 explicitly declared public research sources');
  const ids=new Set(),declaredPaths=new Set();
  let total=0;
  const sources=[];
  for(const decl of manifest.sources) {
    fields(decl,Object.hasOwn(decl??{},'url')?['id','title','url','path','sha256']:['id','title','path','sha256'],'source declaration');
    check(typeof decl.id==='string'&&ID.test(decl.id)&&!ids.has(decl.id),'Invalid or duplicate research source ID');
    ids.add(decl.id);
    check(typeof decl.sha256==='string'&&HEX_HASH.test(decl.sha256),'Require lowercase SHA-256 for source file');
    checkText(decl.title,'public source title',240);
    const url=Object.hasOwn(decl,'url')?decl.url:null;
    checkUrl(url);
    const local=sourcePath(root,decl.path);
    check(!declaredPaths.has(local),'Duplicate declared source path');
    declaredPaths.add(local);
    const bytes=readRegular(local,MAX_SOURCE_BYTES);
    total+=bytes.length;
    check(total<=MAX_CORPUS_BYTES,'Research corpus exceeds total byte limit');
    check(sha256(bytes)===decl.sha256,'Research source content hash mismatch');
    const content=decode(bytes,'source file');
    // This is intentionally a heuristic, not proof that a document is public.
    checkText(content,'public source text',MAX_SOURCE_BYTES);
    sources.push({id:decl.id,title:decl.title,url,sha256:decl.sha256,content});
  }
  // Use lexical order (not environment-dependent locale ordering).
  sources.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  return validateResearchCorpus({version:CORPUS_VERSION,classification:CORPUS_CLASSIFICATION,sources,hash:hashCorpus(sources)});
}
function chunks(corpus) {
  const entries=[];
  for(const source of corpus.sources){
    let start=0;
    while(start<source.content.length){
      let end=Math.min(start+CHUNK_CHARS,source.content.length);
      if(end<source.content.length) {
        // End at a whitespace when convenient without skipping bytes.
        const cut=source.content.slice(start,end).search(/\s[^\s]*$/u);
        if(cut>=CHUNK_CHARS/2)end=start+cut+1;
        // Never split a surrogate pair at a fixed cut.
        const last=source.content.charCodeAt(end-1);
        if(last>=0xd800&&last<=0xdbff)end--;
      }
      const text=source.content.slice(start,end);
      if(text.trim())entries.push({id:source.id+':'+start,sourceId:source.id,title:source.title,
        url:source.url,sha256:source.sha256,start,end,text});
      start=end;
    }
  }
  return entries;
}
const STOP_WORDS=new Set('about after also and any are before can could data for from have into its not only or our research should than that the their then there these this through use using was what when where which will with would you your'.split(' '));
function terms(text) {
  return new Set([...new Set((text.toLowerCase().match(/[a-z0-9][a-z0-9_-]{2,}/g)||[]).filter(word=>!STOP_WORDS.has(word)))].slice(0,256));
}
/** Stable, lightweight retrieval with no external embedding/index service.
 * Previously cited excerpts are always included for the reviewing actor.
 * Missing room for required evidence fails before an inference is dispatched. */
export function researchExcerpts(corpus,query,{required=[],maxChars=MAX_EXCERPT_CONTEXT}={}) {
  check(Number.isSafeInteger(maxChars)&&maxChars>=0,'Invalid research context budget');
  check(Array.isArray(required)&&required.length<=MAX_CITATIONS&&new Set(required).size===required.length,'Invalid required research citations');
  const entries=chunks(corpus),byId=new Map(entries.map(e=>[e.id,e]));
  const wanted=terms(query),ranks=entries.map((entry,index)=>{
    const et=terms(entry.title+' '+entry.text);
    let score=0;
    for(const term of wanted)if(et.has(term))score++;
    return{entry,index,score};
  }).sort((a,b)=>b.score-a.score||a.index-b.index);
  const selected=[];
  const max=Math.min(maxChars,MAX_EXCERPT_CONTEXT);
  const fits=()=>JSON.stringify({corpusHash:corpus.hash,excerpts:selected}).length<=max;
  check(fits(),'Prompt leaves no space for research corpus provenance');
  function tryAdd(entry,mandatory=false){
    if(selected.some(e=>e.id===entry.id))return true;
    if(selected.length>=MAX_EXCERPTS){check(!mandatory,'Too many required source excerpts');return false;}
    selected.push(entry);
    if(fits())return true;
    selected.pop();
    check(!mandatory,'Prompt leaves insufficient room to review the cited source excerpts');
    return false;
  }
  for(const id of required){check(byId.has(id),'Required citation is not in the immutable corpus');tryAdd(byId.get(id),true);}
  // Prefer diverse relevant sources, then a second excerpt where room remains.
  for(const {entry} of ranks)if(!selected.some(e=>e.sourceId===entry.sourceId))tryAdd(entry);
  for(const {entry} of ranks)tryAdd(entry);
  check(selected.length>0,'Prompt leaves no room for a public source excerpt');
  return{corpusHash:corpus.hash,excerpts:selected};
}
export function resolveResearchCitation(corpus,id) {
  const entry=chunks(corpus).find(e=>e.id===id);
  check(entry,'Citation not found in immutable research corpus');
  return entry;
}
export function validateCitationIds(citations,allowed) {
  check(Array.isArray(citations)&&citations.length<=MAX_CITATIONS&&citations.every(id=>typeof id==='string'&&CITATION_ID.test(id))
    &&new Set(citations).size===citations.length,'Research citations must be distinct bounded excerpt IDs');
  if(allowed!==undefined)check(citations.every(id=>allowed.includes(id)),'Citation ID was not offered in this research prompt');
  return citations;
}
export function researchCorpusSummary(corpus){
  return corpus?{hash:corpus.hash,classification:corpus.classification,sources:corpus.sources.map(sourceMeta)}:null;
}
