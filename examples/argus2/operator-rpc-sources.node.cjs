'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), http=require('node:http'), fs=require('node:fs'), path=require('node:path'), os=require('node:os'), cp=require('node:child_process');
const owned=require('./operator-rpc-sources.cjs'), planner=require('./prepare-argus2-pin-plan.cjs'), setup=require('./check-argus2-setup.cjs'), index=require('./check-argus2-index.cjs');
const root=path.resolve(__dirname,'../..');
const hash=n=>'0x'+n.toString(16).padStart(64,'0');
const addr=n=>'0x'+n.toString(16).padStart(40,'0');
const number='0x'+(planner.staticManifest.observedBlock+1000).toString(16);
const block=()=>({number,hash:hash(16),stateRoot:hash(17),timestamp:'0x'+Math.floor(Date.now()/1000).toString(16)});
const genesis={number:'0x0',hash:owned.GNO_GENESIS};
const rawPolicy=(ports=[18545,18546])=>({version:1,mode:'operator-independent',independenceAttested:true,sources:ports.map((port,i)=>({id:'mini-'+i,endpoint:'http://127.0.0.1:'+port,nodeId:'node-'+i,kind:'full-node'}))});
function cleanEnv(env={}){return {...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^POP_|^NODE_OPTIONS$/.test(k))),...env};}
async function server(t,handler){
 const records=[];const s=http.createServer(async(req,res)=>{
  try{let pieces=[];for await(const c of req)pieces.push(c);const q=JSON.parse(Buffer.concat(pieces));records.push({url:req.url,body:q});const out=await handler(q,records);
   if(out&&out.redirect){res.writeHead(302,{Location:out.redirect});res.end();return;}
   res.setHeader('content-type','application/json');res.end(JSON.stringify(out));}
  catch(e){res.writeHead(500);res.end('fixture failed');}
 });
 await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve);});t.after(()=>new Promise(resolve=>s.close(resolve)));
 return {port:s.address().port,records};
}
async function rpcPair(t,patches=[{},{}]){
 const captured=block();
 const nodes=await Promise.all(patches.map(async patch=>{
  let numeric=0;
  return server(t,(q)=>{
   assert.ok(['eth_chainId','eth_getBlockByNumber','eth_getBalance','eth_call','eth_getCode','eth_getStorageAt'].includes(q.method));
   if(patch.redirect)return {redirect:'https://must-never-contact.example/'};
   let result;
   if(q.method==='eth_chainId')result=patch.chain??'0x64';
   else if(q.method==='eth_getBlockByNumber'){
    if(q.params[0]==='0x0')result=patch.genesis??genesis;
    else if(q.params[0]==='finalized')result={...captured,...patch.finalized};
    else {assert.equal(q.params[0],number);numeric++;result={...captured,...patch.block,...(numeric>1?patch.reorg:{})};}
   }else if(q.method==='eth_getBalance'){assert.deepEqual(q.params,[addr(77),number]);result=patch.balance??'0x20';}
   else if(q.method==='eth_call')result='0x'; // invalid implementation registry ABI; fail release collector
   else result='0x';
   return {jsonrpc:'2.0',id:q.id,result};
  });
 }));
 return {policy:rawPolicy(nodes.map(x=>x.port)),nodes,captured};
}
const collector=async(r,b)=>({balance:await r('eth_getBalance',[addr(77),b.number])});
function launch(t,_args,{policy,extraEnv={}}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'argus-owned-source-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 // Actual CLI process socket guard. Forbid any nonlocal socket destination,
 // including DNS names and proxy/redirect targets.
 const guard=path.join(dir,'guard.cjs');
 fs.writeFileSync(guard,`const net=require('node:net'),orig=net.Socket.prototype.connect;net.Socket.prototype.connect=function(...a){let x=Array.isArray(a[0])?a[0][0]:a[0];const host=typeof x==='object'?x.host:typeof a[1]==='string'?a[1]:null;if(!['127.0.0.1','::1'].includes(host))throw Error('UNEXPECTED_NONLOCAL_SOCKET');return orig.apply(this,a);}`);
 // net.createConnection is not the only path; legacy fetch must never be
 // reached by the owned gate or local-only refusal.
 fs.appendFileSync(guard,';global.fetch=()=>{throw Error("UNEXPECTED_FETCH");};const fs=require("node:fs"),open=fs.openSync;fs.openSync=function(p,...a){if(typeof p==="string"&&/(?:\\.pop-agent|\\.env)(?:\\/|$)/.test(p))throw Error("UNEXPECTED_PROFILE_READ");return open.call(this,p,...a);};');
 const file=path.join(dir,'policy.json'),out=path.join(dir,'out.json');
 if(policy)fs.writeFileSync(file,JSON.stringify(policy),{mode:0o600});
 return {dir,out,file,run:(tool,toolArgs)=>{
  const argv=toolArgs({dir,out,file});
  return new Promise(resolve=>{
   const child=cp.spawn(process.execPath,['--require',guard,path.join(root,tool),...argv],{env:cleanEnv(extraEnv),stdio:['ignore','pipe','pipe']});let stdout='',stderr='';
   const timer=setTimeout(()=>child.kill('SIGKILL'),15000);
   child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);
   child.on('close',code=>{clearTimeout(timer);resolve({code,stdout,stderr,exists:fs.existsSync(out)});});
  });
 }};
}

