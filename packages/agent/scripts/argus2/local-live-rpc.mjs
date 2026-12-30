// Manifest-bound production local Gnosis transport and identity policy.
// No signer, profile, inference, hosted RPC, GraphQL, or state writes here.
import { REVIEWED_RELEASE } from './reviewed-release.mjs';
import { LocalLiveRpc, LocalRpcError, localPolicy, authenticateHead, assertSameHead, quantity, hash, same } from './local-gnosis-rpc.mjs';

export const REVIEWED_LIGHT_REVISION='c753f37f95c889beeb88b770d5cc2b0a714bda1f';
export const MAX_ANCHOR_BLOCK_DISTANCE=255n;
export const MAX_ANCHOR_AGE_SECONDS=1200n;
const MAX_FINALIZED_AGE_SECONDS=3600n;
const MAX_LATEST_AGE_SECONDS=120n;
const ZERO='0x'+'0'.repeat(64);
const hex=n=>'0x'+BigInt(n).toString(16);
const check=(condition,code,details)=>{if(!condition)throw new LocalRpcError(code,details);};
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===[...keys].sort().join(',');
const goodHash=x=>hash(x)&&!same(x,ZERO);
const positiveDecimal=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x)&&BigInt(x)<=BigInt(Number.MAX_SAFE_INTEGER);
const provenance=(x,prefix)=>typeof x==='string'&&x.startsWith(prefix)&&x.length>prefix.length&&x.length<=200&&/^[a-zA-Z0-9._:+/ -]+$/.test(x)&&x.trim()===x&&!x.includes('://');
export const isLocalManifest=m=>m?.version===2;

// The daemon does not expose its startup checkpoint root via /status. The
// owner verifies the pinned image, `--network gnosis`, explicit `--checkpoint`
// and isolated process independently, and binds the root and provenance here.
// An independently obtained finalized execution anchor is then checked
// against the daemon's authenticated ancestry; loopback/self-description alone
// is never treated as chain identity or proof of the daemon configuration.
export function verifyLocalTransport(m,{test=false,env=process.env}={}){
 check(!test&&m?.version===2&&m.chainId===100&&typeof m.rpc==='string','unsupported-local-live-manifest');
 const policy=m.transport;
 check(policy&&['local-light','local-full'].includes(policy.mode),'unsupported-local-live-mode');
 const url=localPolicy({rpc:m.rpc,env:{...env,POP_GNOSIS_RPC:env.POP_GNOSIS_RPC??m.rpc},chain:100});
 if(policy.mode==='local-full'){
  check(exact(policy,['mode','provenance'])&&provenance(policy.provenance,'operator-owned:'),'invalid-local-full-provenance');
 }else{
  check(exact(policy,['mode','clientRevision','checkpointRoot','anchor'])&&policy.clientRevision===REVIEWED_LIGHT_REVISION&&goodHash(policy.checkpointRoot),'unreviewed-light-client-policy');
  const a=policy.anchor;
  check(exact(a,['number','hash','stateRoot','timestamp','provenance'])&&positiveDecimal(a.number)&&positiveDecimal(a.timestamp)&&goodHash(a.hash)&&goodHash(a.stateRoot)&&!same(a.hash,policy.checkpointRoot)&&!same(a.stateRoot,policy.checkpointRoot)&&!same(REVIEWED_RELEASE.genesisHash,policy.checkpointRoot)&&provenance(a.provenance,'operator-independent:'),'invalid-reviewed-finalized-anchor');
 }
 return url;
}

export function makeLocalLiveRpc(m,{test=false,deadline=Infinity,allowRawSend=false}={}){
 verifyLocalTransport(m,{test});
 // Bound each operation and the four-call wire queue. No automatic retry.
 const bound=Math.min(deadline,Date.now()+90_000);
 return new LocalLiveRpc({rpc:m.rpc,mode:m.transport.mode,deadline:bound,allowRawSend});
}

