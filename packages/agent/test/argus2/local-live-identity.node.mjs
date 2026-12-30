import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ethers } from 'ethers';
import { newConfig,genesis,PERSONAS } from '../../scripts/argus2/state.mjs';
import { REVIEWED_RELEASE as release } from '../../scripts/argus2/reviewed-release.mjs';
import { makeLiveRpc,verifyLiveChainIdentity,pinLiveRpc,validateLiveManifest,manifestApproval,verifyLocalTransport,assertLocalIdentityFresh } from '../../scripts/argus2/live-scope.mjs';
import { REVIEWED_LIGHT_REVISION } from '../../scripts/argus2/local-live-rpc.mjs';
import { LocalGnosisRpc } from '../../scripts/argus2/local-gnosis-rpc.mjs';

const hash=n=>'0x'+BigInt(n).toString(16).padStart(64,'0'),addr=n=>'0x'+BigInt(n).toString(16).padStart(40,'0'),hex=n=>'0x'+BigInt(n).toString(16);
const now=Date.now(),sec=Math.floor(now/1000);
const head={number:'0x3e8',hash:hash(1000),stateRoot:hash(2000),timestamp:hex(sec-10),baseFeePerGas:'0x3b9aca00'};
const finalized={number:'0x3ca',hash:hash(970),stateRoot:hash(1970),timestamp:hex(sec-160),baseFeePerGas:head.baseFeePerGas};
const anchor={number:'0x3c6',hash:hash(966),stateRoot:hash(1966),timestamp:hex(sec-180),baseFeePerGas:head.baseFeePerGas};
const transport={mode:'local-light',clientRevision:REVIEWED_LIGHT_REVISION,checkpointRoot:hash(9999),anchor:{number:'966',hash:anchor.hash,stateRoot:anchor.stateRoot,timestamp:String(sec-180),provenance:'operator-independent:fixture-source-digest'}};
const localManifest=(rpc='http://127.0.0.1:8545')=>({version:2,chainId:100,rpc,transport:structuredClone(transport),genesisHash:release.genesisHash});
const missing=(code='state-unavailable')=>e=>e?.code===code;
function fullManifest(rpc){return {...localManifest(rpc),transport:{mode:'local-full',provenance:'operator-owned:fixture-source'}};}
function approvedManifest(rpc){
 const c=newConfig({identities:PERSONAS.slice(0,3).map(([id,persona],i)=>({id,persona,address:addr(100+i)})),limits:{maxProjects:1,maxActions:16},researchLoop:{version:1,brainMemoryVersion:1,researchToolsVersion:1}}),cp=genesis(c);
 const r=release.registry;
 const registry={proxy:r.proxy,proxyCodeHash:r.proxyCodeHash,beacon:r.root,beaconCodeHash:r.beaconCodeHash,implementation:r.implementation,implementationCodeHash:r.runtimeHash};
 const modules=Object.fromEntries(Object.entries(release.modules).map(([k,x],i)=>[k,{proxy:addr(20+i*2),proxyCodeHash:hash(20+i*2),beacon:addr(21+i*2),beaconCodeHash:x.localBeaconRuntimeHash,implementation:x.implementation,implementationCodeHash:x.runtimeHash}]));
 const m={...localManifest(rpc),purpose:'argus2-bounded-research',releaseSource:release.source,configHash:cp.configHash,runId:c.runId,orgId:ethers.utils.id(c.org.toLowerCase().replace(/\s+/g,'-')),registry,modules,actors:Object.fromEntries(c.actors.map((a,i)=>[a.id,{address:a.address,profile:'/no-profile-read/actor'+i+'/.env',initialNonce:'0'}])),
 limits:{notBeforeMs:now-1000,expiresAtMs:Math.min(now+60_000,(Math.floor(now/604800000)+1)*604800000-1),maxActions:16,maxProjects:1,taskPayoutRaw:'1000000000000000000',maxTxGas:2_000_000,voteExecuteGas:1_500_000,maxFeePerGasWei:'3000000000',maxPriorityFeePerGasWei:'1000000000',maxTotalGasWei:'100000000000000000',maxActorGasWei:'20000000000000000',confirmations:12},metadataPolicy:'fixed-labels-and-digest-only-no-publication',bootstrapFinalizations:[{proposalId:'0',txHash:hash(37),blockHash:anchor.hash,blockNumber:'966',transactionIndex:'0'}],issuance:{epoch:String(Math.floor(now/604800000)),epochCapRaw:'3000000000000000000',delegatedCapRaw:'1000000000000000000',initialUsedRaw:'0'}};
 return {m,cp};
}
async function fixture(t){
 const calls=[],opts={};let active=0,peak=0;
 const server=http.createServer(async(req,res)=>{
  active++;peak=Math.max(peak,active);
  try{
   if(opts.redirect){calls.push({method:'redirect'});res.writeHead(302,{Location:opts.redirect});return res.end();}
   res.setHeader('Content-Type','application/json');
   if(req.url==='/status'&&req.method==='GET'){
    calls.push({method:'status'});
    const s={startupStage:opts.unready?'bootstrap':'running',rpcInitialized:!opts.unready,latest:{blockNumber:1000,blockHash:head.hash,fresh:!opts.stale},finalized:{blockNumber:970,blockHash:opts.badFinality?hash(71):finalized.hash,fresh:!opts.staleFinality}};
    return res.end(JSON.stringify(s));
   }
   assert.equal(req.url,'/');assert.equal(req.method,'POST');
   const parts=[];for await(const b of req)parts.push(b);const {method,params,id}=JSON.parse(Buffer.concat(parts));calls.push({method,params});
   const result=value=>res.end(JSON.stringify({jsonrpc:'2.0',id,result:value})),err=(code,message)=>res.end(JSON.stringify({jsonrpc:'2.0',id,error:{code,message}}));
   if(method==='eth_chainId')return result(opts.wrongChain?'0x1':'0x64');
   if(method==='web3_clientVersion')return result(opts.badVersion?'unknown':'Nethermind/v2.4.0-preview+c753f37f/fixture-linux-x64');
   if(method==='eth_syncing')return result(opts.syncing?{}:false);
   if(method==='net_peerCount')return result(opts.noPeers?'0x0':'0x2');
   if(method==='eth_getHeaderByNumber'||method==='eth_getBlockByNumber'){
    const n=params[0];
    if(n==='0x0'){
     if(opts.wrongGenesis)return result({number:'0x0',hash:hash(99)});
     if(opts.genesisError)return err(-32602,'Not a history-unavailable response');
     if(opts.genesis)return result({number:'0x0',hash:release.genesisHash});
     return err(-32001,'History pruned');
    }
    if(n===anchor.number&&opts.noAnchor)return err(-32001,'History pruned');
    const h=n===head.number||n==='latest'?head:n===finalized.number||n==='finalized'?finalized:n===anchor.number?anchor:null;
    if(h===null)return err(-32001,'History unavailable');
    if(n===anchor.number&&opts.badAnchor)return result({...h,hash:hash(91)});
    if(n===anchor.number&&opts.anchorTimestamp!==undefined){
     opts.onAnchorRead?.();
     return result({...h,timestamp:hex(opts.anchorTimestamp)});
    }
    if(n===head.number&&opts.reorgAfterHead&&calls.filter(q=>q.method==='eth_getHeaderByNumber'&&q.params?.[0]===head.number).length>=2)return result({...head,hash:hash(1122)});
    if(method==='eth_getBlockByNumber'&&params[1]===true)return result({...h,transactions:[]});
    return result(h);
   }
   if(method==='eth_getBlockReceipts')return result([]);
   if(method==='eth_getTransactionCount')return result('0x0');
   if(method==='eth_call')return result('0x1234');
   if(method==='eth_estimateGas')return result('0x186a0');
   if(method==='eth_getStorageAt')return result(hash(10));
   if(method==='eth_getBalance')return result('0x10');
   if(method==='eth_sendRawTransaction')return result(hash(84)); // Fixture relay acknowledgement ONLY, no external sends.
   throw Error('unexpected RPC: '+method);
  }catch(e){opts.serverError=e.message;res.statusCode=500;res.end('{}');}
  finally{active--;}
 });
 await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
 t.after(()=>{server.closeAllConnections();server.close();});
 return {server,calls,opts,url:'http://127.0.0.1:'+server.address().port,peak:()=>peak};
}

