#!/usr/bin/env node
// Operator-only *offline* assembly. No RPC/client, credentials, signing,
// deployment, funding, source authentication or approval digest generation.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ethers } from 'ethers';
import { deriveOrgId } from '@poa-box/core/tx/org';
import { DEFAULT_LIMITS, VERSION, digest, validateConfig, verifyCheckpoint } from '../../packages/agent/scripts/argus2/state.mjs';
import { isAddr, isHash, ZERO, eq, num, qty, verifyRpcUrl } from '../../packages/agent/scripts/argus2/live-scope.mjs';

const ACTORS=['argus_researcher','argus_critic','argus_steward'];
// The agreed initial charter, also checked by the actual read-only pin
// planner. These are expected values, not observations about a deployment.
const CHARTER=Object.freeze({roleName:'Research Member',threshold:51,maxMembers:5,vouchQuorum:2});
const PIN_FIELDS=['orgId','genesisTxHash','founder','agents','roleName','threshold','maxMembers','vouchQuorum','bootstrapVoteMinutes','epochCap','maxAward','bindingTiming'];
const EPOCH_MS=604800000n;
const PUBLIC_LIMIT=65536;
const CHECKPOINT_LIMIT=8*1024*1024; // Match the portable state reader's bound, including a public corpus.
function check(value,message){if(!value)throw new Error(message);}
function exact(value,fields,label){
  check(value&&typeof value==='object'&&!Array.isArray(value)
    &&Object.keys(value).length===fields.length&&fields.every(k=>Object.hasOwn(value,k)), 'Unexpected or missing '+label+' fields');
}
function address(value){
  check(isAddr(value),'Expected nonzero public address');
  return ethers.utils.getAddress(value);
}
function hash(value,label){
  check(isHash(value)&&!eq(value,ZERO),'Invalid '+label+' (actual nonzero bytes32 required)');
  return value.toLowerCase();
}
function rawPositive(value,label,maximum){
  const n=qty(value,label,maximum);
  check(n>0n,'Invalid zero '+label);
  return n;
}
function owner(st){return typeof process.getuid!=='function'||st.uid===process.getuid();}
function normalizedAbsolute(value,label){
  check(typeof value==='string'&&path.isAbsolute(value)&&path.resolve(value)===value&&value!==path.parse(value).root,'Explicit normalized absolute '+label+' required');
  return value;
}
function privateDirectory(dir,label){
  normalizedAbsolute(dir,label);
  let st,real;
  try{st=fs.lstatSync(dir);real=fs.realpathSync(dir);}catch{throw new Error(label+' must be an existing real private directory');}
  check(st.isDirectory()&&!st.isSymbolicLink()&&real===dir&&(st.mode&0o077)===0&&owner(st),
    label+' must be an owner-only real directory (no symlinks)');
  return dir;
}
function visibleJson(file,label){
  normalizedAbsolute(file,label);
  check(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,98}\.json$/i.test(path.basename(file)),label+' must be a visible .json file');
  privateDirectory(path.dirname(file),label+' parent');
  return file;
}
function readLocalJson(file,label,maxBytes=PUBLIC_LIMIT) {
  visibleJson(file,label);
  let st,fd,raw;
  try{
    st=fs.lstatSync(file);
    if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||(st.mode&0o077)!==0||!owner(st)||st.size>maxBytes)throw Error();
    fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)|(fs.constants.O_NONBLOCK??0));
    const opened=fs.fstatSync(fd);
    if(opened.dev!==st.dev||opened.ino!==st.ino||!opened.isFile()||opened.nlink!==1
      ||opened.size>maxBytes||(opened.mode&0o077)!==0||!owner(opened))throw Error();
    raw=Buffer.alloc(opened.size+1);let n=0;
    while(n<raw.length){const count=fs.readSync(fd,raw,n,raw.length-n,null);if(!count)break;n+=count;}
    if(n>maxBytes||n!==opened.size||fs.fstatSync(fd).size!==opened.size)throw Error();
    raw=raw.subarray(0,n);
  }catch{throw new Error(label+' must be a small owner-only regular JSON file (no links)');}
  finally{if(fd!==undefined)fs.closeSync(fd);}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));}
  catch{throw new Error(label+' is not valid UTF-8 JSON');} // Never echo bytes/parse error.
}
function writeOutput(file,value) {
  visibleJson(file,'Output');
  let fd;
  try{fd=fs.openSync(file,'wx',0o600);}catch{throw new Error('Cannot exclusively create new output JSON (existing file or unavailable destination)');}
  try{fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);}
  finally{fs.closeSync(fd);}
}
/** Read only the two filenames emitted by prepare-local-identities.cjs.
 * Actor profile paths below are calculated strings; no filesystem access. */
