'use strict';
// Read-only setup preparation for fresh direct Static genesis after release activation.
// The older mixed-release mirror route is an explicit, separate compatibility path.
// No wallet, private keys, signing, IPFS pinning, RPC transaction writes or global upgrades.
// Use with viem 2.x; exact reviewed release addresses/hashes are locked in the companion manifest.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const v = require('viem');
const owned = require('./operator-rpc-sources.cjs');
const manifestBytes=fs.readFileSync(path.join(__dirname,'argus2-pin-release.json'));
if(crypto.createHash('sha256').update(manifestBytes).digest('hex')!=='5266beb526a0fb11a43f4377e4f12785faf61ecf90e0ebe0e72725e287eb3111')throw new Error('Reviewed release manifest changed; re-review before generating');
function deepFreeze(x){if(x&&typeof x==='object'&&!Object.isFrozen(x)){for(const value of Object.values(x))deepFreeze(value);Object.freeze(x);}return x;}
const manifest = deepFreeze(JSON.parse(manifestBytes));
const staticBytes=fs.readFileSync(path.join(__dirname,'argus2-static-release.json'));
if(crypto.createHash('sha256').update(staticBytes).digest('hex')!=='4cb1bfd5933ea5aaabec6fecd241bcb5addfe71c81f4be01eb6f6f176d10a928')throw new Error('Reviewed static release manifest changed; re-review before generating');
const staticManifest=deepFreeze(JSON.parse(staticBytes));
const isStatic=input=>input.deploymentTarget==='release-static';
const releaseFor=input=>isStatic(input)?staticManifest:manifest;

