'use strict';
// Operator-only local setup. Never broadcasts, pins, funds, installs, or reads a
// preexisting profile. Defaults to a preview. The actual keys remain on disk.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const { ethers } = require('ethers');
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
  const {values:v}=parseArgs({args:argv,strict:true,allowPositionals:false,options:{root:{type:'string'},org:{type:'string'},'deployer-address':{type:'string'},'deployer-username':{type:'string'},'deployment-target':{type:'string'},'create-local-keys':{type:'boolean'},'help':{type:'boolean'}}});
  if (v.help) return null;
  if (!v.root || !path.isAbsolute(v.root) || path.resolve(v.root)===path.parse(v.root).root) throw new Error('An explicit absolute new --root path is required');
  if (!v.org || !/^[A-Za-z0-9][A-Za-z0-9 -]{2,47}$/.test(v.org)) throw new Error('Specify a fresh organization name (3–48 simple characters)');
  if (!v['deployer-username'] || !/^[A-Za-z0-9_-]{1,64}$/.test(v['deployer-username'])) throw new Error('Specify the actual public deployer username');
  if (v['create-local-keys']===true && ['1','true'].includes(String(process.env.POP_READONLY).toLowerCase())) throw new Error('Read-only environment cannot create keys');
  if (Object.hasOwn(process.env,'POP_PRIVATE_KEY') || Object.hasOwn(process.env,'POP_ENV_FILE') || Object.hasOwn(process.env,'POP_PROFILE_FILE')) throw new Error('Clear inherited wallet selection before initializing agents');
  const deploymentTarget=v['deployment-target']??'release-static';
  if(!['release-static','current-mirror'].includes(deploymentTarget))throw new Error('Choose release-static (default) or explicit current-mirror');
  return {deploymentTarget,root:path.resolve(v.root),org:v.org,deployerAddress:checkedAddress(v['deployer-address']),deployerUsername:v['deployer-username'].toLowerCase(),create:v['create-local-keys']===true};
}
function main(argv) {
  const cfg=options(argv);
  if (!cfg) {console.log('Usage: node prepare-local-identities.cjs --root ABS_NEW_DIR --org NAME --deployer-address PUBLIC_ADDRESS --deployer-username NAME [--deployment-target release-static|current-mirror] [--create-local-keys]');return;}
  const cli=path.resolve(__dirname,'../../dist/index.js');
  if (!fs.existsSync(cli)) throw new Error('Build the verified Poa CLI before setup');
  const orgId=deriveOrgId(cfg.org).orgId;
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
      const keyFile=fs.lstatSync(path.join(profile,'.env'));
      if(!keyFile.isFile()||keyFile.isSymbolicLink()||(keyFile.mode&0o777)!==0o600||(typeof process.getuid==='function'&&keyFile.uid!==process.getuid()))throw new Error('Actor credential file is not owner-only');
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