export function loadIdentityMetadata(root) {
  privateDirectory(root,'Identity root');
  const pub=readLocalJson(path.join(root,'public-manifest.json'),'Public identity manifest');
  const runtime=readLocalJson(path.join(root,'runtime-config.json'),'Runtime configuration');
  exact(pub,['name','deployerUsername','deployerAddress','agents','autoUpgrade','deploymentTarget'],'public manifest');
  exact(runtime,['org','identities','mission','limits',...(pub.deploymentTarget==='release-static'?['researchLoop']:[])],'runtime configuration');
  if(pub.deploymentTarget==='release-static'){
    exact(runtime.researchLoop,['version','brainMemoryVersion','researchToolsVersion'],'direct Static graph/brain config');
    check(runtime.researchLoop.version===1&&runtime.researchLoop.brainMemoryVersion===1&&runtime.researchLoop.researchToolsVersion===1,'New direct Static launch requires exact graph, attributed brain and research experiment recipe versions');
  }
  check(typeof pub.name==='string'&&/^[A-Za-z0-9][A-Za-z0-9 -]{2,47}$/.test(pub.name)&&runtime.org===pub.name,'Organization name mismatch');
  // UAR v4 accepts 1–64 ASCII letters/digits/underscore/hyphen and
  // normalizes case. The founder username is not copied into either output.
  check(typeof pub.deployerUsername==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(pub.deployerUsername),'Invalid public deployer username');
  check((pub.deploymentTarget==='release-static'&&pub.autoUpgrade===false)||(pub.deploymentTarget==='current-mirror'&&pub.autoUpgrade===true),'Use direct release-static or explicit current-mirror Gnosis identities; no fallback');
  const founder=address(pub.deployerAddress);
  check(Array.isArray(pub.agents)&&pub.agents.length===ACTORS.length,'Exactly three public agent addresses required');
  const agents=pub.agents.map(address);
  check(new Set(agents.map(x=>x.toLowerCase())).size===ACTORS.length&&!agents.some(a=>eq(a,founder)),'Founder and actor addresses must be distinct');
  check(Array.isArray(runtime.identities)&&runtime.identities.length===ACTORS.length,'Exactly three runtime actor identities required');
  const actors=runtime.identities.map((a,i)=>{
    exact(a,['id','persona','address'],'runtime identity');
    check(a.id===ACTORS[i]&&eq(address(a.address),agents[i]),'Public and runtime identities differ in ID/order/address');
    return {...a,address:agents[i]};
  });
  exact(runtime.limits,Object.keys(DEFAULT_LIMITS),'runtime limits');
  // The canonical state validator enforces all ranges, identity rules and
  // bounded mission/persona strings. This is schema-only, never a run ID.
  validateConfig({version:VERSION,runId:'offline-schema-check',org:runtime.org,mission:runtime.mission,
    actors,limits:runtime.limits,mode:'local-rehearsal',donatedCompute:true,...(runtime.researchLoop?{researchLoop:runtime.researchLoop}:{})});
  return {root,deploymentTarget:pub.deploymentTarget,org:pub.name,founder,agents,actors,mission:runtime.mission,limits:runtime.limits,researchLoop:runtime.researchLoop};
}
export function makePinInput(meta,values) {
  exact(values,['orgId','genesisTxHash','bootstrapVoteMinutes','epochCap','maxAward','bindingTiming'],'pin inputs');
  const orgId=hash(values.orgId,'organization ID'),genesisTxHash=hash(values.genesisTxHash,'finalized genesis transaction hash');
  check(eq(orgId,deriveOrgId(meta.org).orgId),'Actual organization ID differs from the canonical selected manifest name');
  const epoch=rawPositive(values.epochCap,'epoch cap',3n*10n**18n),award=rawPositive(values.maxAward,'maximum award',10n**18n);
  check(award<=epoch,'Award exceeds proposed issuance cap');
  const b=values.bindingTiming;exact(b,['minimumVoteMinutes','reviewDelaySeconds','executionWindowSeconds'],'binding timing');
  const bindingTiming={
    minimumVoteMinutes:num(b.minimumVoteMinutes,10,1440,'minimum vote minutes'),
    reviewDelaySeconds:num(b.reviewDelaySeconds,0,86400,'review delay seconds'),
    executionWindowSeconds:num(b.executionWindowSeconds,600,86400,'finite execution window seconds'),
  };
  return {orgId,genesisTxHash,founder:meta.founder,agents:meta.agents,...CHARTER,...(meta.deploymentTarget==='release-static'?{deploymentTarget:'release-static'}:{}),
    bootstrapVoteMinutes:num(values.bootstrapVoteMinutes,10,1440,'bootstrap vote minutes'),
    epochCap:values.epochCap,maxAward:values.maxAward,bindingTiming};
}
function verifiedPinInput(meta,raw){
  exact(raw,meta.deploymentTarget==='release-static'?[...PIN_FIELDS,'deploymentTarget']:PIN_FIELDS,'prior setup input');
  check(meta.deploymentTarget!=='release-static'||raw.deploymentTarget==='release-static','Prior setup target differs from direct Static identity manifest');
  check(eq(address(raw.founder),meta.founder)&&Array.isArray(raw.agents)&&raw.agents.length===ACTORS.length
    &&raw.agents.every((a,i)=>eq(address(a),meta.agents[i])),'Prior pin input identities differ');
  for(const [k,v] of Object.entries(CHARTER))check(raw[k]===v,'Prior pin input differs from expected founding charter');
  return makePinInput(meta,{orgId:raw.orgId,genesisTxHash:raw.genesisTxHash,
    bootstrapVoteMinutes:raw.bootstrapVoteMinutes,epochCap:raw.epochCap,maxAward:raw.maxAward,bindingTiming:raw.bindingTiming});
}
function existsEntry(file){try{fs.lstatSync(file);return true;}catch(error){if(error?.code==='ENOENT')return false;throw new Error('Cannot inspect runtime evidence marker');}}
function freshState(meta,dir){
  privateDirectory(dir,'Runtime state');
  let checkpoint;
  try{
    checkpoint=verifyCheckpoint(readLocalJson(path.join(dir,'checkpoint.json'),'Runtime checkpoint',CHECKPOINT_LIMIT));
  }catch{throw new Error('Runtime checkpoint could not be validated as a private regular file; no profile was read');}
  const c=checkpoint.config;
  check(checkpoint.events.length===0&&['local-chain-evidence.json','live-chain-evidence.json','.run-lock','.cooperative-lock']
    .every(file=>!existsEntry(path.join(dir,file))),'Use a fresh unlocked runtime checkpoint before any research or receipt binding');
  check(c.org===meta.org&&c.mission===meta.mission&&digest(c.limits)===digest(meta.limits)
    &&(c.researchLoop===undefined)===(meta.researchLoop===undefined)
    &&(c.researchLoop===undefined||digest(c.researchLoop)===digest(meta.researchLoop))
    &&Array.isArray(c.actors)&&c.actors.length===ACTORS.length
    &&c.actors.every((a,i)=>a.id===meta.actors[i].id&&a.persona===meta.actors[i].persona&&eq(a.address,meta.actors[i].address)),
    'Fresh runtime checkpoint does not match identity/configuration manifests');
  return checkpoint;
}
/** Seed shape is exactly what live-prepare consumes. No observed code hashes,
 * nonces, issuance facts, receipt block hashes or approval are manufactured. */
