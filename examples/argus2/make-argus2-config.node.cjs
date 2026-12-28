'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { makeConfig } = require('./make-argus2-config.cjs');
const addr=i=>'0x'+i.toString(16).padStart(40,'0');
const m={name:'Disposable Lab Rehearsal',deployerUsername:'fixture',deployerAddress:addr(1),agents:[addr(2),addr(3),addr(4)],autoUpgrade:false,deploymentTarget:'candidate-local'};
test('closed three-agent genesis, majority quorum, no founder voter/paymaster or self-review',()=>{
  const c=makeConfig(m);assert.equal(c.hybridVoting.quorum,2);assert.equal(c.taskManagerPerms.masks[0],7);assert.equal(c.roles[0].distribution.mintToDeployer,false);assert.equal(c.paymaster,undefined);assert.equal(c.roleAssignments.taskCreatorRoles.length,0);assert.equal(c.roles[0].open,false);assert.equal(c.roles[0].vouching.quorum,2);assert.deepEqual(c.roles[0].distribution.additionalWearers,m.agents);assert.equal(c.autoUpgrade,false);assert.equal(c.passkeyEnabled,false);
});
for (const [desc, patch] of Object.entries({duplicate:{agents:[addr(2),addr(2),addr(3)]},founder:{agents:[addr(1),addr(3),addr(4)]},zero:{agents:[addr(0),addr(3),addr(4)]},key:{agents:['0x'+'a'.repeat(64),addr(3),addr(4)]},upgrade:{autoUpgrade:undefined},staticLive:{deploymentTarget:'current-mirror'},target:{deploymentTarget:'unknown'},unknown:{privateKey:'never valid'},username:{deployerUsername:'bad\nvalue'},name:{name:'bad\nvalue'},count:{agents:[addr(2),addr(3)]}})) test(`reject ${desc}`,()=>assert.throws(()=>makeConfig({...m,...patch})));
test('release-static exact config accepts Static and refuses mirror fallback',()=>{assert.equal(makeConfig({...m,deploymentTarget:'release-static'}).autoUpgrade,false);assert.throws(()=>makeConfig({...m,deploymentTarget:'release-static',autoUpgrade:true}));});
test('current mirror config explicitly validates',()=>assert.equal(makeConfig({...m,autoUpgrade:true,deploymentTarget:'current-mirror'}).autoUpgrade,true));
test('real CLI entrypoint writes once, refuses overwrite, keeps contents and restricts mode',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'argus-config-'));
 try {
  const input=path.join(dir,'public.json'), output=path.join(dir,'org.json'); fs.writeFileSync(input,JSON.stringify(m));
  const cmd=()=>spawnSync(process.execPath,[path.join(__dirname,'make-argus2-config.cjs'),input,output],{encoding:'utf8'});
  assert.equal(cmd().status,0);const data=fs.readFileSync(output);assert.deepEqual(JSON.parse(data),makeConfig(m));assert.equal(fs.statSync(output).mode&0o777,0o600);
  assert.notEqual(cmd().status,0);assert.deepEqual(fs.readFileSync(output),data);
 } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('actual registry username syntax is normalized rather than narrowed arbitrarily',()=>{
 for(const name of ['A','Hudson-Headley','A'.repeat(64)])assert.equal(makeConfig({...m,deployerUsername:name}).deployerUsername,name.toLowerCase());
 for(const name of ['','a'.repeat(65),'a b','badé'])assert.throws(()=>makeConfig({...m,deployerUsername:name}));
});

test('generated Argus config encodes EOA-only passkey false in actual deployment ABI',()=>{
 const {ethers}=require('ethers'),core=require('@poa-box/core/tx/org'),abi=require('../../src/abi/OrgDeployerNew.json');
 const c=makeConfig({...m,deploymentTarget:'release-static'});
 const p=core.buildDeploymentParams(c,{orgId:core.deriveOrgId(c.orgName).orgId,metadataHash:ethers.constants.HashZero,registryAddr:addr(100),deployerAddress:m.deployerAddress,deployerUsername:'',regDeadline:0,regNonce:0,regSignature:'0x'});
 const i=new ethers.utils.Interface(abi),[decoded]=i.decodeFunctionData('deployFullOrg',i.encodeFunctionData('deployFullOrg',[p]));
 assert.equal(decoded.passkeyEnabled,false);assert.equal(decoded.autoUpgrade,false);assert.equal(decoded.paymasterConfig.autoWhitelistContracts,false);
});
