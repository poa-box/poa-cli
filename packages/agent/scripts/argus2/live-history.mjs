// Authenticated history lookup for the explicitly selected local-live daemon.
// No writes, provider selection, signing, RPC fallback, or cached success flags.
// The local-light transport must authenticate headers, bodies and receipts
// against its vetted consensus checkpoint. The local-full transport trusts the
// explicitly reviewed operator-owned full node. This module checks coherence;
// it is NOT an independent implementation of the consensus/receipt tries.
const hash=(v)=>typeof v==='string'&&/^0x[\da-f]{64}$/i.test(v);
const eq=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
export class LocalHistoryError extends Error{
 constructor(code,message){super('Local history: '+message);this.name='LocalHistoryError';this.code=code;}
}
const requireOk=(ok,msg,code='history-inconsistent')=>{if(!ok)throw new LocalHistoryError(code,msg);};
const rpcQty=(v)=>{requireOk(typeof v==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(v)&&v.length<=66,'invalid RPC quantity');return BigInt(v);};
const storedQty=(v)=>{requireOk(typeof v==='string'&&/^(?:0|[1-9][0-9]{0,77})$/.test(v),'invalid recorded quantity');return BigInt(v);};
const hex=(v)=>'0x'+v.toString(16);
const MAX_RECOVERY_BLOCKS=256n, MAX_BLOCK_TRANSACTIONS=4096;
const checkDeadline=(deadline)=>requireOk(Date.now()<deadline,'bounded scan deadline reached; submission remains uncertain','history-bound');

function blockMarker(block,n,expectedHash){
 requireOk(block,'authenticated block unavailable','history-unavailable');
 requireOk(hash(block.hash)&&rpcQty(block.number)===n,'authenticated block has wrong height/hash');
 if(expectedHash!==undefined)requireOk(hash(expectedHash)&&eq(block.hash,expectedHash),'recorded block is not canonical','history-reorg');
 return block;
}
function readLocation(tx){
 requireOk(tx&&hash(tx.blockHash),'bad transaction location');
 return {blockNumber:rpcQty(tx.blockNumber).toString(),blockHash:tx.blockHash,transactionIndex:rpcQty(tx.transactionIndex).toString()};
}
function sameLocation(a,b){
 return a.blockNumber===b.blockNumber&&a.transactionIndex===b.transactionIndex&&eq(a.blockHash,b.blockHash);
}
function exactLocation(loc){
 requireOk(hash(loc.blockHash),'invalid recorded block hash');
 const index=storedQty(loc.transactionIndex);
 requireOk(index<BigInt(MAX_BLOCK_TRANSACTIONS),'recorded index exceeds body bound');
 return {blockNumber:storedQty(loc.blockNumber).toString(),blockHash:loc.blockHash,transactionIndex:index.toString()};
}
function validateLocatedMember(x,txHash,loc,field){
 requireOk(x&&hash(x[field])&&eq(x[field],txHash)&&sameLocation(readLocation(x),loc),'receipt/body position differs');
}
function optionallyUnavailable(e){
 // Missing historical hash index is a normal limitation of the pinned
 // light client. Other failures (timeouts, reorg, malformed responses) are
 // not a hint to switch lookup modes or providers.
 return e?.code==='state-unavailable'||e?.code==='unsupported-capability';
}

