// Read-only manifest candidate construction from explicitly owner-selected
// deployment, identities, profile paths and limits. Observed hashes are NOT
// proof the source matches a reviewed release. Independently review them.
import { REVIEWED_RELEASE } from './reviewed-release.mjs';
import { ethers } from 'ethers';
import { loadState } from './state.mjs';
import { replay } from './cooperative.mjs';
import { assert,eq,isAddr,isHash,ScopedRpc,captureContractBinding,validateLiveManifest,preflightLive,manifestApproval } from './live-scope.mjs';
const TYPES={authority:'MembershipAuthority',taskManager:'TaskManager',voting:'HybridVoting',directVoting:'DirectDemocracyVoting',executor:'Executor',token:'ParticipationToken'};
const R=new ethers.utils.Interface(['function getOrgContract(bytes32,bytes32) view returns(address)']);
const PT=new ethers.utils.Interface(['function issuanceLimits() view returns(uint256,uint256,uint256)']);
const exact=(obj,keys)=>assert(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join(',')===[...keys].sort().join(','),'Unexpected seed fields');
export async function prepareLiveManifest(dir,seed,{test=false,deadline=Date.now()+90_000}={}){
 const cp=loadState(dir);replay(cp);
 assert(cp.events.length===0,'Prepare manifest before any inference or research action');
 exact(seed,['chainId','rpc','orgId','registry','actors','limits','bootstrapFinalizations']);
 assert(isHash(seed.orgId)&&isAddr(seed.registry)&&((test&&seed.chainId===31337)||(!test&&seed.chainId===100)),'Wrong explicit chain/org/registry');
 assert(Array.isArray(seed.bootstrapFinalizations)&&seed.bootstrapFinalizations.length<=8,'Wrong explicit reviewed setup prefix');
 const rpc=new ScopedRpc(seed.rpc,{test,deadline});
 const tip=await rpc.call('eth_getBlockByNumber',['latest',false]),tag=tip.number;
 assert(BigInt(await rpc.call('eth_chainId'))===BigInt(seed.chainId)&&isHash(tip.hash),'Wrong RPC chain or block');
 const genesisHash=(await rpc.call('eth_getBlockByNumber',['0x0',false])).hash;
 const registry=await captureContractBinding(rpc,seed.registry,tag);
 const modules={};
 for(const [k,t] of Object.entries(TYPES)){
  const [proxy]=R.decodeFunctionResult('getOrgContract',await rpc.call('eth_call',[{to:seed.registry,data:R.encodeFunctionData('getOrgContract',[seed.orgId,ethers.utils.id(t)])},tag]));
  modules[k]=await captureContractBinding(rpc,proxy,tag);
 }
 exact(seed.actors,cp.config.actors.map(x=>x.id));const actors={};
 for(const a of cp.config.actors){
  const spec=seed.actors[a.id];exact(spec,['address','profile']);
  assert(eq(a.address,spec.address)&&isAddr(spec.address),'Explicit actor public identity differs from state');
  actors[a.id]={...spec,initialNonce:BigInt(await rpc.call('eth_getTransactionCount',[spec.address,tag])).toString()};
 }
 const bootstrapFinalizations=[];
 for(const [i,txHash] of seed.bootstrapFinalizations.entries()){
  assert(isHash(txHash),'Invalid reviewed bootstrap finalization hash');
  const r=await rpc.call('eth_getTransactionReceipt',[txHash]);assert(r&&isHash(r.blockHash),'Reviewed setup receipt unavailable');
  bootstrapFinalizations.push({proposalId:String(i),txHash,blockHash:r.blockHash});
 }
 const [cap,delegated,used]=PT.decodeFunctionResult('issuanceLimits',await rpc.call('eth_call',[{to:modules.token.proxy,data:PT.encodeFunctionData('issuanceLimits',[])},tag]));
 const manifest={version:1,purpose:'argus2-bounded-research',releaseSource:REVIEWED_RELEASE.source,configHash:cp.configHash,runId:cp.config.runId,chainId:seed.chainId,rpc:seed.rpc,genesisHash,orgId:seed.orgId,registry,modules,actors,
  limits:seed.limits,metadataPolicy:'fixed-labels-and-digest-only-no-publication',bootstrapFinalizations,issuance:{epoch:(BigInt(tip.timestamp)/604800n).toString(),epochCapRaw:cap.toString(),delegatedCapRaw:delegated.toString(),initialUsedRaw:used.toString()}};
 validateLiveManifest(manifest,cp,{test});
 assert(eq((await rpc.call('eth_getBlockByNumber',[tag,false]))?.hash,tip.hash),'Manifest observation block reorged');
 const check=await preflightLive(rpc,manifest,cp,[],{test});
 return {manifest,approval:manifestApproval(manifest),check};
}
