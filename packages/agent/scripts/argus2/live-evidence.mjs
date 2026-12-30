// Non-secret, owner-scoped transaction evidence. A hash is not an authority:
// every prior receipt is independently matched to the exact deterministic action.
import fs from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
import { digest,readJson,writeAtomic,loadState,isStopped } from './state.mjs';
import { replay } from './cooperative.mjs';
import { buildProtocolAction,verifyProtocolReceipt,verifyProtocolPrefix } from './local-chain.mjs';
import { assert,eq,isHash,qty,protocolManifest,fixedResearchTitle,manifestApproval } from './live-scope.mjs';
import { lookupAuthenticatedEnvelope } from './live-history.mjs';

export const EVIDENCE='live-chain-evidence.json';
export const applied=cp=>cp.events.filter(e=>e.type==='action.applied');
const asNum=x=>BigInt(x);
const V=new ethers.utils.Interface(['function announceWinner(uint256 id) returns (uint256 winner,bool valid)']);
const hex=x=>ethers.utils.hexValue(ethers.BigNumber.from(x.toString()));
export function stopCheck(dir,m,deadline){
 assert(!isStopped(dir),'Owner STOP is present');
 assert(Date.now()<m.limits.expiresAtMs&&Date.now()<deadline,'Owner authorization or operation time bound reached');
}

export function loadEvidence(dir,cp,m,{create=false}={}){
 // A rehearsal receipt is never substituted for real-chain evidence or vice versa.
 assert(!fs.existsSync(path.join(dir,'local-chain-evidence.json')),'Use a fresh state with production identities; cannot mix local and live evidence');
 const file=path.join(dir,EVIDENCE);
 if(!fs.existsSync(file)){
  assert(create||applied(cp).length===0,'Missing live journal for an existing run');
  assert(applied(cp).length===0,'Live transport needs an unexecuted fresh checkpoint');
  return {version:1,configHash:cp.configHash,binding:manifestApproval(m),records:[],pending:null};
 }
 const env=readJson(file),{checksum,...e}=env;
 assert(checksum===digest(e)&&e.version===1&&e.configHash===cp.configHash&&e.binding===manifestApproval(m)&&Array.isArray(e.records)&&e.records.length<=applied(cp).length,'Live evidence integrity or binding mismatch');
 validateEvidence(e,cp,m);return e;
}
export function persistEvidence(dir,e){writeAtomic(path.join(dir,EVIDENCE),{...e,checksum:digest(e)});}
function matchEvent(record,event){
 assert(event&&record&&record.eventHash===event.hash&&record.kind===event.data.action.kind&&record.actor===event.data.action.actor&&record.project===event.data.action.project,'Live evidence does not match exact action prefix');
}
function validateBlockLocation(r){
 assert(isHash(r.blockHash)&&qty(r.blockNumber,'included block number')>=0n&&qty(r.transactionIndex,'included transaction index')<4096n,'Invalid recorded block location');
}
function validateBeforeSend(r){
 assert(isHash(r.fromBlockHash)&&qty(r.fromBlock,'before-send block number')>=0n,'Invalid before-send block anchor');
}
function validateLocalHistoryEntry(r,{isPending}){
 if(r.skipped)return;
 if(!isPending||r.computedHash!==undefined)validateBeforeSend(r);
 else if(r.fromBlock!==undefined||r.fromBlockHash!==undefined)validateBeforeSend(r);
 if(!isPending||['blockHash','blockNumber','transactionIndex'].some(k=>r[k]!==undefined)){
  assert(!isPending||isHash(r.computedHash),'Inclusion location requires durable signed hash');
  validateBlockLocation(r);assert(qty(r.blockNumber)>=qty(r.fromBlock),'Confirmed action predates send anchor');
 }
 if(r.reverted!==undefined){
  const f=r.reverted;
  assert(isPending&&f&&Object.keys(f).sort().join(',')==='actualGasWei,blockHash,blockNumber,transactionIndex,txHash'&&isHash(r.computedHash)&&eq(f.txHash,r.computedHash),'Invalid mined revert marker');
  validateBlockLocation(f);assert(qty(f.blockNumber)>=qty(r.fromBlock)&&qty(f.actualGasWei)<=qty(r.reservedGasWei),'Invalid mined revert gas or block');
  if(r.blockNumber!==undefined)assert(f.blockNumber===r.blockNumber&&f.transactionIndex===r.transactionIndex&&eq(f.blockHash,r.blockHash),'Mined revert marker differs from recorded inclusion');
 }
}
function validateBudgetEntry(r,m,{isPending=false}={}){
 assert(r.txHash===undefined||isHash(r.txHash),'Invalid tx hash');
 if(r.skipped){
  assert(!isPending&&r.skipped==='abstention-no-ballot'&&!r.txHash&&!r.reservedGasWei,'Invalid skipped live action');return 0n;
 }
 const gas=qty(r.gasLimit,'gas limit',BigInt(m.limits.maxTxGas));
 const fee=qty(r.maxFeePerGasWei,'transaction max fee',qty(m.limits.maxFeePerGasWei));
 const tip=qty(r.maxPriorityFeePerGasWei,'transaction priority fee',qty(m.limits.maxPriorityFeePerGasWei));
 assert(gas>=21000n&&fee>0n&&tip<=fee&&qty(r.reservedGasWei,'reserved gas')===gas*fee,'Invalid gas reservation');
 if(r.kind==='vote.execute')assert(gas===BigInt(m.limits.voteExecuteGas),'Execution gas differs from explicit reviewed limit');
 assert(qty(r.nonce,'transaction nonce')<=9007199254740991n,'Invalid transaction nonce');
 if(!isPending)assert(isHash(r.txHash)&&isHash(r.blockHash)&&qty(r.actualGasWei,'actual gas')<=gas*fee,'Invalid confirmed gas evidence');
 if(m.version===2)validateLocalHistoryEntry(r,{isPending});
 else assert(r.reverted===undefined,'Revert markers require explicitly reviewed local mode');
 return gas*fee;
}