function headerAge(h,now,maxAge,code){
 const age=BigInt(Math.floor(now/1000))-quantity(h.timestamp);
 check(age>=-15n&&age<=maxAge,code);
}
function verifyHeader(h,number,code='invalid-authenticated-header'){
 check(h&&goodHash(h.hash)&&goodHash(h.stateRoot)&&quantity(h.number)===number&&quantity(h.timestamp)>0n,code);
 return h;
}
function compareHeader(a,b,code='head-changed'){
 check(same(a.hash,b.hash)&&same(a.stateRoot,b.stateRoot)&&quantity(a.number)===quantity(b.number)&&quantity(a.timestamp)===quantity(b.timestamp),code);
}

// Recheck the time-sensitive portions of the same authenticated snapshot
// after the final canonicality read. An initially valid anchor or head might
// expire while several cold proof-backed reads are outstanding; this must
// not yield a usable preflight result. This helper performs no network calls
// or anchor renewal, and callers still need the canonicality re-read.
export function assertLocalIdentityFresh(m,{tip,finalized,mode},{now=Date.now()}={}){
 check(mode===m.transport.mode,'local-transport-mode-mismatch');
 headerAge(tip,now,MAX_LATEST_AGE_SECONDS,'stale-head');
 headerAge(finalized,now,MAX_FINALIZED_AGE_SECONDS,'stale-finality');
 check(quantity(finalized.number)<=quantity(tip.number)&&quantity(finalized.timestamp)<=quantity(tip.timestamp),'contradictory-finality');
 if(mode==='local-light'){
  const a=m.transport.anchor,height=BigInt(a.number),age=BigInt(Math.floor(now/1000))-BigInt(a.timestamp);
  check(age>=-15n&&age<=MAX_ANCHOR_AGE_SECONDS&&height<=quantity(tip.number)&&quantity(tip.number)-height<=MAX_ANCHOR_BLOCK_DISTANCE,'reviewed-anchor-expired');
  check(height<=quantity(finalized.number)&&BigInt(a.timestamp)<=quantity(finalized.timestamp),'anchor-not-finalized');
 }
}
async function finalizedLight(rpc,status,tip,now){
 const f=status?.finalized;
 check(f&&f.fresh===true&&Number.isSafeInteger(f.blockNumber)&&f.blockNumber>0&&goodHash(f.blockHash),'finality-unavailable');
 const height=BigInt(f.blockNumber);
 const finalized=verifyHeader(await rpc.header(hex(height)),height,'finality-unavailable');
 check(same(finalized.hash,f.blockHash),'head-changed');
 check(height<=quantity(tip.number)&&quantity(finalized.timestamp)<=quantity(tip.timestamp),'contradictory-finality');
 headerAge(finalized,now,MAX_FINALIZED_AGE_SECONDS,'stale-finality');
 return finalized;
}
async function numericGenesis(rpc,m,{allowUnavailable=false}={}){
 // A genuine numeric block-zero probe. A missing response is recorded
 // separately from a fetched and matching genesis; the expected manifest hash
 // is never substituted into a missing RPC result.
 let genesis;
 try{genesis=await rpc.call('eth_getBlockByNumber',['0x0',false]);}
 catch(e){if(!allowUnavailable||e?.code!=='state-unavailable')throw e;return 'unavailable';}
 if(genesis===null&&allowUnavailable)return 'unavailable';
 check(genesis&&quantity(genesis.number)===0n&&goodHash(genesis.hash)&&same(genesis.hash,m.genesisHash),'genesis-mismatch');
 return 'verified';
}

