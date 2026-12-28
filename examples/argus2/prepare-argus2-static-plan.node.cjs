'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),v=require('viem');
const {validateInput,makePlan,collectStaticRelease,requireStaticReleaseEvidence,staticManifest:m,staticTypes,abi,beaconSlot}=require('./prepare-argus2-pin-plan.cjs');
const fixture=require('./pin-plan-fixture.json');
const raw={...fixture.input,deploymentTarget:'release-static'};
const addr=n=>v.getAddress('0x'+n.toString(16).padStart(40,'0'));
function staticFacts(){
 const f=structuredClone(fixture.facts);const admin=f.genesis.admin;
 f.modules=staticTypes.map((type,i)=>{
  const x=m.modules[type],old=f.modules[i]??{...f.modules[0],proxy:addr(106+i),beacon:addr(206+i)};
  return {...old,type,beaconCodeHash:x.localBeaconRuntimeHash,mode:1,registryAutoUpgrade:false,staticImplementation:x.candidate,sharedRoot:x.root,rootImpl:x.candidate,currentHash:x.candidateHash,candidate:x.candidate,candidateHash:x.candidateHash,version:x.candidateVersion};
 });
 f.sharedFactories=m.factoryPointers.map(x=>({...x}));
 f.paymaster.hub=m.paymasterHub.proxy;f.paymaster.onchain.adminHatId=admin;
 f.staticState={issuance:['0','0','0'],bountyReserves:['0',true]};
 f.release={registry:m.implementationRegistry,roots:Object.entries(m.activeRoots).map(([name,x])=>({name,root:x.root,implementation:x.implementation,version:x.version})),code:Object.entries(m.candidateCode).map(([name,x])=>({name,...x})),factories:m.factoryPointers.map(x=>({...x})),liquidity:{initialized:true,claims:'10',solidarity:'1',deposit:'11'}};
 return f;
}
test('pure direct-Static plan contains exactly PT ceilings and finite timing, eight existing local static beacons and empty reject',()=>{
 const facts=staticFacts(),p=makePlan(validateInput(raw),facts);
 assert.equal(p.deploymentTarget,'release-static');assert.equal(p.modules.length,8);assert.equal(p.calls.length,2);assert.deepEqual(p.batches[1],[]);
 assert.deepEqual(p.actions.map(x=>x.method),['setIssuanceLimits','setBindingTiming']);
 for(const [i,c] of p.calls.entries()){
  assert.equal(c.value,'0');assert.equal(c.target,facts.genesis.executor);const outer=v.decodeFunctionData({abi,data:c.data});
  assert.equal(outer.functionName,'checkedCall');assert.equal(outer.args[2],v.keccak256('0x'));
  const inner=v.decodeFunctionData({abi,data:outer.args[1]});
  assert.equal(outer.args[0].toLowerCase(),facts.modules[i===0?4:1].proxy.toLowerCase());
  assert.deepEqual(inner.args,i===0?[3n*10n**18n,10n**18n]:[10,60,3600]);
 }
});
test('direct static input cannot silently select mirror or omit reviewed timing',()=>{
 assert.throws(()=>validateInput({...raw,deploymentTarget:'unknown'}),/target/);
 assert.throws(()=>validateInput({...raw,bindingTiming:null}),/finite/);
 assert.throws(()=>makePlan(validateInput(raw),fixture.facts),/complete module/);
 assert.throws(()=>makePlan(validateInput(fixture.input),staticFacts()),/complete module/);
});
for(const [name,mutate] of [
 ['mixed root',f=>f.release.roots[0].implementation=addr(500)],['wrong registry',f=>f.release.registry=addr(500)],['wrong candidate library',f=>f.release.code[1].runtimeHash=v.zeroHash],['old governance factory',f=>f.release.factories[0].address=addr(500)],['unregistered/incomplete release',f=>f.release.roots.pop()],['inactive Hub ledger',f=>f.release.liquidity.initialized=false],['underbacked Hub',f=>f.release.liquidity.deposit='10'],
 ['wrong old governance beacon template',f=>f.modules[0].beaconCodeHash=m.localBeaconRuntimeHash],['mirror local mode',f=>f.modules[0].mode=0],['wrong static impl',f=>f.modules[0].staticImplementation=addr(500)],['registry still mirror',f=>f.modules[0].registryAutoUpgrade=true],['wrong optional module mode',f=>f.modules[6].mode=0],['shared/foreign beacon',f=>f.modules[7].beacon=m.modules.QuickJoin.root],['nonzero issuance',f=>f.staticState.issuance[0]='1'],['historical minted amount',f=>f.staticState.issuance[2]='1'],['unreconciled task manager',f=>f.staticState.bountyReserves[1]=false],['existing task reserves',f=>f.staticState.bountyReserves[0]='1']
])test('reject '+name,()=>{const facts=staticFacts();mutate(facts);assert.throws(()=>makePlan(validateInput(raw),facts));});
test('manifest deeply immutable, all candidate root hashes independently bound',()=>{
 assert.ok(Object.isFrozen(m)&&Object.isFrozen(m.activeRoots)&&Object.isFrozen(m.activeRoots.OrgRegistry)&&Object.isFrozen(m.candidateCode));
 assert.equal(m.activeRoots.OrgRegistry.version,'v4');assert.equal(m.activeRoots.OrgDeployer.version,'v22');assert.equal(m.activeRoots.ParticipationToken.version,'v10');assert.equal(m.activeRoots.TaskManager.version,'v10');requireStaticReleaseEvidence(staticFacts().release);
});
test('PaymasterHub v22 and shared-spend library have independent code bindings',()=>{
 const hub=m.activeRoots.PaymasterHub, shared=m.candidateCode.PaymasterSharedSpendLib;
 assert.equal(hub.version,'v22');
 assert.equal(hub.implementation,'0x376cde78f7dde4ca111355f73e04a6b59974951a');
 assert.equal(hub.runtimeHash,'0x1b7f88fbdd746fbc09054ffa2ac10304ba73b43ce0001e3f61243d42aa2b9f98');
 assert.deepEqual(m.candidateCode.PaymasterHub,{address:hub.implementation,runtimeHash:hub.runtimeHash});
 assert.deepEqual(m.sharedDependencies.PaymasterHub,m.paymasterHub);
 assert.equal(m.paymasterHub.root,hub.root);
 assert.equal(m.paymasterHub.implementation,hub.implementation);
 assert.equal(m.paymasterHub.runtimeHash,hub.runtimeHash);
 assert.deepEqual(shared,{address:'0xa56fd9205c3ece568b8ce4b04d8ebb129e2186e5',runtimeHash:'0xb6258299db1c149e3bb18b572bce886359ac7df3c577d793a23674c3f53cdad9'});
 assert.ok([hub.implementation,shared.address].every(address=>m.forbiddenSharedAddresses.includes(address)));
 for(const missing of [true,false]){
  const evidence=staticFacts().release;
  const index=evidence.code.findIndex(entry=>entry.name==='PaymasterSharedSpendLib');
  if(missing)evidence.code.splice(index,1);else evidence.code[index].runtimeHash=v.zeroHash;
  assert.throws(()=>requireStaticReleaseEvidence(evidence),missing?/complete activated release evidence/:/Unreviewed candidate code evidence/);
 }
});
for(const [version,address] of [
 ['v20','0xC0137F27de9E16875dc309f512D61169E46BDE6f'],
 ['v21','0xe3cfb9409bdb120bb662c9df23c75fd2d6e9c460'],
])test('static release collector rejects active PaymasterHub '+version+' with v22 already registered',async()=>{
 const roots=Object.entries(m.activeRoots);
 const rpc=async(method,[call])=>{
  assert.equal(method,'eth_call');
  const {functionName,args}=v.decodeFunctionData({abi,data:call.data});
  let result;
  switch(functionName){
   case 'registry': result=m.implementationRegistry;break;
   case 'getBeaconById': result=roots.find(([name])=>v.keccak256(v.toHex(name))===args[0])[1].root;break;
   case 'getImplementation':
    assert.equal(args[1],m.activeRoots[args[0]].version);
   // The version check also uses the same implementation as the latest lookup.
   case 'getLatestImplementation': result=m.activeRoots[args[0]].implementation;break;
   case 'implementation': {
    const [name,root]=roots.find(([,x])=>x.root.toLowerCase()===call.to.toLowerCase());
    result=name==='PaymasterHub'?address:root.implementation;break;
   }
   default:throw new Error('Unexpected release read '+functionName);
  }
  return v.encodeFunctionResult({abi,functionName,result});
 };
 await assert.rejects(()=>collectStaticRelease(rpc,{number:'0x123'}),/not fully active\/registered for PaymasterHub/);
});

