'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const v=require('viem');
const {validateInput,makePlan,manifest,types,abi,countersSlot,makeRPC,prepare}=require('./prepare-argus2-pin-plan.cjs');
const fixture=require('./pin-plan-fixture.json');
const raw=fixture.input,genesis=fixture.facts.genesis,verified={slots:fixture.facts.modules.map(m=>({...m,old:m.rootImpl,hash:m.candidateHash,root:m.sharedRoot}))};
const mkAddr=n=>v.getAddress('0x'+n.toString(16).padStart(40,'0'));
function makeFacts(){return structuredClone(fixture.facts);}
test('actual collected local fixture reproduces golden generated and executed calldata',()=>{const p=makePlan(validateInput(raw),makeFacts());assert.deepEqual(p.calls,fixture.goldenCalls);assert.notEqual(p.modules[0].registryRecordedOwner.toLowerCase(),p.modules[0].owner.toLowerCase());});
test('exact six local pins + issuance + reconciliation + finite timing, all zero-value checked calls',()=>{
 const p=makePlan(validateInput(raw),makeFacts());assert.equal(p.status,'UNSIGNED_REVIEW_ONLY');assert.equal(p.calls.length,9);assert.deepEqual(p.batches[1],[]);
 for(let i=0;i<p.calls.length;i++){const c=p.calls[i];assert.equal(c.target,genesis.executor);assert.equal(c.value,'0');const outer=v.decodeFunctionData({abi,data:c.data});assert.equal(outer.functionName,'checkedCall');assert.equal(outer.args[2],v.keccak256('0x'));const inner=v.decodeFunctionData({abi,data:outer.args[1]});if(i<6){assert.equal(outer.args[0].toLowerCase(),verified.slots[i].beacon.toLowerCase());assert.equal(inner.functionName,'pin');assert.equal(inner.args[0].toLowerCase(),manifest.modules[types[i]].candidate.toLowerCase());}
 else if(i===6){assert.equal(inner.functionName,'setIssuanceLimits');assert.deepEqual(inner.args,[3n*10n**18n,10n**18n]);}
 else if(i===7){assert.equal(inner.functionName,'reconcileBountyReserves');assert.deepEqual(inner.args,[10]);}
 else{assert.equal(inner.functionName,'setBindingTiming');assert.deepEqual(inner.args,[10,60,3600]);}}
 assert.deepEqual(JSON.parse(p.cliArgs.at(-1)),p.calls);assert.equal(p.cliArgs.includes('--yes'),false);assert.equal(p.cliArgs.includes('--private-key'),false);
});
test('explicit null timing retains 8 proven calls and warns live transport timing not ready',()=>{const p=makePlan(validateInput({...raw,bindingTiming:null}),makeFacts());assert.equal(p.calls.length,8);assert.equal(p.liveTransportTimingReadyAfterVerifiedExecution,false);});
for(const [name,change] of [
 ['unknown field/private-key',x=>({...x,privateKey:'not-a-real-key'})],['duplicate seats',x=>({...x,agents:[x.agents[0],x.agents[0],x.agents[2]]})],
 ['founder also agent',x=>({...x,agents:[x.founder,...x.agents.slice(1)]})],['wrong org id',x=>({...x,orgId:v.zeroHash})],
 ['invalid cap',x=>({...x,epochCap:'4000000000000000000'})],['award over cap',x=>({...x,maxAward:'2000000000000000000'})],
 ['no expiry',x=>({...x,bindingTiming:{...x.bindingTiming,executionWindowSeconds:0}})],['vote duration too short',x=>({...x,bootstrapVoteMinutes:9})],
 ['unknown timing field',x=>({...x,bindingTiming:{...x.bindingTiming,other:1}})],['threshold too low',x=>({...x,threshold:50})],['outside runtime timing limit',x=>({...x,bindingTiming:{...x.bindingTiming,executionWindowSeconds:86401}})]
])test('reject '+name,()=>assert.throws(()=>validateInput(change(raw))));
for(const [name,change] of [
 ['already static',f=>{f.modules[0].mode=1;}],['shared root substituted for local beacon',f=>{f.modules[0].beacon=f.modules[0].sharedRoot;}],
 ['unreviewed candidate',f=>{f.modules[0].candidate=mkAddr(55);}],['code hash changed',f=>{f.modules[2].candidateHash=v.zeroHash;}],
 ['foreign owner',f=>{f.modules[0].owner=mkAddr(99);}],['wrong org',f=>{f.genesis.orgId=v.zeroHash;}],['wrong genesis tx',f=>{f.genesis.hash=v.zeroHash;}],
 ['existing governance proposal',f=>{f.fresh.proposalCount=1n;}],['existing task count',f=>{f.fresh.packedCounters='0x'+(BigInt(f.fresh.packedCounters)|1n).toString(16);}],
 ['existing/deleted project count',f=>{f.fresh.packedCounters='0x'+(BigInt(f.fresh.packedCounters)|(1n<<48n)).toString(16);}],
 ['nonempty token supply',f=>{f.fresh.tokenSupply=1n;}],['wrong role',f=>{f.fresh.roleName='Other';}],
 ['duplicate proxy',f=>{f.modules[2].proxy=f.modules[1].proxy;}],['proxy/beacon collision',f=>{f.modules[2].beacon=f.modules[1].proxy;}],['changed factory pointer',f=>{f.sharedFactories[0].address=mkAddr(96);}],['changed factory code hash',f=>{f.sharedFactories[1].runtimeHash=v.zeroHash;}]
])test('reject '+name+' in plan facts',()=>{const f=makeFacts();change(f);assert.throws(()=>makePlan(validateInput(raw),f));});

