'use strict';
// Operator-owned setup sources. The socket does not authenticate the daemon:
// approval attests to independent node custody, unlike two URLs to one node.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const MAX_RESPONSE=2*1024*1024;
const MAX_POLICY=65536;
const must=(x,m)=>{if(!x)throw new Error(m);};
const hash=x=>typeof x==='string'&&/^0x[0-9a-fA-F]{64}$/.test(x)&&!/^0x0{64}$/i.test(x);
const GNO_GENESIS='0x4f1dd23188aab3a76b463e4af801b52b1248ef073c648cbdc4c9333d3da79756';
const qty=x=>typeof x==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(x);
const eq=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const keys=(x,expected)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===expected.length&&expected.every(k=>Object.hasOwn(x,k));
const enabled=x=>['1','true'].includes(String(x).toLowerCase());
const independentEnv=()=>enabled(process.env.POP_LOCAL_ONLY)||['POP_GNOSIS_RPC','POP_RPC_URL'].some(name=>{const value=(process.env[name]??'').trim();return /^http:/i.test(value)||/^https:\/\/(?:localhost|127\.|\[::1\])/i.test(value);});
function literal(endpoint,{graph=false}={}){
 const pattern=graph ? /^http:\/\/(127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})(\/subgraphs\/(?:name\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*|id\/[A-Za-z0-9]+))$/ :
 /^http:\/\/(127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})(\/?)$/;
 const m=typeof endpoint==='string'&&endpoint.length<=256?endpoint.match(pattern):null;
 must(m&&Number(m[2])<=65535,'Only explicit literal loopback HTTP endpoints and approved path are allowed; no aliases, credentials, proxy or query');
 return {hostname:m[1]==='[::1]'?'::1':m[1],port:Number(m[2]),path:m[3]||'/',endpoint:graph?endpoint:'http://'+m[1]+':'+m[2]+'/'};
}
function label(x){must(typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(x),'Expected safe public node/source label');return x;}
function validatePolicy(raw,{checkEnvironment=true}={}){
 must(keys(raw,['version','mode','independenceAttested','sources'])&&raw.version===1&&raw.mode==='operator-independent'&&raw.independenceAttested===true&&Array.isArray(raw.sources)&&raw.sources.length===2,'Require explicit attestation of two independent operator-owned full nodes');
 const sources=raw.sources.map(x=>{
  must(keys(x,['id','endpoint','nodeId','kind'])&&x.kind==='full-node','Require two independent operator-owned full nodes with source and node labels');
  const endpoint=literal(x.endpoint).endpoint;
  return {id:label(x.id),endpoint,nodeId:label(x.nodeId),kind:x.kind};
 });
 must(new Set(sources.map(x=>x.id.toLowerCase())).size===2&&new Set(sources.map(x=>x.nodeId.toLowerCase())).size===2&&new Set(sources.map(x=>literal(x.endpoint).port)).size===2,'Sources must be distinct nodes and ports; two aliases or ports on one daemon are not independent');
 if(checkEnvironment)for(const name of ['POP_GNOSIS_RPC','POP_RPC_URL']){
  if(process.env[name])must(sources.some(s=>s.endpoint===literal(process.env[name]).endpoint),'Conflicting RPC environment override; unset it or select one reviewed owned node');
 }
 const policy={version:1,mode:'operator-independent',independenceAttested:true,sources};
 const policyDigest=crypto.createHash('sha256').update(JSON.stringify(policy)).digest('hex');
 return {...policy,policyDigest};
}
function readPolicy(file){
 let fd;
 try {
  must(typeof file==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,98}\.json$/.test(path.basename(file)),'Explicit visible operator policy JSON required');
  const p=path.resolve(file),parent=path.dirname(p);
  must(fs.realpathSync(parent)===parent,'Policy directory may not be a symlink');
  const st=fs.lstatSync(p);
  must(st.isFile()&&st.nlink===1&&(st.mode&0o077)===0&&st.size<=MAX_POLICY&&(typeof process.getuid!=='function'||st.uid===process.getuid()),'Policy must be owner-only, bounded regular file');
  fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)|(fs.constants.O_NONBLOCK??0));
  const opened=fs.fstatSync(fd);
  must(st.dev===opened.dev&&st.ino===opened.ino&&opened.isFile()&&opened.nlink===1&&opened.size===st.size,'Policy changed while opening');
  const buf=Buffer.alloc(st.size+1);let n=0;
  while(n<buf.length){const got=fs.readSync(fd,buf,n,buf.length-n,null);if(!got)break;n+=got;}
  must(n===st.size&&fs.fstatSync(fd).size===st.size,'Policy changed while reading');
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,n)));
 }catch{throw Error('Operator source policy must be a visible bounded owner-only JSON file; no links, credentials or aliases');}
 finally{if(fd!==undefined)fs.closeSync(fd);}
}
function samePolicy(reviewed,raw){
 // Never interpret file contents as commands. Revalidate owner policy against
 // normalized structure, including source ids and the mode digest.
 const p=raw===undefined?undefined:validatePolicy(raw);
 if(reviewed===undefined){must(!p,'Reviewed legacy plan has no independent-source binding');return;}
 must(p&&JSON.stringify(p)===JSON.stringify(reviewed),'Operator source policy differs from reviewed setup plan; review a fresh plan rather than switching RPC modes');
}
function directPost(endpoint,body,{graph=false,timeoutMs=45000,maxBytes=MAX_RESPONSE}={}){
 const x=literal(endpoint,{graph}),json=JSON.stringify(body);
 must(Buffer.byteLength(json)<=65536,'Oversized RPC request');
 return new Promise((resolve,reject)=>{
  let done=false,timer;
  const finish=(err,val)=>{if(done)return;done=true;clearTimeout(timer);err?reject(new Error(err)):resolve(val);};
  const req=http.request({hostname:x.hostname,port:x.port,path:x.path,method:'POST',agent:false,headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(json)}},res=>{
   if(res.statusCode!==200){res.destroy();finish('Owned endpoint HTTP failure or redirect');return;}
   let len=0;const chunks=[];
   res.on('data',b=>{len+=b.length;if(len>maxBytes){res.destroy();finish('Owned endpoint response exceeds byte limit');}else chunks.push(b);});
   res.on('end',()=>{if(done)return;try{finish(null,JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))));}catch{finish('Owned endpoint returned malformed JSON');}});
   res.on('error',()=>finish('Owned endpoint response unavailable'));
  });
  timer=setTimeout(()=>{req.destroy();finish('Owned endpoint deadline exceeded');},timeoutMs);
  req.on('error',()=>finish('Owned endpoint unreachable'));
  req.end(json);
 });
}
const READS=new Set(['eth_chainId','eth_getBlockByNumber','eth_getCode','eth_getBalance','eth_getStorageAt','eth_getTransactionReceipt','eth_getTransactionByHash','eth_call']);
function makeOwnedRPC(source){
 const endpoint=literal(source.endpoint).endpoint;let id=0,active=0;const queue=[];
 return async(method,params=[])=>{
  must(READS.has(method),'Non-read RPC forbidden');
  if(active>=4)await new Promise(resolve=>queue.push(resolve));else active++;
  try {
   const requestId=++id,obj=await directPost(endpoint,{jsonrpc:'2.0',id:requestId,method,params});
   must(obj&&obj.jsonrpc==='2.0'&&obj.id===requestId,'Mismatched owned JSON-RPC response identity');
   must(!obj.error&&Object.hasOwn(obj,'result'),'Owned RPC '+method+' failed');
   return obj.result;
  }finally{const next=queue.shift();if(next)next();else active--;}
 };
}
function requireOwnedGenesis(chain,b){
 must(chain==='0x64'&&b&&qty(b.number)&&BigInt(b.number)===0n&&eq(b.hash,GNO_GENESIS),'Owned source must return actual reviewed Gnosis genesis block and chain ID; a light client cannot substitute configured hash');
}
function verifiedBlock(b,now=Math.floor(Date.now()/1000)){
 must(b&&qty(b.number)&&BigInt(b.number)>0n&&hash(b.hash)&&hash(b.stateRoot)&&qty(b.timestamp),'Owned source returned invalid execution header');
 const ts=BigInt(b.timestamp);
 must(ts<=BigInt(now+15)&&ts>=BigInt(now-3600),'Owned finalized execution header is stale or in the future');
 return {number:BigInt(b.number).toString(),hash:b.hash.toLowerCase(),stateRoot:b.stateRoot.toLowerCase(),timestamp:ts.toString()};
}
module.exports={GNO_GENESIS,independentEnv,validatePolicy,readPolicy,samePolicy,literal,directPost,makeOwnedRPC,requireOwnedGenesis,verifiedBlock};