test('real static release collector refuses legacy active root before any configuration write',async()=>{
 const rpc=async(method,params)=>{
  assert.equal(method,'eth_call');const request=v.decodeFunctionData({abi,data:params[0].data});
  if(request.functionName==='registry')return v.encodeFunctionResult({abi,functionName:'registry',result:m.implementationRegistry});
  if(request.functionName==='getBeaconById'){
   const row=Object.entries(m.activeRoots).find(([name])=>v.keccak256(v.toHex(name))===request.args[0]);return v.encodeFunctionResult({abi,functionName:'getBeaconById',result:row[1].root});
  }
  if(request.functionName==='implementation'||request.functionName==='getLatestImplementation'||request.functionName==='getImplementation')return v.encodeFunctionResult({abi,functionName:request.functionName,result:addr(500)});
  throw Error('Unexpected request '+method);
 };
 await assert.rejects(()=>collectStaticRelease(rpc,{number:'0x123'}),/not fully active/);
});

test('production runtime reviewed bindings exactly match this candidate manifest',async()=>{
 const {REVIEWED_RELEASE:r}=await import('../../packages/agent/scripts/argus2/reviewed-release.mjs');
 assert.equal(r.source,m.sourceCommit);
 for(const [key,type] of Object.entries({authority:'MembershipAuthority',taskManager:'TaskManager',voting:'HybridVoting',directVoting:'DirectDemocracyVoting',executor:'Executor',token:'ParticipationToken'})){
  assert.equal(r.modules[key].implementation,m.modules[type].candidate);assert.equal(r.modules[key].runtimeHash,m.modules[type].candidateHash);assert.equal(r.modules[key].localBeaconRuntimeHash,m.modules[type].localBeaconRuntimeHash);
 }
 assert.equal(r.registry.implementation,m.sharedDependencies.OrgRegistry.implementation);assert.equal(r.registry.runtimeHash,m.sharedDependencies.OrgRegistry.runtimeHash);
});
test('planner wrong-file and malformed public JSON errors never echo supplied bytes',()=>{
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'argus-static-refuse-'));try{
  const marker='TEST_CREDENTIAL_BYTES_DO_NOT_ECHO';
  for(const name of ['.env','public.json','key.txt']){
   const input=path.join(root,name);fs.writeFileSync(input,'NOT JSON '+marker,{mode:0o600});
   const output=path.join(root,'out.json'),r=spawnSync(process.execPath,[path.join(__dirname,'prepare-argus2-pin-plan.cjs'),input,output],{encoding:'utf8'});
   assert.notEqual(r.status,0);assert.ok(!r.stdout.includes(marker)&&!r.stderr.includes(marker));assert.ok(!fs.existsSync(output));
  }
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
