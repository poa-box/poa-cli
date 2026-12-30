import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { ethers } from 'ethers';
import { createState,newConfig,PERSONAS,loadState,genesis,digest,exportState,importState } from '../../scripts/argus2/state.mjs';
import { FixtureProvider } from '../../scripts/argus2/providers.mjs';
import { run } from '../../scripts/argus2/runner.mjs';
import { replay } from '../../scripts/argus2/cooperative.mjs';
import { runCooperativeWithTransport } from '../../scripts/argus2/transport-run.mjs';
import { validateLiveManifest,manifestApproval,verifyRpcUrl,ScopedRpc,requireReviewedLocalProxyRuntime,requireDirectSetupReceipt } from '../../scripts/argus2/live-scope.mjs';
import { makeLiveTransport,checkLiveProfiles } from '../../scripts/argus2/live-transport.mjs';
import { confirmedEnvelope,validateEvidence } from '../../scripts/argus2/live-evidence.mjs';
import { REVIEWED_RELEASE } from '../../scripts/argus2/reviewed-release.mjs';
const addr=n=>'0x'+n.toString(16).padStart(40,'0'),hash=n=>'0x'+n.toString(16).padStart(64,'0');
const T=Date.UTC(2026,11,28,0,0,0);
function template({withGraph=false,graphRecipe={version:1,brainMemoryVersion:1,researchToolsVersion:1},addresses}={}){
 const config=newConfig({identities:PERSONAS.slice(0,3).map(([id,persona],i)=>({id,persona,address:addresses?.[i]??addr(100+i)})),limits:{maxProjects:1,maxActions:16},...(withGraph?{researchLoop:graphRecipe}:{})});
 const cp=genesis(config),binding=n=>({proxy:addr(n),proxyCodeHash:hash(n),beacon:addr(n+1),beaconCodeHash:hash(n+1),implementation:addr(n+2),implementationCodeHash:hash(n+2)});
 const m={version:1,purpose:'argus2-bounded-research',releaseSource:REVIEWED_RELEASE.source,configHash:cp.configHash,runId:cp.config.runId,chainId:31337,rpc:'http://127.0.0.1:8545/',genesisHash:hash(900),orgId:hash(901),registry:binding(1),modules:Object.fromEntries(['authority','taskManager','voting','directVoting','executor','token'].map((x,i)=>[x,binding(10+i*3)])),actors:Object.fromEntries(config.actors.map((a,i)=>[a.id,{address:a.address,profile:'/isolated/actor'+i+'/.env',initialNonce:'0'}])),
  limits:{notBeforeMs:T-1000,expiresAtMs:T+3600_000,maxActions:16,maxProjects:1,taskPayoutRaw:'1000000000000000000',maxTxGas:2_000_000,voteExecuteGas:1_500_000,maxFeePerGasWei:'3000000000',maxPriorityFeePerGasWei:'1000000000',maxTotalGasWei:'100000000000000000',maxActorGasWei:'20000000000000000',confirmations:1},metadataPolicy:'fixed-labels-and-digest-only-no-publication',bootstrapFinalizations:[],issuance:{epoch:String(Math.floor(T/604800000)),epochCapRaw:'10000000000000000000',delegatedCapRaw:'2000000000000000000',initialUsedRaw:'0'}};
 return {cp,m};
}
const valid=(m,cp)=>validateLiveManifest(m,cp,{test:true,now:T});
test('live manifest pins strict scope, explicit owner digest, bounded caps and exact identity',()=>{
 const {m,cp}=template();assert.equal(valid(m,cp),m);
 assert.throws(()=>makeLiveTransport(m,{test:true}),/Explicit owner/);
 const approval=manifestApproval(m);
 assert.equal(makeLiveTransport(m,{test:true,explicitExecute:true,approveManifest:approval}).kind,'bounded-local-signed');
 const mutations=[
  ['wrong config',v=>v.configHash='1'.repeat(64)],['wrong chain',v=>v.chainId=1],
  ['unreviewed field',v=>v.other='x'],['duplicate actor profile',v=>v.actors.argus_critic.profile=v.actors.argus_researcher.profile],
  ['mismatched actor',v=>v.actors.argus_critic.address=addr(200)],['missing module',v=>delete v.modules.directVoting],
  ['over cap',v=>v.limits.taskPayoutRaw='1000000000000000001'],['action cap differs',v=>v.limits.maxActions=15],
  ['project cap differs',v=>v.limits.maxProjects=2],['excess expiry',v=>v.limits.expiresAtMs=T+90_000_000],
  ['expiry elapsed',v=>v.limits.expiresAtMs=T-1],['wrong epoch',v=>v.issuance.epoch=String(Number(v.issuance.epoch)+1)],
  ['priority exceeds max fee',v=>v.limits.maxPriorityFeePerGasWei='4000000000'],['unbounded aggregate',v=>v.limits.maxTotalGasWei='1000000000000000001'],
  ['missing reviewed vote execution gas cap',v=>delete v.limits.voteExecuteGas],['vote gas higher than max',v=>v.limits.voteExecuteGas=2_000_001],
  ['unsupported bootstrap id',v=>v.bootstrapFinalizations=[{proposalId:'1',txHash:hash(55),blockHash:hash(56)}]],
 ];
 for(const [label,mutate] of mutations){const v=structuredClone(m);mutate(v);assert.throws(()=>valid(v,cp),undefined,label);assert.notEqual(manifestApproval(v),approval);}
});
test('production scope only Gnosis with explicitly reviewed root HTTPS endpoint; read-only RPC refuses writes',async t=>{
 const {m,cp}=template({withGraph:true});
 const r=REVIEWED_RELEASE.registry;
 const main={...m,chainId:100,rpc:'https://rpc.example.org/',orgId:ethers.utils.id(cp.config.org.toLowerCase().replace(/\s+/g,'-')),genesisHash:REVIEWED_RELEASE.genesisHash,registry:{...m.registry,proxy:r.proxy,beacon:r.root,proxyCodeHash:r.proxyCodeHash,beaconCodeHash:r.beaconCodeHash,implementation:r.implementation,implementationCodeHash:r.runtimeHash},modules:Object.fromEntries(Object.entries(m.modules).map(([k,x])=>[k,{...x,implementation:REVIEWED_RELEASE.modules[k].implementation,implementationCodeHash:REVIEWED_RELEASE.modules[k].runtimeHash,beaconCodeHash:REVIEWED_RELEASE.modules[k].localBeaconRuntimeHash}])),bootstrapFinalizations:[{proposalId:'0',txHash:hash(55),blockHash:hash(56)}],issuance:{...m.issuance,epochCapRaw:'3000000000000000000',delegatedCapRaw:'1000000000000000000'},limits:{...m.limits,confirmations:12}};
 assert.equal(validateLiveManifest(main,cp,{now:T}),main);
 const wrongOrg={...main,orgId:hash(999)};assert.throws(()=>validateLiveManifest(wrongOrg,cp,{now:T}),/organization ID/);
 const wrongBeacon=structuredClone(main);wrongBeacon.modules.token.beaconCodeHash=hash(999);assert.throws(()=>validateLiveManifest(wrongBeacon,cp,{now:T}),/local beacon/);
 const wrong=structuredClone(main);wrong.modules.token.implementationCodeHash=hash(999);assert.throws(()=>validateLiveManifest(wrong,cp,{now:T}),/Unreviewed Gnosis module/);
 const foreign=structuredClone(main);foreign.registry.proxy=addr(999);assert.throws(()=>validateLiveManifest(foreign,cp,{now:T}),/registry binding/);
 const noSetup={...main,bootstrapFinalizations:[]};assert.throws(()=>validateLiveManifest(noSetup,cp,{now:T}),/setup ballot/);
 const excessive={...main,issuance:{...main.issuance,epochCapRaw:'3000000000000000001'}};assert.throws(()=>validateLiveManifest(excessive,cp,{now:T}),/phase-I/);
 const previous={...main,registry:{...main.registry,implementation:r.legacyImplementation,implementationCodeHash:r.legacyRuntimeHash},modules:Object.fromEntries(Object.entries(main.modules).map(([k,x])=>[k,{...x,beaconCodeHash:REVIEWED_RELEASE.localBeaconRuntimeHash}]))};assert.equal(validateLiveManifest(previous,cp,{now:T}),previous);
 const legacyCp=template().cp,graphless={...main,configHash:legacyCp.configHash,runId:legacyCp.config.runId};assert.throws(()=>validateLiveManifest(graphless,legacyCp,{now:T}),/graph\+brain\+research-tools recipe/);
 assert.doesNotThrow(()=>validateLiveManifest({...graphless,registry:previous.registry,modules:previous.modules},legacyCp,{now:T}));
 const oldGraphCp=template({withGraph:true,graphRecipe:{version:1,brainMemoryVersion:1}}).cp;assert.throws(()=>validateLiveManifest({...main,configHash:oldGraphCp.configHash,runId:oldGraphCp.config.runId},oldGraphCp,{now:T}),/research-tools recipe/);
 assert.throws(()=>validateLiveManifest({...main,chainId:42161},cp,{now:T}),/Gnosis/);
 assert.throws(()=>validateLiveManifest({...main,limits:{...main.limits,confirmations:1}},cp,{now:T}),/confirmation/);
 for(const url of ['https://name:secret@rpc.example.org','https://rpc.example.org/path-token','https://rpc.example.org/?x=y','http://rpc.example.org','https://localhost/'])assert.throws(()=>verifyRpcUrl(url));
 let requests=0;
 const server=http.createServer(async(req,res)=>{requests++;const parts=[];for await(const p of req)parts.push(p);const v=JSON.parse(Buffer.concat(parts));res.setHeader('content-type','application/json');res.end(JSON.stringify({jsonrpc:'2.0',id:v.id,result:'0x7a69'}));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
 const rpc=new ScopedRpc('http://127.0.0.1:'+server.address().port+'/',{test:true,deadline:Date.now()+2000});
 assert.equal(await rpc.call('eth_chainId'),'0x7a69');
 for(const method of ['eth_sendRawTransaction','eth_sendTransaction','personal_sign','evm_increaseTime','anvil_setBalance'])await assert.rejects(rpc.call(method),/allowlisted/);
 assert.equal(requests,1);
});
test('signed receipt verification independently rehashes exact type-2 envelope and recovered actor',async()=>{
 const {m}=template();
 const wallet=ethers.Wallet.createRandom(),to=addr(200);
 m.actors.argus_researcher.address=wallet.address;
 const p={actor:'argus_researcher',nonce:'0',gasLimit:'60000',maxFeePerGasWei:'3000000000',maxPriorityFeePerGasWei:'1000000000',reservedGasWei:'180000000000000'};
 const raw=await wallet.signTransaction({type:2,chainId:31337,to,data:'0x1234',value:0,nonce:0,gasLimit:p.gasLimit,maxFeePerGas:p.maxFeePerGasWei,maxPriorityFeePerGas:p.maxPriorityFeePerGasWei,accessList:[]});
 const sign=ethers.utils.parseTransaction(raw),txHash=ethers.utils.keccak256(raw),blockHash=hash(333),hex=n=>ethers.utils.hexValue(ethers.BigNumber.from(n));
 const tx={hash:txHash,from:wallet.address,to,input:'0x1234',value:'0x0',nonce:'0x0',type:'0x2',chainId:hex(31337),gas:hex(p.gasLimit),maxFeePerGas:hex(p.maxFeePerGasWei),maxPriorityFeePerGas:hex(p.maxPriorityFeePerGasWei),accessList:[],v:hex(sign.v),r:sign.r,s:sign.s,blockHash,blockNumber:'0xa'};
 const receipt={transactionHash:txHash,blockHash,blockNumber:'0xa',status:'0x1',gasUsed:hex(40000),effectiveGasPrice:hex(2000000000)};
 let changedTx=tx,changedReceipt=receipt,canonical=blockHash,tip='0xa';
 const rpc={async call(method){if(method==='eth_getTransactionReceipt')return changedReceipt;if(method==='eth_getTransactionByHash')return changedTx;if(method==='eth_getBlockByNumber')return {number:'0xa',hash:canonical};if(method==='eth_blockNumber')return tip;throw Error('unexpected');}};
 const verify=()=>confirmedEnvelope(rpc,m,p,{to,data:'0x1234'},txHash,Date.now()+10_000);
 assert.equal((await verify()).actualGasWei,'80000000000000');
 changedTx={...tx,s:hash(98)};await assert.rejects(verify);changedTx=tx;
 changedTx={...tx,nonce:'0x1'};await assert.rejects(verify,/nonce/);changedTx=tx;
 changedTx={...tx,to:addr(201)};await assert.rejects(verify,/intent/);changedTx=tx;
 canonical=hash(334);await assert.rejects(verify,/canonical/);canonical=blockHash;
 changedReceipt={...receipt,status:'0x0'};await assert.rejects(verify,/reverted/);changedReceipt=receipt;
 m.limits.confirmations=2;assert.equal(await verify(),null);tip='0xb';assert((await verify()).receipt);
});
test('owner deadline blocks inference after a slow scope check',async t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'argus2-deadline-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const dir=path.join(base,'state');createState(dir,newConfig());
 let calls=0;
 const provider={label:'never',generate:async()=>{calls++;throw Error('not called');}};
 const transport={kind:'test',syncPrefix:async()=>{await new Promise(r=>setTimeout(r,80));return {status:'verified',reason:'ok',evidence:{records:[],pending:null}};}};
 const r=await runCooperativeWithTransport(dir,provider,transport,{steps:1,ownerDeadline:Date.now()+50});
 assert.equal(r.reason,'wall-time-limit');assert.equal(calls,0);assert.equal(loadState(dir).events.length,0);
});
test('pending live evidence reservation and portability blocks standalone inference',async t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'argus2-evidence-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const {cp,m}=template({withGraph:true}),dir=path.join(base,'state');createState(dir,cp.config);
 await run(dir,new FixtureProvider(),{steps:1});
 const state=loadState(dir),event=state.events.find(x=>x.type==='action.applied'),a=event.data.action;
 const pending={kind:a.kind,actor:a.actor,project:a.project,eventHash:event.hash,nonce:'0',gasLimit:'100000',maxFeePerGasWei:'3000000000',maxPriorityFeePerGasWei:'1000000000',reservedGasWei:'300000000000000',built:{tx:{to:m.modules.voting.proxy,data:'0x1234',value:'0x0'}},computedHash:hash(123)};
 const e={version:1,configHash:state.configHash,binding:manifestApproval(m),records:[],pending};
 assert.equal(validateEvidence(e,state,m).total,300000000000000n);
 assert.throws(()=>validateEvidence({...e,pending:{...pending,nonce:'1'}},state,m),/nonce/);
 assert.throws(()=>validateEvidence({...e,pending:{...pending,reservedGasWei:'0'}},state,m),/reservation/);
 fs.writeFileSync(path.join(dir,'live-chain-evidence.json'),JSON.stringify({...e,checksum:digest(e)}),{mode:0o600});
 await assert.rejects(run(dir,new FixtureProvider(),{steps:1}),/Live-bound/);
 const file=path.join(base,'export.json'),restored=path.join(base,'restored');await exportState(dir,file);importState(file,restored,replay);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(restored,'live-chain-evidence.json'))),{...e,checksum:digest(e)});
 await assert.rejects(run(restored,new FixtureProvider(),{steps:1}),/Live-bound/);
});