async function atKnownLocation(rpc,txHash,loc,{deadline=Date.now()+90000,tip}={}){
 checkDeadline(deadline);
 loc=exactLocation(loc);
 const n=storedQty(loc.blockNumber),index=Number(storedQty(loc.transactionIndex)),tag=hex(n);
 if(tip)requireOk(n<=rpcQty(tip.number),'transaction lies after pinned head');
 if(tip&&rpc.localMode==='local-light')requireOk(rpcQty(tip.number)-n<=MAX_RECOVERY_BLOCKS,'historical block beyond light-client ancestry; reviewed owned history required','history-unavailable');
 const block=blockMarker(await rpc.call('eth_getBlockByNumber',[tag,true]),n,loc.blockHash);
 const txs=block.transactions;
 requireOk(Array.isArray(txs)&&txs.length<=MAX_BLOCK_TRANSACTIONS&&index<txs.length,'authenticated full transaction body unavailable','history-unavailable');
 const seen=new Set();
 // Ensure ordered unique membership, not arbitrary JSON fields from an
 // inconsistent provider response. The selected daemon authenticates roots.
 for(let i=0;i<txs.length;i++){
  const t=txs[i];requireOk(t&&hash(t.hash)&&!seen.has(t.hash.toLowerCase()),'malformed/duplicate block transaction');
  seen.add(t.hash.toLowerCase());validateLocatedMember(t,t.hash,{...loc,transactionIndex:String(i)},'hash');
 }
 const tx=txs[index];validateLocatedMember(tx,txHash,loc,'hash');
 checkDeadline(deadline);
 const receipts=await rpc.call('eth_getBlockReceipts',[tag]);
 requireOk(Array.isArray(receipts)&&receipts.length===txs.length,'authenticated block receipts unavailable or incomplete','history-unavailable');
 let priorGas=0n;
 for(let i=0;i<receipts.length;i++){
  const r=receipts[i];validateLocatedMember(r,txs[i].hash,{...loc,transactionIndex:String(i)},'transactionHash');
  const cumulative=rpcQty(r.cumulativeGasUsed);requireOk(cumulative>=priorGas&&rpcQty(r.gasUsed)===cumulative-priorGas,'receipt gas differs from cumulative gas');
  priorGas=cumulative;
  requireOk(Array.isArray(r.logs)&&r.logs.every(l=>l&&l.removed!==true&&l.address&&Array.isArray(l.topics)&&typeof l.data==='string'&&
   (l.blockHash===undefined||eq(l.blockHash,loc.blockHash))&&(l.transactionHash===undefined||eq(l.transactionHash,r.transactionHash))&&(l.transactionIndex===undefined||rpcQty(l.transactionIndex)===BigInt(i))&&
   (l.blockNumber===undefined||rpcQty(l.blockNumber)===n)),'receipt logs differ from included transaction');
 }
 requireOk(rpcQty(block.gasUsed)===priorGas,'block and receipt cumulative gas differ');
 // Recheck the canonical hash after all body/receipt reads, including a
 // possible reorganization between independently authenticated responses.
 checkDeadline(deadline);
 blockMarker(await rpc.call('eth_getBlockByNumber',[tag,false]),n,loc.blockHash);
 return {tx,receipt:receipts[index],baseFeePerGas:block.baseFeePerGas,...loc};
}

/**
 * A direct transaction-hash lookup is merely a location hint. On missing
 * index, recover from an already recorded block location or walk at most
 * 256 canonical blocks between a persisted before-send anchor and tip.
 * Never interpret an empty scan as a proof of non-submission.
 */