export function validateEvidence(e,cp,m){
 const events=applied(cp);
 const per=new Map();let total=0n;
 const nonces=Object.fromEntries(Object.entries(m.actors).map(([a,s])=>[a,qty(s.initialNonce)]));
 const sum=(r,i,pending)=>{
  const event=events[i];matchEvent(r,event);
  const cost=validateBudgetEntry(r,m,{isPending:pending});
  if(r.skipped)assert(event.data.action.kind==='vote.cast'&&event.data.result.choice==='abstain','Only abstentions skip a transaction');
  else {assert(qty(r.nonce)===nonces[r.actor],'Live action nonce not sequential');nonces[r.actor]++;}
  if(!pending&&r.kind==='task.create')assert(asNum(r.taskId)===BigInt(e.records.slice(0,i).filter(x=>x.kind==='task.create').length),'Unexpected existing task or ID sequence');
  if(!pending&&r.kind==='project.propose')assert(asNum(r.expectedProjectId)===BigInt(e.records.slice(0,i).filter(x=>x.kind==='vote.execute'&&x.approved).length),'Unexpected existing project or ID sequence');
  if(!pending&&r.kind==='task.review')assert(r.awarded===(event.data.result.decision==='approve'),'Recorded participation award differs from reviewed action');
  total+=cost;per.set(r.actor,(per.get(r.actor)??0n)+cost);
  assert(total<=qty(m.limits.maxTotalGasWei)&&per.get(r.actor)<=qty(m.limits.maxActorGasWei),'Approved aggregate gas budget exceeded');
 };
 assert(e.records.length+(e.pending?1:0)<=m.limits.maxActions,'Approved action count exceeded');
 e.records.forEach((r,i)=>sum(r,i,false));
 if(e.pending){sum(e.pending,e.records.length,true);assert(e.pending.built&&typeof e.pending.built==='object'&&e.pending.built.tx&&(e.pending.computedHash===undefined||isHash(e.pending.computedHash)),'Invalid pending live action');}
 return {total,per,nonces};
}

