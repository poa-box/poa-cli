// Read-only local Gnosis light-client transport. Deliberately separate from
// ScopedRpc (production write gate) and LoopbackRpc (Anvil test transport).
import http from 'node:http';
import { ethers } from 'ethers';

export const MAX_LOCAL_GAS=10_000_000n;
export const REVIEWED_LIGHT_CLIENT_PREFIX='Nethermind/v2.4.0-preview+c753f37f/';
const METHODS=new Set(['eth_chainId','web3_clientVersion','eth_syncing','net_peerCount','net_listening','eth_blockNumber','eth_getHeaderByNumber','eth_getBlockByNumber','eth_getCode','eth_getStorageAt','eth_getBalance','eth_call','eth_estimateGas','eth_getTransactionCount','eth_getTransactionReceipt','eth_getTransactionByHash','eth_simulateV1']);
const HEX=/^0x(?:0|[1-9a-f][0-9a-f]*)$/i, HASH=/^0x[0-9a-f]{64}$/i;
export const quantity=x=>{if(typeof x!=='string'||!HEX.test(x)||x.length>66)throw new LocalRpcError('invalid-response');return BigInt(x);};
export const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
export const hash=x=>typeof x==='string'&&HASH.test(x);
const hex=n=>'0x'+BigInt(n).toString(16);
const own=(o,k)=>Object.hasOwn(o??{},k);
export class LocalRpcError extends Error {
 constructor(code,details={}){super('Local Gnosis read-only operation: '+code);this.code=code;this.details=details;}
}
export function localPolicy({rpc,env=process.env,chain=100}={}){
 if(chain!==100)throw new LocalRpcError('wrong-chain');
 // Check literal syntax before parsing: URL normalizes alternate numeric
 // spellings, encoded hostnames, userinfo, whitespace and non-root paths.
 const approved=env.POP_GNOSIS_RPC??'http://127.0.0.1:8545';
 const canonical=s=>{
  if(typeof s!=='string'||!/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[1-9][0-9]{0,4}\/?$/.test(s))throw new LocalRpcError('unsafe-endpoint');
  const port=Number(s.match(/:(\d+)\/?$/)[1]);
  if(port>65535)throw new LocalRpcError('unsafe-endpoint');
  return s.replace(/\/$/,'')+'/';
 };
 const url=canonical(approved);
 if(rpc!==undefined&&canonical(rpc)!==url)throw new LocalRpcError('conflicting-endpoint');
 if(typeof env.POP_RPC_URL==='string'&&env.POP_RPC_URL!==''){
  try{if(canonical(env.POP_RPC_URL)!==url)throw Error();}catch{throw new LocalRpcError('conflicting-endpoint');}
 }
 return url;
}
const errors=['AlreadyApplied()','AlreadyExecuted()','AlreadyVoted()','BadStatus()','BudgetExceeded()','ContractUnknown()','DurationOutOfRange()','ElectorateChanged()','ExecutionExpired()','ExecutionTooEarly()','InvalidProposal()','NotClaimer()','NotCreator()','NotExecutor()','NotFound()','NotMember()','NotOrganizer()','OrgUnknown()','Paused()','ReproposalRequired()','RequiresApplication()','RoleNotAllowed()','SelfReviewNotAllowed()','TargetNotAllowed()','Unauthorized()','UnauthorizedCaller()','VotingExpired()','VotingOpen()','BudgetApprovalRequired()','BountyAccountingPending()','UnexpectedReturn(uint256)','CallFailed(uint256,bytes)','WeightSumNot100(uint256)','NotInOrg()'];
const selectors=Object.fromEntries(errors.map(e=>[ethers.utils.id(e).slice(0,10),e]));
// Never echo provider messages, calldata, arbitrary revert strings or
// error.data. Only known error signatures and bounded typed panic code.
function revertDetails(data){
 if(typeof data!=='string'||!/^0x(?:[0-9a-f]{2})*$/i.test(data)||data.length<10||data.length>65536)return {kind:'execution-reverted'};
 const selector=data.slice(0,10).toLowerCase();
 if(selector==='0x08c379a0')return {kind:'solidity-error-string',selector};
 if(selector==='0x4e487b71'&&data.length===74)return {kind:'solidity-panic',selector,panic:hex(BigInt('0x'+data.slice(10)))};
 return selectors[selector]?{kind:'custom-error',selector,signature:selectors[selector]}:{kind:'unknown-custom-error',selector};
}
function classify(error,method){
 // Standard client status codes are mapped independently of arbitrary error
 // text. A -32000 alone is NOT proof of EVM execution/revert.
 const c=error?.code;
 if(c===-32601)return new LocalRpcError('unsupported-capability',{method});
 if(c===-32602)return new LocalRpcError('invalid-params',{method});
 if(c===-32001)return new LocalRpcError('state-unavailable',{method});
 if(c===-32005||c===-38026)return new LocalRpcError('rpc-limit',{method});
 if(c===-32000&&typeof error.message==='string'){
  if(/non.canonical|not in the selected authenticated chain/i.test(error.message))return new LocalRpcError('head-changed',{method});
  if(/verified execution data request exceeded/i.test(error.message))return new LocalRpcError('timeout',{method});
  if(/too many concurrent historical state requests|execution accessed too many distinct state items/i.test(error.message))return new LocalRpcError('rpc-limit',{method});
  if(/invalid or unavailable proof|invalid or unavailable authenticated block data|verified state is unavailable/i.test(error.message))return new LocalRpcError('state-unavailable',{method});
 }
 if((method==='eth_call'||method==='eth_estimateGas')&&(c===3||(c===-32000&&typeof error.message==='string'&&/^execution reverted(?:\b|:)/i.test(error.message))))return new LocalRpcError('revert',{method,revert:revertDetails(error.data)});
 return new LocalRpcError('rpc-error',{method});
}
function gasCheck(method,params){
 if(!['eth_call','eth_estimateGas','eth_simulateV1'].includes(method))return;
 if(method==='eth_simulateV1'){
  const b=params[0]?.blockStateCalls;
  if(!Array.isArray(b)||!b.length||b.length>16)throw new LocalRpcError('policy-rejected');
  const calls=b.flatMap(x=>Array.isArray(x.calls)?x.calls:[]);
  if(!calls.length||calls.length>64||calls.some(x=>!own(x,'gas')))throw new LocalRpcError('policy-rejected');
  if(calls.reduce((n,x)=>n+quantity(x.gas),0n)>MAX_LOCAL_GAS)throw new LocalRpcError('gas-cap');
 }else if(own(params[0],'gas')&&quantity(params[0].gas)>MAX_LOCAL_GAS)throw new LocalRpcError('gas-cap');
}
// Shared direct wire. The fixed method policy is private and cannot be
// changed by a caller. Standalone LocalGnosisRpc never enables relay.
class LocalRpcWire{
 #methods;
 #light;
 #hostname;
 #port;
 constructor(selected,options,methods,{light=true}={}){
  const url=new URL(selected);this.#hostname=url.hostname.replace(/^\[|\]$/g,'');this.#port=Number(selected.match(/:(\d+)\/$/)[1]);this.deadline=options.deadline??Date.now()+90_000;this.timeoutMs=options.timeoutMs??8000;this.active=0;this.queue=[];this.seq=0;
  this.#methods=new Set(methods);this.#light=light;
  if(!Number.isSafeInteger(this.timeoutMs)||this.timeoutMs<1||this.timeoutMs>60_000)throw new LocalRpcError('policy-rejected');
 }
 async #request(path,body){
  // Dedicated direct literal socket, no ambient HTTP(S)_PROXY, DNS, fetch,
  // keep-alive, redirect, arbitrary paths, or caller-supplied headers.
  if(this.active>=4)await new Promise(resolve=>this.queue.push(resolve));else this.active++;
  try{
   const ms=Math.min(this.timeoutMs,this.deadline-Date.now());
   if(ms<=0)throw new LocalRpcError('timeout');
   return await new Promise((resolve,reject)=>{
    let timer,done=false;
    const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value);};
    const req=http.request({hostname:this.#hostname,port:this.#port,path,method:body===undefined?'GET':'POST',agent:false,headers:body===undefined?{Accept:'application/json'}:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),Accept:'application/json'}},res=>{
     if(res.statusCode<200||res.statusCode>=300){res.destroy();finish(new LocalRpcError(res.statusCode>=300&&res.statusCode<400?'redirect-rejected':'http-error'));return;}
     const parts=[];let total=0;
     res.on('data',chunk=>{total+=chunk.length;if(total>2_000_000){req.destroy();finish(new LocalRpcError('response-too-large'));return;}parts.push(chunk);});
     res.on('end',()=>{try{finish(null,JSON.parse(Buffer.concat(parts).toString('utf8')));}catch{finish(new LocalRpcError('invalid-response'));}});
     res.on('error',()=>finish(new LocalRpcError('connection-failed')));
     res.on('aborted',()=>finish(new LocalRpcError('connection-failed')));
    });
    timer=setTimeout(()=>{finish(new LocalRpcError('timeout'));req.destroy();},ms);
    req.on('error',()=>finish(new LocalRpcError('connection-failed')));
    req.end(body);
   });
  } finally{const next=this.queue.shift();if(next)next();else this.active--;}
 }
 status(){return this.#request('/status');}
 async call(method,params=[]){
  if(!this.#methods.has(method)||!Array.isArray(params))throw new LocalRpcError('policy-rejected');
  if(this.#light)gasCheck(method,params);
  if(method==='eth_sendRawTransaction'){
   // The isolated signer is responsible for matching the computed hash to
   // its durable reservation before relay; this wire accepts signed bytes
   // only and never performs signing, nonce selection or auto-retry.
   if(params.length!==1||typeof params[0]!=='string'||!/^0x[0-9a-fA-F]+$/.test(params[0])||params[0].length%2!==0||params[0].length>128_000)throw new LocalRpcError('policy-rejected');
  }
  const id=++this.seq;
  const body=JSON.stringify({jsonrpc:'2.0',id,method,params});
  if(Buffer.byteLength(body)>128_000)throw new LocalRpcError('request-too-large');
  const r=await this.#request('/',body);
  if(!r||r.jsonrpc!=='2.0'||r.id!==id||own(r,'result')===own(r,'error'))throw new LocalRpcError('invalid-response',{method});
  if(own(r,'error'))throw classify(r.error,method);
  return r.result;
 }
 async header(tag){
  let h;
  try{h=await this.call('eth_getHeaderByNumber',[tag]);}
  catch(e){if(e.code!=='unsupported-capability')throw e;h=await this.call('eth_getBlockByNumber',[tag,false]);}
  if(!h||!hash(h.hash)||!hash(h.stateRoot)||quantity(h.number)<0n||quantity(h.timestamp)<=0n)throw new LocalRpcError('state-unavailable');
  return h;
 }
}
export class LocalGnosisRpc extends LocalRpcWire{
 constructor(options={}){super(localPolicy(options),options,METHODS);}
}
// Internal manifest-bound production transport. Only the isolated signer
// constructs a relay-enabled instance. The caller must validate the owner
// manifest and explicitly select its endpoint; there is no runtime test mode.
export class LocalLiveRpc extends LocalRpcWire{
 constructor({rpc,mode,allowRawSend=false,env=process.env,...options}={}){
  if(!['local-light','local-full'].includes(mode)||typeof rpc!=='string'||typeof allowRawSend!=='boolean')throw new LocalRpcError('policy-rejected');
  const selected=localPolicy({rpc,env:{...env,POP_GNOSIS_RPC:env.POP_GNOSIS_RPC??rpc},chain:100});
  // No arbitrary tracing or unlocked account methods. Complete block bodies
  // and receipts are required for authenticated bounded history recovery.
  const methods=[...METHODS,'eth_getBlockReceipts',...(allowRawSend?['eth_sendRawTransaction']:[])];
  super(selected,options,methods,{light:mode==='local-light'});
  Object.defineProperties(this,{localLive:{value:true,enumerable:true},localMode:{value:mode,enumerable:true}});
 }
}
function fresh(head,now,seconds){
 const age=BigInt(Math.floor(now/1000))-quantity(head.timestamp);
 if(age< -15n||age>BigInt(seconds))throw new LocalRpcError('stale-head');
 return Number(age);
}
export async function authenticateHead(rpc,{now=Date.now()}={}){
 const [chain,status,sync,peers,version]=await Promise.all([rpc.call('eth_chainId'),rpc.status(),rpc.call('eth_syncing'),rpc.call('net_peerCount'),rpc.call('web3_clientVersion')]);
 if(quantity(chain)!==100n)throw new LocalRpcError('wrong-chain');
 if(typeof version!=='string'||!version.startsWith(REVIEWED_LIGHT_CLIENT_PREFIX))throw new LocalRpcError('unreviewed-client-build');
 if(!status||status.startupStage!=='running'||status.rpcInitialized!==true)throw new LocalRpcError('client-not-ready');
 if(sync!==false||status.latest?.fresh!==true)throw new LocalRpcError('stale-head');
 if(quantity(peers)<=0n)throw new LocalRpcError('peers-unavailable');
 if(!Number.isSafeInteger(status.latest.blockNumber)||status.latest.blockNumber<1||!hash(status.latest.blockHash))throw new LocalRpcError('invalid-response');
 const latest=await rpc.header(hex(status.latest.blockNumber)), ageSeconds=fresh(latest,now,120);
 if(!same(latest.hash,status.latest.blockHash)||quantity(latest.number)!==BigInt(status.latest.blockNumber))throw new LocalRpcError('head-changed');
 return {head:latest,ageSeconds,status,peers:quantity(peers).toString(),clientVersion:version.slice(0,160).replace(/[^a-zA-Z0-9 ./+_():-]/g,'?')};
}
// Rewrite only known state selectors from existing typed builders. Historical
// receipt lookups remain historical; no pending tag or write can be proxied.
export function atHead(rpc,head){
 const selector={blockHash:head.hash,requireCanonical:true};
 return {async call(method,params=[]){
  if(method==='eth_blockNumber')return head.number;
  if(method==='eth_getBlockByNumber'&&params[0]==='latest')return head;
  if(['eth_call','eth_estimateGas','eth_getBalance','eth_getCode','eth_getTransactionCount','eth_getStorageAt'].includes(method)){
   const index=method==='eth_getStorageAt'?2:1;
   if(params.length>index+1||params[index]!==undefined&&params[index]!=='latest'&&!same(params[index],head.number))throw new LocalRpcError('policy-rejected',{method});
   const p=params.slice();p[index]=selector;return rpc.call(method,p);
  }
  return rpc.call(method,params);
 }};
}
export async function assertSameHead(rpc,head){
 const canonical=await rpc.header(head.number);
 if(!same(canonical.hash,head.hash)||!same(canonical.stateRoot,head.stateRoot)||quantity(canonical.number)!==quantity(head.number))throw new LocalRpcError('head-changed');
 fresh(canonical,Date.now(),120);
}
