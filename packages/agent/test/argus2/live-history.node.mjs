import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ethers} from 'ethers';
import {lookupAuthenticatedEnvelope} from '../../scripts/argus2/live-history.mjs';
import {confirmedEnvelope,validateEvidence} from '../../scripts/argus2/live-evidence.mjs';
const hash=(n)=>'0x'+BigInt(n).toString(16).padStart(64,'0'),addr=n=>'0x'+BigInt(n).toString(16).padStart(40,'0');
const hex=n=>'0x'+BigInt(n).toString(16);
const deadline=()=>Date.now()+30000;

async function fixture({tip=110,block=107,start=104,mode='local-light'}={}){
 // Disposable ephemeral signing key; no raw bytes are saved or sent. All
 // RPC methods below are in-memory fixtures, not public RPC/network calls.
 const wallet=ethers.Wallet.createRandom(),to=addr(2),data='0x1234',chainId=100;
 const entry={actor:'argus_researcher',nonce:'7',gasLimit:'60000',maxFeePerGasWei:'3000000000',maxPriorityFeePerGasWei:'1000000000',reservedGasWei:'180000000000000',
  fromBlock:String(start),fromBlockHash:hash(10000+start)};
 const raw=await wallet.signTransaction({type:2,chainId,nonce:7,to,data,value:0,gasLimit:60000,maxFeePerGas:'3000000000',maxPriorityFeePerGas:'1000000000',accessList:[]});
 const sig=ethers.utils.parseTransaction(raw),txHash=ethers.utils.keccak256(raw);
 const location={blockNumber:String(block),blockHash:hash(10000+block),transactionIndex:'1'};
 const common={blockNumber:hex(block),blockHash:location.blockHash};
 const firstHash=hash(333);
 const tx={...common,transactionIndex:'0x1',hash:txHash,from:wallet.address,to,input:data,value:'0x0',nonce:'0x7',type:'0x2',chainId:hex(chainId),gas:hex(entry.gasLimit),maxFeePerGas:hex(entry.maxFeePerGasWei),maxPriorityFeePerGas:hex(entry.maxPriorityFeePerGasWei),accessList:[],v:hex(sig.v),r:sig.r,s:sig.s};
 const receipt={...common,transactionIndex:'0x1',transactionHash:txHash,status:'0x1',gasUsed:hex(40000),cumulativeGasUsed:hex(61000),effectiveGasPrice:hex(2000000000),logs:[]};
 const first={...common,transactionIndex:'0x0',hash:firstHash};
 const firstReceipt={...common,transactionIndex:'0x0',transactionHash:firstHash,gasUsed:hex(21000),cumulativeGasUsed:hex(21000),logs:[]};
 const body={number:hex(block),hash:location.blockHash,parentHash:hash(10000+block-1),baseFeePerGas:hex(1000000000),gasUsed:hex(61000),transactions:[first,tx]};
 const receipts=[firstReceipt,receipt],calls=[];
 const flags={index:false,body,receipts,headHash:hash(10000+tip),reorgAt:null,unavailable:false,partial:null};
 const refs=new Map();
 const rpc={localLive:true,localMode:mode,async call(method,params=[]){
  calls.push([method,structuredClone(params)]);
  assert(!/^eth_send|^personal_/.test(method),'no signer/send methods permitted');
  if(method==='eth_getTransactionByHash')return flags.index?flags.body.transactions[1]:null;
  if(method==='eth_getTransactionReceipt')return flags.index?flags.receipts[1]:null;
  if(method==='eth_blockNumber')return hex(tip);
  if(method==='eth_getBlockByNumber'){
   const n=params[0]==='latest'?tip:Number(BigInt(params[0])),count=(refs.get(n)??0)+1;
   refs.set(n,count);
   if(flags.unavailable&&n===block)return null;
   if(n===block){
    const body=structuredClone(flags.body);
    if(flags.reorgAt===count)body.hash=hash(876543);
    return params[1]?body:{...body,transactions:body.transactions.map(x=>x.hash)};
   }
   return {number:hex(n),hash:n===tip?flags.headHash:hash(10000+n),parentHash:hash(10000+n-1),transactions:[],gasUsed:'0x0',baseFeePerGas:hex(1000000000)};
  }
  if(method==='eth_getBlockReceipts')return flags.receipts;
  throw new Error('unexpected RPC method');
 }};
 const manifest={version:2,chainId,actors:{argus_researcher:{address:wallet.address}},limits:{confirmations:1}};
 return {rpc,flags,calls,entry,location,txHash,manifest,to,data,receipt,tx};
}

