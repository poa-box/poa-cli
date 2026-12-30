'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),v=require('viem'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const g=require('./prepare-argus2-pin-plan.cjs');
const {checkProposal,checkFinalization,canonicalTx,checkSetupAt}=require('./check-argus2-setup.cjs');
const HV=require('../../src/abi/HybridVotingNew.json'),PT=require('../../src/abi/ParticipationToken.json'),EX=require('../../src/abi/Executor.json');
const fixture=require('./pin-plan-fixture.json');
const m=g.staticManifest,raw={...fixture.input,deploymentTarget:'release-static'},input=g.validateInput(raw),addr=n=>v.getAddress('0x'+BigInt(n).toString(16).padStart(40,'0')),hash=n=>'0x'+BigInt(n).toString(16).padStart(64,'0'),hex=n=>'0x'+BigInt(n).toString(16),eq=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
const json=x=>JSON.stringify(x,(_,y)=>typeof y==='bigint'?y.toString():y);
const enc=(abi,name,args)=>v.encodeFunctionData({abi,functionName:name,args});
function log(abi,name,args,address){
 const event=abi.find(e=>e.type==='event'&&e.name===name);
 const topics=v.encodeEventTopics({abi,eventName:name,args});
 const rest=event.inputs.filter(e=>!e.indexed);
 return {address,topics,data:v.encodeAbiParameters(rest,rest.map(e=>args[e.name]))};
}
function facts(){
 const f=structuredClone(fixture.facts);
 f.modules=g.staticTypes.map((type,i)=>{
  const x=m.modules[type],old=f.modules[i]??{...f.modules[0],proxy:addr(106+i),beacon:addr(206+i)};
  return {...old,type,beaconCodeHash:x.localBeaconRuntimeHash,mode:1,registryAutoUpgrade:false,staticImplementation:x.candidate,sharedRoot:x.root,rootImpl:x.candidate,currentHash:x.candidateHash,candidate:x.candidate,candidateHash:x.candidateHash,version:x.candidateVersion};
 });
 f.sharedFactories=m.factoryPointers.map(x=>({...x}));f.paymaster.hub=m.paymasterHub.proxy;f.paymaster.onchain.adminHatId=f.genesis.admin;
 f.staticState={issuance:['0','0','0'],bountyReserves:['0',true]};
 f.release={registry:m.implementationRegistry,roots:Object.entries(m.activeRoots).map(([name,x])=>({name,root:x.root,implementation:x.implementation,version:x.version})),code:Object.entries(m.candidateCode).map(([name,x])=>({name,...x})),factories:m.factoryPointers.map(x=>({...x})),liquidity:{initialized:true,claims:'10',solidarity:'1',deposit:'11'}};
 f.block={number:'0x100',timestamp:'0x2710',hash:hash(25)};
 // Use fixture-specific code strings so mocked eth_getCode still traverses the actual hash logic.
 for(const [i,x] of f.modules.entries()){x.proxyCodeHash=v.keccak256(hex(128+i));x.beaconCodeHash=m.modules[x.type].localBeaconRuntimeHash;}
 return f;
}
const f=facts(),plan=g.makePlan(input,f),by=Object.fromEntries(plan.modules.map(x=>[x.type,x.proxy])),H=by.HybridVoting,E=by.Executor,P=by.ParticipationToken;
const name=v.toHex(plan.cliArgs[plan.cliArgs.indexOf('--name')+1]),descriptionHash=hash(500),voteBlock=256n,created=10001n,end=created+600n,after=end,expires=0n;
const createArgs=[name,descriptionHash,10,2,plan.batches.map(b=>b.map(c=>({...c,value:BigInt(c.value)}))),[]];
function tx(kind){
 const creation=kind==='proposal',block={number:creation?'0x101':'0x104',hash:hash(creation?26:29),timestamp:hex(creation?created:end+1n)};
 const id=hash(creation?61:62),item={hash:id,blockHash:block.hash,blockNumber:block.number,from:input.agents[0],to:H,value:'0x0',input:creation?enc(HV,'createProposal',createArgs):enc(HV,'announceWinner',[0n])};
 const logs=creation?[
  log(HV,'NewProposal',{id:0n,title:name,descriptionHash,numOptions:2,endTs:end,created},H),
  log(HV,'BindingWindow',{id:0n,rejectIndex:1n,quorum:2,threshold:51,voteBlock,executableAfter:after,expiresAt:expires},H),
 ]:[
  log(PT,'IssuanceLimitsSet',{epochCap:input.epochCap,delegatedAwardCap:input.maxAward},P),
  log(HV,'BindingTimingSet',{minimumVoteMinutes:10,reviewDelaySeconds:60,executionWindowSeconds:3600},H),
  log(EX,'BatchExecuted',{proposalId:0n,calls:2n},E),
  log(HV,'ProposalExecuted',{id:0n,winningIdx:0n,numCalls:2n},H),
  log(HV,'Winner',{id:0n,winningIdx:0n,valid:true,executed:true,timestamp:BigInt(block.timestamp)},H),
 ];
 return {tx:item,receipt:{transactionHash:id,blockHash:block.hash,blockNumber:block.number,from:item.from,to:item.to,status:'0x1',logs},block};
}
test('exact real ABI createProposal and announceWinner calldata plus independent effects verify',()=>{
 const proposal=checkProposal(input,plan,tx('proposal'));
 assert.equal(proposal.id,'0');assert.equal(proposal.endTs,end.toString());assert.deepEqual(proposal.calls,plan.calls);
 assert.equal(checkFinalization(input,plan,proposal,tx('final')).txHash,hash(62));
});
for(const [label,mutate] of [
 ['wrong title',a=>{a[0]='0x1234'}],['duration differs',a=>{a[2]=11}],['third option',a=>{a[3]=3;a[4].push([])}],['restricted electorate',a=>{a[5]=[1n]}],
 ['funded call',a=>{a[4][0][0].value=1n}],['outer target differs',a=>{a[4][0][0].target=addr(999)}],['inner calldata differs',a=>{a[4][0][0].data='0x1234'}],['rejection contains action',a=>{a[4][1].push(a[4][0][0])}],
 ['call order differs',a=>{a[4][0].reverse()}],
])test('proposal rejects '+label,()=>{
 const t=tx('proposal'),args=structuredClone(createArgs);mutate(args);
 t.tx.input=enc(HV,'createProposal',args);assert.throws(()=>checkProposal(input,plan,t));
});
test('proposal rejects override selector or appended bytes',()=>{
 const t=tx('proposal');t.tx.input=enc(HV,'createProposalV2',[...createArgs,0,false]);assert.throws(()=>checkProposal(input,plan,t),/selector/);
 t.tx.input=enc(HV,'createProposal',createArgs)+'ff';assert.throws(()=>checkProposal(input,plan,t),/calldata/);
});
test('proposal rejects fake event address, duplicate event, wrong binding window',()=>{
 const t=tx('proposal');t.receipt.logs[0].address=addr(999);assert.throws(()=>checkProposal(input,plan,t),/event/);
 const u=tx('proposal');u.receipt.logs.push(u.receipt.logs[0]);assert.throws(()=>checkProposal(input,plan,u),/unique/);
 const q=tx('proposal');q.receipt.logs[1]=log(HV,'BindingWindow',{id:0n,rejectIndex:0n,quorum:2,threshold:51,voteBlock,executableAfter:after,expiresAt:expires},H);assert.throws(()=>checkProposal(input,plan,q),/binding window/);
});
for(const [label,mutate] of [
 ['wrong finalization calldata',t=>{t.tx.input=enc(HV,'announceWinner',[1n])}],['before actual close',t=>{t.block.timestamp=hex(end-1n)}],
 ['false outer-success winner',t=>{t.receipt.logs[4]=log(HV,'Winner',{id:0n,winningIdx:0n,valid:true,executed:false,timestamp:BigInt(t.block.timestamp)},H)}],
 ['wrong choice',t=>{t.receipt.logs[3]=log(HV,'ProposalExecuted',{id:0n,winningIdx:1n,numCalls:2n},H)}],
 ['one call only',t=>{t.receipt.logs[2]=log(EX,'BatchExecuted',{proposalId:0n,calls:1n},E)}],
 ['different PT amounts',t=>{t.receipt.logs[0]=log(PT,'IssuanceLimitsSet',{epochCap:input.epochCap-1n,delegatedAwardCap:input.maxAward},P)}],
 ['different timing',t=>{t.receipt.logs[1]=log(HV,'BindingTimingSet',{minimumVoteMinutes:10,reviewDelaySeconds:61,executionWindowSeconds:3600},H)}],
 ['forged effect at other module',t=>{t.receipt.logs[0].address=addr(999)}],
 ['duplicated effect',t=>{t.receipt.logs.push(t.receipt.logs[1])}],
 ['nested failure',t=>{t.receipt.logs.push(log(HV,'ProposalExecutionFailed',{id:0n,winningIdx:0n,reason:'0x1234'},H))}],
])test('finalization rejects '+label,()=>{
 const t=tx('final');mutate(t);assert.throws(()=>checkFinalization(input,plan,checkProposal(input,plan,tx('proposal')),t));
});
function mockTx(transaction,change=()=>{}){
 const t=structuredClone(transaction);change(t);
 return async(method,args)=>{
  if(method==='eth_getTransactionByHash')return t.tx;
  if(method==='eth_getTransactionReceipt')return t.receipt;
  if(method==='eth_getBlockByNumber')return t.block;
  assert.fail('unexpected RPC '+method);
 };
}
test('canonicalTx requires direct successful finalized agent transaction',async()=>{
 const fixture=tx('proposal');
 assert.equal((await canonicalTx(mockTx(fixture),{number:'0x110'},fixture.tx.hash,H,input.agents)).tx.hash,fixture.tx.hash);
 const cases=[
  t=>{t.receipt.status='0x0'},t=>{t.receipt.transactionHash=hash(99)},t=>{t.block.hash=hash(99)},t=>{t.tx.value='0x1'},t=>{t.tx.to=addr(999)},t=>{t.tx.from=addr(999);t.receipt.from=t.tx.from},t=>{t.tx.blockNumber='0x105'},t=>{t.receipt.blockNumber='0x111';t.tx.blockNumber='0x111'}
 ];
 for(const change of cases)await assert.rejects(canonicalTx(mockTx(fixture,change),{number:'0x110'},fixture.tx.hash,H,input.agents));
});
test('checkSetupAt rejects altered plan before requesting a proposal',async()=>{
 const old=g.collect;let calls=0;
 try{
  g.collect=async()=>f;
  const changed=JSON.parse(json(plan));changed.calls[0].value='1';
  await assert.rejects(checkSetupAt(async(method)=>{calls++;assert.equal(method,'eth_getBlockByNumber');return f.block;},{number:'0x105'},input,changed,hash(61),null),/reconstructed historical/);
  assert.equal(calls,1);
 }finally{g.collect=old;}
});
test('CLI refuses malformed credential-looking or linked input without making network reads or echoing bytes',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'argus-setup-check-'));
 try{
  const marker='SECRET-LIKE-BYTES-MUST-NOT-APPEAR',bad=path.join(root,'bad.json'),out=path.join(root,'out.json'),link=path.join(root,'linked.json');
  fs.writeFileSync(bad,marker,{mode:0o600});fs.symlinkSync(bad,link);
  for(const inputPath of [bad,link]){
   const r=spawnSync(process.execPath,[path.join(__dirname,'check-argus2-setup.cjs'),'--setup-input',inputPath,'--plan',bad,'--proposal-tx',hash(61),'--out',out],{encoding:'utf8',timeout:5000});
   assert.notEqual(r.status,0);assert.ok(!r.stdout.includes(marker)&&!r.stderr.includes(marker));assert.equal(fs.existsSync(out),false);
  }
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

// The chain reader is exercised through real ABI data, independently of the
// pure receipt tests. Fixture bytecodes use short synthetic bytes with known
// hashes; historical fresh-state/full release comparison stays in the real
// planner's own gate tests. No RPC mutation is accepted by this fixture.
const {readCurrent}=require('./check-argus2-setup.cjs');
function mockCurrent(finalized,change=()=>{}){
 const p=structuredClone(plan),codes={},role=BigInt(p.genesis.role);
 for(const [i,x] of p.modules.entries()){
  const a=hex(128+i),b=hex(192+i);codes[x.proxy.toLowerCase()]=a;codes[x.beacon.toLowerCase()]=b;
  x.proxyCodeHash=v.keccak256(a);x.beaconCodeHash=v.keccak256(b);
 }
 const state={policy:{threshold:51,quorum:2,voteBlock,binding:true,executor:by.Executor,authority:by.MembershipAuthority,electorateVersion:4n,executableAfter:after,expiresAt:expires},
  classes:[{strategy:0,slicePct:100,quadratic:false,minBalance:0n,asset:v.zeroAddress,hatIds:[]}],classSubject:role,
  proposalCount:1n,ddProposalCount:0n,subjectCount:2n,memberCount:3n,snapshotMembers:3n,member:true,issuance:finalized?[input.epochCap,input.maxAward,0n]:[0n,0n,0n],timing:finalized?[10,60,3600]:[0,0,0],reserves:[0n,true],
  packed:hash(BigInt(by.Executor)<<96n),totalSupply:0n,mode:1,founderSubjects:[],...{}};
 change(state,codes);
 const hnames=new Set(['proposalPolicy','getProposalClasses','proposalClassSubject','pollRestricted','proposalEndTimestamp']),reads=[];
 async function rpc(method,args){
  reads.push([method,args]);
  switch(method){
   case 'eth_getCode':return codes[args[0].toLowerCase()];
   case 'eth_getBalance':return '0x0';
   case 'eth_getStorageAt':return eq(args[1],g.countersSlot)?state.packed:hash(BigInt(p.modules.find(x=>eq(x.proxy,args[0])).beacon));
   case 'eth_call':{
    const c=args[0],hv=eq(c.to,H)&&(()=>{try{return hnames.has(v.decodeFunctionData({abi:HV,data:c.data}).functionName);}catch{return false;}})();
    const abi=hv?HV:g.abi,{functionName:fn,args:a}=v.decodeFunctionData({abi,data:c.data});let result;
    switch(fn){
     case 'proxyOf':result=p.modules.find(x=>eq(v.keccak256(v.toHex(x.type)),a[1])).proxy;break;
     case 'mode':result=state.mode;break;
     case 'implementation':result=p.modules.find(x=>eq(x.beacon,c.to)).candidate;break;
     case 'pendingOwner':result=v.zeroAddress;break;
     case 'owner':result=by.Executor;break;
     case 'proposalPolicy':result=state.policy;break;
     case 'getProposalClasses':result=state.classes;break;
     case 'proposalClassSubject':result=state.classSubject;break;
     case 'proposalsCount':result=eq(c.to,H)?state.proposalCount:state.ddProposalCount;break;
     case 'pollRestricted':result=false;break;
     case 'proposalEndTimestamp':result=end;break;
     case 'subjectCount':result=state.subjectCount;break;
     case 'memberCount':result=eq(args[1],hex(voteBlock))?state.snapshotMembers:state.memberCount;break;
     case 'userSubjects':result=eq(a[0],input.founder)?state.founderSubjects:[role];break;
     case 'isMember':result=state.member;break;
     case 'issuanceLimits':result=state.issuance;break;
     case 'bindingTiming':result=state.timing;break;
     case 'bountyReserves':result=state.reserves;break;
     case 'totalSupply':result=state.totalSupply;break;
     default:assert.fail('unexpected read '+fn);
    }
    return v.encodeFunctionResult({abi,functionName:fn,result});
   }
   default:assert.fail('unexpected RPC '+method);
  }
 }
 return{p,rpc,reads};
}
test('current scope verifies canonical requested state before and after setup and reads snapshot seats',async()=>{
 const old=g.collectStaticRelease;
 try{
  g.collectStaticRelease=async()=>f.release;
  const proposal=checkProposal(input,plan,tx('proposal')),finalization=checkFinalization(input,plan,proposal,tx('final'));
  for(const stage of [false,true]){
   const {p,rpc,reads}=mockCurrent(stage);
   const checked=await readCurrent(rpc,{number:'0x110'},input,p,proposal,stage?finalization:null);
   assert.equal(checked.bindings.length,8);
   assert.deepEqual(checked.issuance,stage?['3000000000000000000','1000000000000000000','0']:['0','0','0']);
   assert.equal(reads.filter(([method,p])=>method==='eth_call'&&p[1]===hex(voteBlock)).length,7);
  }
 }finally{g.collectStaticRelease=old;}
});
test('current-scope reader refuses changed code, electorate, policy or setup effects',async()=>{
 const old=g.collectStaticRelease;
 try{
  g.collectStaticRelease=async()=>f.release;
  const proposal=checkProposal(input,plan,tx('proposal')),finalization=checkFinalization(input,plan,proposal,tx('final'));
  for(const change of [
   (_s,codes)=>{codes[by.HybridVoting.toLowerCase()]='0xff'},s=>{s.mode=0},s=>{s.policy.quorum=1},s=>{s.policy.authority=addr(99)},s=>{s.classes[0].quadratic=true},s=>{s.classSubject=0n},s=>{s.snapshotMembers=4n},s=>{s.member=false},s=>{s.founderSubjects=[1n]},s=>{s.proposalCount=2n},s=>{s.ddProposalCount=1n},s=>{s.issuance[2]=1n},s=>{s.timing[1]=59},s=>{s.reserves[0]=1n},s=>{s.packed=hash((BigInt(by.Executor)<<96n)|1n)},s=>{s.totalSupply=1n},
  ]){
   const {p,rpc}=mockCurrent(true,change);await assert.rejects(readCurrent(rpc,{number:'0x110'},input,p,proposal,finalization));
  }
 }finally{g.collectStaticRelease=old;}
});

test('owned setup canonical location requires matching transaction and receipt index',async()=>{
 const fixture=tx('final'),common={number:'0x110'};
 const get=change=>canonicalTx(mockTx(fixture,change),common,fixture.tx.hash,H,input.agents,{requireLocation:true});
 await assert.rejects(get(()=>{}),/matching actual finalized transaction index/);
 await assert.rejects(get(t=>{t.tx.transactionIndex='0x7';t.receipt.transactionIndex='0x8'}),/matching actual finalized transaction index/);
 const checked=await get(t=>{t.tx.transactionIndex='0x7';t.receipt.transactionIndex='0x7'});
 assert.equal(checked.location,'7');
 assert.equal(checkFinalization(input,plan,checkProposal(input,plan,tx('proposal')),checked).transactionIndex,'7');
});
