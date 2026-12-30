// Read-only manifest candidate construction from explicitly owner-selected
// deployment, identities, profile paths and limits. Observed hashes are NOT
// proof the source matches a reviewed release. Independently review them.
import { REVIEWED_RELEASE } from './reviewed-release.mjs';
import { ethers } from 'ethers';
import { loadState } from './state.mjs';
import { replay } from './cooperative.mjs';
import { assert,eq,isAddr,isHash,makeLiveRpc,verifyLiveChainIdentity,pinLiveRpc,captureContractBinding,validateLiveManifest,preflightLive,manifestApproval } from './live-scope.mjs';
import { lookupAuthenticatedEnvelope } from './live-history.mjs';
const TYPES={authority:'MembershipAuthority',taskManager:'TaskManager',voting:'HybridVoting',directVoting:'DirectDemocracyVoting',executor:'Executor',token:'ParticipationToken'};
const R=new ethers.utils.Interface(['function getOrgContract(bytes32,bytes32) view returns(address)']);
const PT=new ethers.utils.Interface(['function issuanceLimits() view returns(uint256,uint256,uint256)']);
const exact=(obj,keys)=>assert(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join(',')===[...keys].sort().join(','),'Unexpected seed fields');
export async function prepareLiveManifest(dir,seed,{test=false,deadline=Date.now()+90_000}={}){
 const cp=loadState(dir);replay(cp);
 assert(cp.events.length===0,'Prepare manifest before any inference or research action');
 const local=Object.hasOwn(seed??{},'transport');
 exact(seed,['chainId','rpc','orgId','registry','actors','limits','bootstrapFinalizations',...(local?['transport']:[])]);
 assert(!local||!test,'Local production manifests cannot use test transport');
 assert(isHash(seed.orgId)&&isAddr(seed.registry)&&((test&&seed.chainId===31337)||(!test&&seed.chainId===100)),'Wrong explicit chain/org/registry');
 assert(Array.isArray(seed.bootstrapFinalizations)&&seed.bootstrapFinalizations.length<=8,'Wrong explicit reviewed setup prefix');
 // Local v2 seed explicitly supplies the reviewed network/checkpoint policy.
 // Its genesisHash is the expected reviewed Gnosis hash, NOT a fetched
 // historical block if the light client cannot retrieve block zero.
 const source={version:local?2:1,chainId:seed.chainId,rpc:seed.rpc,...(local?{transport:seed.transport,genesisHash:REVIEWED_RELEASE.genesisHash}:{})};
 const rpc=makeLiveRpc(source,{test,deadline});
 const tip=local?(await verifyLiveChainIdentity(rpc,source)).tip:await rpc.call('eth_getBlockByNumber',['latest',false]),tag=tip.number;
 assert(BigInt(await rpc.call('eth_chainId'))===BigInt(seed.chainId)&&isHash(tip.hash),'Wrong RPC chain or block');
 const genesisHash=local?REVIEWED_RELEASE.genesisHash:(await rpc.call('eth_getBlockByNumber',['0x0',false])).hash;
 const pinned=local?pinLiveRpc(rpc,tip,source):rpc;
 const registry=await captureContractBinding(pinned,seed.registry,tag);
 const modules={};
 for(const [k,t] of Object.entries(TYPES)){
  const [proxy]=R.decodeFunctionResult('getOrgContract',await pinned.call('eth_call',[{to:seed.registry,data:R.encodeFunctionData('getOrgContract',[seed.orgId,ethers.utils.id(t)])},tag]));
  modules[k]=await captureContractBinding(pinned,proxy,tag);
 }
 exact(seed.actors,cp.config.actors.map(x=>x.id));const actors={};
 for(const a of cp.config.actors){
  const spec=seed.actors[a.id];exact(spec,['address','profile']);
  assert(eq(a.address,spec.address)&&isAddr(spec.address),'Explicit actor public identity differs from state');
  actors[a.id]={...spec,initialNonce:BigInt(await pinned.call('eth_getTransactionCount',[spec.address,tag])).toString()};
 }
 const bootstrapFinalizations=[];
 for(const [i,input] of seed.bootstrapFinalizations.entries()){
  if(!local){
   assert(isHash(input),'Invalid reviewed bootstrap finalization hash');
   const r=await rpc.call('eth_getTransactionReceipt',[input]);assert(r&&isHash(r.blockHash),'Reviewed setup receipt unavailable');
   bootstrapFinalizations.push({proposalId:String(i),txHash:input,blockHash:r.blockHash});continue;
  }
  // Reviewed complete location recovers from an evicted hash index. A hash
  // alone may still resolve if the daemon can independently authenticate it.
  let txHash=input,location={};
  if(input&&typeof input==='object'){
   exact(input,['txHash','blockNumber','blockHash','transactionIndex']);
   ({txHash,...location}=input);
  }
  assert(isHash(txHash),'Invalid reviewed bootstrap finalization hash');
  const found=await lookupAuthenticatedEnvelope(rpc,txHash,location,{tip,deadline});
  assert(found,'Authenticated setup receipt unavailable');
  bootstrapFinalizations.push({proposalId:String(i),txHash,blockNumber:found.blockNumber,blockHash:found.blockHash,transactionIndex:found.transactionIndex});
 }
 const [cap,delegated,used]=PT.decodeFunctionResult('issuanceLimits',await pinned.call('eth_call',[{to:modules.token.proxy,data:PT.encodeFunctionData('issuanceLimits',[])},tag]));
 const manifest={...source,purpose:'argus2-bounded-research',releaseSource:REVIEWED_RELEASE.source,configHash:cp.configHash,runId:cp.config.runId,chainId:seed.chainId,rpc:seed.rpc,genesisHash,orgId:seed.orgId,registry,modules,actors,
  limits:seed.limits,metadataPolicy:'fixed-labels-and-digest-only-no-publication',bootstrapFinalizations,issuance:{epoch:(BigInt(tip.timestamp)/604800n).toString(),epochCapRaw:cap.toString(),delegatedCapRaw:delegated.toString(),initialUsedRaw:used.toString()}};
 validateLiveManifest(manifest,cp,{test});
 assert(eq((await rpc.call('eth_getBlockByNumber',[tag,false]))?.hash,tip.hash),'Manifest observation block reorged');
 const check=await preflightLive(rpc,manifest,cp,[],{test});
 return {manifest,approval:manifestApproval(manifest),check};
}