// In local mode the returned block body/receipt list is authenticated by
// the selected daemon; the independent exact signed-envelope, canonicality,
// confirmation, event and gas checks below still apply. No fallback.
export async function confirmedEnvelope(rpc,m,entry,expectedTx,hash,deadline,{tip}={}){
 return verifyConfirmedEnvelope(rpc,m,entry,expectedTx,hash,deadline,{tip});
}
async function verifyConfirmedEnvelope(rpc,m,entry,expectedTx,hash,deadline,{observed,tip}={}){
 assert(isHash(hash),'No signed transaction hash');
 const local=rpc.localLive===true;
 assert(local===(m.version===2),'Confirmation transport differs from reviewed manifest mode');
 const found=local?(observed??await lookupAuthenticatedEnvelope(rpc,hash,entry,{deadline,tip})):null;
 const [receipt,tx]=local?[found?.receipt,found?.tx]:await Promise.all([rpc.call('eth_getTransactionReceipt',[hash]),rpc.call('eth_getTransactionByHash',[hash])]);
 if(!receipt||!tx)return null;
 assert(eq(tx.hash,hash)&&eq(receipt.transactionHash,hash)&&isHash(receipt.blockHash)&&eq(receipt.blockHash,tx.blockHash)&&asNum(tx.blockNumber)===asNum(receipt.blockNumber),'Transaction receipt identity changed');
 assert(asNum(tx.chainId)===BigInt(m.chainId)&&asNum(tx.type)===2n&&(!tx.authorizationList||tx.authorizationList.length===0)&&(!tx.accessList||tx.accessList.length===0),'Not an allowed plain EIP-1559 EOA transaction');
 assert(eq(tx.from,m.actors[entry.actor].address)&&eq(tx.to,expectedTx.to)&&eq(tx.input,expectedTx.data)&&asNum(tx.value)===0n,'Transaction is not exact approved zero-value research intent');
 assert(asNum(tx.nonce)===qty(entry.nonce)&&asNum(tx.gas)===qty(entry.gasLimit)&&asNum(tx.maxFeePerGas)===qty(entry.maxFeePerGasWei)&&asNum(tx.maxPriorityFeePerGas)===qty(entry.maxPriorityFeePerGasWei),'Transaction nonce, gas or fee envelope differs');
 // Do not trust a remote JSON object's hash/from fields in isolation. Rebuild
 // the complete signed type-2 envelope, recover the sender and check the hash.
 const serialized=ethers.utils.serializeTransaction({chainId:m.chainId,type:2,to:tx.to,data:tx.input,value:0,nonce:Number(asNum(tx.nonce)),gasLimit:tx.gas,maxFeePerGas:tx.maxFeePerGas,maxPriorityFeePerGas:tx.maxPriorityFeePerGas,accessList:[]},{v:Number(asNum(tx.yParity??tx.v)),r:tx.r,s:tx.s});
 assert(eq(ethers.utils.keccak256(serialized),hash)&&eq(ethers.utils.parseTransaction(serialized).from,m.actors[entry.actor].address),'Signed transaction hash or recovered actor differs');

 const [canonical,height]=await Promise.all([rpc.call('eth_getBlockByNumber',[receipt.blockNumber,false]),rpc.call('eth_blockNumber')]);
 assert(canonical&&eq(canonical.hash,receipt.blockHash),'Receipt block is no longer canonical');
 if(asNum(height)-asNum(receipt.blockNumber)+1n<BigInt(m.limits.confirmations))return null;
 if(local){
  // effectiveGasPrice is an RPC-derived field, not part of the receipt trie.
  // Recompute the EIP-1559 price from the authenticated header + signed fee.
  const blockBase=asNum(found.baseFeePerGas),cap=qty(entry.maxFeePerGasWei),priority=qty(entry.maxPriorityFeePerGasWei);
  assert(blockBase>=0n&&blockBase<=cap,'Confirmed fee ceiling differs');
  const price=blockBase+priority<cap?blockBase+priority:cap;
  assert(price===asNum(receipt.effectiveGasPrice)&&asNum(receipt.gasUsed)>=21000n,'Receipt gas or effective price differs from authenticated block');
 }
 const actual=asNum(receipt.gasUsed)*asNum(receipt.effectiveGasPrice);
 assert(asNum(receipt.gasUsed)<=qty(entry.gasLimit)&&asNum(receipt.effectiveGasPrice)<=qty(entry.maxFeePerGasWei)&&actual<=qty(entry.reservedGasWei),'Actual gas exceeded approved envelope');
 const status=asNum(receipt.status);
 if(!local)assert(status===1n,'Transaction reverted; stop and reconcile spent gas without retry');
 else assert(status===0n||status===1n,'Invalid authenticated receipt status');
 const blockLocation=local?{blockNumber:found.blockNumber,transactionIndex:found.transactionIndex,blockHash:found.blockHash}:{};
 return {receipt,actualGasWei:actual.toString(),...blockLocation,...(local&&status===0n?{failed:'reverted-consumed-nonce'}:{})};
}
// Prior helper also reconstructs exact calldata using the original result,
// voting outcomes and prior confirmed IDs. Recheck envelope, canonicality,
// confirmations and cumulative reservation separately.
export async function verifyLivePrefix(rpc,m,cp,e,deadline,{tip:requiredTip}={}){
 validateEvidence(e,cp,m);
 // Single pinned snapshot per complete verification; never cache across
 // model calls, preflights, signer boundaries or later invocations. Shared
 // receipt/tx reads are reused only within this check.
 assert((rpc.localLive===true)===(m.version===2),'History transport differs from reviewed manifest mode');
 if(!e.records.some(r=>r.txHash)&&!requiredTip){
  await verifyProtocolPrefix(rpc,protocolManifest(m),cp,e,applied(cp),{titleForEvent:fixedResearchTitle});
  return;
 }
 const local=rpc.localLive===true;
 assert(local===(m.version===2),'History transport differs from reviewed manifest mode');
 // Identity is reauthenticated before trusting local history after restart.
 const {verifyLiveChainIdentity,pinLiveRpc}=local?await import('./live-scope.mjs'):{};
 const tip=local?(await verifyLiveChainIdentity(rpc,m)).tip:await rpc.call('eth_getBlockByNumber',['latest',false]);
 assert(tip&&isHash(tip.hash),'Unable to pin receipt verification block');
 if(requiredTip)assert(local&&eq(tip.number,requiredTip.number)&&eq(tip.hash,requiredTip.hash)&&eq(tip.stateRoot,requiredTip.stateRoot),'Required local simulation head changed during prefix verification');
 const base=local?pinLiveRpc(rpc,tip,m):rpc;
 const cache=new Map(),locations=new Map();
 if(local){
  // Authenticate every recorded inclusion from exact body/receipt lists; a
  // locally persisted checksum/success is NEVER confirmation evidence.
  for(const r of e.records){
   if(!r.txHash)continue;
   const located=await lookupAuthenticatedEnvelope(rpc,r.txHash,r,{deadline,tip});
   assert(located,'Prior authenticated block or receipt unavailable; no local history fallback');
   locations.set(r.txHash.toLowerCase(),located);
  }
 }
 const snapshot={...(local?{localLive:true,localMode:rpc.localMode}:{}),call(method,params=[]){
  if(method==='eth_blockNumber')return Promise.resolve(tip.number);
  if(local&&['eth_getTransactionReceipt','eth_getTransactionByHash'].includes(method)){
   const x=locations.get(String(params[0]).toLowerCase());
   assert(x,'Unknown historical receipt requested');
   return Promise.resolve(method==='eth_getTransactionReceipt'?x.receipt:x.tx);
  }
  if(!['eth_getTransactionReceipt','eth_getTransactionByHash','eth_getBlockByNumber'].includes(method))return base.call(method,params);
  const key=method+JSON.stringify(params);
  if(!cache.has(key))cache.set(key,base.call(method,params));
  return cache.get(key);
 }};
 await verifyProtocolPrefix(snapshot,protocolManifest(m),cp,e,applied(cp),{titleForEvent:fixedResearchTitle});
 for(const r of e.records){
  if(r.skipped)continue;
  const tx=await snapshot.call('eth_getTransactionByHash',[r.txHash]);
  assert(tx,'Prior transaction disappeared');
  const checked=await verifyConfirmedEnvelope(snapshot,m,r,{to:tx.to,data:tx.input},r.txHash,deadline,{observed:locations.get(r.txHash.toLowerCase()),tip});
  assert(checked&&!checked.failed&&eq(checked.receipt.blockHash,r.blockHash)&&checked.actualGasWei===r.actualGasWei,'Prior receipt confirmations, block or gas evidence changed');
  if(local)assert(checked.blockNumber===r.blockNumber&&checked.transactionIndex===r.transactionIndex,'Recorded inclusion location changed');
 }
 // If any ancestor changed while checking cached historical receipts, the
 // captured descendant must change too. Re-read without cache to fail closed.
 const canonical=await rpc.call('eth_getBlockByNumber',[tip.number,false]);
 assert(canonical&&eq(canonical.hash,tip.hash),'Receipt verification snapshot reorged');
}

