'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const { ENDPOINTS, NAMED_DEPLOYMENTS, INFRA, ORG_FIELDS, manifest, parseInputs, validateSnapshot, checkIndex }=require('./check-argus2-index.cjs');
const H='0x'+'1'.repeat(64), H2='0x'+'2'.repeat(64), H3='0x'+'3'.repeat(64);
const base=manifest.observedBlock+100;
const address=i=>'0x'+i.toString(16).padStart(40,'0');
function release(){
 return {status:'STATIC_RELEASE_READ_ONLY_VERIFIED',chainId:100,source:manifest.sourceCommit,anchor:{number:base,hash:H},
   release:{roots:Object.entries(manifest.activeRoots).map(([name,x])=>({name,...x}))}};
}
function setup(){
 return {status:'UNSIGNED_REVIEW_ONLY',chainId:100,deploymentTarget:'release-static',releaseSource:manifest.sourceCommit,
   anchor:{number:base+5,hash:H2},genesis:{orgId:H3,hash:H2,block:base+1,executor:address(1)},
   modules:Object.keys(ORG_FIELDS).map((type,i)=>({type,proxy:address(i+1),beacon:address(i+100),candidate:manifest.modules[type].candidate}))};
}
function fixture(input,pinned=false){
 const number=pinned?input.at.number:Math.max(input.at.number,input.proposal?.block??0)+1;
 const data={_meta:{block:{number,hash:pinned?input.at.hash:H3,timestamp:1_798_513_100},deployment:'Qm-fixture',hasIndexingErrors:false},
   poaManagerContracts:[{id:manifest.manager,registry:manifest.implementationRegistry,orgDeployerProxy:manifest.deployer,
      orgRegistryProxy:manifest.registry,paymasterHubProxy:manifest.paymasterHub.proxy,globalAccountRegistryProxy:manifest.accountRegistry}],
   universalAccountRegistries:[{id:manifest.accountRegistry,totalAccounts:'0'}],orgRegistryContracts:[{id:manifest.registry,totalOrgs:'0'}],
   beacons:Object.entries(manifest.activeRoots).map(([typeName,x])=>({id:typeName,typeName,beaconAddress:x.root,currentImplementation:x.implementation,version:x.version}))};
 if (input.org) data.organization={id:input.org.id,transactionHash:input.org.tx,deployedAtBlock:String(input.org.block),
   ...Object.fromEntries(Object.entries(input.org.modules).map(([k,id])=>[k,{id}])),
   membershipAuthority:{id:input.org.modules.membershipAuthority,isRouterBound:true,cutoverAt:'1'}};
 if (input.proposal) data.proposal={id:input.proposal.id,proposalId:input.proposal.proposalId,transactionHash:input.proposal.tx,
   createdAtBlock:input.proposal.block,numOptions:2,hybridVoting:{id:input.org.modules.hybridVoting}};
 return data;
}
function mockFetch(input,mutate=()=>{},calls=[]){
 return async(url,opts)=>{
   assert.equal(opts.method,'POST'); assert.equal(opts.redirect,'error');
   assert.deepEqual(Object.keys(opts.headers),['content-type']);
   calls.push({url,body:JSON.parse(opts.body)});
   const pinned=calls.at(-1).body.variables.at!==null;
   const data=fixture(input,pinned); const label=Object.keys(ENDPOINTS).find(k=>ENDPOINTS[k]===url);
   if(NAMED_DEPLOYMENTS[label])data._meta.deployment=NAMED_DEPLOYMENTS[label]; mutate(data,pinned);
   return new Response(JSON.stringify({data}));
 };
}
test('ordinary CLI infrastructure query selection parity',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../../packages/core/src/graph/documents/infrastructure.ts'),'utf8');
 const raw=source.match(/FETCH_INFRASTRUCTURE_ADDRESSES = `([\s\S]+?)`/)[1];
 const body=raw.slice(raw.indexOf('{')+1,raw.lastIndexOf('}'));
 const clean=s=>s.replace(/, block: \$at/g,'').replace(/\(block: \$at\)/g,'').replace(/\s+/g,'');
 assert.equal(clean(INFRA),clean(body));
});
test('accept exact release and check prior or current by explicit label only; read-only two snapshots',async()=>{
 const input=parseInputs(release()),calls=[];
 const r=await checkIndex(input,'previous',mockFetch(input,()=>{},calls));
 assert.equal(r.status,'ARGUS_INDEX_READ_ONLY_VERIFIED');
 assert.equal(r.matchingRoots,14);
 assert.equal(r.endpoint,ENDPOINTS.previous);
 assert.equal(calls.length,2);
 assert.deepEqual(calls.map(c=>c.url),[ENDPOINTS.previous,ENDPOINTS.previous]);
 assert.deepEqual(calls.map(c=>c.body.variables.at),[null,{hash:H}]);
 await assert.rejects(checkIndex(input,'https://unreviewed.example',()=>{throw Error('must not call')}),/Choose reviewed endpoint/);
});
test('named deployment CID must stay exact',async()=>{
 const input=parseInputs(release());
 await assert.rejects(checkIndex(input,'previous',mockFetch(input,d=>{d._meta.deployment='Qm-unreviewed';})),/deployment CID differs/);
});
test('malformed and wrong release source, missing or mismatched roots fail closed',()=>{
 for (const mutate of [
   r=>r.status='review-only',r=>r.source='other',
   r=>r.anchor.hash='not-hash',r=>r.anchor.number='0',r=>r.anchor.number=base-101,
   r=>r.release.roots.pop(),r=>r.release.roots[0].version='v99',
   r=>r.release.roots[0].implementation=address(111),
 ]) {const r=release();mutate(r);assert.throws(()=>parseInputs(r));}
});
test('stale, reported indexing errors and wrong hash refuse',()=>{
 const input=parseInputs(release());
 for(const mutate of [
  d=>d._meta.block.number=base-1,d=>d._meta.hasIndexingErrors=true,d=>d._meta.hasIndexingErrors=undefined,
  d=>d._meta.block.hash=null,d=>d._meta.block.timestamp=null,d=>d._meta.deployment=null
 ]){const data=fixture(input);mutate(data);assert.throws(()=>validateSnapshot(data,input,false));}
 const pinned=fixture(input,true);pinned._meta.block.hash=H2;
 assert.throws(()=>validateSnapshot(pinned,input,true),/reviewed finalized block hash/);
});
test('refuse missing or mismatched infrastructure including account and treasury proxies',()=>{
 const input=parseInputs(release());
 for(const mutate of [
  d=>d.poaManagerContracts=[],d=>d.poaManagerContracts[0].registry=address(100),
  d=>d.poaManagerContracts[0].paymasterHubProxy=address(100),
  d=>d.universalAccountRegistries=[],d=>d.orgRegistryContracts[0].id=address(100),
  d=>d.beacons.pop(),d=>d.beacons[0].beaconAddress=address(300),
  d=>d.beacons[0].currentImplementation=address(222),d=>d.beacons[0].version='v99',
  d=>d.beacons.push({...d.beacons[0]})
 ]){const data=fixture(input);mutate(data);assert.throws(()=>validateSnapshot(data,input,false));}
});
test('malformed HTTP, JSON and Graph errors cannot pass',async()=>{
 const input=parseInputs(release());
 for(const response of [
  new Response('<html>Cloudflare</html>',{status:403}),new Response('not-json'),
  new Response(JSON.stringify({errors:[{message:'not found'}]})),
  new Response(JSON.stringify({data:fixture(input),errors:[{message:'index partial'}]})),
  new Response(JSON.stringify({data:fixture(input),errors:'auth'})),
  new Response(JSON.stringify({data:null})),
  new Response('x'.repeat(1_000_001)),
 ])await assert.rejects(checkIndex(input,'latest',async()=>response));
});
test('reject deployment switch between latest and pinned',async()=>{
 const input=parseInputs(release());
 await assert.rejects(checkIndex(input,'latest',mockFetch(input,(d,pinned)=>{if(pinned)d._meta.deployment='Qm-other';})),/deployment changed/);
});
test('optional genesis checks exact receipt, eight module links and authority flags',async()=>{
 const input=parseInputs(release(),setup()),calls=[];
 const r=await checkIndex(input,'latest',mockFetch(input,()=>{},calls));
 assert.equal(r.indexedGenesis,input.org.tx);assert.equal(r.reviewedBlock.number,base+5);
 assert.equal(calls[0].body.variables.orgId,H3);assert(!calls[1].body.variables.orgId);
 for(const mutate of [
  d=>d.organization=null,d=>d.organization.transactionHash=H,
  d=>d.organization.deployedAtBlock=base+2,d=>d.organization.quickJoin.id=address(999),
  d=>d.organization.membershipAuthority.isRouterBound=false,d=>d.organization.membershipAuthority.cutoverAt='0'
 ]){const data=fixture(input);mutate(data);assert.throws(()=>validateSnapshot(data,input,false));}
});
test('malformed/mismatched setup facts cannot choose unexpected proxies',()=>{
 for(const mutate of [
  s=>s.deploymentTarget='current-mirror',s=>s.releaseSource='other',
  s=>s.genesis.block=base+99,s=>s.modules.pop(),s=>s.modules[0].candidate=address(999),
  s=>s.modules[0].proxy=s.modules[1].proxy,s=>s.genesis.executor=address(900),
  s=>s.anchor.number=base
 ]){const s=setup();mutate(s);assert.throws(()=>parseInputs(release(),s));}
});
function ballotFor(s){
 return {status:'STATIC_SETUP_BALLOT_READ_ONLY_VERIFIED',chainId:100,source:manifest.sourceCommit,orgId:s.genesis.orgId,
  genesisTxHash:s.genesis.hash,planAnchor:{...s.anchor},anchor:{number:base+10,hash:H3},
  proposal:{id:'0',txHash:H,blockNumber:'0x'+(base+8).toString(16),blockHash:H2},
  current:{bindings:s.modules.map(x=>({...x,implementation:x.candidate}))},finalization:null};
}
test('optional proposal requires verified ballot and exact indexed proposal identity/hash/block',async()=>{
 const s=setup(), ballot=ballotFor(s);
 const input=parseInputs(release(),s,ballot),calls=[];
 const r=await checkIndex(input,'current',mockFetch(input,()=>{},calls));
 assert.equal(r.indexedProposal,H);assert.equal(r.reviewedBlock.number,base+10);
 assert.equal(calls[0].body.variables.proposalCompositeId,input.org.modules.hybridVoting+'-0');
 assert(!calls[1].body.variables.proposalCompositeId);
 for(const mutate of [
  d=>d.proposal=null,d=>d.proposal.numOptions=3,d=>d.proposal.transactionHash=H2,
  d=>d.proposal.createdAtBlock=base+9,d=>d.proposal.proposalId='1',
  d=>d._meta.block.number=base+7
 ]){const data=fixture(input);mutate(data);assert.throws(()=>validateSnapshot(data,input,false));}
 for(const mutate of [
  b=>b.status='unknown',b=>b.chainId=1,b=>b.source='other',b=>b.orgId=H2,
  b=>b.genesisTxHash=H3,b=>b.planAnchor.hash=H,b=>b.anchor.number=base+7,
  b=>b.proposal.id='1',b=>b.proposal.blockHash=null,b=>b.current.bindings.pop(),
  b=>b.current.bindings[0].proxy=address(100)
 ]){const b=ballotFor(s);mutate(b);assert.throws(()=>parseInputs(release(),s,b));}
 assert.throws(()=>parseInputs(release(),undefined,ballot));
 ballot.status='STATIC_SETUP_FINALIZATION_READ_ONLY_VERIFIED';
 assert.equal(parseInputs(release(),s,ballot).proposal.tx,H);
});

test('actual entrypoint hides unexpected arguments and rejects duplicates before any request',()=>{
 const {spawnSync}=require('node:child_process');
 const cli=path.join(__dirname,'check-argus2-index.cjs'), sentinel='never-echo-this-sentinel';
 for (const args of [[sentinel],['--bad-'+sentinel],['--release-report','file.json','--endpoint','previous','--endpoint','latest']]) {
   const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:5000});
   assert.equal(r.status,1);assert.match(r.stderr,/Invalid index readiness arguments/);
   assert(!r.stderr.includes(sentinel));assert.equal(r.stdout,'');
 }
});
