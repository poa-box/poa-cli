// Non-secret, owner-scoped transaction evidence. A hash is not an authority:
// every prior receipt is independently matched to the exact deterministic action.
import fs from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
import { digest,readJson,writeAtomic,loadState,isStopped } from './state.mjs';
import { replay } from './cooperative.mjs';
import { buildProtocolAction,verifyProtocolReceipt,verifyProtocolPrefix } from './local-chain.mjs';
import { assert,eq,isHash,qty,protocolManifest,fixedResearchTitle,manifestApproval } from './live-scope.mjs';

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

export async function confirmedEnvelope(rpc,m,entry,expectedTx,hash,deadline){
 assert(isHash(hash),'No signed transaction hash');
 const [receipt,tx]=await Promise.all([rpc.call('eth_getTransactionReceipt',[hash]),rpc.call('eth_getTransactionByHash',[hash])]);
 if(!receipt||!tx)return null;
 assert(eq(tx.hash,hash)&&eq(receipt.transactionHash,hash)&&isHash(receipt.blockHash)&&eq(receipt.blockHash,tx.blockHash)&&asNum(tx.blockNumber)===asNum(receipt.blockNumber),'Transaction receipt identity changed');
 assert(asNum(tx.chainId)===BigInt(m.chainId)&&asNum(tx.type)===2n&&(!tx.authorizationList||tx.authorizationList.length===0)&&(!tx.accessList||tx.accessList.length===0),'Not an allowed plain EIP-1559 EOA transaction');
 assert(eq(tx.from,m.actors[entry.actor].address)&&eq(tx.to,expectedTx.to)&&eq(tx.input,expectedTx.data)&&asNum(tx.value)===0n,'Transaction is not exact approved zero-value research intent');
 assert(asNum(tx.nonce)===qty(entry.nonce)&&asNum(tx.gas)===qty(entry.gasLimit)&&asNum(tx.maxFeePerGas)===qty(entry.maxFeePerGasWei)&&asNum(tx.maxPriorityFeePerGas)===qty(entry.maxPriorityFeePerGasWei),'Transaction nonce, gas or fee envelope differs');
 // Do not trust a remote JSON object's hash/from fields in isolation. Rebuild
 // the complete signed type-2 envelope, recover the sender and check the hash.
 const serialized=ethers.utils.serializeTransaction({chainId:m.chainId,type:2,to:tx.to,data:tx.input,value:0,nonce:Number(asNum(tx.nonce)),gasLimit:tx.gas,maxFeePerGas:tx.maxFeePerGas,maxPriorityFeePerGas:tx.maxPriorityFeePerGas,accessList:[]},{v:Number(asNum(tx.yParity??tx.v)),r:tx.r,s:tx.s});
 assert(eq(ethers.utils.keccak256(serialized),hash)&&eq(ethers.utils.parseTransaction(serialized).from,m.actors[entry.actor].address),'Signed transaction hash or recovered actor differs');

 const [canonical,tip]=await Promise.all([rpc.call('eth_getBlockByNumber',[receipt.blockNumber,false]),rpc.call('eth_blockNumber')]);
 assert(canonical&&eq(canonical.hash,receipt.blockHash),'Receipt block is no longer canonical');
 if(asNum(tip)-asNum(receipt.blockNumber)+1n<BigInt(m.limits.confirmations))return null;
 const actual=asNum(receipt.gasUsed)*asNum(receipt.effectiveGasPrice);
 assert(asNum(receipt.gasUsed)<=qty(entry.gasLimit)&&asNum(receipt.effectiveGasPrice)<=qty(entry.maxFeePerGasWei)&&actual<=qty(entry.reservedGasWei),'Actual gas exceeded approved envelope');
 assert(asNum(receipt.status)===1n,'Transaction reverted; stop and reconcile spent gas without retry');
 return {receipt,actualGasWei:actual.toString()};
}
// Prior helper also reconstructs exact calldata using the original result,
// voting outcomes and prior confirmed IDs. Recheck envelope, canonicality,
// confirmations and cumulative reservation separately.
export async function verifyLivePrefix(rpc,m,cp,e,deadline){
 validateEvidence(e,cp,m);
 // Single pinned snapshot per complete verification; never cache across
 // model calls, preflights, signer boundaries or later invocations. Shared
 // receipt/tx reads are reused only within this check.
 if(!e.records.some(r=>r.txHash)){
  await verifyProtocolPrefix(rpc,protocolManifest(m),cp,e,applied(cp),{titleForEvent:fixedResearchTitle});
  return;
 }
 const tip=await rpc.call('eth_getBlockByNumber',['latest',false]);
 assert(tip&&isHash(tip.hash),'Unable to pin receipt verification block');
 const cache=new Map(),snapshot={call(method,params=[]){
  if(method==='eth_blockNumber')return Promise.resolve(tip.number);
  if(!['eth_getTransactionReceipt','eth_getTransactionByHash','eth_getBlockByNumber'].includes(method))return rpc.call(method,params);
  const key=method+JSON.stringify(params);
  if(!cache.has(key))cache.set(key,rpc.call(method,params));
  return cache.get(key);
 }};
 await verifyProtocolPrefix(snapshot,protocolManifest(m),cp,e,applied(cp),{titleForEvent:fixedResearchTitle});
 for(const r of e.records){
  if(r.skipped)continue;
  const tx=await snapshot.call('eth_getTransactionByHash',[r.txHash]);
  assert(tx,'Prior transaction disappeared');
  const checked=await confirmedEnvelope(snapshot,m,r,{to:tx.to,data:tx.input},r.txHash,deadline);
  assert(checked&&eq(checked.receipt.blockHash,r.blockHash)&&checked.actualGasWei===r.actualGasWei,'Prior receipt confirmations, block or gas evidence changed');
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
export async function derivePending(rpc,m,cp,e,event,deadline){
 const built=await buildReviewedUnsigned(rpc,m,cp,e,event);
 if(built.skip||built.wait)return built;
 const sim=await rpc.call('eth_call',[built.tx,'latest']);
 verifyVoteSimulation(event,built,sim);
 const tip=await rpc.call('eth_getBlockByNumber',['latest',false]);
 const base=asNum(tip.baseFeePerGas),fee=qty(m.limits.maxFeePerGasWei),priority=qty(m.limits.maxPriorityFeePerGasWei);
 assert(base+priority<=fee,'Approved fee ceiling currently insufficient');
 const envelope={...built.tx,maxFeePerGas:hex(fee),maxPriorityFeePerGas:hex(priority),type:'0x2'};
 const estimate=asNum(await rpc.call('eth_estimateGas',[envelope]));
 const gas=event.data.action.kind==='vote.execute'?BigInt(m.limits.voteExecuteGas):(estimate*125n+99n)/100n;
 assert(estimate<=gas,'Gas estimate exceeds reviewed explicit limit');
 assert(gas<=BigInt(m.limits.maxTxGas)&&gas>=21000n,'Estimated gas including safety margin exceeds reviewed cap');
 const actor=event.data.action.actor;
 const nonce=qty(m.actors[actor].initialNonce)+BigInt(e.records.filter(r=>r.actor===actor&&r.txHash).length);
 const cost=gas*fee, balance=asNum(await rpc.call('eth_getBalance',[built.tx.from,'latest']));
 assert(cost<=balance,'Dedicated actor balance below approved maximum cost; no funding');
 return {kind:event.data.action.kind,actor,project:event.data.action.project,eventHash:event.hash,built,nonce:nonce.toString(),gasLimit:gas.toString(),maxFeePerGasWei:fee.toString(),maxPriorityFeePerGasWei:priority.toString(),reservedGasWei:cost.toString()};
}
export async function checkPendingForSigner(dir,m,cp,e,rpc,{test=false,deadline}){
 assert(e.pending&&!e.pending.computedHash,'Existing signed or uncertain submission must not be retried');
 replay(cp);validateEvidence(e,cp,m);stopCheck(dir,m,deadline);
 await verifyLivePrefix(rpc,m,cp,{...e,pending:null},deadline);
 // The signer repeats full scope/nonce preflight immediately before signing,
 // after re-deriving and checking this pending action. No redundant stale
 // preflight here; the coordinator already checks before reserving.
 const rebuilt=await derivePending(rpc,m,cp,e,applied(cp)[e.records.length],deadline);
 // Gas estimate can legitimately drift between the coordinator and child. A
 // lower estimate is fine; an increase beyond the reserved envelope blocks.
 assert(rebuilt.built&&digest(rebuilt.built)===digest(e.pending.built),'Pending action changed before signing');
 for(const k of ['kind','actor','project','eventHash','nonce','maxFeePerGasWei','maxPriorityFeePerGasWei'])assert(rebuilt[k]===e.pending[k],'Pending action scope changed');
 assert(qty(rebuilt.gasLimit)<=qty(e.pending.gasLimit),'Gas estimate now exceeds reserved limit');
 stopCheck(dir,m,deadline);return e.pending;
}
export async function reconcilePending(rpc,m,cp,e,deadline){
 const pending=e.pending;if(!pending?.computedHash)return null;
 const confirmed=await confirmedEnvelope(rpc,m,pending,pending.built.tx,pending.computedHash,deadline);
 if(!confirmed)return null;
 const event=applied(cp)[e.records.length];
 const result=await verifyProtocolReceipt(rpc,protocolManifest(m),e,event,pending.built,confirmed.receipt);
 if(pending.kind==='task.create')assert(asNum(result.taskId)===BigInt(e.records.filter(r=>r.kind==='task.create').length),'Unexpected existing task or ID sequence');
 const {built,computedHash,...scope}=pending;
 delete scope.txHash;delete scope.blockHash;
 return {...scope,...result,txHash:computedHash,blockHash:confirmed.receipt.blockHash,actualGasWei:confirmed.actualGasWei,...(pending.kind==='task.review'?{awarded:event.data.result.decision==='approve'}:{})};
}