test('operator policy exact syntax and source independence attestation, fail on aliases, duplicates and invalid URLs',()=>{
 const p=owned.validatePolicy(rawPolicy());assert.equal(p.mode,'operator-independent');assert.equal(p.policyDigest.length,64);
 assert.deepEqual(owned.validatePolicy({...rawPolicy(),sources:rawPolicy().sources.map(x=>({...x,endpoint:x.endpoint+'/'}))}),p);
 for(const endpoint of ['http://localhost:8545','http://127.1:8545','http://2130706433:8545','http://0177.0.0.1:8545','http://0x7f000001:8545','http://127.0.0.1:08545','http://127.0.0.1:65536','http://127.0.0.1:8545/path','https://127.0.0.1:8545','http://user@127.0.0.1:8545','http://127.0.0.1:8545?x=1','http://127.0.0.1:8545#x','http://[0:0:0:0:0:0:0:1]:8545']){
  const x=rawPolicy();x.sources[0].endpoint=endpoint;assert.throws(()=>owned.validatePolicy(x),/literal/);
 }
 for(const mutate of [x=>x.independenceAttested=false,x=>x.sources[1].nodeId=x.sources[0].nodeId,x=>x.sources[1].id=x.sources[0].id,x=>x.sources[1].endpoint=x.sources[0].endpoint+'/',x=>x.sources[1].endpoint='http://[::1]:18545',x=>x.sources[1].kind='light-client',x=>x.extra='no']){
  const x=rawPolicy();mutate(x);assert.throws(()=>owned.validatePolicy(x));
 }
 const env=process.env.POP_RPC_URL;try{process.env.POP_RPC_URL='https://must-never-contact.example/';assert.throws(()=>owned.validatePolicy(rawPolicy()));}finally{if(env===undefined)delete process.env.POP_RPC_URL;else process.env.POP_RPC_URL=env;}
});
test('owned sources prove actual genesis and same finalized execution header, compare facts and recheck without external fetch',async t=>{
 const f=await rpcPair(t),saved=global.fetch;let fetched=0;
 try{global.fetch=()=>{fetched++;throw Error('Unexpected fetch');};
 const out=await planner.readTwoFinalized(collector,{operatorSources:f.policy});
 assert.equal(fetched,0);assert.deepEqual(out.facts,{balance:'0x20'});assert.equal(out.executionAnchor.number,BigInt(number).toString());assert.equal(out.executionAnchor.hash,f.captured.hash);assert.equal(out.executionAnchor.stateRoot,f.captured.stateRoot);assert.equal(out.executionAnchor.provenance,'operator-independent:'+out.rpcPolicy.policyDigest);
 for(const node of f.nodes)assert.deepEqual(node.records.map(x=>x.body.method),['eth_chainId','eth_getBlockByNumber','eth_getBlockByNumber','eth_getBlockByNumber','eth_getBalance','eth_getBlockByNumber']);
 for(const node of f.nodes){assert.deepEqual(node.records[1].body.params,['0x0',false]);assert.deepEqual(node.records[2].body.params,['finalized',false]);}
 const r=owned.makeOwnedRPC(out.rpcPolicy.sources[0]);await assert.rejects(()=>r('eth_sendRawTransaction',['0x']),/Non-read/);assert.equal(f.nodes[0].records.length,6);
 }finally{global.fetch=saved;}
});
for(const [name,patch,match] of [
 ['wrong chain',{chain:'0x1'},/actual reviewed Gnosis genesis/],
 ['wrong genesis',{genesis:{...genesis,hash:hash(99)}},/actual reviewed Gnosis genesis/],
 ['missing genesis',{genesis:{}},/actual reviewed Gnosis genesis/],
 ['stale finalized',{finalized:{timestamp:'0x1'}},/stale/],
 ['future finalized',{finalized:{timestamp:'0xffffffffff'}},/future/],
 ['mixed finalized hash',{block:{hash:hash(44)}},/disagree/],
 ['mixed state root',{block:{stateRoot:hash(44)}},/disagree/],
 ['invalid state root',{finalized:{stateRoot:null}},/invalid execution header/],
 ['tag contradicts numeric',{finalized:{hash:hash(44)}},/tag differs/],
 ['reorg during collection',{reorg:{hash:hash(44)}},/changed/],
 ['receipt/data disagreement',{balance:'0x21'},/disagree on exact fresh state/],
 ['redirect',{redirect:true},/redirect/],
])test('owned source refusal: '+name,async t=>{
 const f=await rpcPair(t,[{},patch]);await assert.rejects(()=>planner.readTwoFinalized(collector,{operatorSources:f.policy}),match);
});
test('actual release CLI refuses local-only without policy before fetch',async t=>{
 const l=launch(t,[],{extraEnv:{POP_LOCAL_ONLY:'1'}});
 const r=await l.run('examples/argus2/prepare-argus2-pin-plan.cjs',({out})=>['--check-static-release',out]);
 assert.equal(r.code,1);assert.match(r.stderr,/explicit --operator-sources/);assert.equal(r.exists,false);assert.doesNotMatch(r.stderr,/UNEXPECTED_/);
});
test('actual release CLI consumes both explicitly selected owned sockets and refuses bad genesis or code without report',async t=>{
 for(const changes of [[{},{genesis:{...genesis,hash:hash(99)}}],[{},{}]]){
  const f=await rpcPair(t,changes),l=launch(t,[],{policy:f.policy,extraEnv:{POP_LOCAL_ONLY:'true'}});
  const r=await l.run('examples/argus2/prepare-argus2-pin-plan.cjs',({out,file})=>['--check-static-release',out,'--operator-sources',file]);
  assert.equal(r.code,1);assert.equal(r.exists,false);assert.doesNotMatch(r.stderr,/UNEXPECTED_/);
  assert.ok(f.nodes.every(n=>n.records.some(x=>x.body.method==='eth_chainId')));if(changes[1].genesis)assert.match(r.stderr,/actual reviewed Gnosis genesis/);
  else assert.ok(f.nodes.every(n=>n.records.some(x=>x.body.method==='eth_call')));
 }
});
test('setup report refuses absent or different policy before any network',async()=>{
 const m=planner.staticManifest,fixture=require('./pin-plan-fixture.json'),raw={...fixture.input,deploymentTarget:'release-static'};
 const reviewed={deploymentTarget:'release-static',status:'UNSIGNED_REVIEW_ONLY',anchor:{number,hash:hash(9)},rpcPolicy:owned.validatePolicy(rawPolicy())};
 assert.ok(m.sourceCommit);
 await assert.rejects(()=>setup.checkSetup(raw,reviewed,hash(1),undefined),/differs from reviewed/);
 const alternate=rawPolicy();alternate.sources[0].nodeId='different';await assert.rejects(()=>setup.checkSetup(raw,reviewed,hash(1),undefined,{operatorSources:alternate}),/differs from reviewed/);
});
function release(policy){
 const m=index.manifest;
 return {status:'STATIC_RELEASE_READ_ONLY_VERIFIED',chainId:100,source:m.sourceCommit,anchor:{number,hash:hash(16)},rpcPolicy:owned.validatePolicy(policy),release:{roots:Object.entries(m.activeRoots).map(([name,x])=>({name,...x}))}};
}
test('independent index checks real local GraphQL HTTP endpoint and rejects hosted default or conflicting selection',async t=>{
 const m=index.manifest,input=index.parseInputs(release(rawPolicy())),at=input.at;
 const graph=await server(t,(q)=>{
  assert.ok(q.query.includes('_meta'));const pinned=q.variables.at!==null;
  assert.deepEqual(q.variables.at,pinned?{hash:at.hash}:null);
  return {data:{_meta:{block:{number:at.number+(pinned?0:1),hash:pinned?at.hash:hash(19),timestamp:Math.floor(Date.now()/1000)},deployment:'Qm-fixture',hasIndexingErrors:false},
    poaManagerContracts:[{id:m.manager,registry:m.implementationRegistry,orgDeployerProxy:m.deployer,orgRegistryProxy:m.registry,paymasterHubProxy:m.paymasterHub.proxy,globalAccountRegistryProxy:m.accountRegistry}],
    universalAccountRegistries:[{id:m.accountRegistry}],orgRegistryContracts:[{id:m.registry}],
    beacons:Object.entries(m.activeRoots).map(([typeName,x])=>({id:typeName,typeName,beaconAddress:x.root,currentImplementation:x.implementation,version:x.version}))}};
 });
 const endpoint='http://127.0.0.1:'+graph.port+'/subgraphs/name/poa-gnosis';
 const l=launch(t,[],{extraEnv:{POP_LOCAL_ONLY:'1'}});
 const report=path.join(l.dir,'release.json');fs.writeFileSync(report,JSON.stringify(release(rawPolicy())),{mode:0o600});
 const r=await l.run('examples/argus2/check-argus2-index.cjs',()=>['--release-report',report,'--operator-index',endpoint]);
 assert.equal(r.code,0,r.stderr);assert.equal(JSON.parse(r.stdout).label,'operator-owned');assert.equal(graph.records.length,2);assert.ok(graph.records.every(v=>v.url==='/subgraphs/name/poa-gnosis'));
 await assert.rejects(()=>index.checkIndex(input,'latest',()=>{throw Error('must not fetch');}),/no hosted fallback/);
 await assert.rejects(()=>index.checkIndex(input,'previous',()=>{throw Error('must not fetch');},{operatorIndex:endpoint}),/Do not combine/);
 assert.equal(graph.records.length,2);
 const refused=await l.run('examples/argus2/check-argus2-index.cjs',()=>['--release-report',report]);assert.equal(refused.code,1);assert.match(refused.stderr,/no hosted fallback/);assert.doesNotMatch(refused.stderr,/UNEXPECTED_/);assert.equal(graph.records.length,2);
});