test('version-two local policy is explicit and approval digest binds transport, no test bypass',()=>{
 const {m,cp}=approvedManifest();
 assert.equal(validateLiveManifest(m,cp,{now}),m);
 const initial=manifestApproval(m);
 for(const mutate of [
   x=>x.rpc='https://public.invalid/',x=>x.rpc='http://127.1:8545',x=>x.rpc='http://2130706433:8545',x=>x.rpc='http://0x7f000001:8545',
   x=>x.rpc='http://127.0.0.1:8545/a',x=>x.rpc='http://127.0.0.1:8545/?key=secret',x=>x.rpc='http://name@127.0.0.1:8545',
   x=>x.chainId=31337,x=>x.transport.clientRevision='unreviewed',x=>x.transport.checkpointRoot=x.transport.anchor.hash,
   x=>x.transport.anchor.provenance='not-independent',x=>x.transport.anchor.timestamp='garbage',x=>delete x.transport.anchor.stateRoot,
   x=>x.transport.ephemeralOverride=true,x=>delete x.bootstrapFinalizations[0].blockNumber,x=>x.bootstrapFinalizations[0].transactionIndex='0x0',
 ]){const bad=structuredClone(m);mutate(bad);assert.throws(()=>validateLiveManifest(bad,cp,{now}));assert.notEqual(manifestApproval(bad),initial);}
 const wrong=structuredClone(m);wrong.chainId=31337;
 assert.throws(()=>validateLiveManifest(wrong,cp,{test:true,now}),missing('unsupported-local-live-manifest'));
 assert.throws(()=>makeLiveRpc(m,{test:true}),missing('unsupported-local-live-manifest'));
 const next=structuredClone(m);next.transport.anchor.provenance='operator-independent:renewed-provenance';
 assert.equal(validateLiveManifest(next,cp,{now}),next);assert.notEqual(manifestApproval(next),initial);
 assert.throws(()=>verifyLocalTransport(m,{env:{POP_GNOSIS_RPC:'http://127.0.0.1:8546'}}),missing('conflicting-endpoint'));
 assert.throws(()=>verifyLocalTransport(m,{env:{POP_RPC_URL:'https://public.invalid/'}}),missing('conflicting-endpoint'));
 const full={...m,transport:{mode:'local-full',provenance:'operator-owned:my-archival-node'}};
 assert.equal(validateLiveManifest(full,cp,{now}),full);assert.notEqual(manifestApproval(full),initial);
 assert.throws(()=>verifyLocalTransport({...full,transport:{mode:'local-full',provenance:'unverified'}}),missing('invalid-local-full-provenance'));
 const legacy={...m,version:1,rpc:'https://approved.example.org/',bootstrapFinalizations:[{proposalId:'0',txHash:m.bootstrapFinalizations[0].txHash,blockHash:anchor.hash}]};
 delete legacy.transport;assert.equal(validateLiveManifest(legacy,cp,{now}),legacy);
 assert.throws(()=>validateLiveManifest({...legacy,rpc:m.rpc},cp,{now}),/HTTPS/);
});