test('known location recovers from authenticated body+receipt positions without hash index',async()=>{
 const f=await fixture();
 const found=await lookupAuthenticatedEnvelope(f.rpc,f.txHash,{...f.entry,...f.location},{deadline:deadline()});
 assert.equal(found.receipt.transactionHash,f.txHash);
 assert.equal(found.transactionIndex,'1');assert.equal(found.blockNumber,'107');
 assert(f.calls.some(([m,p])=>m==='eth_getBlockByNumber'&&p[1]===true));
 assert(f.calls.some(([m])=>m==='eth_getBlockReceipts'));
 assert(!f.calls.some(([m])=>m==='eth_getTransactionByHash'||m==='eth_getTransactionReceipt'));
 const out=await confirmedEnvelope(f.rpc,f.manifest,{...f.entry,...f.location},{to:f.to,data:f.data},f.txHash,deadline());
 assert.equal(out.actualGasWei,'80000000000000');
 assert.equal(out.transactionIndex,'1');assert.equal(out.blockHash,f.location.blockHash);
});

test('restart with never-recorded inclusion walks bounded anchored chain after hash-index loss',async()=>{
 const f=await fixture();
 const found=await lookupAuthenticatedEnvelope(f.rpc,f.txHash,f.entry,{deadline:deadline()});
 assert.equal(found.blockNumber,'107');
 assert.deepEqual(f.calls.filter(([m])=>m==='eth_getTransactionByHash'||m==='eth_getTransactionReceipt').map(([m])=>m).sort(),['eth_getTransactionByHash','eth_getTransactionReceipt']);
 assert(f.calls.some(([m,p])=>m==='eth_getBlockByNumber'&&p[0]===hex(108)));
 assert(f.calls.length<=20);
 const absent=await lookupAuthenticatedEnvelope(f.rpc,hash(12345),f.entry,{deadline:deadline()});
 assert.equal(absent,null,'empty bounded scan is unknown, not proof of unsent');
 await assert.rejects(lookupAuthenticatedEnvelope(f.rpc,f.txHash,{}, {deadline:deadline()}),/no recorded search anchor/);
});

test('hash index only supplies a location hint; full membership still required',async()=>{
 const f=await fixture();f.flags.index=true;
 const found=await lookupAuthenticatedEnvelope(f.rpc,f.txHash,{}, {deadline:deadline()});
 assert.equal(found.blockNumber,'107');
 assert(f.calls.some(([m])=>m==='eth_getBlockReceipts'));
 f.flags.receipts[1]={...f.receipt,transactionIndex:'0x0'};
 await assert.rejects(lookupAuthenticatedEnvelope(f.rpc,f.txHash,{}, {deadline:deadline()}),/inconsistent/);
});

test('tampered hash, index, mismatched block, truncated receipts and cumulative gas fail closed',async()=>{
 for(const [mutate,error] of [
  [f=>f.flags.receipts.pop(),/incomplete/],
  [f=>f.flags.receipts[1].transactionHash=hash(555),/position/],
  [f=>f.flags.receipts[1].transactionIndex='0x0',/position/],
  [f=>f.flags.receipts[1].gasUsed='0x1',/cumulative/],
  [f=>f.flags.body.transactions[0].hash=f.txHash,/duplicate/],
  [f=>f.flags.body.gasUsed='0x1',/cumulative/],
  [f=>f.flags.receipts[1].logs=[{removed:true}],/logs/],
  [f=>f.flags.body.hash=hash(888),/canonical/],
  [f=>f.flags.unavailable=true,/unavailable/]
 ]){
  const f=await fixture();mutate(f);
  await assert.rejects(lookupAuthenticatedEnvelope(f.rpc,f.txHash,{...f.entry,...f.location},{deadline:deadline()}),error);
 }
 const f=await fixture();
 await assert.rejects(lookupAuthenticatedEnvelope(f.rpc,f.txHash,{...f.location,transactionIndex:'0'}, {deadline:deadline()}),/position/);
 await assert.rejects(lookupAuthenticatedEnvelope(f.rpc,f.txHash,{...f.location,transactionIndex:undefined},{deadline:deadline()}),/partial/);
 const remote={...f.rpc,localLive:false};
 await assert.rejects(lookupAuthenticatedEnvelope(remote,f.txHash,f.location,{deadline:deadline()}),/explicit selected local-live/);
});

test('reorganization and noncanonical before-send anchor refuse recovery',async()=>{
 const f=await fixture();f.flags.reorgAt=2;
 await assert.rejects(lookupAuthenticatedEnvelope(f.rpc,f.txHash,{...f.entry,...f.location},{deadline:deadline()}),/canonical/);
 const f2=await fixture();
 await assert.rejects(lookupAuthenticatedEnvelope(f2.rpc,f2.txHash,{...f2.entry,fromBlockHash:hash(1)},{deadline:deadline()}),/canonical/);
 const f3=await fixture();f3.flags.headHash=hash(111);
 // The fixture returns contradictory parent links. A full block re-read
 // alone would miss them if the descending search didn't verify ancestry.
 await assert.rejects(lookupAuthenticatedEnvelope(f3.rpc,f3.txHash,{...f3.entry,fromBlockHash:hash(1)},{deadline:deadline()}),/canonical/);
 await assert.rejects(lookupAuthenticatedEnvelope(f3.rpc,f3.txHash,f3.entry,{deadline:Date.now()-1}),/deadline/);
});