const types = Object.freeze(['Executor','HybridVoting','DirectDemocracyVoting','MembershipAuthority','ParticipationToken','TaskManager']);
const zero=v.zeroAddress, zeroHash=v.zeroHash, emptyHash=v.keccak256('0x');
const staticTypes=Object.freeze([...types,'QuickJoin','PaymentManager']);
const beaconSlot='0x'+(BigInt(v.keccak256(v.toHex('eip1967.proxy.beacon')))-1n).toString(16).padStart(64,'0');
const countersSlot='0x'+(BigInt(v.keccak256(v.toHex('poa.taskmanager.storage')))+5n).toString(16).padStart(64,'0');
const RPCS=['https://gnosis-rpc.publicnode.com','https://rpc.gnosischain.com'];
const deployABI=require('../../src/abi/OrgDeployerNew.json');
const paymasterABI=require('../../src/abi/PaymasterHub.json');
const abi=v.parseAbi([
 'function orgOf(bytes32) view returns(address,uint32,bool,bool)',
 'function getRoleHat(bytes32,uint256) view returns(uint256)',
 'function getTopHat(bytes32) view returns(uint256)',
 'function contractOf(bytes32) view returns(address,address,bool,address)',
 'function proxyOf(bytes32,bytes32) view returns(address)',
 'function getBeaconById(bytes32) view returns(address)','function factories() view returns(address,address,address)',
 'function registry() view returns(address)','function getLatestImplementation(string) view returns(address)','function getImplementation(string,string) view returns(address)',
 'function implementation() view returns(address)','function owner() view returns(address)','function pendingOwner() view returns(address)',
 'function mode() view returns(uint8)','function mirrorBeacon() view returns(address)','function staticImplementation() view returns(address)',
 'function allowedCaller() view returns(address)','function pendingCallerChange() view returns(address,uint256,uint256)',
 'function paused() view returns(bool)','function membershipAuthority() view returns(address)','function executor() view returns(address)',
 'function orgId() view returns(bytes32)','function subjectCount() view returns(uint256)',
 'function memberCount(uint256) view returns(uint256)','function isMember(uint256,address) view returns(bool)',
 'function userSubjects(address) view returns(uint256[])','function subjectDefaultAllow(uint256) view returns(bool)',
 'struct SubjectInfo { uint8 kind; string name; bytes32 metadataCID; string imageURI; uint32 maxMembers; bool exists; }',
 'function getSubject(uint256) view returns(SubjectInfo)',
 'function getPerm(uint256,bytes32,bytes32) view returns(uint256)',
 'struct ManagerConfig { uint256 managerSubject; uint8 caps; uint32 delaySecs; }','function getManagerConfig(uint256) view returns(ManagerConfig)',
 'function vouchConfig(uint256) view returns(uint32,uint256,uint64)',
 'function proposalsCount() view returns(uint256)','function thresholdPct() view returns(uint8)','function quorum() view returns(uint32)',
 'function bindingTiming() view returns(uint32,uint32,uint32)',
 'function classIdOfIndex(uint256) view returns(uint256)','function classSubjectOf(uint256) view returns(uint256)',
 'struct ClassConfig { uint8 strategy; uint8 slicePct; bool quadratic; uint256 minBalance; address asset; uint256[] hatIds; }',
 'function getClasses() view returns(ClassConfig[])',
 'function totalSupply() view returns(uint256)','function taskManager() view returns(address)','function educationHub() view returns(address)','function requestCounter() view returns(uint256)','function getLensData(uint8,bytes) view returns(bytes)',
 'function issuanceLimits() view returns(uint256,uint256,uint256)','function bountyReserves(address) view returns(uint256,bool)',
 'function getLiquidity() view returns(bool,uint256,uint256,uint256)',
 'function pin(address)','function checkedCall(address,bytes,bytes32)',
 'function setIssuanceLimits(uint256,uint256)','function reconcileBountyReserves(uint48)',
 'function setBindingTiming(uint32,uint32,uint32)',
 'event OrgDeployed(bytes32 indexed orgId,address indexed executor,address hybridVoting,address directDemocracyVoting,address quickJoin,address participationToken,address taskManager,address educationHub,address paymentManager,address membershipAuthority,uint256 adminSubjectId,uint256[] roleSubjectIds)'
]);
function fail(msg){throw new Error(msg);}
function must(value,msg){if(!value)fail(msg);}
function same(a,b){return String(a).toLowerCase()===String(b).toLowerCase();}
function address(x){must(typeof x==='string'&&v.isAddress(x)&&!same(x,zero),'Expected nonzero public address');return v.getAddress(x);}
function hex32(x,label){must(typeof x==='string'&&/^0x[0-9a-fA-F]{64}$/.test(x)&&!same(x,zeroHash),`Invalid ${label}`);return x.toLowerCase();}
function keys(obj,expected,label){must(obj&&typeof obj==='object'&&!Array.isArray(obj),`Expected ${label} object`);must(Object.keys(obj).length===expected.length&&expected.every(k=>Object.hasOwn(obj,k)),`Unexpected/missing ${label} fields (public data only)`);}
function boundedInt(x,min,max,label){must(Number.isInteger(x)&&x>=min&&x<=max,`Invalid ${label}; expected ${min}–${max}`);return x;}
function amount(x,label){must(typeof x==='string'&&/^[1-9]\d{0,19}$/.test(x),`Invalid decimal ${label}`);return BigInt(x);}
function validateInput(x){
 const fields=['orgId','genesisTxHash','founder','agents','roleName','threshold','maxMembers','vouchQuorum','bootstrapVoteMinutes','epochCap','maxAward','bindingTiming'];
 if(x&&Object.hasOwn(x,'deploymentTarget')){
  fields.push('deploymentTarget');
  must(x.deploymentTarget==='release-static'||x.deploymentTarget==='current-mirror','Unknown reviewed deployment target; no fallback');
 }
 keys(x,fields,'plan input');
 const founder=address(x.founder);must(Array.isArray(x.agents)&&x.agents.length===3,'Exactly three public agents required');const agents=x.agents.map(address);
 must(new Set(agents.map(a=>a.toLowerCase())).size===3&&!agents.some(a=>same(a,founder)),'Founder and seats must be distinct');
 must(typeof x.roleName==='string'&&x.roleName.length>0&&x.roleName.length<=64,'Role name required');
 const threshold=boundedInt(x.threshold,51,51,'Argus II runtime threshold');
 const maxMembers=boundedInt(x.maxMembers,5,5,'Argus II runtime seat capacity');
 const vouchQuorum=boundedInt(x.vouchQuorum,2,2,'Argus II runtime vouch quorum');
 const epochCap=amount(x.epochCap,'epochCap'), maxAward=amount(x.maxAward,'maxAward');
 must(epochCap<=3n*10n**18n&&maxAward<=10n**18n&&maxAward<=epochCap,'Outside tested issuance limit envelope');
 let timing=null;
 if(x.bindingTiming!==null){keys(x.bindingTiming,['minimumVoteMinutes','reviewDelaySeconds','executionWindowSeconds'],'timing');timing=[
 boundedInt(x.bindingTiming.minimumVoteMinutes,10,1440,'minimum vote minutes'),
 boundedInt(x.bindingTiming.reviewDelaySeconds,0,86400,'review delay seconds'),
 boundedInt(x.bindingTiming.executionWindowSeconds,600,86400,'finite execution window seconds')];}
 must(!isStatic(x)||timing!==null,'Direct Static setup requires explicit finite binding timing');
 return {...x,orgId:hex32(x.orgId,'orgId'),genesisTxHash:hex32(x.genesisTxHash,'genesis tx hash'),founder,agents,threshold,maxMembers,vouchQuorum,epochCap,maxAward,timing,
 bootstrapVoteMinutes:boundedInt(x.bootstrapVoteMinutes,10,1440,'bootstrap vote minutes')};
}
const stringify=x=>JSON.stringify(x,(_,a)=>typeof a==='bigint'?a.toString():a);
const encode=(fn,args=[])=>v.encodeFunctionData({abi,functionName:fn,args});
const decode=(fn,data)=>v.decodeFunctionResult({abi,functionName:fn,data});
const packedContract=(orgId,type)=>v.keccak256(v.encodePacked(['bytes32','bytes32'],[orgId,v.keccak256(v.toHex(type))]));
const permKey=(tag,name)=>'0x'+((BigInt(tag)<<248n)|(BigInt(v.keccak256(v.toHex(name)))>>8n)).toString(16).padStart(64,'0');
const boolWord=(1n<<255n)|1n, maskWord=(1n<<255n)|7n;
const MAX_RESPONSE_BYTES=2*1024*1024;
async function readBoundedResponse(r){
 const claimed=r.headers.get('content-length');if(claimed!==null)must(Number(claimed)<=MAX_RESPONSE_BYTES,'RPC response exceeds byte limit');
 must(r.body,'RPC response body absent');const reader=r.body.getReader();const decoder=new TextDecoder('utf-8',{fatal:true});
 let size=0,text='';
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;must(size<=MAX_RESPONSE_BYTES,'RPC response exceeds byte limit');text+=decoder.decode(value,{stream:true});}text+=decoder.decode();return JSON.parse(text);}
 catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
}
function makeRPC(url,fetchImpl=fetch){
 must(RPCS.includes(url),'Only the two explicitly reviewed read-only public RPCs are supported');
 let id=0,active=0;const queue=[];const safe=new Set(['eth_chainId','eth_getBlockByNumber','eth_getCode','eth_getBalance','eth_getStorageAt','eth_getTransactionReceipt','eth_getTransactionByHash','eth_call']);
 return async(method,params=[])=>{
  must(safe.has(method),'Non-read RPC forbidden');
  if(active>=4)await new Promise(resolve=>queue.push(resolve));else active++;
  try {const requestId=++id,r=await fetchImpl(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:requestId,method,params}),signal:AbortSignal.timeout(45000)});
  must(r.ok,'RPC HTTP error '+r.status);const obj=await readBoundedResponse(r);must(obj&&obj.jsonrpc==='2.0'&&obj.id===requestId,'Mismatched JSON-RPC response identity');must(!obj.error&&obj.result!==undefined,'RPC '+method+' failed');return obj.result;}
  finally {const next=queue.shift();if(next)next();else active--;}
 };
}
function requireNoSponsor(pm,admin,reviewedRelease=manifest){
 const cfg=pm?.genesisConfig,o=pm?.onchain,f=pm?.financials;
 must(pm&&same(pm.hub,reviewedRelease.paymasterHub.proxy)&&cfg&&BigInt(cfg.operatorRoleIndex)>=1n&&cfg.autoWhitelistContracts===false&&['maxFeePerGas','maxPriorityFeePerGas','maxCallGas','maxVerificationGas','maxPreVerificationGas','defaultBudgetCapPerEpoch','defaultBudgetEpochLen'].every(k=>BigInt(cfg[k])===0n),'Unexpected genesis sponsor configuration');
 must(o&&String(o.adminHatId)===String(admin)&&BigInt(o.operatorHatId)===0n&&Number(o.registeredAt)>0&&f&&BigInt(f.deposited)===0n&&BigInt(f.spent)===0n&&BigInt(f.solidarityUsedThisPeriod)===0n,'Unexpected paymaster operator/funds');
 must(pm.accountBudgets?.length===3&&[pm.roleBudget,...pm.accountBudgets].every(x=>x&&BigInt(x.capPerEpoch)===0n&&BigInt(x.usedInEpoch)===0n&&Number(x.epochLen)===0),'Unexpected sponsored role/account budget');
}
// Verify actual active and registered implementations as well as bytecode, not a
// Graph version label. This is an Argus genesis gate, not global upgrade tooling.
async function collectStaticRelease(rpc,block){
 const at=block.number,m=staticManifest;
 const call=async(to,fn,args=[])=>decode(fn,await rpc('eth_call',[{to,data:encode(fn,args)},at]));
 const hash=async a=>{const bytecode=await rpc('eth_getCode',[a,at]);must(bytecode!=='0x','Reviewed release bytecode missing');return v.keccak256(bytecode);};
 const registry=await call(m.manager,'registry');
 must(same(registry,m.implementationRegistry),'Implementation registry changed');
 const roots=await Promise.all(Object.entries(m.activeRoots).map(async ([name,expected])=>{
  const root=await call(m.manager,'getBeaconById',[v.keccak256(v.toHex(name))]);
  must(same(root,expected.root),'Reviewed root changed: '+name);
  const [active,latest,registered]=await Promise.all([call(root,'implementation'),call(registry,'getLatestImplementation',[name]),call(registry,'getImplementation',[name,expected.version])]);
  must([active,latest,registered].every(a=>same(a,expected.implementation)),'Reviewed release not fully active/registered for '+name);
  return {name,root,implementation:active,version:expected.version};
 }));
 const code=await Promise.all(Object.entries(m.candidateCode).map(async ([name,x])=>{
  const runtimeHash=await hash(x.address);must(same(runtimeHash,x.runtimeHash),'Reviewed candidate runtime changed: '+name);return {name,address:x.address,runtimeHash};
 }));
 const factoryAddresses=await call(m.deployer,'factories');
 const factories=await Promise.all(m.factoryPointers.map(async (f,i)=>{
  const address=factoryAddresses[i],runtimeHash=await hash(address);must(same(address,f.address)&&same(runtimeHash,f.runtimeHash),'Reviewed factory not active: '+f.name);return {name:f.name,address,runtimeHash};
 }));
 for(const [name,x] of Object.entries(m.sharedDependencies)){
  const slot=await rpc('eth_getStorageAt',[x.proxy,beaconSlot,at]);
  must(same('0x'+slot.slice(-40),x.root),'Reviewed shared proxy binding changed: '+name);
 }
 const [initialized,claims,solidarity,deposit]=await call(m.paymasterHub.proxy,'getLiquidity');
 must(initialized&&deposit>=claims+solidarity,'Reviewed PaymasterHub liquidity migration incomplete or underbacked; static genesis cannot register');
 return {registry,roots,code,factories,liquidity:{initialized,claims,solidarity,deposit}};
}
function requireStaticReleaseEvidence(f){
 const m=staticManifest;
 must(f&&same(f.registry,m.implementationRegistry)&&f.roots?.length===Object.keys(m.activeRoots).length&&f.code?.length===Object.keys(m.candidateCode).length&&f.factories?.length===m.factoryPointers.length,'Missing complete activated release evidence');
 must(Object.entries(m.activeRoots).every(([name,x],i)=>{const r=f.roots[i];return r.name===name&&same(r.root,x.root)&&same(r.implementation,x.implementation)&&r.version===x.version;}),'Unreviewed active root evidence');
 must(Object.entries(m.candidateCode).every(([name,x],i)=>{const c=f.code[i];return c.name===name&&same(c.address,x.address)&&same(c.runtimeHash,x.runtimeHash);}), 'Unreviewed candidate code evidence');
 must(m.factoryPointers.every((x,i)=>{const r=f.factories[i];return r.name===x.name&&same(r.address,x.address)&&same(r.runtimeHash,x.runtimeHash);}), 'Unreviewed factory evidence');
 must(f.liquidity?.initialized===true&&BigInt(f.liquidity.deposit)>=BigInt(f.liquidity.claims)+BigInt(f.liquidity.solidarity),'Paymaster liquidity migration incomplete or underbacked');
}
// Collect reads at exactly one canonical block; only public chain data.
async function collect(rpc,block,input){
 const manifest=releaseFor(input),types=isStatic(input)?staticTypes:module.exports.types,forbidden=new Set(manifest.forbiddenSharedAddresses);
 const at=block.number;const orgId=input.orgId;
 const release=isStatic(input)?await collectStaticRelease(rpc,block):undefined;
 const call=async(to,fn,args=[])=>decode(fn,await rpc('eth_call',[{to,data:encode(fn,args)},at]));
 const codeHash=async a=>{const code=await rpc('eth_getCode',[a,at]);must(code!=='0x','Missing bytecode at '+a);return v.keccak256(code);};
 for(const [type,expected] of Object.entries(manifest.sharedDependencies)){
  const [root,slot,implHash]=await Promise.all([call(manifest.manager,'getBeaconById',[v.keccak256(v.toHex(type))]),rpc('eth_getStorageAt',[expected.proxy,beaconSlot,at]),codeHash(expected.implementation)]);
  must(same(root,expected.root)&&same('0x'+slot.slice(-40),root)&&same(await call(root,'implementation'),expected.implementation)&&same(implHash,expected.runtimeHash),'Shared release dependency changed: '+type);
 }
 const factoryAddresses=await call(manifest.deployer,'factories');
 const sharedFactories=await Promise.all(manifest.factoryPointers.map(async (f,i)=>{
   const address=factoryAddresses[i],runtimeHash=await codeHash(address);
   must(same(address,f.address)&&same(runtimeHash,f.runtimeHash),'Deployer factory pointer/runtime changed: '+f.name);
   return {name:f.name,address,runtimeHash};
 }));
 const receipt=await rpc('eth_getTransactionReceipt',[input.genesisTxHash]);
 must(receipt&&same(receipt.transactionHash,input.genesisTxHash)&&BigInt(receipt.status)===1n&&BigInt(receipt.blockNumber)<=BigInt(at),'Genesis receipt absent, failed, or not finalized');
 must(same(receipt.from,input.founder)&&same(receipt.to,manifest.deployer),'Genesis sender/deployer mismatch');
 const tx=await rpc('eth_getTransactionByHash',[input.genesisTxHash]);
 must(tx&&same(tx.hash,input.genesisTxHash)&&same(tx.from,input.founder)&&same(tx.to,manifest.deployer)&&same(tx.blockHash,receipt.blockHash)&&same(tx.blockNumber,receipt.blockNumber)&&BigInt(tx.value)===0n&&tx.input?.slice(0,10).toLowerCase()==='0x972034ae','Genesis transaction was not the exact zero-value deployFullOrg');

 const receiptBlock=await rpc('eth_getBlockByNumber',[receipt.blockNumber,false]);
 must(same(receiptBlock.hash,receipt.blockHash),'Genesis receipt not canonical');
 const genesisParams=v.decodeFunctionData({abi:deployABI,data:tx.input}).args[0];
 must(same(genesisParams.orgId,orgId)&&same(genesisParams.registryAddr,manifest.accountRegistry)&&same(genesisParams.deployerAddress,input.founder)&&genesisParams.autoUpgrade===!isStatic(input)&&genesisParams.roles.length===1&&genesisParams.groups.length===0&&!genesisParams.passkeyEnabled&&!genesisParams.educationHubConfig.enabled&&genesisParams.bootstrap.projects.length===0&&genesisParams.bootstrap.tasks.length===0,'Unexpected genesis deployment payload');
 const matches=[];
 for(const log of receipt.logs??[]){if(!same(log.address,manifest.deployer))continue;try{const e=v.decodeEventLog({abi,data:log.data,topics:log.topics});if(e.eventName==='OrgDeployed')matches.push(e.args);}catch{}}
 must(matches.length===1&&same(matches[0].orgId,orgId),'Expected exactly one matching canonical OrgDeployed');
 const event=matches[0];must(event.roleSubjectIds.length===1&&same(event.educationHub,zero),'Genesis roles or optional modules not as reviewed');
 const reg=manifest.registry;
 const [registered,admin,role]=await Promise.all([call(reg,'orgOf',[orgId]),call(reg,'getTopHat',[orgId]),call(reg,'getRoleHat',[orgId,0n])]);
 const expectedProxy={Executor:event.executor,HybridVoting:event.hybridVoting,DirectDemocracyVoting:event.directDemocracyVoting,MembershipAuthority:event.membershipAuthority,ParticipationToken:event.participationToken,TaskManager:event.taskManager,QuickJoin:event.quickJoin,PaymentManager:event.paymentManager};
 must(registered[3]===true&&registered[2]===false&&same(registered[0],event.executor),'Genesis not complete or wrong executor');
 must(Number(registered[1])===8,'Unexpected org contract count (expected six core + QuickJoin + PaymentManager)');
 must(admin===event.adminSubjectId&&role===event.roleSubjectIds[0]&&admin!==role,'Authority subjects ambiguous');
 const modules=await Promise.all(types.map(async type=>{
  const target=manifest.modules[type],typeId=v.keccak256(v.toHex(type));
  const [proxy,record,sharedRoot]=await Promise.all([call(reg,'proxyOf',[orgId,typeId]),call(reg,'contractOf',[packedContract(orgId,type)]),call(manifest.manager,'getBeaconById',[typeId])]);
  must(same(proxy,expectedProxy[type])&&same(record[0],proxy),'Registry module/proxy mismatch '+type);
  must(same(sharedRoot,target.root)&&record[2]===!isStatic(input),'Unexpected canonical root or genesis registry mode '+type);
  const slot=await rpc('eth_getStorageAt',[proxy,beaconSlot,at]);
  const beacon=address('0x'+slot.slice(-40));
  must(same(record[1],beacon)&&!same(beacon,sharedRoot),'Local beacon ambiguous '+type);
  const [owner,pendingOwner,mode,mirror,implementation,rootImpl,currentHash,candidateHash,beaconCodeHash,proxyCode]=await Promise.all([
    call(beacon,'owner'),call(beacon,'pendingOwner'),call(beacon,'mode'),call(beacon,'mirrorBeacon'),call(beacon,'implementation'),call(sharedRoot,'implementation'),codeHash(target.current),codeHash(target.candidate),codeHash(beacon),rpc('eth_getCode',[proxy,at])
  ]);
  const staticImplementation=isStatic(input)?await call(beacon,'staticImplementation'):undefined;
  must(same(owner,event.executor)&&same(pendingOwner,zero)&&Number(mode)===(isStatic(input)?1:0)&&same(mirror,sharedRoot)&&same(beaconCodeHash,isStatic(input)?target.localBeaconRuntimeHash:manifest.localBeaconRuntimeHash)&&(!isStatic(input)||same(staticImplementation,target.candidate)),'Nonfresh/foreign/unknown beacon '+type);
  // OZ BeaconProxy's compiled runtime has one 32-byte immutable local beacon address.
  // Verify the exact reviewed runtime template after normalizing ONLY that address.
  const proxyParts=proxyCode.toLowerCase().split('0'.repeat(24)+beacon.slice(2).toLowerCase());
  must(proxyParts.length===2,'Unexpected proxy beacon immutable reference '+type);
  const proxyCodeHash=v.keccak256(proxyCode),normalProxyHash=v.keccak256(proxyParts.join('0'.repeat(64)));
  must(same(normalProxyHash,manifest.normalizedLocalProxyRuntimeHash),'Unknown proxy runtime template '+type);

  must(same(implementation,target.current)&&same(rootImpl,target.current)&&same(currentHash,target.currentHash)&&same(candidateHash,target.candidateHash),'Runtime changed; re-review release '+type);
  return {type,proxy,beacon,beaconCodeHash,proxyCodeHash,normalProxyHash,owner,pendingOwner,registryRecordedOwner:record[3],mode:Number(mode),sharedRoot,rootImpl,currentHash,candidate:target.candidate,candidateHash,version:target.candidateVersion,...(isStatic(input)?{staticImplementation,registryAutoUpgrade:record[2]}:{})};
 }));
 must(new Set(modules.flatMap(m=>[m.proxy.toLowerCase(),m.beacon.toLowerCase()])).size===types.length*2&&modules.every(m=>!forbidden.has(m.proxy.toLowerCase())&&!forbidden.has(m.beacon.toLowerCase())),'Duplicate or shared module proxy/beacon');
 const E=event.executor,H=event.hybridVoting,D=event.directDemocracyVoting,A=event.membershipAuthority,T=event.taskManager,P=event.participationToken;
 must(!input.agents.some(a=>same(a,E)),'Executor cannot be its own independent agent seat');
 const [owner,caller,pending,ep,ea,ap,ae,ao,count,as,rs,mcAdmin,mcRole,adminMember,roleDefault,vc,supply,hc,dc,ht,dt,hq,dq,hp,dp,he,de,ha,da,classes,classId,timing,packed,folders,creators,organizers,tmExecutor,tmAuthority,executorBalance,tmBalance]=await Promise.all([
 call(E,'owner'),call(E,'allowedCaller'),call(E,'pendingCallerChange'),call(E,'paused'),call(E,'membershipAuthority'),
 call(A,'paused'),call(A,'executor'),call(A,'orgId'),call(A,'subjectCount'),call(A,'getSubject',[admin]),call(A,'getSubject',[role]),call(A,'memberCount',[admin]),call(A,'memberCount',[role]),call(A,'isMember',[admin,E]),call(A,'subjectDefaultAllow',[role]),call(A,'vouchConfig',[role]),call(P,'totalSupply'),
 call(H,'proposalsCount'),call(D,'proposalsCount'),call(H,'thresholdPct'),call(D,'thresholdPct'),call(H,'quorum'),call(D,'quorum'),call(H,'paused'),call(D,'paused'),call(H,'executor'),call(D,'executor'),call(H,'membershipAuthority'),call(D,'membershipAuthority'),call(H,'getClasses'),call(H,'classIdOfIndex',[0n]),call(H,'bindingTiming'),
 rpc('eth_getStorageAt',[T,countersSlot,at]),call(T,'getLensData',[10,'0x']),call(T,'getLensData',[5,'0x']),call(T,'getLensData',[11,'0x']),call(T,'getLensData',[4,'0x']),call(T,'getLensData',[12,'0x']),rpc('eth_getBalance',[E,at]),rpc('eth_getBalance',[T,at])
 ]);
 must(same(owner,zero)&&same(caller,H)&&same(pending[0],zero)&&!ep&&same(ea,A),'Executor custody/pause/pending rotation mismatch');
 must(!ap&&same(ae,E)&&same(ao,orgId)&&count===2n,'Unexpected authority/custody/subjects');
 must(as.exists&&Number(as.kind)===0&&as.name==='ADMIN'&&mcAdmin===1n&&adminMember&&rs.exists&&Number(rs.kind)===0&&rs.name===input.roleName&&Number(rs.maxMembers)===input.maxMembers&&mcRole===3n&&!roleDefault,'Exact closed seat/admin policy mismatch');
 must(Number(vc[0])===input.vouchQuorum&&(input.vouchQuorum===0||vc[1]===role),'Unexpected vouching configuration');
 for(const agent of input.agents){const [member,subjects]=await Promise.all([call(A,'isMember',[role,agent]),call(A,'userSubjects',[agent])]);must(member&&subjects.length===1&&subjects[0]===role,'Agent seats differ from approved public addresses');}
 const [adminDefault,adminManager,roleManager]=await Promise.all([call(A,'subjectDefaultAllow',[admin]),call(A,'getManagerConfig',[admin]),call(A,'getManagerConfig',[role])]);
 must(!adminDefault&&[adminManager,roleManager].every(m=>m.managerSubject===0n&&Number(m.caps)===0&&Number(m.delaySecs)===0),'Unexpected admin/default/delegated manager grants');
 const founderSubjects=await call(A,'userSubjects',[input.founder]);must(founderSubjects.length===0&&!await call(A,'isMember',[role,input.founder])&&!await call(A,'isMember',[admin,input.founder]),'Founder has authority seat');
 const [tmMask,hvCreate,ddCreate,ddVote,ptMember,ptApprove,qj,payCreate,subjectRename,eduCreate,eduMember]=await Promise.all([
 call(A,'getPerm',[role,permKey(1,'poa.perm.tm.perms'),zeroHash]),
 ...['poa.perm.hv.create','poa.perm.dd.create','poa.perm.dd.vote','poa.perm.pt.member','poa.perm.pt.approve','poa.perm.qj.autojoin','poa.perm.pay.create','poa.perm.subject.rename','poa.perm.edu.create','poa.perm.edu.member'].map(k=>call(A,'getPerm',[role,permKey(0,k),zeroHash]))
 ]);
 must(tmMask===maskWord&&hvCreate===boolWord&&ddCreate===boolWord&&ddVote===boolWord&&ptMember===boolWord&&ptApprove===0n&&qj===0n&&payCreate===0n&&subjectRename===0n&&eduCreate===0n&&eduMember===0n,'Agent permit mask differs from reviewed genesis');
 must(hc===0n&&dc===0n&&!hp&&!dp&&Number(ht)===input.threshold&&Number(dt)===input.threshold&&Number(hq)===2&&Number(dq)===2,'Nonfresh/paused/unapproved governance policy');
 must(same(he,E)&&same(de,E)&&same(ha,A)&&same(da,A),'Governor links mismatch');
 must(classes.length===1&&Number(classes[0].strategy)===0&&Number(classes[0].slicePct)===100&&!classes[0].quadratic&&classes[0].minBalance===0n&&same(classes[0].asset,zero),'Expected one 100% direct class');
 const subject=classId===0n?0n:await call(H,'classSubjectOf',[classId]);
 must((subject===role&&(classes[0].hatIds.length===0||(classes[0].hatIds.length===1&&classes[0].hatIds[0]===role)))||(subject===0n&&classes[0].hatIds.length===1&&classes[0].hatIds[0]===role),'Unexpected voting electorate');
 must(timing.every(x=>Number(x)===0),'Unexpected preexisting timing policy; review instead of replacing');
 // Layout is bound to exact reviewed active TM v9 codehash above. Slot 5 packs counts
 // nextTaskId (48), nextProjectId (48), then Executor. This rejects even deleted historical work.
 must(BigInt(packed)===(BigInt(E)<<96n),'Task/project counters not pristine or layout mismatch');
 const decodeLens=(type,data)=>v.decodeAbiParameters([{type}],data)[0];
 must(same(decodeLens('bytes32',folders),zeroHash)&&decodeLens('uint256[]',creators).length===0&&decodeLens('uint256[]',organizers).length===0,'Unexpected folders/project or organizer grants');
 must(same(decodeLens('address',tmExecutor),E)&&same(decodeLens('address',tmAuthority),A),'Task manager links mismatch');
 must(supply===0n&&BigInt(executorBalance)===0n&&BigInt(tmBalance)===0n,'Nonempty PT supply or known native treasury balance');
 const [tokenExecutor,tokenTask,tokenEdu,tokenAuth,tokenRequests]=await Promise.all([call(P,'executor'),call(P,'taskManager'),call(P,'educationHub'),call(P,'membershipAuthority'),call(P,'requestCounter')]);must(same(tokenExecutor,E)&&same(tokenTask,T)&&same(tokenEdu,zero)&&same(tokenAuth,A)&&tokenRequests===0n,'Token module links/requests mismatch');
 const ph=manifest.paymasterHub;
 const [phRoot,phSlot,phHash]=await Promise.all([call(manifest.manager,'getBeaconById',[v.keccak256(v.toHex('PaymasterHub'))]),rpc('eth_getStorageAt',[ph.proxy,beaconSlot,at]),codeHash(ph.implementation)]);
 must(same(phRoot,ph.root)&&same('0x'+phSlot.slice(-40),phRoot)&&same(await call(phRoot,'implementation'),ph.implementation)&&same(phHash,ph.runtimeHash),'Shared paymaster dependency changed');
 const pmRead=async(name,args)=>v.decodeFunctionResult({abi:paymasterABI,functionName:name,data:await rpc('eth_call',[{to:ph.proxy,data:v.encodeFunctionData({abi:paymasterABI,functionName:name,args})},at])});
 const roleKey=v.keccak256(v.encodePacked(['uint8','bytes32'],[1,'0x'+role.toString(16).padStart(64,'0')]));
 const accountKeys=input.agents.map(x=>v.keccak256(v.encodePacked(['uint8','bytes32'],[0,'0x'+x.slice(2).toLowerCase().padStart(64,'0')])));
 const [pmOnchain,financials,roleBudget,...accountBudgets]=await Promise.all([pmRead('getOrgConfig',[orgId]),pmRead('getOrgFinancials',[orgId]),pmRead('getBudget',[orgId,roleKey]),...accountKeys.map(k=>pmRead('getBudget',[orgId,k]))]);
 const paymaster={hub:ph.proxy,genesisConfig:genesisParams.paymasterConfig,onchain:pmOnchain,financials,roleBudget,accountBudgets};
 requireNoSponsor(paymaster,admin,manifest);
 const staticState=isStatic(input)?{issuance:await call(P,'issuanceLimits'),bountyReserves:await call(T,'bountyReserves',[zero])}:undefined;
 if(isStatic(input))must(staticState.issuance.every(x=>x===0n)&&staticState.bountyReserves[0]===0n&&staticState.bountyReserves[1]===true,'Static genesis is not zero-issued and fresh-accounting ready');
 const facts={block:{number:at,hash:block.hash,timestamp:block.timestamp},genesis:{hash:input.genesisTxHash,txValue:tx.value,selector:tx.input.slice(0,10),block:receipt.blockNumber,executor:E,orgId,admin,role,quickJoin:event.quickJoin,paymentManager:event.paymentManager},modules,sharedFactories,paymaster,
  fresh:{subjectCount:count,adminMemberCount:mcAdmin,roleMemberCount:mcRole,proposalCount:hc,ddProposalCount:dc,taskCounterSlot:countersSlot,packedCounters:packed,tokenSupply:supply,executorBalance,tmBalance,threshold:ht,quorum:hq,timing,roleName:rs.name,roleMaxMembers:rs.maxMembers,vouch:vc,tmMask:tmMask.toString(),extraPerms:[ptApprove,qj,payCreate,subjectRename,eduCreate,eduMember],adminDefault,managerConfigs:[adminManager,roleManager],tokenLinks:{executor:tokenExecutor,taskManager:tokenTask,educationHub:tokenEdu,membershipAuthority:tokenAuth,requestCounter:tokenRequests},classSubject:subject,hatIds:classes[0].hatIds}};
 if(isStatic(input)){facts.release=release;facts.staticState=staticState;}
 return facts;
}
function makePlan(input,facts){
 const manifest=releaseFor(input),types=isStatic(input)?staticTypes:module.exports.types,forbidden=new Set(manifest.forbiddenSharedAddresses);
 must(facts&&facts.genesis&&facts.modules?.length===types.length,'Verified complete module facts required');
 if(isStatic(input)){
  requireStaticReleaseEvidence(facts.release);
  const s=facts.staticState;
  must(input.timing&&s?.issuance?.length===3&&s.issuance.every(x=>BigInt(x)===0n)&&s.bountyReserves?.length===2&&BigInt(s.bountyReserves[0])===0n&&s.bountyReserves[1]===true,'Missing zero-issued, fresh-accounting Static genesis evidence');
 }
 must(same(facts.genesis.orgId,input.orgId)&&same(facts.genesis.hash,input.genesisTxHash)&&BigInt(facts.genesis.txValue)===0n&&facts.genesis.selector==='0x972034ae'&&types.every((type,i)=>facts.modules[i].type===type),'Module order/org mismatch');
 const executor=address(facts.genesis.executor),f=facts.fresh;
 requireNoSponsor(facts.paymaster,facts.genesis.admin,manifest);
 must(facts.sharedFactories?.length===3&&manifest.factoryPointers.every((x,i)=>facts.sharedFactories[i].name===x.name&&same(facts.sharedFactories[i].address,x.address)&&same(facts.sharedFactories[i].runtimeHash,x.runtimeHash)),'Unsigned plan refused: shared factory changed');
 must(f&&BigInt(f.subjectCount)===2n&&BigInt(f.adminMemberCount)===1n&&BigInt(f.roleMemberCount)===3n&&BigInt(f.proposalCount)===0n&&BigInt(f.ddProposalCount)===0n&&BigInt(f.tokenSupply)===0n&&BigInt(f.executorBalance)===0n&&BigInt(f.tmBalance)===0n&&BigInt(f.packedCounters)===(BigInt(executor)<<96n)&&Number(f.threshold)===input.threshold&&Number(f.quorum)===2&&f.roleName===input.roleName&&Number(f.roleMaxMembers)===input.maxMembers&&f.timing?.length===3&&f.timing.every(x=>Number(x)===0)&&Number(f.vouch?.[0])===2&&String(f.vouch?.[1])===String(facts.genesis.role)&&BigInt(f.vouch?.[2])===0n&&((String(f.classSubject)===String(facts.genesis.role)&&f.hatIds?.length<=1&&(f.hatIds.length===0||String(f.hatIds[0])===String(facts.genesis.role)))||(BigInt(f.classSubject)===0n&&f.hatIds?.length===1&&String(f.hatIds[0])===String(facts.genesis.role)))&&BigInt(f.tmMask)===maskWord&&f.extraPerms?.length===6&&f.extraPerms.every(x=>BigInt(x)===0n)&&f.adminDefault===false&&f.managerConfigs?.length===2&&f.managerConfigs.every(m=>BigInt(m.managerSubject)===0n&&Number(m.caps)===0&&Number(m.delaySecs)===0),'Unsigned plan refused: incomplete or nonfresh facts');
 must(same(facts.modules[0].proxy,executor)&&new Set(facts.modules.flatMap(m=>[address(m.proxy).toLowerCase(),address(m.beacon).toLowerCase()])).size===types.length*2&&facts.modules.every(m=>!forbidden.has(m.proxy.toLowerCase())&&!forbidden.has(m.beacon.toLowerCase())),'Unsigned plan refused: duplicate or foreign/shared module identities');
 const calls=[],actions=[];
 function checked(target,fn,args,detail){const data=encode(fn,args);calls.push({target:executor,value:'0',data:encode('checkedCall',[target,data,emptyHash])});actions.push({target,method:fn,args,detail,innerCalldata:data,expectedReturnHash:emptyHash});}
 for(const m of facts.modules){const reviewed=manifest.modules[m.type];must(m.mode===(isStatic(input)?1:0)&&(!isStatic(input)||(m.registryAutoUpgrade===false&&same(m.staticImplementation,reviewed.candidate)))&&same(m.owner,executor)&&same(m.pendingOwner,zero)&&same(m.beaconCodeHash,isStatic(input)?reviewed.localBeaconRuntimeHash:manifest.localBeaconRuntimeHash)&&same(m.normalProxyHash,manifest.normalizedLocalProxyRuntimeHash)&&same(m.sharedRoot,reviewed.root)&&!same(m.beacon,m.sharedRoot)&&same(m.rootImpl,reviewed.current)&&same(m.currentHash,reviewed.currentHash)&&same(m.candidate,reviewed.candidate)&&same(m.candidateHash,reviewed.candidateHash),'Refusing unreviewed/mutated module '+m.type);if(!isStatic(input))checked(m.beacon,'pin',[reviewed.candidate],`Pin only this organization’s ${m.type} local beacon to ${reviewed.candidateVersion}`);}
 const by=Object.fromEntries(facts.modules.map(m=>[m.type,m.proxy]));
 must(f.tokenLinks&&same(f.tokenLinks.executor,executor)&&same(f.tokenLinks.taskManager,by.TaskManager)&&same(f.tokenLinks.educationHub,zero)&&same(f.tokenLinks.membershipAuthority,by.MembershipAuthority)&&BigInt(f.tokenLinks.requestCounter)===0n,'Unsigned plan refused: token links/requests mismatch');
 checked(by.ParticipationToken,'setIssuanceLimits',[input.epochCap,input.maxAward],'Seven-day PT cap and delegated award cap; not a compute payment');
 if(!isStatic(input))checked(by.TaskManager,'reconcileBountyReserves',[10n],'Fresh zero-task reserve scan (bounded 10)');
 if(input.timing)checked(by.HybridVoting,'setBindingTiming',input.timing,'Binding minimum vote, review delay, finite execution window; future ballots only');
 const title=isStatic(input)?'Set Argus II issuance and governance timing':'Pin Argus II reviewed local modules',description=(isStatic(input)?'Direct Static genesis: already pinned reviewed modules, bounded participation issuance and finite binding timing':'Reviewed fresh-org hardening: six own beacons only, bounded participation issuance, zero-state task accounting'+(input.timing?', finite binding timing':''))+'. No shared roots, no treasury grants, no funds, no compute charges. Reject is an empty batch.';
 const args=['vote','create','--chain','100','--org',input.orgId,'--type','hybrid','--name',title,'--description',description,'--duration',String(input.bootstrapVoteMinutes),'--options','Approve,Reject','--calls',stringify(calls)];
 return {status:'UNSIGNED_REVIEW_ONLY',chainId:100,releaseSource:manifest.sourceCommit,...(isStatic(input)?{deploymentTarget:'release-static',release:facts.release,staticState:facts.staticState}:{}),anchor:facts.block,genesis:facts.genesis,fresh:facts.fresh,modules:facts.modules,sharedFactories:facts.sharedFactories,paymaster:facts.paymaster,actions,calls,batches:[calls,[]],bindingTiming:input.timing,liveTransportTimingReadyAfterVerifiedExecution:input.timing!==null,
  cliArgs:args,warning:'DO NOT submit automatically. Refresh this plan against both finalized RPCs immediately before an approved submission. The CLI invocation signs a real transaction and may pin metadata; independent member votes and explicit owner launch authorization required.'};
}
async function readTwoFinalized(collector,{operatorSources}={}){
 // Existing public checks remain for the legacy explicit workflow. An
 // independent/local-only invocation has no public fallback or retry.
 const policy=operatorSources===undefined?undefined:owned.validatePolicy(operatorSources);
 must(policy||!owned.independentEnv(),'Local-only setup requires explicit --operator-sources with two owned full nodes; no public fallback');
 const readers=policy?policy.sources.map(x=>owned.makeOwnedRPC(x)):RPCS.map(url=>makeRPC(url));
 const tags=await Promise.all(readers.map(async r=>{
  const id=await r('eth_chainId');
  if(policy)owned.requireOwnedGenesis(id,await r('eth_getBlockByNumber',['0x0',false]));
  const block=await r('eth_getBlockByNumber',['finalized',false]);
  if(policy)owned.verifiedBlock(block);
  return [id,block];
 }));
 must(tags.every(([id,b])=>BigInt(id)===100n&&b?.hash),'Wrong chain or finalized tag absent');
 const at=BigInt(tags[0][1].number)<BigInt(tags[1][1].number)?tags[0][1].number:tags[1][1].number;
 const blocks=await Promise.all(readers.map(r=>r('eth_getBlockByNumber',[at,false])));
 must(blocks.every(b=>b?.hash)&&same(blocks[0].hash,blocks[1].hash),'Providers disagree on finalized block');
 let reviewed;
 if(policy){
  reviewed=owned.verifiedBlock(blocks[0]);
  must(BigInt(reviewed.number)>=BigInt(staticManifest.observedBlock)&&reviewed.number===BigInt(at).toString()&&JSON.stringify(reviewed)===JSON.stringify(owned.verifiedBlock(blocks[1])),'Independent nodes disagree on exact finalized execution header');
  for(let i=0;i<tags.length;i++)if(BigInt(tags[i][1].number)===BigInt(at))
   must(JSON.stringify(owned.verifiedBlock(tags[i][1]))===JSON.stringify(reviewed),'Finalized tag differs from canonical block');
 }
 const results=await Promise.all(readers.map((r,i)=>collector(r,blocks[i])));
 const anchors=await Promise.all(readers.map(r=>r('eth_getBlockByNumber',[at,false])));must(anchors.every(b=>b&&same(b.hash,blocks[0].hash)),'Finalized anchor changed during collection');
 if(policy)must(anchors.every(b=>JSON.stringify(owned.verifiedBlock(b))===JSON.stringify(reviewed)),'Finalized execution header changed during collection');
 must(stringify(results[0])===stringify(results[1]),'Two providers disagree on exact fresh state; refuse');
 return {anchor:blocks[0],facts:results[0],...(policy?{rpcPolicy:policy,executionAnchor:{...reviewed,provenance:'operator-independent:'+policy.policyDigest}}:{})};
}
async function prepare(raw,options){
 const input=validateInput(raw);
 const {facts,rpcPolicy}=await readTwoFinalized((r,b)=>collect(r,b,input),options);
 return {...makePlan(input,facts),...(rpcPolicy?{rpcPolicy}:{})};
}
async function checkStaticRelease(options){
 const {anchor,facts,rpcPolicy,executionAnchor}=await readTwoFinalized(collectStaticRelease,options);requireStaticReleaseEvidence(facts);
 return {status:'STATIC_RELEASE_READ_ONLY_VERIFIED',chainId:100,source:staticManifest.sourceCommit,anchor:{number:anchor.number,hash:anchor.hash,timestamp:anchor.timestamp},release:facts,...(rpcPolicy?{rpcPolicy,executionAnchor}:{}),note:'Argus-relevant release roots, registered versions, factories and candidate bytecode verified. Not approval to activate, deploy or spend; refresh immediately before actual approved static genesis.'};
}
function readPublicInput(file){
 // Refuse hidden, non-JSON, symlink/hardlinked or oversized inputs without
 // printing their contents. JSON.parse's native error may include secret bytes.
 must(typeof file==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,126}\.json$/i.test(path.basename(file)),'Use a visible public JSON input file');
 try{const st=fs.lstatSync(file);must(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.size<=65536,'Unsafe public input');return JSON.parse(fs.readFileSync(file,'utf8'));}
 catch{fail('Public setup input is not a readable small regular JSON file; never provide a credential file');}
}
function parseCli(argv){
 const {parseArgs}=require('node:util');
 const usage='Usage: node prepare-argus2-pin-plan.cjs --check-static-release <new-report.json> OR <public-input.json> <new-unsigned-plan.json> [--operator-sources <owned-source-policy.json>]';
 let p;try{p=parseArgs({args:argv,strict:true,allowPositionals:true,tokens:true,options:{'check-static-release':{type:'string'},'operator-sources':{type:'string'},help:{type:'boolean'}}});}catch{fail(usage);}
 const names=p.tokens.filter(x=>x.kind==='option').map(x=>x.name);must(new Set(names).size===names.length,usage);
 if(p.values.help){must(argv.length===1,usage);return {help:usage};}
 const release=p.values['check-static-release'];
 must(release?p.positionals.length===0:p.positionals.length===2,usage);
 const sources=p.values['operator-sources'];
 return {release:!!release,input:release?undefined:p.positionals[0],out:release??p.positionals[1],options:sources?{operatorSources:owned.readPolicy(sources)}:{}};
}
if(require.main===module){
 (async()=>{
  const args=parseCli(process.argv.slice(2));if(args.help){console.log(args.help);return;}
  const plan=args.release?await checkStaticRelease(args.options):await prepare(readPublicInput(args.input),args.options);
  fs.writeFileSync(args.out,JSON.stringify(plan,(_,x)=>typeof x==='bigint'?x.toString():x,2)+'\n',{flag:'wx',mode:0o600});
  console.log('Unsigned plan prepared; no signing, pinning, voting or transaction performed.');
 })().catch(e=>{console.error('Refused:',e.message);process.exitCode=1});
}
module.exports={validateInput,collect,makePlan,prepare,checkStaticRelease,readTwoFinalized,collectStaticRelease,requireStaticReleaseEvidence,makeRPC,manifest,staticManifest,encode,decode,types,staticTypes,beaconSlot,countersSlot,permKey,abi,parseCli};
