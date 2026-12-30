'use strict';
// Read-only operator helper: prove that the first direct-Static ballot really
// corresponds to the reviewed unsigned plan, and (optionally) executed exactly
// the two approved effects. Never signs, submits, loads a profile or pins IPFS.
const fs=require('node:fs'),path=require('node:path'),{parseArgs}=require('node:util'),v=require('viem');
const g=require('./prepare-argus2-pin-plan.cjs');
const owned=require('./operator-rpc-sources.cjs');
const HV=require('../../src/abi/HybridVotingNew.json');
const PT=require('../../src/abi/ParticipationToken.json');
const EX=require('../../src/abi/Executor.json');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const json=x=>JSON.stringify(x,(_,y)=>typeof y==='bigint'?y.toString():y);
class SetupCheckError extends Error{}
const must=(ok,msg)=>{if(!ok)throw new SetupCheckError(msg);};
const hash=x=>typeof x==='string'&&/^0x[0-9a-f]{64}$/i.test(x)&&!same(x,v.zeroHash);
const qty=x=>typeof x==='string'&&/^0x[0-9a-f]+$/i.test(x);
const asHex=n=>'0x'+BigInt(n).toString(16);
const fn=(abi,name,args=[])=>v.encodeFunctionData({abi,functionName:name,args});
const result=(abi,name,data)=>v.decodeFunctionResult({abi,functionName:name,data});
const moduleMap=plan=>Object.fromEntries(plan.modules.map(x=>[x.type,x]));
const title=plan=>plan.cliArgs[plan.cliArgs.indexOf('--name')+1];
function events(receipt,address,abi,name){
 return receipt.logs.filter(l=>same(l.address,address)).flatMap(l=>{
  try {const e=v.decodeEventLog({abi,data:l.data,topics:l.topics});return e.eventName===name?[e.args]:[];} catch{return [];}
 });
}
function one(list,message){must(list.length===1,message);return list[0];}
async function canonicalTx(rpc,common,txHash,target,actors,{requireLocation=false}={}){
 const [tx,r]=await Promise.all([rpc('eth_getTransactionByHash',[txHash]),rpc('eth_getTransactionReceipt',[txHash])]);
 must(tx&&r&&same(tx.hash,txHash)&&same(r.transactionHash,txHash)&&BigInt(r.status)===1n&&qty(r.blockNumber)&&BigInt(r.blockNumber)<=BigInt(common.number)&&same(tx.blockHash,r.blockHash)&&same(tx.blockNumber,r.blockNumber)&&same(tx.to,target)&&same(r.to,target)&&same(tx.from,r.from)&&actors.some(a=>same(a,tx.from))&&BigInt(tx.value)===0n&&Array.isArray(r.logs),'Need a finalized successful exact direct transaction by a reviewed agent');
 const b=await rpc('eth_getBlockByNumber',[r.blockNumber,false]);
 must(b&&same(b.hash,r.blockHash)&&same(b.number,r.blockNumber)&&qty(b.timestamp),'Transaction is not canonical');
 const location=qty(tx.transactionIndex)&&qty(r.transactionIndex)&&BigInt(tx.transactionIndex)===BigInt(r.transactionIndex)?BigInt(tx.transactionIndex).toString():undefined;
 if(requireLocation)must(location!==undefined,'Need matching actual finalized transaction index from both transaction and receipt');
 return {tx,receipt:r,block:b,...(location!==undefined?{location}:{})};
}
function checkProposal(input,plan,transaction){
 const m=moduleMap(plan),{tx,receipt,block}=transaction;
 const parsed=v.decodeFunctionData({abi:HV,data:tx.input});
 must(parsed.functionName==='createProposal','Setup must use the original reviewed createProposal selector');
 const [t,description,duration,options,batches,hats]=parsed.args;
 must(same(t,v.toHex(title(plan)))&&Number(duration)===input.bootstrapVoteMinutes&&Number(options)===2&&hats.length===0&&batches.length===2&&batches[0].length===2&&batches[1].length===0,'Setup title/duration/electorate/options/batches mismatch');
 must(batches[0].every((c,i)=>same(c.target,plan.calls[i].target)&&BigInt(c.value)===0n&&same(c.data,plan.calls[i].data)),'The actual two checked calls differ from the reviewed plan');
 // Require the ABI-canonical calldata, not a selector followed by hidden extra
 // bytes; description hash is observed, not a verification of IPFS labels.
 must(same(tx.input,fn(HV,'createProposal',parsed.args)),'Non-canonical proposal calldata');
 const p=one(events(receipt,m.HybridVoting.proxy,HV,'NewProposal'),'Missing unique setup proposal event');
 const b=one(events(receipt,m.HybridVoting.proxy,HV,'BindingWindow'),'Missing unique setup binding-window event');
 must(p.id===0n&&Number(p.numOptions)===2&&same(p.title,t)&&same(p.descriptionHash,description)&&p.created===BigInt(block.timestamp)&&p.endTs===p.created+BigInt(duration)*60n,'Unexpected proposal event or vote boundary');
 must(b.id===0n&&b.rejectIndex===1n&&Number(b.quorum)===2&&Number(b.threshold)===51&&b.executableAfter>=p.endTs,'Unexpected binding window/quorum/threshold');
 must(events(receipt,m.HybridVoting.proxy,HV,'NewHatProposal').length===0&&events(receipt,m.HybridVoting.proxy,HV,'ProposalConfigV2').length===0,'Unreviewed restricted or override ballot event');
 return {id:'0',txHash:tx.hash,blockNumber:block.number,blockHash:block.hash,actor:tx.from,descriptionHash:description,created:p.created.toString(),endTs:p.endTs.toString(),voteBlock:b.voteBlock.toString(),executableAfter:b.executableAfter.toString(),expiresAt:b.expiresAt.toString(),calls:plan.calls};
}
function checkFinalization(input,plan,proposal,transaction){
 const m=moduleMap(plan),{tx,receipt,block}=transaction;
 must(same(tx.input,fn(HV,'announceWinner',[0n]))&&BigInt(block.number)>BigInt(proposal.blockNumber)&&BigInt(block.timestamp)>=BigInt(proposal.executableAfter),'Wrong finalization target, proposal, or execution boundary');
 must(BigInt(proposal.expiresAt)===0n||BigInt(block.timestamp)<=BigInt(proposal.expiresAt),'Setup finalized outside its binding window');
 const winner=one(events(receipt,m.HybridVoting.proxy,HV,'Winner'),'Missing unique Winner');
 const exec=one(events(receipt,m.HybridVoting.proxy,HV,'ProposalExecuted'),'Missing unique ProposalExecuted');
 const batch=one(events(receipt,m.Executor.proxy,EX,'BatchExecuted'),'Missing unique BatchExecuted');
 must(winner.id===0n&&winner.winningIdx===0n&&winner.valid&&winner.executed&&winner.timestamp===BigInt(block.timestamp)&&exec.id===0n&&exec.winningIdx===0n&&exec.numCalls===2n&&batch.proposalId===0n&&batch.calls===2n&&events(receipt,m.HybridVoting.proxy,HV,'ProposalExecutionFailed').length===0,'Setup did not execute the exact approved two-call option');
 const caps=one(events(receipt,m.ParticipationToken.proxy,PT,'IssuanceLimitsSet'),'Missing unique IssuanceLimitsSet');
 const timing=one(events(receipt,m.HybridVoting.proxy,HV,'BindingTimingSet'),'Missing unique BindingTimingSet');
 must(caps.epochCap===input.epochCap&&caps.delegatedAwardCap===input.maxAward&&[timing.minimumVoteMinutes,timing.reviewDelaySeconds,timing.executionWindowSeconds].every((x,i)=>Number(x)===input.timing[i]),'Executed issuance/timing differ from the reviewed input');
 return {txHash:tx.hash,blockNumber:block.number,blockHash:block.hash,actor:tx.from,...(transaction.location!==undefined?{transactionIndex:transaction.location}:{})};
}
async function readCurrent(rpc,block,input,plan,proposal,finalization){
 const m=moduleMap(plan),at=block.number,H=m.HybridVoting.proxy,P=m.ParticipationToken.proxy,T=m.TaskManager.proxy,E=m.Executor.proxy,A=m.MembershipAuthority.proxy;
 const read=async(abi,to,name,args=[],tag=at)=>result(abi,name,await rpc('eth_call',[{to,data:fn(abi,name,args)},tag]));
 const call=(to,name,args=[])=>read(g.abi,to,name,args);
 const codeHash=async a=>v.keccak256(await rpc('eth_getCode',[a,at]));
 // Global reviewed release must still be active; recheck each local proxy's
 // identity, exact bytecode, beacon and ownership independently of its label.
 const release=await g.collectStaticRelease(rpc,block);g.requireStaticReleaseEvidence(release);
 const bindings=await Promise.all(plan.modules.map(async x=>{
  const [proxy,slot,proxyHash,beaconHash,mode,impl,pending,owner]=await Promise.all([
   call(g.staticManifest.registry,'proxyOf',[input.orgId,v.keccak256(v.toHex(x.type))]),rpc('eth_getStorageAt',[x.proxy,g.beaconSlot,at]),codeHash(x.proxy),codeHash(x.beacon),call(x.beacon,'mode'),call(x.beacon,'implementation'),call(x.beacon,'pendingOwner'),call(x.beacon,'owner')]);
  must(same(proxy,x.proxy)&&same('0x'+slot.slice(-40),x.beacon)&&same(proxyHash,x.proxyCodeHash)&&same(beaconHash,x.beaconCodeHash)&&Number(mode)===1&&same(impl,x.candidate)&&same(pending,v.zeroAddress)&&same(owner,E),'A reviewed local Static module binding changed');
  return {type:x.type,proxy,beacon:x.beacon,implementation:impl};
 }));
 const [policy,classes,classSubject,totalProposals,restricted,end,otherProposals,subjectCount,memberCount,founderSubjects,issuance,timing,reserves,supply,packed,execBalance,taskBalance]=await Promise.all([
  read(HV,H,'proposalPolicy',[0n]),read(HV,H,'getProposalClasses',[0n]),read(HV,H,'proposalClassSubject',[0n,0n]),call(H,'proposalsCount'),read(HV,H,'pollRestricted',[0n]),read(HV,H,'proposalEndTimestamp',[0n]),call(m.DirectDemocracyVoting.proxy,'proposalsCount'),
  call(A,'subjectCount'),call(A,'memberCount',[BigInt(plan.genesis.role)]),call(A,'userSubjects',[input.founder]),call(P,'issuanceLimits'),call(H,'bindingTiming'),call(T,'bountyReserves',[v.zeroAddress]),call(P,'totalSupply'),rpc('eth_getStorageAt',[T,g.countersSlot,at]),rpc('eth_getBalance',[E,at]),rpc('eth_getBalance',[T,at])]);
 must(totalProposals===1n&&!restricted&&end===BigInt(proposal.endTs)&&Number(policy.threshold)===input.threshold&&Number(policy.quorum)===2&&policy.binding&&same(policy.executor,E)&&same(policy.authority,A)&&policy.voteBlock===BigInt(proposal.voteBlock)&&policy.executableAfter===BigInt(proposal.executableAfter)&&policy.expiresAt===BigInt(proposal.expiresAt),'The live proposal snapshot differs from the reviewed setup ballot');
 const role=BigInt(plan.genesis.role),c=classes[0];
 must(classes.length===1&&Number(c.strategy)===0&&Number(c.slicePct)===100&&!c.quadratic&&c.minBalance===0n&&same(c.asset,v.zeroAddress)&&((classSubject===role&&c.hatIds.length<=1&&(c.hatIds.length===0||c.hatIds[0]===role))||(classSubject===0n&&c.hatIds.length===1&&c.hatIds[0]===role)),'The frozen setup electorate differs from the original direct-member class');
 const voteTag=asHex(proposal.voteBlock);
 must(BigInt(voteTag)>=BigInt(plan.anchor.number)&&BigInt(voteTag)<=BigInt(proposal.blockNumber),'Unexpected setup electorate snapshot block');
 must(await read(g.abi,A,'memberCount',[role],voteTag)===3n,'Founding electorate had changed at the vote snapshot');
 must(otherProposals===0n&&subjectCount===2n&&memberCount===3n&&founderSubjects.length===0,'Outside proposal or changed founding role');
 for(const actor of input.agents){
  const [subjects,member,snapSubjects,snapMember]=await Promise.all([call(A,'userSubjects',[actor]),call(A,'isMember',[role,actor]),read(g.abi,A,'userSubjects',[actor],voteTag),read(g.abi,A,'isMember',[role,actor],voteTag)]);
  must(subjects.length===1&&subjects[0]===role&&member&&snapSubjects.length===1&&snapSubjects[0]===role&&snapMember,'A reviewed agent lacks the exact current or snapshotted role');
 }
 must(supply===0n&&reserves[0]===0n&&reserves[1]&&BigInt(packed)===(BigInt(E)<<96n)&&BigInt(execBalance)===0n&&BigInt(taskBalance)===0n,'Nonfresh research or native treasury state');
 const expectedCaps=finalization?[input.epochCap,input.maxAward,0n]:[0n,0n,0n],expectedTiming=finalization?input.timing:[0,0,0];
 must(issuance.every((x,i)=>x===expectedCaps[i])&&timing.every((x,i)=>Number(x)===expectedTiming[i]),'Current issuance/timing differs from the reviewed stage');
 return {bindings,issuance:issuance.map(String),timing:timing.map(Number),reserves:[reserves[0].toString(),reserves[1]],eligibleActors:input.agents,proposalCount:totalProposals.toString()};
}
async function checkSetupAt(rpc,common,input,reviewed,proposalTx,finalizationTx){
 // Reconstruct from original *pre-proposal* finalized anchor, not synthetic
 // values from the locally supplied plan or a stale indexer snapshot.
 const pivot=await rpc('eth_getBlockByNumber',[reviewed.anchor.number,false]);
 must(pivot&&same(pivot.hash,reviewed.anchor.hash)&&same(pivot.number,reviewed.anchor.number)&&BigInt(pivot.number)<BigInt(common.number),'Reviewed pre-proposal anchor is missing or not historical');
 const fresh=await g.collect(rpc,pivot,input);
 const plan=g.makePlan(input,fresh);
 const {rpcPolicy,...reviewedBody}=reviewed;
 must(json(plan)===json(reviewedBody),'Compared plan differs from the independently reconstructed historical plan');
 const H=moduleMap(plan).HybridVoting.proxy;
 const creation=await canonicalTx(rpc,common,proposalTx,H,input.agents,{requireLocation:reviewed.rpcPolicy!==undefined});
 must(BigInt(creation.block.number)>BigInt(pivot.number),'Proposal predates the reviewed fresh-state plan');
 const proposal=checkProposal(input,plan,creation);
 let finalization=null;
 if(finalizationTx){must(!same(finalizationTx,proposalTx),'Creation and finalization are distinct transactions');finalization=checkFinalization(input,plan,proposal,await canonicalTx(rpc,common,finalizationTx,H,input.agents,{requireLocation:reviewed.rpcPolicy!==undefined}));}
 const current=await readCurrent(rpc,common,input,plan,proposal,finalization);
 return {proposal,finalization,current};
}
async function checkSetup(raw,reviewed,proposalTx,finalizationTx,options={}){
 const input=g.validateInput(raw);
 must(input.deploymentTarget==='release-static'&&reviewed?.deploymentTarget==='release-static'&&reviewed?.status==='UNSIGNED_REVIEW_ONLY'&&qty(reviewed.anchor?.number)&&hash(reviewed.anchor?.hash)&&hash(proposalTx)&&(!finalizationTx||hash(finalizationTx)),'Use a reviewed direct Static plan and actual public transaction hashes');
 owned.samePolicy(reviewed.rpcPolicy,options.operatorSources);
 const {anchor,facts,rpcPolicy,executionAnchor}=await g.readTwoFinalized((rpc,b)=>checkSetupAt(rpc,b,input,reviewed,proposalTx,finalizationTx),options);
 return {status:finalizationTx?'STATIC_SETUP_FINALIZATION_READ_ONLY_VERIFIED':'STATIC_SETUP_BALLOT_READ_ONLY_VERIFIED',chainId:100,source:g.staticManifest.sourceCommit,orgId:input.orgId,genesisTxHash:input.genesisTxHash,planAnchor:reviewed.anchor,anchor:{number:anchor.number,hash:anchor.hash,timestamp:anchor.timestamp},...facts,...(rpcPolicy?{rpcPolicy,executionAnchor}:{}),note:'Checks on-chain calldata, snapshot and effects, not IPFS labels or external inference. Independent voting/authorization and separate live prepare/check remain mandatory.'};
}
function privateJson(file){
 must(typeof file==='string'&&path.isAbsolute(file)&&path.resolve(file)===file&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,98}\.json$/i.test(path.basename(file)),'Explicit normalized absolute visible JSON path required');
 const dir=path.dirname(file),ds=fs.lstatSync(dir);
 must(ds.isDirectory()&&fs.realpathSync(dir)===dir&&(ds.mode&0o077)===0&&(typeof process.getuid!=='function'||ds.uid===process.getuid()),'JSON parent must be a real owner-only directory');
 return file;
}
function load(file){
 privateJson(file);let fd;
 try{
  const st=fs.lstatSync(file);must(st.isFile()&&st.nlink===1&&(st.mode&0o077)===0&&(typeof process.getuid!=='function'||st.uid===process.getuid())&&st.size<=2*1024*1024,'Unsafe input');
  fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)|(fs.constants.O_NONBLOCK??0));
  const opened=fs.fstatSync(fd);must(opened.dev===st.dev&&opened.ino===st.ino&&opened.isFile()&&opened.nlink===1&&(opened.mode&0o077)===0&&opened.size===st.size,'Unsafe input');
  const raw=Buffer.alloc(st.size+1);let n=0;while(n<raw.length){const len=fs.readSync(fd,raw,n,raw.length-n,null);if(!len)break;n+=len;}
  must(n===st.size&&fs.fstatSync(fd).size===st.size,'Unsafe input');return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw.subarray(0,n)));
 }catch{throw Error('Input must be a bounded, owner-only regular JSON file (no links)');}finally{if(fd!==undefined)fs.closeSync(fd);}
}
async function main(argv){
 if(argv.length===1&&argv[0]==='--help'){console.log('Read-only proof of exact direct Static setup. --setup-input ABS_JSON --plan ABS_JSON --proposal-tx HASH [--finalization-tx HASH] --out ABS_NEW_JSON [--operator-sources OWNER_JSON]');return;}
 const names=['setup-input','plan','proposal-tx','finalization-tx','out','operator-sources'];let p;
 try{p=parseArgs({args:argv,strict:true,allowPositionals:false,tokens:true,options:Object.fromEntries(names.map(k=>[k,{type:'string'}]))});}catch{throw Error('Invalid options; see --help');}
 must(new Set(p.tokens.map(x=>x.name)).size===p.tokens.length&&names.filter(x=>x!=='finalization-tx'&&x!=='operator-sources').every(k=>p.values[k]),'Missing or duplicate explicit options');
 const a=p.values,out=privateJson(a.out);must(!fs.existsSync(out),'Report destination already exists');
 const report=await checkSetup(load(a['setup-input']),load(a.plan),a['proposal-tx'],a['finalization-tx'],a['operator-sources']?{operatorSources:owned.readPolicy(a['operator-sources'])}:{});
 const fd=fs.openSync(out,'wx',0o600);try{fs.writeFileSync(fd,json(report)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 console.log(report.status+'; no signing, pinning, voting or transaction performed.');
}
if(require.main===module)main(process.argv.slice(2)).catch(error=>{console.error('Setup check refused: '+(error instanceof SetupCheckError?error.message:'Inspect actual public inputs, exact proposal/receipt, canonical release and expected state.')+' No fallback or transaction.');process.exitCode=1;});
module.exports={checkSetup,checkSetupAt,checkProposal,checkFinalization,canonicalTx,readCurrent};