export async function verifyLocalChainIdentity(rpc,m,{now=Date.now()}={}){
 verifyLocalTransport(m);
 check(rpc?.localLive===true&&rpc.localMode===m.transport.mode,'local-transport-mode-mismatch');
 check(same(m.genesisHash,REVIEWED_RELEASE.genesisHash),'unreviewed-genesis-policy');
 let tip,finalized,genesis;
 if(m.transport.mode==='local-light'){
  const current=await authenticateHead(rpc,{now});
  tip=current.head;
  finalized=await finalizedLight(rpc,current.status,tip,now);
  assertLocalIdentityFresh(m,{tip,finalized,mode:m.transport.mode},{now});
  const a=m.transport.anchor,height=BigInt(a.number);
  // The pinned daemon confirms this exact independently reviewed execution
  // header belongs to its current authenticated selected chain.
  let anchor;
  try{anchor=verifyHeader(await rpc.header(hex(height)),height,'reviewed-anchor-unavailable');}
  catch(e){if(e?.code==='state-unavailable')throw new LocalRpcError('reviewed-anchor-unavailable');throw e;}
  check(same(anchor.hash,a.hash)&&same(anchor.stateRoot,a.stateRoot)&&quantity(anchor.timestamp)===BigInt(a.timestamp),'reviewed-anchor-mismatch');
  genesis=await numericGenesis(rpc,m,{allowUnavailable:true});
  if(genesis==='unavailable')genesis='unavailable-anchor-verified';
  compareHeader(anchor,await rpc.header(hex(height)),'reviewed-anchor-changed');
 }else{
  const [chain,version,sync,peers]=await Promise.all([rpc.call('eth_chainId'),rpc.call('web3_clientVersion'),rpc.call('eth_syncing'),rpc.call('net_peerCount')]);
  check(quantity(chain)===100n,'wrong-chain');check(typeof version==='string'&&version.length>0&&version.length<=400,'invalid-client-version');
  check(sync===false,'client-not-ready');check(quantity(peers)>0n,'peers-unavailable');
  genesis=await numericGenesis(rpc,m);
  const latest=await rpc.header('latest');
  tip=verifyHeader(latest,quantity(latest.number));
  const last=await rpc.header('finalized');
  finalized=verifyHeader(last,quantity(last.number),'finality-unavailable');
  assertLocalIdentityFresh(m,{tip,finalized,mode:m.transport.mode},{now});
 }
 compareHeader(finalized,await rpc.header(finalized.number));
 await assertSameHead(rpc,tip);
 const identity={tip,finalized,genesisStatus:genesis,mode:m.transport.mode};
 // Use the real time again, not the entry-time argument.
 assertLocalIdentityFresh(m,identity);
 return identity;
}

// A single authenticated head per unsigned preparation/preflight. Only
// currently selected state calls are pinned; historical block/receipt
// retrieval remains explicitly historical. Pending nonce is allowed solely
// for the existing dedicated-writer nonce check, never as a state selector
// for an EVM simulation. Both modes require the EIP-1898 hash selector;
// an operator-owned full node that lacks a compatible estimate API blocks
// rather than silently substituting a mutable number or latest.
export function pinLocalLiveRpc(rpc,tip,m){
 check(rpc?.localLive===true&&rpc.localMode===m?.transport?.mode&&goodHash(tip?.hash),'local-transport-mode-mismatch');
 const selector=Object.freeze({blockHash:tip.hash,requireCanonical:true});
 const wrapper={
  localLive:true,localMode:rpc.localMode,deadline:rpc.deadline,
  header:tag=>rpc.header(tag),status:()=>rpc.status(),
  async call(method,params=[]){
   if(method==='eth_sendRawTransaction')throw new LocalRpcError('policy-rejected');
   if(method==='eth_blockNumber')return tip.number;
   if(method==='eth_getBlockByNumber'&&params[0]==='latest'){
    if(params[1]===true){const block=await rpc.call(method,[tip.number,true]);check(block&&same(block.hash,tip.hash),'head-changed');return block;}
    return tip;
   }
   if(['eth_call','eth_estimateGas','eth_getBalance','eth_getCode','eth_getTransactionCount','eth_getStorageAt'].includes(method)){
    const i=method==='eth_getStorageAt'?2:1, tag=params[i];
    if(method==='eth_getTransactionCount'&&tag==='pending'&&params.length===2)return rpc.call(method,params);
    check(params.length<=i+1&&(tag===undefined||tag==='latest'||same(tag,tip.number)),'policy-rejected',{method});
    const pinned=params.slice();pinned[i]=selector;return rpc.call(method,pinned);
   }
   return rpc.call(method,params);
  }
 };
 return Object.freeze(wrapper);
}