test('actual loopback wire proves independently pinned finalized anchor even without retained genesis',async t=>{
 const f=await fixture(t),m=localManifest(f.url),rpc=makeLiveRpc(m,{deadline:Date.now()+10_000});
 const result=await verifyLiveChainIdentity(rpc,m);
 assert.equal(result.mode,'local-light');assert.equal(result.genesisStatus,'unavailable-anchor-verified');
 assert.deepEqual(result.tip,head);assert.deepEqual(result.finalized,finalized);
 const pinned=pinLiveRpc(rpc,result.tip,m),selector={blockHash:head.hash,requireCanonical:true};
 assert.equal(pinned.localLive,true);assert.equal(pinned.localMode,'local-light');
 const tx={from:addr(100),to:addr(200),data:'0x1234',value:'0x0',gas:'0x1e8480',type:'0x2'};
 assert.equal(await pinned.call('eth_call',[tx,'latest']),'0x1234');
 assert.equal(await pinned.call('eth_estimateGas',[tx]),'0x186a0');
 assert.equal(await pinned.call('eth_getBalance',[addr(100),head.number]),'0x10');
 assert.equal(await pinned.call('eth_getStorageAt',[addr(100),hash(2),head.number]),hash(10));
 assert.equal(await pinned.call('eth_getTransactionCount',[addr(100),'pending']),'0x0');
 assert.deepEqual(await pinned.call('eth_getBlockByNumber',[anchor.number,true]),{...anchor,transactions:[]});
 assert.deepEqual(await pinned.call('eth_getBlockReceipts',[anchor.number]),[]);
 for(const name of ['eth_call','eth_estimateGas','eth_getBalance']){
  const args=f.calls.find(q=>q.method===name).params;assert.deepEqual(args[1],selector);
 }
 assert.deepEqual(f.calls.find(q=>q.method==='eth_getStorageAt').params[2],selector);
 assert.equal(f.calls.filter(q=>q.method==='eth_getBlockByNumber'&&q.params[0]==='0x0').length,1);
 assert.equal(f.calls.find(q=>q.method==='eth_getTransactionCount').params[1],'pending');
 const stable=f.calls.length;
 for(const name of ['eth_sendRawTransaction','eth_sendTransaction','personal_sign','anvil_setBalance'])await assert.rejects(pinned.call(name,['0x02aa']),missing('policy-rejected'));
 await assert.rejects(pinned.call('eth_call',[tx,'pending']),missing('policy-rejected'));
 await assert.rejects(pinned.call('eth_estimateGas',[{...tx,gas:hex(10_000_001)}]),missing('gas-cap'));
 assert.equal(f.calls.length,stable);
 assert(f.peak()<=4);
 assert.equal(f.opts.serverError,undefined);
});