export function makeLiveSeed(meta,stateDir,priorPin,values){
  const cp=freshState(meta,stateDir),pin=verifiedPinInput(meta,priorPin);
  exact(values,['rpc','registry','bootstrapFinalizations','notBeforeMs','expiresAtMs','taskPayoutRaw',
    'maxTxGas','voteExecuteGas','maxFeePerGasWei','maxPriorityFeePerGasWei','maxTotalGasWei','maxActorGasWei','confirmations'],'live seed inputs');
  let rpc;
  try{rpc=verifyRpcUrl(values.rpc);}catch{throw new Error('Explicit credential-free root HTTPS RPC required');}
  const registry=address(values.registry);
  check(![meta.founder,...meta.agents].some(a=>eq(a,registry)),'Registry cannot be a founder or agent EOA');
  check(Array.isArray(values.bootstrapFinalizations)&&values.bootstrapFinalizations.length>=1&&values.bootstrapFinalizations.length<=(meta.deploymentTarget==='release-static'?1:8),
    'Direct Static launch needs exactly one actual finalized setup receipt; explicit legacy mirror needs 1–8 in proposal ID order');
  const bootstrapFinalizations=values.bootstrapFinalizations.map(x=>hash(x,'setup finalization transaction hash'));
  check(new Set(bootstrapFinalizations).size===bootstrapFinalizations.length&&!bootstrapFinalizations.includes(pin.genesisTxHash),
    'Duplicate setup finalization or reused genesis hash');
  const notBeforeMs=num(values.notBeforeMs,1,Number.MAX_SAFE_INTEGER,'not-before milliseconds');
  const expiresAtMs=num(values.expiresAtMs,1,Number.MAX_SAFE_INTEGER,'expiry milliseconds');
  check(expiresAtMs>notBeforeMs&&BigInt(expiresAtMs)-BigInt(notBeforeMs)<=86400000n,'Explicit launch window must be positive and at most 24 hours');
  const epoch=BigInt(notBeforeMs)/EPOCH_MS;
  check(BigInt(expiresAtMs)<(epoch+1n)*EPOCH_MS,'Launch window crosses the planned PT issuance epoch');
  const maxProjects=cp.config.limits.maxProjects,maxActions=cp.config.limits.maxActions;
  const payout=rawPositive(values.taskPayoutRaw,'task payout',10n**18n);
  check(payout<=BigInt(pin.maxAward)&&payout*BigInt(maxProjects)<=BigInt(pin.epochCap),'Research awards exceed the supplied pin issuance plan');
  const maxTxGas=num(values.maxTxGas,21000,8_000_000,'max transaction gas');
  const voteExecuteGas=num(values.voteExecuteGas,500_000,maxTxGas,'explicit governance finalization gas');
  const maxFee=rawPositive(values.maxFeePerGasWei,'maximum fee per gas',10n**12n);
  const priority=qty(values.maxPriorityFeePerGasWei,'priority fee per gas',10n**12n);
  const total=rawPositive(values.maxTotalGasWei,'total gas cap',10n**18n);
  const per=rawPositive(values.maxActorGasWei,'actor gas cap',10n**18n);
  check(priority<=maxFee&&per<=total,'Invalid fee/aggregate caps');
  check(BigInt(voteExecuteGas)*maxFee<=per,'Actor gas cap cannot reserve even one explicitly capped governance finalization');
  const confirmations=num(values.confirmations,12,256,'confirmation count');
  const actors=Object.fromEntries(meta.actors.map(a=>[a.id,{address:a.address,
    profile:path.join(meta.root,a.id,'.pop-agent','.env')}]));
  const limits={notBeforeMs,expiresAtMs,maxActions,maxProjects,taskPayoutRaw:values.taskPayoutRaw,
    maxTxGas,voteExecuteGas,maxFeePerGasWei:values.maxFeePerGasWei,maxPriorityFeePerGasWei:values.maxPriorityFeePerGasWei,
    maxTotalGasWei:values.maxTotalGasWei,maxActorGasWei:values.maxActorGasWei,confirmations};
  return {chainId:100,rpc,orgId:pin.orgId,registry,actors,limits,bootstrapFinalizations};
}

