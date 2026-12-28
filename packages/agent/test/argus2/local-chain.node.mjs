import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { newConfig,genesis } from '../../scripts/argus2/state.mjs';
import { validateFixture,localRpcUrl,preflightLocal,replayLocalChain } from '../../scripts/argus2/local-chain.mjs';

const hexAddress=x=>'0x'+x.toString(16).padStart(40,'0');
const h='0x'+'ab'.repeat(32);
const m={version:1,chainId:31337,rpc:'http://127.0.0.1:8545/',genesisHash:h,orgId:h,
 modules:{authority:hexAddress(1),taskManager:hexAddress(2),voting:hexAddress(3),executor:hexAddress(4),token:hexAddress(5)},
 actors:{argus_researcher:hexAddress(6),argus_critic:hexAddress(7),argus_steward:hexAddress(8)},taskPayoutRaw:'1000000000000000000'};
const {defaultAbiCoder:abi,id}=ethers.utils;
const selector=s=>id(s).slice(0,10);
const encode=(types,value)=>abi.encode(types,value);

function fake(overrides={}) {
  const calls=[];
  const R={calls,async call(method,params=[]){
    calls.push({method,params});
    if(method==='eth_chainId')return overrides.chainId??'0x7a69';
    if(method==='web3_clientVersion')return 'anvil/v1.0';
    if(method==='eth_getBlockByNumber')return {hash:overrides.genesis??h};
    if(method==='eth_getCode')return '0x60';
    if(method==='eth_accounts')return Object.values(m.actors);
    if(method!=='eth_call')throw new Error('Unexpected mutating RPC: '+method);
    const tx=params[0],sel=tx.data.slice(0,10),args='0x'+tx.data.slice(10),mod=m.modules;
    const match=sig=>sel===selector(sig);
    if(match('orgId()'))return encode(['bytes32'],[h]);
    if(match('executor()'))return encode(['address'],[overrides.wrongExecutor??mod.executor]);
    if(match('membershipAuthority()'))return encode(['address'],[mod.authority]);
    if(match('allowedCaller()'))return encode(['address'],[mod.voting]);
    if(match('owner()'))return encode(['address'],[overrides.owner??ethers.constants.AddressZero]);
    if(match('getLensData(uint8,bytes)')){
      const [k]=abi.decode(['uint8','bytes'],args);
      const ret=k===4?encode(['address'],[mod.executor]):k===12?encode(['address'],[mod.authority]):encode(['uint256[]'],[overrides.creatorSubjects??[]]);
      return encode(['bytes'],[ret]);
    }
    if(match('getClasses()'))return encode(['tuple(uint8,uint8,bool,uint256,address,uint256[])[]'],[[[0,100,false,0,ethers.constants.AddressZero,[1]]]]);
    if(match('getSubject(uint256)'))return encode(['tuple(uint8,string,bytes32,string,uint32,bool)'],[[0,'Members',ethers.constants.HashZero,'',5,true]]);
    if(match('memberCount(uint256)'))return encode(['uint256'],[overrides.count??3]);
    if(match('quorum()'))return encode(['uint32'],[overrides.quorum??2]);
    if(match('thresholdPct()'))return encode(['uint8'],[overrides.threshold??51]);
    if(match('isMember(uint256,address)'))return encode(['bool'],[overrides.member??true]);
    if(match('hasPerm(address,bytes32,bytes32)')){
      const [_actor,key]=abi.decode(['address','bytes32','bytes32'],args);
      const type=key.slice(2,4);return encode(['uint256'],[type==='01'?overrides.mask??7:overrides.canCreate??1]);
    }
    throw new Error('Unexpected view '+sel);
  }};
  return R;
}
test('loopback fixture pinned chain and exact distinct nonzero actors',()=>{
  const cp=genesis(newConfig());assert.equal(validateFixture(m,cp),m);
  for(const bad of [
      {...m,chainId:100},{...m,rpc:'https://rpc.gnosischain.com'},
      {...m,actors:{...m.actors,argus_critic:m.actors.argus_researcher}},
      {...m,actors:{...m.actors,argus_critic:m.modules.executor}},
      {...m,taskPayoutRaw:'0'},{...m,taskPayoutRaw:'1000000000000000001'},
    ])assert.throws(()=>validateFixture(bad,cp));
  assert.throws(()=>localRpcUrl('http://localhost:8545/'));
});
test('preflight verifies closed electorate, permission mask, links and chain, never mutates',async ()=>{
  const r=fake();const res=await preflightLocal(r,m);assert.equal(res.actors,3);
  assert.ok(r.calls.every(x=>['eth_chainId','web3_clientVersion','eth_getBlockByNumber','eth_getCode','eth_accounts','eth_call'].includes(x.method)));
  for(const o of [{chainId:'0x64'},{genesis:'0x'+'aa'.repeat(32)},{wrongExecutor:hexAddress(9)},{owner:m.actors.argus_critic},{creatorSubjects:[1]},{count:4},{quorum:1},{threshold:50},{member:false},{mask:15},{mask:23},{canCreate:0}]){
    await assert.rejects(preflightLocal(fake(o),m));
  }
});
test('local replay requires explicit owner local-chain authorization before any IO',async()=>{
  await assert.rejects(replayLocalChain('/nonexistent',m,{confirmLocalChain:false}),/Explicit/);
});