test('identity fails closed on unavailable, contradictory, stale or reorged evidence',async t=>{
 const f=await fixture(t),m=localManifest(f.url);
 const probe=(manifest=m)=>verifyLiveChainIdentity(makeLiveRpc(manifest,{deadline:Date.now()+10_000}),manifest);
 for(const [option,error] of [
  ['wrongChain','wrong-chain'],['badVersion','unreviewed-client-build'],['unready','client-not-ready'],
  ['stale','stale-head'],['syncing','stale-head'],['noPeers','peers-unavailable'],['badFinality','head-changed'],
  ['staleFinality','finality-unavailable'],['noAnchor','reviewed-anchor-unavailable'],['badAnchor','reviewed-anchor-mismatch'],
  ['wrongGenesis','genesis-mismatch'],['genesisError','invalid-params'],
 ]){f.opts[option]=true;await assert.rejects(probe(),missing(error));delete f.opts[option];}
 const oldTime=structuredClone(m);oldTime.transport.anchor.timestamp=String(sec-1201);await assert.rejects(probe(oldTime),missing('reviewed-anchor-expired'));
 const oldBlock=structuredClone(m);oldBlock.transport.anchor.number='744';await assert.rejects(probe(oldBlock),missing('reviewed-anchor-expired'));
 const notFinal=structuredClone(m);notFinal.transport.anchor.number='971';await assert.rejects(probe(notFinal),missing('anchor-not-finalized'));
 f.opts.reorgAfterHead=true;await assert.rejects(probe(),missing('head-changed'));
 assert.equal(f.opts.serverError,undefined);
});