async function lookup(rpc,txHash,location={},options={}){
 requireOk(rpc?.localLive===true&&['local-light','local-full'].includes(rpc.localMode),'explicit selected local-live source required');
 requireOk(hash(txHash),'invalid signed hash');
 const deadline=options.deadline??Date.now()+90000;
 checkDeadline(deadline);
 const tip=options.tip??await rpc.call('eth_getBlockByNumber',['latest',false]);
 requireOk(tip&&hash(tip.hash),'authenticated tip unavailable','history-unavailable');
 const tipNumber=rpcQty(tip.number);
 const at=(loc)=>atKnownLocation(rpc,txHash,loc,{deadline,tip});
 const complete=(loc)=>loc.blockNumber!==undefined&&loc.blockHash!==undefined&&loc.transactionIndex!==undefined;
 if(['blockNumber','blockHash','transactionIndex'].some(k=>location[k]!==undefined)){
  requireOk(complete(location),'partial recorded block location');
  const loc=exactLocation(location);
  if(location.fromBlock!==undefined)requireOk(storedQty(loc.blockNumber)>=storedQty(location.fromBlock),'recorded inclusion predates send anchor');
  const found=await at(loc);blockMarker(await rpc.call('eth_getBlockByNumber',[tip.number,false]),tipNumber,tip.hash);return found;
 }
 const hint=async(method)=>{
  try{return await rpc.call(method,[txHash]);}catch(e){if(optionallyUnavailable(e))return null;throw e;}
 };
 const [hintTx,hintReceipt]=await Promise.all([hint('eth_getTransactionByHash'),hint('eth_getTransactionReceipt')]);
 let hinted=null;
 for(const [x,field] of [[hintTx,'hash'],[hintReceipt,'transactionHash']]){
  if(x===null)continue;
  requireOk(x&&eq(x[field],txHash),'hash index returned another transaction');
  if(x.blockHash===null||x.blockHash===undefined){
   // A pending hash is not inclusion evidence.
   requireOk(x.blockNumber==null&&x.transactionIndex==null,'partial hash-index location');continue;
  }
  const loc=readLocation(x);
  requireOk(!hinted||sameLocation(hinted,loc),'inconsistent transaction hash index');hinted=loc;
 }
 let start;
 if(location.fromBlock!==undefined||location.fromBlockHash!==undefined){
  requireOk(location.fromBlock!==undefined&&hash(location.fromBlockHash),'missing durable before-send anchor');
  start=storedQty(location.fromBlock);
  requireOk(start<=tipNumber,'before-send anchor is after current head');
  if(hinted)requireOk(storedQty(hinted.blockNumber)>=start,'hinted inclusion predates send anchor');
  // Rechecking an ancient anchor on a light client is impossible; no
  // implicit fallbacks. The full mode may substantiate it even after pruning.
  if(rpc.localMode==='local-light')requireOk(tipNumber-start<=MAX_RECOVERY_BLOCKS,'before-send anchor outside light-client ancestry; reviewed owned history required','history-unavailable');
  blockMarker(await rpc.call('eth_getBlockByNumber',[hex(start),false]),start,location.fromBlockHash);
 }
 if(hinted){
  const found=await at(hinted);blockMarker(await rpc.call('eth_getBlockByNumber',[tip.number,false]),tipNumber,tip.hash);return found;
 }
 requireOk(start!==undefined,'hash index absent and no recorded search anchor','history-unknown');
 requireOk(tipNumber-start+1n<=MAX_RECOVERY_BLOCKS,'unknown inclusion search exceeds 256-block bound; remain uncertain','history-bound');
 let descendant=tip.hash;
 for(let n=tipNumber;n>=start;n--){
  checkDeadline(deadline);
  const block=blockMarker(await rpc.call('eth_getBlockByNumber',[hex(n),false]),n,descendant);
  requireOk(Array.isArray(block.transactions)&&block.transactions.length<=MAX_BLOCK_TRANSACTIONS&&block.transactions.every(hash),'authenticated block hash list unavailable','history-unavailable');
  requireOk(new Set(block.transactions.map(x=>x.toLowerCase())).size===block.transactions.length,'duplicate block transaction hashes');
  const index=block.transactions.findIndex(x=>eq(x,txHash));
  if(index>=0){
   const found=await at({blockNumber:n.toString(),blockHash:block.hash,transactionIndex:String(index)});
   blockMarker(await rpc.call('eth_getBlockByNumber',[tip.number,false]),tipNumber,tip.hash);return found;
  }
  if(n===start){requireOk(eq(block.hash,location.fromBlockHash),'search anchor changed','history-reorg');break;}
  requireOk(hash(block.parentHash),'missing authenticated parent link');descendant=block.parentHash;
 }
 blockMarker(await rpc.call('eth_getBlockByNumber',[tip.number,false]),tipNumber,tip.hash);
 // Explicitly unknown. This MUST NOT authorize resend, nonce reuse, or
 // replacement even if all retained blocks were available.
 return null;
}

// Keep outward failure categories fixed and private-daemon error bodies out of
// diagnostics. In particular, do not convert timeout/unavailable into null.
export async function lookupAuthenticatedEnvelope(rpc,txHash,location={},options={}){
 try{return await lookup(rpc,txHash,location,options);}
 catch(error){
  if(error instanceof LocalHistoryError)throw error;
  const code=error?.code;
  if(code==='state-unavailable'||code==='unsupported-capability')throw new LocalHistoryError('history-unavailable','authenticated body or receipt history unavailable');
  if(code==='head-changed')throw new LocalHistoryError('history-reorg','authenticated canonicality changed');
  if(code==='timeout'||code==='rpc-limit')throw new LocalHistoryError('history-bound','authenticated history lookup time or resource bound reached');
  throw error;
 }
}