test('deep-frozen release prevents nested candidate or factory mutations',()=>{assert.equal(Object.isFrozen(manifest.modules.Executor),true);assert.throws(()=>{manifest.modules.Executor.candidate=mkAddr(70);});assert.equal(Object.isFrozen(manifest.factoryPointers[0]),true);});
test('reviewed live runtime genesis policy is exact; other fixtures cannot be launched by this helper',()=>{assert.throws(()=>validateInput({...raw,threshold:60}));assert.throws(()=>validateInput({...raw,maxMembers:3}));assert.throws(()=>validateInput({...raw,vouchQuorum:0}));});
for(const [name,change] of [
 ['another module shared root',f=>{f.modules[0].beacon=f.modules[2].sharedRoot;}],
 ['shared manager substituted',f=>{f.modules[2].proxy=manifest.manager;}],
 ['pending beacon owner',f=>{f.modules[0].pendingOwner=mkAddr(44);}],
 ['local beacon runtime changed',f=>{f.modules[0].beaconCodeHash=v.zeroHash;}],['proxy runtime template changed',f=>{f.modules[0].normalProxyHash=v.zeroHash;}],
 ['vouch delegate changed',f=>{f.fresh.vouch[1]='8';}],
 ['task mask changed',f=>{f.fresh.tmMask='8';}],
 ['unapproved role grant',f=>{f.fresh.extraPerms[0]='1';}],
 ['authority delegated manager',f=>{f.fresh.managerConfigs[1].caps=1;}],
 ['token task link changed',f=>{f.fresh.tokenLinks.taskManager=mkAddr(44);}],
 ['genesis funded unexpectedly',f=>{f.genesis.txValue='0x1';}],
 ['genesis call selector changed',f=>{f.genesis.selector='0x00000000';}]
])test('reject '+name+' in collected facts',()=>{const f=makeFacts();change(f);assert.throws(()=>makePlan(validateInput(raw),f));});
const rpcUrl='https://rpc.gnosischain.com';
test('RPC verifies identity and rejects redirects; only explicitly read-only methods',async()=>{
 let calls=0;const fake=async(url,opts)=>{calls++;assert.equal(url,rpcUrl);assert.equal(opts.redirect,'error');const req=JSON.parse(opts.body);return new Response(JSON.stringify({jsonrpc:'2.0',id:req.id,result:'0x64'}));};
 const rpc=makeRPC(rpcUrl,fake);assert.equal(await rpc('eth_chainId'),'0x64');await assert.rejects(()=>rpc('eth_sendRawTransaction',['0xdead']));assert.equal(calls,1);
});
test('RPC wrong JSON-RPC id/version refused',async()=>{
 for(const patch of [{id:999},{jsonrpc:'1.0'}]){
  const rpc=makeRPC(rpcUrl,async(_u,o)=>{const req=JSON.parse(o.body);return new Response(JSON.stringify({jsonrpc:'2.0',id:req.id,result:'0x64',...patch}));});
  await assert.rejects(()=>rpc('eth_chainId'),/identity/);
 }
});
test('RPC body upper bound applies even without claimed length',async()=>{
 const rpc=makeRPC(rpcUrl,async()=>new Response('x'.repeat(2*1024*1024+1)));
 await assert.rejects(()=>rpc('eth_chainId'),/byte limit/);
});
test('RPC rejects non-reviewed endpoints before making requests',()=>assert.throws(()=>makeRPC('https://non-approved.invalid')));

test('prepare constructs both reviewed RPC readers and fails closed on wrong chain',async()=>{
 const saved=global.fetch,calls=[];
 try{global.fetch=async(url,opts)=>{const req=JSON.parse(opts.body);calls.push({url,method:req.method});const result=req.method==='eth_chainId'?'0x1':{number:'0x10',hash:v.zeroHash};return new Response(JSON.stringify({jsonrpc:'2.0',id:req.id,result}));};
 await assert.rejects(()=>prepare(raw),/Wrong chain/);
 assert.deepEqual(new Set(calls.map(c=>c.url)),new Set(['https://rpc.gnosischain.com','https://gnosis-rpc.publicnode.com']));assert.equal(calls.length,4);
 }finally{global.fetch=saved;}
});

for(const [label,change] of [
 ['paymaster operator granted',x=>{x.paymaster.onchain.operatorHatId='7';}],
 ['sponsor config operator index',x=>{x.paymaster.genesisConfig.operatorRoleIndex='0';}],
 ['sponsor auto-whitelist',x=>{x.paymaster.genesisConfig.autoWhitelistContracts=true;}],
 ['sponsor default budget',x=>{x.paymaster.genesisConfig.defaultBudgetCapPerEpoch='1';}],
 ['paymaster deposited funds',x=>{x.paymaster.financials.deposited='1';}],
 ['solidarity use',x=>{x.paymaster.financials.solidarityUsedThisPeriod='1';}],
 ['sponsored actor',x=>{x.paymaster.accountBudgets[1].capPerEpoch='1';}],
 ['sponsored role',x=>{x.paymaster.roleBudget.usedInEpoch='1';}]
])test('reject '+label,()=>{const f=makeFacts();change(f);assert.throws(()=>makePlan(validateInput(raw),f));});