test('authenticated local anchor and head must still be fresh after the final read',async t=>{
 const f=await fixture(t),m=localManifest(f.url);
 // No wall-time wait. The daemon's exact ancestor is 1,199 s old at the
 // identity boundary. The second canonical anchor read advances a fake clock
 // by two seconds, past the immutable policy's 1,200-s bound.
 let clock=now,reads=0;
 t.mock.method(Date,'now',()=>clock);
 const a=sec-1199;
 m.transport.anchor.timestamp=String(a);
 f.opts.anchorTimestamp=a;
 f.opts.onAnchorRead=()=>{if(++reads===2)clock+=2000;};
 const snapshot={tip:head,finalized,mode:'local-light'};
 assert.doesNotThrow(()=>assertLocalIdentityFresh(m,snapshot,{now:clock}));
 await assert.rejects(verifyLiveChainIdentity(makeLiveRpc(m),m),missing('reviewed-anchor-expired'));
 assert.equal(reads,2);
 assert.throws(()=>assertLocalIdentityFresh(m,snapshot,{now:clock}),missing('reviewed-anchor-expired'));
 // Both explicitly selected local modes reject a head becoming stale
 // between the captured identity and the end of an authenticated preflight.
 const full=fullManifest(f.url);
 assert.doesNotThrow(()=>assertLocalIdentityFresh(full,{tip:head,finalized,mode:'local-full'},{now}));
 assert.throws(()=>assertLocalIdentityFresh(full,{tip:head,finalized,mode:'local-full'},{now:now+121_000}),missing('stale-head'));
});

test('operator-owned local full node requires fetched genesis and exact block hash pin',async t=>{
 const f=await fixture(t),m=fullManifest(f.url);
 await assert.rejects(verifyLiveChainIdentity(makeLiveRpc(m),m),missing());
 f.opts.genesis=true;
 const rpc=makeLiveRpc(m),identity=await verifyLiveChainIdentity(rpc,m);
 assert.equal(identity.mode,'local-full');assert.equal(identity.genesisStatus,'verified');assert.deepEqual(identity.finalized,finalized);
 assert.equal(f.calls.filter(q=>q.method==='status').length,0);
 const pinned=pinLiveRpc(rpc,identity.tip,m);
 await pinned.call('eth_estimateGas',[{to:addr(1),data:'0x1234',gas:hex(2_000_000)}]);
 assert.deepEqual(f.calls.find(q=>q.method==='eth_estimateGas').params[1],{blockHash:head.hash,requireCanonical:true});
 f.opts.wrongGenesis=true;
 await assert.rejects(verifyLiveChainIdentity(makeLiveRpc(m),m),missing('genesis-mismatch'));
});

test('strict local wire separates diagnostic/signer relay and rejects redirects; no generic send method',async t=>{
 const f=await fixture(t),trap=await fixture(t),m=localManifest(f.url);
 const readOnly=makeLiveRpc(m);
 const explicit=makeLiveRpc(m,{allowRawSend:true});
 const standalone=new LocalGnosisRpc({rpc:f.url,env:{POP_GNOSIS_RPC:f.url},allowRawSend:true});
 for(const r of [readOnly,standalone])await assert.rejects(r.call('eth_sendRawTransaction',['0x02aa']),missing('policy-rejected'));
 for(const method of ['eth_sendTransaction','personal_sign','eth_sign','debug_traceTransaction'])await assert.rejects(explicit.call(method,[]),missing('policy-rejected'));
 await assert.rejects(explicit.call('eth_sendRawTransaction',['0xzz']),missing('policy-rejected'));
 await assert.rejects(pinLiveRpc(explicit,head,m).call('eth_sendRawTransaction',['0x02aa']),missing('policy-rejected'));
 assert.equal(f.calls.length,0);
 // Synthetic bytes are only passed to this isolated fake relay. An actual
 // signer envelope fixture lives in the end-to-end test, not this wire test.
 assert.equal(await explicit.call('eth_sendRawTransaction',['0x02aa']),hash(84));
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].method,'eth_sendRawTransaction');
 f.opts.redirect=trap.url;
 await assert.rejects(readOnly.call('eth_chainId'),missing('redirect-rejected'));
 assert.equal(trap.calls.length,0);
 f.server.closeAllConnections();await new Promise(r=>f.server.close(r));
 await assert.rejects(readOnly.call('eth_chainId'),missing('connection-failed'));
 assert.equal(trap.calls.length,0);
});