const PIN_OPTIONS=['identity-root','org-id','genesis-tx-hash','bootstrap-vote-minutes','epoch-cap-raw','max-award-raw',
  'min-vote-minutes','review-delay-seconds','execution-window-seconds','out'];
const LIVE_OPTIONS=['identity-root','state','pin-input','setup-input','registry','rpc','setup-finalization','not-before-ms','expires-at-ms',
  'task-payout-raw','max-tx-gas','vote-execute-gas','max-fee-per-gas-wei','max-priority-fee-per-gas-wei',
  'max-total-gas-wei','max-actor-gas-wei','confirmations','out'];
const HELP=`Offline Argus II operator input assembly — no verification or transactions.
  setup --identity-root ABS_DIR --org-id BYTES32 --genesis-tx-hash BYTES32
      --bootstrap-vote-minutes N --epoch-cap-raw WEI --max-award-raw WEI
      --min-vote-minutes N --review-delay-seconds N --execution-window-seconds N
      --out ABS_NEW_JSON
  live-seed --identity-root ABS_DIR --state ABS_FRESH_STATE --setup-input ABS_JSON
      --registry PUBLIC_ADDRESS --rpc ROOT_HTTPS_RPC
      --setup-finalization FINALIZED_TX_HASH [--setup-finalization NEXT_TX_HASH ...]
      --not-before-ms UNIX_MS --expires-at-ms UNIX_MS --task-payout-raw WEI
      --max-tx-gas N --vote-execute-gas N --max-fee-per-gas-wei WEI
      --max-priority-fee-per-gas-wei WEI --max-total-gas-wei WEI --max-actor-gas-wei WEI
      --confirmations N --out ABS_NEW_JSON
Every authorization value is explicit; no approval digest or verification claim.
Run the separate read-only static setup planner and live manifest prepare/check before
reviewing any execution. No actor profile or credential is opened.`;
function integer(value,label) {
  check(typeof value==='string'&&/^(?:0|[1-9][0-9]{0,15})$/.test(value)&&Number.isSafeInteger(Number(value)),'Invalid explicit '+label);
  return Number(value);
}
function argumentsFor(argv) {
  const mode=argv[0]==='setup'?'pin':argv[0],allowed=mode==='pin'?PIN_OPTIONS:mode==='live-seed'?LIVE_OPTIONS:null;
  check(allowed,'Choose setup (pin alias) or live-seed; see --help');
  let parsed;
  try{parsed=parseArgs({args:argv.slice(1),tokens:true,strict:true,allowPositionals:false,
    options:Object.fromEntries(allowed.map(k=>[k,{type:'string',...(k==='setup-finalization'?{multiple:true}:{})}]))});}
  catch{throw new Error('Invalid arguments; see --help');} // Do not echo an accidentally supplied credential.
  const counts=new Map();
  for(const token of parsed.tokens){const n=(counts.get(token.name)??0)+1;counts.set(token.name,n);
    check(n===1||token.name==='setup-finalization','Duplicate scalar option');}
  for(const k of allowed)if(k!=='pin-input'&&k!=='setup-input')check(Object.hasOwn(parsed.values,k)&&parsed.values[k]!==''&&parsed.values[k]!==undefined,
    'Missing explicit --'+k);
  if(mode==='live-seed')check(Boolean(parsed.values['pin-input'])!==Boolean(parsed.values['setup-input']),'Provide exactly one --setup-input (legacy --pin-input alias)');
  return{mode,v:parsed.values};
}
export function main(argv) {
  if(!argv.length||argv[0]==='--help'||argv[0]==='help'){console.log(HELP);return;}
  const {mode,v}=argumentsFor(argv),meta=loadIdentityMetadata(v['identity-root']);
  let result;
  if(mode==='pin'){
    result=makePinInput(meta,{orgId:v['org-id'],genesisTxHash:v['genesis-tx-hash'],
      bootstrapVoteMinutes:integer(v['bootstrap-vote-minutes'],'bootstrap vote minutes'),epochCap:v['epoch-cap-raw'],maxAward:v['max-award-raw'],
      bindingTiming:{minimumVoteMinutes:integer(v['min-vote-minutes'],'minimum vote minutes'),
        reviewDelaySeconds:integer(v['review-delay-seconds'],'review delay seconds'),
        executionWindowSeconds:integer(v['execution-window-seconds'],'execution window seconds')}});
  }else{
    const pinInput=readLocalJson(v['setup-input']??v['pin-input'],'Prior setup input');
    result=makeLiveSeed(meta,v.state,pinInput,{rpc:v.rpc,registry:v.registry,bootstrapFinalizations:v['setup-finalization'],
      notBeforeMs:integer(v['not-before-ms'],'not-before milliseconds'),expiresAtMs:integer(v['expires-at-ms'],'expiry milliseconds'),
      taskPayoutRaw:v['task-payout-raw'],maxTxGas:integer(v['max-tx-gas'],'max tx gas'),voteExecuteGas:integer(v['vote-execute-gas'],'vote execute gas'),
      maxFeePerGasWei:v['max-fee-per-gas-wei'],maxPriorityFeePerGasWei:v['max-priority-fee-per-gas-wei'],
      maxTotalGasWei:v['max-total-gas-wei'],maxActorGasWei:v['max-actor-gas-wei'],confirmations:integer(v.confirmations,'confirmations')});
  }
  writeOutput(v.out,result);
  console.log(JSON.stringify({status:'local-input-created-unverified',kind:mode,
    note:'No network, profile access, key creation, signing, transaction, receipt verification or approval. Separate read-only preparation and owner review are required.'},null,2));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{main(process.argv.slice(2));}catch(e){console.error('Setup input refused: '+e.message);process.exitCode=1;}
}