test('operator live CLI requires independent chain and hosted-data/cost consent before any RPC',async t=>{
 const {spawnSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const {selectLiveProvider}=await import('../../scripts/argus2/live-provider.mjs');
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'argus2-dual-consent-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const wallets=[0,1,2].map(()=>ethers.Wallet.createRandom());
 const {cp,m}=template({withGraph:true,addresses:wallets.map(w=>w.address)}),dir=path.join(base,'state');createState(dir,cp.config);
 const now=Date.now(),epoch=BigInt(Math.floor(now/604800000)),expiry=Math.min(now+60_000,Number((epoch+1n)*604800000n-1n));
 m.chainId=100;m.rpc='https://127.0.0.1:1/';m.limits.confirmations=12;m.limits.notBeforeMs=now-1000;m.limits.expiresAtMs=expiry;m.issuance.epoch=epoch.toString();
 const reviewed=REVIEWED_RELEASE.registry;
 m.genesisHash=REVIEWED_RELEASE.genesisHash;m.orgId=ethers.utils.id(cp.config.org.toLowerCase().replace(/\s+/g,'-'));Object.assign(m.registry,{proxy:reviewed.proxy,beacon:reviewed.root,proxyCodeHash:reviewed.proxyCodeHash,beaconCodeHash:reviewed.beaconCodeHash,implementation:reviewed.implementation,implementationCodeHash:reviewed.runtimeHash});
 for(const [k,x] of Object.entries(REVIEWED_RELEASE.modules))Object.assign(m.modules[k],{implementation:x.implementation,implementationCodeHash:x.runtimeHash,beaconCodeHash:x.localBeaconRuntimeHash});
 for(const [i,id] of Object.keys(m.actors).entries()){
  const h=path.join(fs.realpathSync(base),id);fs.mkdirSync(h,{mode:0o700});
  m.actors[id].profile=path.join(h,'.env');
  fs.writeFileSync(m.actors[id].profile,`POP_PRIVATE_KEY=${wallets[i].privateKey}
POP_ADDRESS=${wallets[i].address}
POP_ORG_ID=${m.orgId}
POP_DEFAULT_CHAIN=100
`,{mode:0o600});
 }
 m.bootstrapFinalizations=[{proposalId:'0',txHash:hash(55),blockHash:hash(56)}];m.issuance.epochCapRaw='3000000000000000000';m.issuance.delegatedCapRaw='1000000000000000000';
 // Reserved loopback port and preloaded mock fetch: no actual network
 // operation is allowed in this test. The marker proves the coordinator
 // reached its first read-only scope check, NOT that it contacted a chain.
 const manifest=path.join(base,'manifest.json'),preload=path.join(base,'no-io.mjs');
 fs.writeFileSync(manifest,JSON.stringify(m),{mode:0o600});
 fs.writeFileSync(preload,"globalThis.fetch=async()=>{process.stdout.write('TEST_RPC_ATTEMPT\\n');throw new Error('No network in test');};\n",{mode:0o600});
 const cli=fileURLToPath(new URL('../../scripts/argus2/live-cli.mjs',import.meta.url));
 const common=['--import',preload,cli,'run','--state',dir,'--manifest',manifest,'--provider','remote-http','--endpoint','https://127.0.0.1:1/v1/chat/completions','--model','fixture-model','--steps','1'];
 const env={PATH:'/usr/bin:/bin',HOME:base,LANG:'C.UTF-8',ARGUS_PROVIDER_API_KEY:'fake-test-only-bearer-1234567890'};
 const invoke=(flags,extra={})=>spawnSync(process.execPath,[...common,...flags],{env:{...env,...extra},encoding:'utf8',timeout:20000});
 const approval=manifestApproval(m),missingChain=invoke(['--allow-external-inference']);
 assert.equal(missingChain.status,1);assert(!missingChain.stdout.includes('TEST_RPC_ATTEMPT'));assert(!fs.existsSync(path.join(dir,'live-chain-evidence.json')));
 const missingHosted=invoke(['--execute-reviewed',approval]);
 assert.equal(missingHosted.status,1);assert(!missingHosted.stdout.includes('TEST_RPC_ATTEMPT'));assert(!fs.existsSync(path.join(dir,'live-chain-evidence.json')));
 const inheritedWallet=invoke(['--execute-reviewed',approval,'--allow-external-inference'],{POP_PRIVATE_KEY:'not-a-real-key'});
 assert.equal(inheritedWallet.status,1);assert(!inheritedWallet.stdout.includes('TEST_RPC_ATTEMPT'));assert(!fs.existsSync(path.join(dir,'live-chain-evidence.json')));
 for(const readonly of ['1','TRUE']){
  const r=invoke(['--execute-reviewed',approval,'--allow-external-inference'],{POP_READONLY:readonly});
  assert.equal(r.status,1);assert(!r.stdout.includes('TEST_RPC_ATTEMPT'));assert(!fs.existsSync(path.join(dir,'live-chain-evidence.json')));
 }
 const checkProfiles=()=>spawnSync(process.execPath,['--import',preload,cli,'check-profiles','--state',dir,'--manifest',manifest],{env:{...env,POP_READONLY:'1',POP_PRIVATE_KEY:'unrelated-parent-only'},encoding:'utf8',timeout:15000});
 const checked=checkProfiles();assert.equal(checked.status,0);assert.equal(JSON.parse(checked.stdout).status,'local-profiles-verified');
 assert(!checked.stdout.includes('TEST_RPC_ATTEMPT')&&!checked.stdout.includes(base));
 assert(!wallets.some(w=>checked.stdout.includes(w.privateKey)||checked.stderr.includes(w.privateKey)));
 const wrongProfile=m.actors.argus_critic.profile;
 fs.chmodSync(wrongProfile,0o644);
 const blocked=checkProfiles();assert.equal(blocked.status,1);assert.equal(JSON.parse(blocked.stdout).status,'local-profiles-blocked');
 fs.chmodSync(wrongProfile,0o600);
 assert(!fs.existsSync(path.join(dir,'live-chain-evidence.json')));
 const both=invoke(['--execute-reviewed',approval,'--allow-external-inference']);
 assert.equal(both.status,1);assert.match(both.stdout,/TEST_RPC_ATTEMPT/);assert.equal(loadState(dir).events.length,0);
 assert(!both.stdout.includes(env.ARGUS_PROVIDER_API_KEY)&&!both.stderr.includes(env.ARGUS_PROVIDER_API_KEY));
 assert.throws(()=>selectLiveProvider({provider:'fixture'}),/requires explicit/);
 assert.throws(()=>selectLiveProvider({provider:'local-http',endpoint:'http://127.0.0.1:1/v1/chat/completions',model:'test','allow-external-inference':true}),/only permitted/);
 const local=selectLiveProvider({endpoint:'http://127.0.0.1:1/v1/chat/completions',model:'test'});assert.equal(local.label,'local-http:test');
});

test('reviewed local proxy template rejects mutated bytecode or a second/wrong beacon reference',()=>{
 // Actual normalized BeaconProxy runtime from the verified Gnosis source block;
 // only the immutable address is varied in this pure fixture.
 const template='0x60806040819052635c60da1b60e01b81526020906004817f00000000000000000000000000000000000000000000000000000000000000006001600160a01b03165afa801560a2575f901560d1575060203d602011609c575b601f19601f820116608001906080821067ffffffffffffffff83111760885760849160405260800160ad565b60d1565b634e487b7160e01b5f52604160045260245ffd5b503d6058565b6040513d5f823e3d90fd5b602090607f19011260cd576080516001600160a01b038116810360cd5790565b5f80fd5b5f8091368280378136915af43d5f803e1560e9573d5ff35b3d5ffdfea164736f6c6343000821000a';
 assert.equal(ethers.utils.keccak256(template),REVIEWED_RELEASE.normalizedLocalProxyRuntimeHash);
 const beacon=addr(777),word='0'.repeat(24)+beacon.slice(2),code=template.replace('0'.repeat(64),word);
 assert.doesNotThrow(()=>requireReviewedLocalProxyRuntime(code,beacon));
 for(const bad of ['0x61'+code.slice(4),code+word,template])assert.throws(()=>requireReviewedLocalProxyRuntime(bad,beacon),/template/);
 assert.throws(()=>requireReviewedLocalProxyRuntime(code,addr(778)),/template/);
});

test('direct setup receipt requires approved index, both canonical batches and exact issuance/timing effects',()=>{
 const mod={voting:addr(101),executor:addr(102),token:addr(103)},I=ethers.utils.Interface;
 const hv=new I(['event Winner(uint256 indexed id,uint256 indexed winningIdx,bool valid,bool executed,uint64 timestamp)','event ProposalExecuted(uint256 indexed id,uint256 indexed winningIdx,uint256 numCalls)','event BindingTimingSet(uint32 minimumVoteMinutes,uint32 reviewDelaySeconds,uint32 executionWindowSeconds)']);
 const ex=new I(['event BatchExecuted(uint256 indexed proposalId,uint256 calls)']),pt=new I(['event IssuanceLimitsSet(uint256 epochCap,uint256 delegatedAwardCap)']);
 const log=(address,iface,name,args)=>({address,...iface.encodeEventLog(iface.getEvent(name),args)});
 const receipt={logs:[log(mod.voting,hv,'Winner',[0,0,true,true,123]),log(mod.voting,hv,'ProposalExecuted',[0,0,2]),log(mod.executor,ex,'BatchExecuted',[0,2]),log(mod.token,pt,'IssuanceLimitsSet',[3,1]),log(mod.voting,hv,'BindingTimingSet',[10,60,3600])]};
 const issuance={epochCapRaw:'3',delegatedCapRaw:'1'},timing=[10,60,3600];
 assert.doesNotThrow(()=>requireDirectSetupReceipt(receipt,mod,'0',issuance,timing));
 for(const [i,bad] of [[0,log(mod.voting,hv,'Winner',[0,1,true,true,123])],[1,log(mod.voting,hv,'ProposalExecuted',[0,0,3])],[2,log(mod.executor,ex,'BatchExecuted',[0,1])],[3,log(mod.token,pt,'IssuanceLimitsSet',[4,1])],[4,log(mod.voting,hv,'BindingTimingSet',[10,0,3600])]]){
  const r=structuredClone(receipt);r.logs[i]=bad;assert.throws(()=>requireDirectSetupReceipt(r,mod,'0',issuance,timing),/Direct Static setup/);
 }
 const missing=structuredClone(receipt);missing.logs.pop();assert.throws(()=>requireDirectSetupReceipt(missing,mod,'0',issuance,timing));
});

test('offline actor profile readiness validates all real disposable keys, paths, bindings and journals without state mutation',async t=>{
 const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'argus2-profile-ready-')));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const wallets=[0,1,2].map(()=>ethers.Wallet.createRandom());
 const {cp,m}=template({withGraph:true,addresses:wallets.map(w=>w.address)});
 const dir=path.join(base,'state');createState(dir,cp.config);
 const now=Date.now(),epoch=BigInt(Math.floor(now/604800000));
 m.limits.notBeforeMs=now-1000;m.limits.expiresAtMs=Math.min(now+120_000,Number((epoch+1n)*604800000n-1n));m.issuance.epoch=epoch.toString();
 for(const [i,id] of Object.keys(m.actors).entries()){
  const home=path.join(base,id);fs.mkdirSync(home,{mode:0o700});
  const profile=path.join(home,'.env');m.actors[id].profile=profile;
  fs.writeFileSync(profile,`POP_PRIVATE_KEY=${wallets[i].privateKey}\nPOP_ADDRESS=${wallets[i].address}\nPOP_ORG_ID=${m.orgId}\nPOP_DEFAULT_CHAIN=31337\n`,{mode:0o600});
 }
 const run=()=>checkLiveProfiles(dir,m,{test:true,deadline:Date.now()+15_000});
 const good=await run();
 assert.equal(good.status,'local-profiles-verified');assert.equal(good.actors.length,3);
 const before=JSON.stringify(loadState(dir));
 const [first,second]=Object.keys(m.actors),profile=m.actors[first].profile,home=path.dirname(profile),original=fs.readFileSync(profile,'utf8');
 const expected=async(stage)=>{
  const result=await run();assert.equal(result.status,'local-profiles-blocked');assert.deepEqual(result.actors[0],{id:first,status:'blocked',stage});
  assert.equal(result.actors[1].id,second);assert.equal(result.actors[1].status,'ready');
  for(const w of wallets){assert(!JSON.stringify(result).includes(w.privateKey));}
  assert(!JSON.stringify(result).includes(base));
 };
 const hardlink=path.join(home,'alias');
 fs.linkSync(profile,hardlink);await expected('profile');fs.unlinkSync(hardlink);
 fs.writeFileSync(profile,original+'#'+'x'.repeat(65537)+'\n');await expected('profile');fs.writeFileSync(profile,original);
 fs.renameSync(profile,hardlink);fs.symlinkSync(hardlink,profile);await expected('profile');fs.unlinkSync(profile);fs.renameSync(hardlink,profile);
 fs.chmodSync(profile,0o644);await expected('profile');fs.chmodSync(profile,0o600);
 fs.writeFileSync(profile,original.replace('31337','100'));await expected('profile');
 fs.writeFileSync(profile,original+'POP_READONLY=true\n');await expected('profile');
 fs.writeFileSync(profile,original.replace(wallets[0].privateKey,wallets[1].privateKey));await expected('key');
 fs.writeFileSync(profile,original.replace(m.orgId,hash(902)));await expected('profile');
 fs.writeFileSync(profile,original);fs.mkdirSync(path.join(home,'submissions'),{mode:0o700});
 const journal=path.join(home,'submissions','31337-'+wallets[0].address.toLowerCase()+'.json');
 fs.writeFileSync(journal,'invalid journal',{mode:0o600});await expected('journal');
 const terminal={version:2,scope:{chainId:31337,accountAddress:wallets[0].address,intentKey:hash(12),sessionKey:hash(13),contextKey:hash(14)},ownerId:'fixture',attemptId:'fixture',revision:1,phase:'aborted'};
 fs.writeFileSync(journal,JSON.stringify({...terminal,scope:{...terminal.scope,chainId:100}}));await expected('journal');
 fs.writeFileSync(journal,JSON.stringify({...terminal,scope:{...terminal.scope,accountAddress:wallets[1].address}}));await expected('journal');
 fs.writeFileSync(journal,JSON.stringify(terminal));assert.equal((await run()).status,'local-profiles-verified');
 const journalAlias=journal+'.alias';
 fs.linkSync(journal,journalAlias);await expected('journal');fs.unlinkSync(journalAlias);
 fs.renameSync(journal,journalAlias);fs.symlinkSync(journalAlias,journal);await expected('journal');fs.unlinkSync(journal);fs.renameSync(journalAlias,journal);
 const submissionsDir=path.dirname(journal),submissionsAlias=submissionsDir+'.alias';
 fs.renameSync(submissionsDir,submissionsAlias);fs.symlinkSync(submissionsAlias,submissionsDir);await expected('journal');fs.unlinkSync(submissionsDir);fs.renameSync(submissionsAlias,submissionsDir);
 fs.symlinkSync(submissionsDir,journal+'.lock');await expected('journal');fs.unlinkSync(journal+'.lock');
 fs.unlinkSync(journal);fs.rmdirSync(submissionsDir);
 assert.equal((await run()).status,'local-profiles-verified');
 assert.equal(JSON.stringify(loadState(dir)),before);assert(!fs.existsSync(path.join(dir,'live-chain-evidence.json')));
 assert(!Object.values(m.actors).some(a=>fs.existsSync(path.join(path.dirname(a.profile),'submissions'))));
});