test('pruned light-client history blocks; explicitly selected full node can recover known location',async()=>{
 const light=await fixture({tip:500,block:107,start:104});
 await assert.rejects(lookupAuthenticatedEnvelope(light.rpc,light.txHash,light.location,{deadline:deadline()}),/light-client ancestry/);
 assert(!light.calls.some(([m,p])=>m==='eth_getBlockByNumber'&&p[1]===true));
 await assert.rejects(lookupAuthenticatedEnvelope(light.rpc,light.txHash,light.entry,{deadline:deadline()}),/light-client ancestry/);
 const full=await fixture({tip:500,block:107,start:104,mode:'local-full'});
 assert.equal((await lookupAuthenticatedEnvelope(full.rpc,full.txHash,full.location,{deadline:deadline()})).blockNumber,'107');
 await assert.rejects(lookupAuthenticatedEnvelope(full.rpc,full.txHash,full.entry,{deadline:deadline()}),/256-block bound/);
});

test('canonical receipt rehashes actual signed envelope; verifies authenticated EIP-1559 effective gas',async()=>{
 for(const [mutate,error] of [
  [f=>f.tx.s=hash(99),undefined],
  [f=>f.tx.nonce='0x8',/nonce/],
  [f=>f.tx.value='0x1',/intent/],
  [f=>f.tx.to=addr(3),/intent/],
  [f=>f.receipt.effectiveGasPrice=hex(1800000000),/effective price/]
 ]){
  const f=await fixture();mutate(f);
  await assert.rejects(confirmedEnvelope(f.rpc,f.manifest,{...f.entry,...f.location},{to:f.to,data:f.data},f.txHash,deadline()),error);
 }
 const f=await fixture();f.manifest.limits.confirmations=12;
 assert.equal(await confirmedEnvelope(f.rpc,f.manifest,{...f.entry,...f.location},{to:f.to,data:f.data},f.txHash,deadline()),null);
 f.manifest.limits.confirmations=1;f.receipt.status='0x0';
 const reverted=await confirmedEnvelope(f.rpc,f.manifest,{...f.entry,...f.location},{to:f.to,data:f.data},f.txHash,deadline());
 assert.equal(reverted.failed,'reverted-consumed-nonce');assert.equal(reverted.actualGasWei,'80000000000000');
 assert.equal(reverted.transactionIndex,'1');
 f.receipt.status='0x2';
 await assert.rejects(confirmedEnvelope(f.rpc,f.manifest,{...f.entry,...f.location},{to:f.to,data:f.data},f.txHash,deadline()),/receipt status/);
});

test('signed pending entries require durable anchor and a bounded exact mined-revert marker',async()=>{
 const f=await fixture(),a={kind:'task.claim',actor:'argus_researcher',project:1},event={hash:'abc',type:'action.applied',data:{action:a}};
 const cp={events:[event]},m={version:2,actors:{argus_researcher:{initialNonce:'7'}},limits:{
  maxTxGas:100000,voteExecuteGas:100000,maxFeePerGasWei:'3000000000',maxPriorityFeePerGasWei:'1000000000',maxTotalGasWei:'180000000000000',maxActorGasWei:'180000000000000',maxActions:2}};
 const p={...f.entry,...a,eventHash:event.hash,computedHash:f.txHash,built:{tx:{to:f.to,data:f.data,value:'0x0'}}};
 const e={records:[],pending:p};
 assert.equal(validateEvidence(e,cp,m).total,180000000000000n);
 await assert.rejects(async()=>validateEvidence({...e,pending:{...p,fromBlockHash:undefined}},cp,m));
 const reverted={txHash:f.txHash,...f.location,actualGasWei:'80000000000000'};
 assert.equal(validateEvidence({...e,pending:{...p,reverted}},cp,m).total,180000000000000n);
 for(const x of [{...reverted,txHash:hash(2)},{...reverted,actualGasWei:'180000000000001'},{...reverted,blockNumber:'103'},{...reverted,transactionIndex:'4096'}]){
  assert.throws(()=>validateEvidence({...e,pending:{...p,reverted:x}},cp,m));
 }
 assert.throws(()=>validateEvidence({...e,pending:{...p,blockNumber:'107'}},cp,m));
 assert.throws(()=>validateEvidence({...e,pending:{...p,reverted}},cp,{...m,version:1}));
});