// Shared typed unsigned construction: no reservation, profile or signer access.
export async function buildReviewedUnsigned(rpc,m,cp,e,event){
 const p=protocolManifest(m),built=await buildProtocolAction(rpc,p,cp,e,event,{advanceClock:false,titleForEvent:fixedResearchTitle});
 if(built.skip||built.wait)return built;
 if(event.data.action.kind==='project.propose')assert(asNum(built.expectedProjectId)===BigInt(e.records.filter(r=>r.kind==='vote.execute'&&r.approved).length),'Unexpected existing project or ID sequence');
 assert(built.tx.value==='0x0'&&eq(built.tx.from,m.actors[event.data.action.actor].address)&&Object.values(p.modules).some(x=>eq(x,built.tx.to)),'Only exact zero-value module calls are allowed');
 return built;
}
export function verifyVoteSimulation(event,built,sim){
 if(event.data.action.kind==='vote.execute'){
  const [winner,valid]=V.decodeFunctionResult('announceWinner',sim);
  assert((valid&&winner.eq(0))===built.expectedApprove,'Actual vote disagrees with journal; no execution');
 }
}
export async function derivePending(rpc,m,cp,e,event,deadline,{binding,exactGasLimit}={}){
 // An explicit production local mode pins every dependent read/call/estimate
 // to the same freshly authenticated head. Legacy HTTPS behavior unchanged.
 const local=rpc.localLive===true;
 assert(local===(m.version===2),'Local transport differs from reviewed manifest mode');
 const {verifyLiveChainIdentity,pinLiveRpc}=local?await import('./live-scope.mjs'):{};
 const localTip=local?(await verifyLiveChainIdentity(rpc,m)).tip:null;
 if(local&&binding)assert(eq(localTip.number,binding.block)&&eq(localTip.hash,binding.blockHash),'Signer binding head changed before exact simulation');
 const selected=local?pinLiveRpc(rpc,localTip,m):rpc;
 const built=await buildReviewedUnsigned(selected,m,cp,e,event);
 if(built.skip||built.wait)return built;
 // Preserve the original HTTPS call-before-latest ordering. The local path
 // must include the exact fee and gas envelope in both pinned EVM probes.
 let tip,base,fee,priority,envelope;
 if(!local){
  const sim=await rpc.call('eth_call',[built.tx,'latest']);verifyVoteSimulation(event,built,sim);
  tip=await rpc.call('eth_getBlockByNumber',['latest',false]);
 }else tip=localTip;
 base=asNum(tip.baseFeePerGas);fee=qty(m.limits.maxFeePerGasWei);priority=qty(m.limits.maxPriorityFeePerGasWei);
 assert(base+priority<=fee,'Approved fee ceiling currently insufficient');
 const ceiling=event.data.action.kind==='vote.execute'?m.limits.voteExecuteGas:m.limits.maxTxGas;
 envelope={...built.tx,maxFeePerGas:hex(fee),maxPriorityFeePerGas:hex(priority),type:'0x2',...(local?{gas:hex(ceiling)}:{})};
 if(local){const sim=await selected.call('eth_call',[envelope,'latest']);verifyVoteSimulation(event,built,sim);}
 const estimate=asNum(await selected.call('eth_estimateGas',local?[envelope,'latest']:[envelope]));
 const gas=event.data.action.kind==='vote.execute'?BigInt(m.limits.voteExecuteGas):(estimate*125n+99n)/100n;
 assert(estimate<=gas,'Gas estimate exceeds reviewed explicit limit');
 assert(gas<=BigInt(m.limits.maxTxGas)&&gas>=21000n,'Estimated gas including safety margin exceeds reviewed cap');
 if(local){
  // Estimate at the reviewed ceiling, then simulate the actual signed
  // gas limit, not merely the larger cap. On signer recheck this is the
  // pre-reserved gas even if a fresh estimate becomes smaller.
  const exactGas=exactGasLimit===undefined?gas:qty(exactGasLimit,'reserved gas',BigInt(m.limits.maxTxGas));
  assert(exactGas>=gas,'Gas estimate now exceeds reserved limit');
  if(event.data.action.kind==='vote.execute')assert(exactGas===BigInt(m.limits.voteExecuteGas),'Vote execution gas differs from reviewed explicit limit');
  if(exactGas!==BigInt(ceiling)){
   const exactEnvelope={...envelope,gas:hex(exactGas)};
   verifyVoteSimulation(event,built,await selected.call('eth_call',[exactEnvelope,'latest']));
  }
 }
 const actor=event.data.action.actor;
 const nonce=qty(m.actors[actor].initialNonce)+BigInt(e.records.filter(r=>r.actor===actor&&r.txHash).length);
 const cost=gas*fee, balance=asNum(await selected.call('eth_getBalance',[built.tx.from,'latest']));
 const balanceCost=local&&exactGasLimit!==undefined?qty(exactGasLimit,'reserved gas',BigInt(m.limits.maxTxGas))*fee:cost;
 assert(balanceCost<=balance,'Dedicated actor balance below approved maximum cost; no funding');
 if(local){
  assert(asNum(await selected.call('eth_getTransactionCount',[built.tx.from,'latest']))===nonce,'Authenticated actor nonce changed before reservation');
  const canonical=await rpc.call('eth_getBlockByNumber',[tip.number,false]);
  assert(canonical&&eq(canonical.hash,tip.hash)&&eq(canonical.stateRoot,tip.stateRoot),'Exact local simulation block reorged');
  assert(Date.now()<deadline,'Exact local simulation deadline expired');
 }
 return {kind:event.data.action.kind,actor,project:event.data.action.project,eventHash:event.hash,built,nonce:nonce.toString(),gasLimit:gas.toString(),maxFeePerGasWei:fee.toString(),maxPriorityFeePerGasWei:priority.toString(),reservedGasWei:cost.toString()};
}
export async function checkPendingForSigner(dir,m,cp,e,rpc,{test=false,deadline,binding}){
 assert(e.pending&&!e.pending.computedHash,'Existing signed or uncertain submission must not be retried');
 replay(cp);validateEvidence(e,cp,m);stopCheck(dir,m,deadline);
 await verifyLivePrefix(rpc,m,cp,{...e,pending:null},deadline);
 // The signer repeats full scope/nonce preflight immediately before signing,
 // after re-deriving and checking this pending action. No redundant stale
 // preflight here; the coordinator already checks before reserving.
 const rebuilt=await derivePending(rpc,m,cp,e,applied(cp)[e.records.length],deadline,{binding,...(rpc.localLive===true?{exactGasLimit:e.pending.gasLimit}:{})});
 // Gas estimate can legitimately drift between the coordinator and child. A
 // lower estimate is fine; an increase beyond the reserved envelope blocks.
 assert(rebuilt.built&&digest(rebuilt.built)===digest(e.pending.built),'Pending action changed before signing');
 for(const k of ['kind','actor','project','eventHash','nonce','maxFeePerGasWei','maxPriorityFeePerGasWei'])assert(rebuilt[k]===e.pending[k],'Pending action scope changed');
 assert(qty(rebuilt.gasLimit)<=qty(e.pending.gasLimit),'Gas estimate now exceeds reserved limit');
 stopCheck(dir,m,deadline);return e.pending;
}
export async function reconcilePending(rpc,m,cp,e,deadline){
 const pending=e.pending;if(!pending?.computedHash)return null;
 const local=rpc.localLive===true;
 assert(local===(m.version===2),'Local transport differs from reviewed manifest mode');
 const {verifyLiveChainIdentity,pinLiveRpc}=local?await import('./live-scope.mjs'):{};
 const tip=local?(await verifyLiveChainIdentity(rpc,m)).tip:null;
 const selected=local?pinLiveRpc(rpc,tip,m):rpc;
 const confirmed=await confirmedEnvelope(selected,m,pending,pending.built.tx,pending.computedHash,deadline,{tip});
 if(!confirmed)return null;
 if(confirmed.failed){
  const reverted={txHash:pending.computedHash,blockHash:confirmed.blockHash,blockNumber:confirmed.blockNumber,transactionIndex:confirmed.transactionIndex,actualGasWei:confirmed.actualGasWei};
  if(pending.reverted)assert(digest(reverted)===digest(pending.reverted),'Mined revert marker changed; remain blocked');
  // A failed mined transaction consumed nonce and gas, not the event. Caller
  // settles the private journal as failed and retains pending indefinitely.
  // Never append this marker to applied receipts or authorize a retry.
  return {...reverted,failed:'reverted-consumed-nonce'};
 }
 assert(!pending.reverted,'Previously recorded mined revert changed; remain blocked');
 const event=applied(cp)[e.records.length];
 const result=await verifyProtocolReceipt(selected,protocolManifest(m),e,event,pending.built,confirmed.receipt);
 if(local){const canonical=await rpc.call('eth_getBlockByNumber',[tip.number,false]);assert(canonical&&eq(canonical.hash,tip.hash),'Receipt effect snapshot reorged');}
 if(pending.kind==='task.create')assert(asNum(result.taskId)===BigInt(e.records.filter(r=>r.kind==='task.create').length),'Unexpected existing task or ID sequence');
 const {built,computedHash,...scope}=pending;
 delete scope.txHash;delete scope.blockHash;
 return {...scope,...result,txHash:computedHash,blockHash:confirmed.receipt.blockHash,...(local?{blockNumber:confirmed.blockNumber,transactionIndex:confirmed.transactionIndex}:{}),actualGasWei:confirmed.actualGasWei,...(pending.kind==='task.review'?{awarded:event.data.result.decision==='approve'}:{})};
}
