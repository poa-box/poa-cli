'use strict';
// Operator-only local setup/check. Never broadcasts, pins, funds or installs.
// Defaults to a preview. Verification derives addresses locally and never
// writes, signs or prints credential contents.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const { ethers } = require('ethers');
const { parse: parseEnv } = require('dotenv');
const { deriveOrgId } = require('@poa-box/core/tx/org');
const actorTemplates = [
  {id:'argus_researcher',persona:'Systems researcher; develop and falsify technical mechanisms.'},
  {id:'argus_critic',persona:'Independent verification researcher; challenge claims and reproduce evidence.'},
  {id:'argus_steward',persona:'Institutional and economic researcher; evaluate legitimate useful work and governance.'},
];
function checkedAddress(value) {
  if (typeof value !== 'string' || !ethers.utils.isAddress(value) || value.toLowerCase() === ethers.constants.AddressZero) throw new Error('Specify a nonzero public deployer address');
  return ethers.utils.getAddress(value);
}
function options(argv) {
  let parsed;
  try { parsed=parseArgs({args:argv,tokens:true,strict:true,allowPositionals:false,options:{root:{type:'string'},org:{type:'string'},'deployer-address':{type:'string'},'deployer-username':{type:'string'},'deployment-target':{type:'string'},'create-local-keys':{type:'boolean'},'verify-local-keys':{type:'boolean'},'help':{type:'boolean'}}}); }
  catch { throw new Error('Invalid arguments; see --help'); } // Never echo accidental key arguments.
  const v=parsed.values, names=parsed.tokens.map(t=>t.name);
  if (new Set(names).size!==names.length) throw new Error('Duplicate option; see --help');
  if (v.help) return null;
  if (!v.root || !path.isAbsolute(v.root) || path.resolve(v.root)===path.parse(v.root).root) throw new Error('An explicit absolute new --root path is required');
  if (!v.org || !/^[A-Za-z0-9][A-Za-z0-9 -]{2,47}$/.test(v.org)) throw new Error('Specify a fresh organization name (3–48 simple characters)');
  if (!v['deployer-username'] || !/^[A-Za-z0-9_-]{1,64}$/.test(v['deployer-username'])) throw new Error('Specify the actual public deployer username');
  if (v['create-local-keys']===true&&v['verify-local-keys']===true) throw new Error('Choose key creation or local verification, not both');
  if (v['create-local-keys']===true && ['1','true'].includes(String(process.env.POP_READONLY).toLowerCase())) throw new Error('Read-only environment cannot create keys');
  if (Object.hasOwn(process.env,'POP_PRIVATE_KEY') || Object.hasOwn(process.env,'POP_ENV_FILE') || Object.hasOwn(process.env,'POP_PROFILE_FILE')) throw new Error('Clear inherited wallet selection before initializing agents');
  const deploymentTarget=v['deployment-target']??'release-static';
  if(!['release-static','current-mirror'].includes(deploymentTarget))throw new Error('Choose release-static (default) or explicit current-mirror');
  return {deploymentTarget,root:path.resolve(v.root),org:v.org,deployerAddress:checkedAddress(v['deployer-address']),deployerUsername:v['deployer-username'].toLowerCase(),create:v['create-local-keys']===true,verify:v['verify-local-keys']===true};
}
function assertLocal(ok,label) {if(!ok)throw new Error(label);}
function owner(stat) {return typeof process.getuid==='function'&&stat.uid===process.getuid();}
function requirePrivateDirectory(dir) {
  const st=fs.lstatSync(dir);
  assertLocal(st.isDirectory()&&!st.isSymbolicLink()&&owner(st)&&(st.mode&0o777)===0o700&&fs.realpathSync(dir)===dir,'Expected owner-only real local directory (0700)');
}
function readPrivateFile(file) {
  const maxBytes=65536, original=fs.lstatSync(file);
  assertLocal(original.isFile()&&!original.isSymbolicLink()&&owner(original)&&original.nlink===1&&(original.mode&0o777)===0o600&&original.size<=maxBytes,'Expected small owner-only regular local file (0600, no links)');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)|(fs.constants.O_NONBLOCK??0));
  try {
    const st=fs.fstatSync(fd);
    assertLocal(st.dev===original.dev&&st.ino===original.ino&&st.isFile()&&owner(st)&&st.nlink===1&&(st.mode&0o777)===0o600&&st.size<=maxBytes,'Local file changed during check');
    const raw=Buffer.alloc(st.size+1);let n=0;
    while(n<raw.length){const read=fs.readSync(fd,raw,n,raw.length-n,null);if(read===0)break;n+=read;}
    const end=fs.fstatSync(fd);
    assertLocal(n===st.size&&end.size===st.size&&end.nlink===1&&owner(end)&&(end.mode&0o777)===0o600,'Local file changed during check');
    return new TextDecoder('utf-8',{fatal:true}).decode(raw.subarray(0,n));
  } finally {fs.closeSync(fd);}
}
function verifyActor(cfg,orgId,actor,address) {
  try {
    const home=path.join(cfg.root,actor.id), profile=path.join(home,'.pop-agent');
    requirePrivateDirectory(home);requirePrivateDirectory(profile);
    const env=parseEnv(readPrivateFile(path.join(profile,'.env')));
    assertLocal(ethers.utils.isHexString(env.POP_PRIVATE_KEY,32),'Wrong key format');
    assertLocal(new ethers.Wallet(env.POP_PRIVATE_KEY).address===address&&checkedAddress(env.POP_ADDRESS)===address,'Key/address mismatch');
    assertLocal(env.POP_DEFAULT_CHAIN==='100'&&env.POP_ORG_ID?.toLowerCase()===orgId.toLowerCase()&&env.POP_DEFAULT_ORG===cfg.org&&env.POP_AGENT_USERNAME===actor.id,'Profile bound to another chain, org, or username');
    assertLocal(!['1','true'].includes(String(env.POP_READONLY).toLowerCase())&&!Object.hasOwn(env,'POP_ENV_FILE')&&!Object.hasOwn(env,'POP_PROFILE_FILE')&&(!env.POP_AGENT_HOME||env.POP_AGENT_HOME===profile)&&(!env.POP_BRAIN_HOME||env.POP_BRAIN_HOME===path.join(profile,'brain')),'Conflicting profile overrides');
  } catch {
    // Wallet/parse library errors can embed input; no inner error or env value.
    throw new Error('Local profile verification failed for '+actor.id+'; check owner-only permissions, regular files and exact key, address, chain, org and username binding. Preserve the original key.');
  }
}
function verifyExisting(cfg,orgId) {
  let addresses;
  try {
    requirePrivateDirectory(cfg.root);
    const pub=JSON.parse(readPrivateFile(path.join(cfg.root,'public-manifest.json')));
    const runtime=JSON.parse(readPrivateFile(path.join(cfg.root,'runtime-config.json')));
    const keys=['name','deployerUsername','deployerAddress','agents','deploymentTarget','autoUpgrade'];
    assertLocal(pub&&Object.keys(pub).length===keys.length&&keys.every(k=>Object.hasOwn(pub,k)),'Unexpected public manifest fields');
    assertLocal(pub.name===cfg.org&&pub.deployerUsername===cfg.deployerUsername&&checkedAddress(pub.deployerAddress)===cfg.deployerAddress&&pub.deploymentTarget===cfg.deploymentTarget&&pub.autoUpgrade===(cfg.deploymentTarget==='current-mirror'),'Public manifest differs from requested identity');
    assertLocal(Array.isArray(pub.agents)&&pub.agents.length===actorTemplates.length,'Expected three agents');
    addresses=pub.agents.map(checkedAddress);
    assertLocal(new Set(addresses).size===actorTemplates.length&&!addresses.includes(cfg.deployerAddress),'Addresses must be distinct from each other and the founder');
    assertLocal(runtime?.org===cfg.org&&Array.isArray(runtime.identities)&&runtime.identities.length===actorTemplates.length&&runtime.identities.every((a,i)=>Object.keys(a).length===3&&typeof a.persona==='string'&&a.id===actorTemplates[i].id&&checkedAddress(a.address)===addresses[i]),'Runtime identity mismatch');
    assertLocal(cfg.deploymentTarget==='release-static'?(runtime.researchLoop?.version===1&&runtime.researchLoop.brainMemoryVersion===1&&runtime.researchLoop.researchToolsVersion===1&&Object.keys(runtime.researchLoop).length===3):runtime.researchLoop===undefined,'Unexpected research recipe');
  } catch {
    throw new Error('Local public/runtime identity manifests failed verification; inspect requested founder, org, actor IDs/addresses, recipe and owner-only real files. Do not regenerate keys.');
  }
  actorTemplates.forEach((actor,i)=>verifyActor(cfg,orgId,actor,addresses[i]));
  return actorTemplates.map((actor,i)=>({id:actor.id,address:addresses[i]}));
}
function main(argv) {
  const cfg=options(argv);
  if (!cfg) {console.log('Usage: node prepare-local-identities.cjs --root ABS_DIR --org NAME --deployer-address PUBLIC_ADDRESS --deployer-username NAME [--deployment-target release-static|current-mirror] [--create-local-keys|--verify-local-keys]');return;}
  const cli=path.resolve(__dirname,'../../dist/index.js');
  if (!fs.existsSync(cli)) throw new Error('Build the verified Poa CLI before setup');
  const orgId=deriveOrgId(cfg.org).orgId;
  if (cfg.verify) {
    const actors=verifyExisting(cfg,orgId);
    console.log(JSON.stringify({status:'local-identity-bindings-verified',chainId:100,deploymentTarget:cfg.deploymentTarget,expectedOrgId:orgId,actors,note:'No file changed, signing, RPC call, registration or eligibility verification. Recheck actual release and genesis separately.'},null,2));return;
  }
  const parent=path.dirname(cfg.root);
  if (!fs.statSync(parent).isDirectory() || fs.realpathSync(parent)!==parent) throw new Error('Root parent must be an existing real directory; use its resolved absolute path, not a symlink');
  if (fs.existsSync(cfg.root)) throw new Error('Root exists; no profile will be overwritten');
  if (!cfg.create) {
    console.log(JSON.stringify({status:'preview',chainId:100,deploymentTarget:cfg.deploymentTarget,autoUpgrade:cfg.deploymentTarget==='current-mirror',root:cfg.root,org:cfg.org,expectedOrgId:orgId,deployer:cfg.deployerAddress,actors:actorTemplates.map(a=>({id:a.id,profile:path.join(cfg.root,a.id,'.pop-agent')})),note:'No keys, files, transactions or network calls created. Add --create-local-keys only on your own trusted computer.'},null,2));return;
  }
  fs.mkdirSync(cfg.root,{mode:0o700});
  if ((fs.statSync(cfg.root).mode & 0o077)!==0) throw new Error('New root is not owner-only');
  const identities=[];
  try {
    for (const actor of actorTemplates) {
      const home=path.join(cfg.root,actor.id);fs.mkdirSync(home,{mode:0o700});
      const profile=path.join(home,'.pop-agent');
      // Fixed entrypoint, no shell and no inherited wallet/API configuration.
      const env={PATH:process.env.PATH??'/usr/bin:/bin',HOME:home,LANG:'C',NO_COLOR:'1'};
      const child=spawnSync(process.execPath,[cli,'agent','init','--home',profile,'--org',cfg.org,'--org-id',orgId,'--chain','100','--username',actor.id,'--json'],{cwd:home,env,encoding:'utf8',timeout:60000,maxBuffer:65536});
      if (child.error || child.status!==0) throw new Error('Canonical local setup failed');
      let value;try{value=JSON.parse(child.stdout)}catch{throw new Error('Canonical local setup did not return valid JSON');}
      if((value.status!==undefined&&value.status!=='ok')||value.agentHome!==profile||value.orgId!==orgId||value.dryRun===true||value.chain!==100||value.username!==actor.id)throw new Error('Canonical setup returned unexpected identity metadata');
      const address=checkedAddress(value.address);
      if (address===cfg.deployerAddress||identities.some(i=>i.address===address)) throw new Error('Distinct actor identity requirement failed');
      verifyActor(cfg,orgId,actor,address);
      identities.push({...actor,address});
    }
    const publicManifest={name:cfg.org,deployerUsername:cfg.deployerUsername,deployerAddress:cfg.deployerAddress,agents:identities.map(({address})=>address),deploymentTarget:cfg.deploymentTarget,autoUpgrade:cfg.deploymentTarget==='current-mirror'};
    const runtimeConfig={org:cfg.org,identities,...(cfg.deploymentTarget==='release-static'?{researchLoop:{version:1,brainMemoryVersion:1,researchToolsVersion:1}}:{}),mission:'Build a self-governing research cooperative that creates genuine value and develops sustainable revenue, decentralized compute procurement through Poa, portable knowledge, and fair collective institutions. Learn from distinct member experiences; continuously test and improve our systems, coordination and governance. Donated compute is finite. External spending, contact and publication require separate authorization.',limits:{maxProjects:2,maxActions:32,maxProviderCalls:30,maxRevisions:1,maxOutputTokens:600,maxWallMs:180000,maxCallMs:45000}};
    for(const [name,payload] of [['public-manifest.json',publicManifest],['runtime-config.json',runtimeConfig]]) fs.writeFileSync(path.join(cfg.root,name),JSON.stringify(payload,null,2)+'\n',{flag:'wx',mode:0o600});
    console.log(JSON.stringify({status:'local-keys-created',chainId:100,deploymentTarget:cfg.deploymentTarget,expectedOrgId:orgId,root:cfg.root,actors:identities.map(({id,address})=>({id,address})),publicManifest:path.join(cfg.root,'public-manifest.json'),runtimeConfig:path.join(cfg.root,'runtime-config.json'),note:'No transaction, registration, funding, IPFS publication or request to an inference provider. Back up private profile files securely; never paste them into chat or Git.'},null,2));
  } catch (err) {
    // Preserve partial keys. Do not print child output or remove a credential.
    throw new Error('Local setup stopped; private files (if created) are retained under the requested root. Do not rerun into that root or delete keys. Inspect locally and initialize only missing actors.');
  }
}
if(require.main===module){try{main(process.argv.slice(2))}catch(e){console.error('Setup refused: '+e.message);process.exitCode=1;}}
module.exports={options};
