'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const {spawnSync}=require('node:child_process');const {ethers}=require('ethers');const {parse}=require('dotenv');
const script=path.join(__dirname,'prepare-local-identities.cjs');
const founder='0x0000000000000000000000000000000000000001';
const cleanEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('POP_')));
function invoke(root,extra=[],env={}) {return spawnSync(process.execPath,[script,'--root',root,'--org','Disposable Argus Rehearsal','--deployer-address',founder,'--deployer-username','fixture',...extra],{env:{...cleanEnv,...env},encoding:'utf8',timeout:180000,maxBuffer:100000});}
test('preview writes nothing; invalid/inherited/read-only requests fail closed',()=>{
 const parent=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'argus-preview-')));try{const root=path.join(parent,'new');const r=invoke(root);assert.equal(r.status,0);assert.equal(JSON.parse(r.stdout).status,'preview');assert.equal(JSON.parse(r.stdout).deploymentTarget,'release-static');assert.equal(JSON.parse(r.stdout).autoUpgrade,false);const legacy=invoke(root,['--deployment-target','current-mirror']);assert.equal(legacy.status,0);assert.equal(JSON.parse(legacy.stdout).autoUpgrade,true);assert.notEqual(invoke(root,['--deployment-target','unknown']).status,0);assert.equal(fs.existsSync(root),false);assert.notEqual(invoke(root,['--verify-local-keys']).status,0);assert.equal(fs.existsSync(root),false);assert.notEqual(invoke(root,['--create-local-keys'],{POP_READONLY:'1'}).status,0);assert.notEqual(invoke(root,[],{POP_PRIVATE_KEY:'fixture-only'}).status,0);assert.notEqual(invoke(root,['--unexpected']).status,0);const sibling=path.join(parent,'real');fs.mkdirSync(sibling);const link=path.join(parent,'link');fs.symlinkSync(sibling,link);assert.notEqual(invoke(path.join(link,'new'),['--create-local-keys']).status,0);assert.equal(fs.existsSync(path.join(sibling,'new')),false);assert.equal(fs.existsSync(root),false);}finally{fs.rmSync(parent,{recursive:true,force:true})}
});
test('actual canonical CLI creates three distinct private local profiles once, public manifests match',()=>{
 const parent=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'argus-identity-test-')));try{const root=path.join(parent,'new');const r=invoke(root,['--create-local-keys']);assert.equal(r.status,0,r.stderr);const out=JSON.parse(r.stdout);assert.equal(out.status,'local-keys-created');assert.equal(out.actors.length,3);assert.equal(new Set(out.actors.map(a=>a.address)).size,3);assert.equal(fs.statSync(root).mode&0o777,0o700);
 const pub=JSON.parse(fs.readFileSync(out.publicManifest));const runtime=JSON.parse(fs.readFileSync(out.runtimeConfig));assert.deepEqual(pub.agents,out.actors.map(a=>a.address));assert.deepEqual(runtime.identities.map(a=>a.address),pub.agents);assert.equal(pub.autoUpgrade,false);assert.equal(pub.deploymentTarget,'release-static');assert.deepEqual(runtime.researchLoop,{version:1,brainMemoryVersion:1,researchToolsVersion:1});assert.equal(pub.deployerAddress,founder);
 for(const a of out.actors){const p=path.join(root,a.id,'.pop-agent','.env');const env=parse(fs.readFileSync(p));assert.equal(fs.statSync(p).mode&0o777,0o600);assert.equal(new ethers.Wallet(env.POP_PRIVATE_KEY).address,a.address);assert.equal(env.POP_ADDRESS,a.address);assert.equal(env.POP_ORG_ID,out.expectedOrgId);assert.ok(ethers.utils.isHexString(out.expectedOrgId,32));assert.ok(!r.stdout.includes(env.POP_PRIVATE_KEY));assert.ok(!JSON.stringify(pub).includes(env.POP_PRIVATE_KEY));assert.ok(!JSON.stringify(runtime).includes(env.POP_PRIVATE_KEY));}
 const actualConfigGenerator=path.join(__dirname,'make-argus2-config.cjs');const actualRuntime=path.resolve(__dirname,'../../packages/agent/scripts/argus2/cli.mjs');
 if(fs.existsSync(actualConfigGenerator)){const generated=spawnSync(process.execPath,[actualConfigGenerator,out.publicManifest,path.join(root,'org.json')],{env:cleanEnv,encoding:'utf8'});assert.equal(generated.status,0,generated.stderr);assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'org.json'))).roles[0].distribution.additionalWearers,pub.agents);}
 if(fs.existsSync(actualRuntime)){const init=spawnSync(process.execPath,[actualRuntime,'init','--state',path.join(root,'runtime-state'),'--config',out.runtimeConfig],{env:cleanEnv,encoding:'utf8',maxBuffer:100000});assert.equal(init.status,0,init.stderr);assert.ok(fs.existsSync(path.join(root,'runtime-state','checkpoint.json')));assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'runtime-state','checkpoint.json'))).config.researchLoop,runtime.researchLoop);}
 const original=fs.readFileSync(out.publicManifest);assert.notEqual(invoke(root,['--create-local-keys']).status,0);assert.deepEqual(fs.readFileSync(out.publicManifest),original);
 // Recheck the actual generated profiles using the public metadata; no
 // key generation, network access, environmental wallet or filesystem write.
 const profiles=out.actors.map(a=>path.join(root,a.id,'.pop-agent','.env'));
 const originals=profiles.map(p=>fs.readFileSync(p,'utf8'));
 const snapshot=()=>[out.publicManifest,out.runtimeConfig,...profiles].map(p=>({body:fs.readFileSync(p),mtime:fs.statSync(p).mtimeMs,mode:fs.statSync(p).mode}));
 const before=snapshot();
 const offlineGuard=path.join(parent,'offline-guard.cjs');
 fs.writeFileSync(offlineGuard,"const deny=()=>{throw Error('Network not allowed in local identity verification')};require('node:net').Socket.prototype.connect=deny;globalThis.fetch=deny;\n");
 const verification=invoke(root,['--verify-local-keys'],{POP_READONLY:'1',NODE_OPTIONS:'--require '+offlineGuard});
 assert.equal(verification.status,0,verification.stderr);
 const checked=JSON.parse(verification.stdout);assert.equal(checked.status,'local-identity-bindings-verified');assert.deepEqual(checked.actors,out.actors);
 assert.deepEqual(snapshot(),before);
 const verify=()=>invoke(root,['--verify-local-keys']);
 function refused(result){
   assert.notEqual(result.status,0);
   for(const text of originals)assert.ok(!(result.stdout+result.stderr).includes(parse(text).POP_PRIVATE_KEY));
 }
 refused(invoke(root,['--create-local-keys','--verify-local-keys']));
 refused(invoke(root,['--verify-local-keys','--org','Unrelated']));
 refused(invoke(root,['--verify-local-keys'],{POP_ENV_FILE:profiles[0]}));
 refused(invoke(root,['--verify-local-keys','--private-key',parse(originals[0]).POP_PRIVATE_KEY]));
 const p=profiles[0],body=originals[0];
 for(const modified of [
   body.replace(parse(body).POP_PRIVATE_KEY,parse(originals[1]).POP_PRIVATE_KEY),
   body.replace('POP_DEFAULT_CHAIN=100','POP_DEFAULT_CHAIN=42161'),
   body.replace(out.expectedOrgId,'0x'+'12'.repeat(32)),
   body.replace('POP_AGENT_USERNAME=argus_researcher','POP_AGENT_USERNAME=other'),
   body+'POP_AGENT_HOME=/tmp/foreign-home\n',
   body+'POP_READONLY=1\n',
 ]){fs.writeFileSync(p,modified);refused(verify());fs.writeFileSync(p,body);}
 fs.chmodSync(p,0o644);refused(verify());fs.chmodSync(p,0o600);
 const duplicate=path.join(path.dirname(p),'duplicate.env');fs.linkSync(p,duplicate);refused(verify());fs.unlinkSync(duplicate);
 const moved=p+'.bak';fs.renameSync(p,moved);fs.symlinkSync(moved,p);refused(verify());fs.unlinkSync(p);fs.renameSync(moved,p);
 const agentHome=path.dirname(p);fs.chmodSync(agentHome,0o755);refused(verify());fs.chmodSync(agentHome,0o700);
 const manifestBody=fs.readFileSync(out.publicManifest,'utf8');
 const altered={...pub,agents:[pub.agents[1],pub.agents[0],pub.agents[2]]};fs.writeFileSync(out.publicManifest,JSON.stringify(altered));refused(verify());fs.writeFileSync(out.publicManifest,manifestBody);
 const runtimeBody=fs.readFileSync(out.runtimeConfig,'utf8');
 fs.writeFileSync(out.runtimeConfig,JSON.stringify({...runtime,identities:runtime.identities.slice().reverse()}));refused(verify());fs.writeFileSync(out.runtimeConfig,runtimeBody);
 assert.equal(verify().status,0,'Restored original identities verify again without regeneration');
 }finally{fs.rmSync(parent,{recursive:true,force:true})}
});

test('founder username accepts and normalizes actual registry syntax',()=>{
 const {options}=require('./prepare-local-identities.cjs');
 const argv=['--root',path.resolve(os.tmpdir(),'disposable-root'),'--org','Argus II','--deployer-address',founder,'--deployer-username'];
 for(const name of ['A','Hudson-Headley','A'.repeat(64)])assert.equal(options([...argv,name]).deployerUsername,name.toLowerCase());
 for(const name of ['','a'.repeat(65),'a b','badé'])assert.throws(()=>options([...argv,name]));
});
