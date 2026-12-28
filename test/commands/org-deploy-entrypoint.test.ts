// Exercise the built CLI and actual ethers ABI readers over an isolated
// loopback JSON-RPC/Graph fixture. No signing key, IPFS or write endpoint.
import { it,expect } from 'vitest';
import { ethers } from 'ethers';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync,writeFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';

const address=(byte:string)=>ethers.utils.getAddress('0x'+byte.repeat(20));
const FOUNDER=address('11'),MANAGER=address('22'),DEPLOYER=address('33'),ORGS=address('44'),ACCOUNTS=address('55'),PAYMASTER=address('66');
const proxies=[DEPLOYER,ORGS,ACCOUNTS,PAYMASTER],roots=['71','72','73','74'].map(address),impl=address('88');
const types=['OrgDeployer','OrgRegistry','UniversalAccountRegistry','PaymasterHub'];
const managerRoots=Object.fromEntries(types.map((name,i)=>[ethers.utils.id(name),roots[i]]));
const BEACON_SLOT='0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50';
const layout=ethers.BigNumber.from(ethers.utils.id('poa.orgdeployer.storage'));
const slot=(offset:number)=>ethers.utils.hexZeroPad(layout.add(offset).toHexString(),32);
const iface=new ethers.utils.Interface([
  'function getBeaconById(bytes32) view returns(address)',
  'function implementation() view returns(address)',
  'function VERSION() view returns(string)',
  'function factories() view returns(address governance,address access,address modules)',
  'function owner() view returns(address)',
  'function orgOf(bytes32) view returns(address,uint32,bool,bool)',
  'function getUsername(address) view returns(string)',
  'function getAddressOfUsername(string) view returns(address)',
  'function nonces(address) view returns(uint256)',
]);
const deployIface=new ethers.utils.Interface(require('../../src/abi/OrgDeployerNew.json'));
const config={orgName:'Argus II',deployerUsername:'tester',roles:[{name:'Member',canVote:true,open:true,distribution:{mintToDeployer:true}}],
  hybridVoting:{thresholdPct:51,classes:[{strategy:'DIRECT',slicePct:100}]},
  roleAssignments:{quickJoinRoles:[],tokenMemberRoles:[0],tokenApproverRoles:[0],taskCreatorRoles:[0],hybridProposalCreatorRoles:[0],ddVotingRoles:[0],ddCreatorRoles:[0]}};
const graph={poaManagerContracts:[{id:MANAGER,orgDeployerProxy:DEPLOYER,orgRegistryProxy:ORGS,globalAccountRegistryProxy:ACCOUNTS,paymasterHubProxy:PAYMASTER}],
  universalAccountRegistries:[{id:ACCOUNTS}],orgRegistryContracts:[{id:ORGS}],beacons:[]};

it('built CLI distinguishes verified available/existing/conflicting founders without any writes or keys',async()=>{
  const home=mkdtempSync(join(tmpdir(),'pop-genesis-entry-'));
  const cli=resolve(__dirname,'../../dist/index.js'),configFile=join(home,'org.json');
  writeFileSync(configFile,JSON.stringify(config));
  let username='',orgExists=false,graphCalls=0;
  const methods:string[]=[],calls:string[]=[],unexpected:string[]=[];
  const rpc=(request:any)=>{
    const {id,method,params=[]}=request;
    methods.push(method);
    let result:any;
    try{
      if(method==='eth_chainId')result='0xaa36a7';
      else if(method==='net_version')result='11155111';
      else if(method==='eth_blockNumber')result='0x20';
      else if(method==='eth_getCode')result='0x60006000';
      else if(method==='eth_getStorageAt'){
        const [rawAddress,key]=params,to=ethers.utils.getAddress(rawAddress);
        let value=ethers.constants.AddressZero;
        if(to===DEPLOYER&&key===slot(3))value=ORGS;
        else if(to===DEPLOYER&&key===slot(4))value=MANAGER;
        else if(to===DEPLOYER&&key===slot(6))value=PAYMASTER;
        else if(key===BEACON_SLOT)value=roots[proxies.indexOf(to)]??ethers.constants.AddressZero;
        result=ethers.utils.hexZeroPad(value,32);
      }else if(method==='eth_call'){
        const tx=params[0],to=ethers.utils.getAddress(tx.to);
        if(to===DEPLOYER&&tx.data.startsWith(deployIface.getSighash('deployFullOrg'))){
          const [unsigned]=deployIface.decodeFunctionData('deployFullOrg',tx.data);
          expect(unsigned.metadataHash).toBe(ethers.constants.HashZero);
          expect(unsigned.regSignature).toBe('0x');expect(unsigned.regNonce.toString()).toBe('0');
          expect(ethers.utils.getAddress(tx.from)).toBe(FOUNDER);expect(ethers.BigNumber.from(tx.gas).toString()).toBe('15000000');
          calls.push('unsignedGenesis');
          result=deployIface.encodeFunctionResult('deployFullOrg',[Array.from({length:10},(_,i)=>address((11+i).toString(16).padStart(2,'0')))]);
          return {jsonrpc:'2.0',id,result};
        }
        const decoded=iface.parseTransaction({data:tx.data});
        calls.push(decoded.name);
        let values:any[];
        switch(decoded.name){
          case 'getBeaconById':expect(to).toBe(MANAGER);values=[managerRoots[decoded.args[0]]];break;
          case 'implementation':expect(roots).toContain(to);values=[impl];break;
          case 'VERSION':expect(to).toBe(DEPLOYER);values=['2.0.0'];break;
          case 'factories':expect(to).toBe(DEPLOYER);values=['91','92','93'].map(address);break;
          case 'owner':values=[to===ORGS?DEPLOYER:MANAGER];break;
          case 'orgOf':expect(to).toBe(ORGS);expect(decoded.args[0]).toBe(ethers.utils.id('argus-ii'));values=[ethers.constants.AddressZero,0,orgExists,orgExists];break;
          case 'getUsername':expect(to).toBe(ACCOUNTS);expect(decoded.args[0]).toBe(FOUNDER);values=[username];break;
          case 'getAddressOfUsername':expect(to).toBe(ACCOUNTS);values=[username&&decoded.args[0].toLowerCase()===username?FOUNDER:ethers.constants.AddressZero];break;
          case 'nonces':expect(to).toBe(ACCOUNTS);expect(decoded.args[0]).toBe(FOUNDER);values=[7];break;
          default:throw new Error('Unexpected call');
        }
        result=iface.encodeFunctionResult(decoded.name,values);
      }else throw new Error('Unexpected RPC method');
      return {jsonrpc:'2.0',id,result};
    }catch{
      unexpected.push(method);
      return {jsonrpc:'2.0',id,error:{code:-32000,message:'Unexpected RPC fixture request'}};
    }
  };
  const server=createServer(async(req,res)=>{
    let text='';for await(const chunk of req)text+=chunk.toString();
    res.setHeader('content-type','application/json');
    if(req.url==='/graph'){graphCalls++;res.end(JSON.stringify({data:graph}));return;}
    if(req.url!=='/rpc'){unexpected.push(String(req.url));res.statusCode=403;res.end('{}');return;}
    const body=JSON.parse(text);res.end(JSON.stringify(Array.isArray(body)?body.map(rpc):rpc(body)));
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  try{
    const base='http://127.0.0.1:'+(server.address() as any).port;
    const env={HOME:home,PATH:process.env.PATH,NO_COLOR:'1',POP_READONLY:'1',POP_DEFAULT_CHAIN:'11155111',
      POP_SEPOLIA_SUBGRAPH:base+'/graph',POP_SUBGRAPH_TIER:'free',NODE_ENV:'test'};
    const invoke=(checked:boolean)=>new Promise<{code:number,stdout:string,stderr:string}>(resolve=>{
      const args=[cli,'org','deploy','--config',configFile,'--chain','11155111','--rpc',base+'/rpc',
        '--deployer',FOUNDER,'--dry-run','--no-preflight','--json',...(checked?['--verify-preflight']:[])];
      execFile(process.execPath,args,{cwd:home,env,timeout:20_000,maxBuffer:1_000_000},(err,stdout,stderr)=>
        resolve({code:err?(typeof err.code==='number'?err.code:99):0,stdout,stderr}));
    });
    const ordinary=await invoke(false);expect(ordinary.code,ordinary.stderr).toBe(0);
    expect(JSON.parse(ordinary.stdout)).toMatchObject({registrationRequirementVerified:false,founderRegistration:'unverified'});
    expect(methods).toHaveLength(0);
    const fresh=await invoke(true);expect(fresh.code,fresh.stderr).toBe(0);
    expect(JSON.parse(fresh.stdout)).toMatchObject({registrationRequirementVerified:true,requiresRegistrationSignature:true,founderRegistration:'available',deployerUsername:'tester'});
    expect(calls).toContain('nonces');expect(calls).toContain('unsignedGenesis');
    calls.length=0;username='tester';
    const existing=await invoke(true);expect(existing.code,existing.stderr).toBe(0);
    expect(JSON.parse(existing.stdout)).toMatchObject({registrationRequirementVerified:true,requiresRegistrationSignature:false,founderRegistration:'existing',deployerUsername:'tester'});
    expect(calls).not.toContain('nonces');
    username='other-founder';
    const conflict=await invoke(true);expect(conflict.code).toBe(4);
    expect(conflict.stdout+conflict.stderr).toContain('different username');
    username='';orgExists=true;
    const occupied=await invoke(true);expect(occupied.code).toBe(4);
    expect(occupied.stdout+occupied.stderr).toContain('normalized ID');
    expect(graphCalls).toBe(5);expect(unexpected).toEqual([]);
    expect(methods.every(method=>['eth_chainId','net_version','eth_blockNumber','eth_getCode','eth_getStorageAt','eth_call'].includes(method))).toBe(true);
  }finally{
    await new Promise<void>(resolve=>{server.closeAllConnections?.();server.close(()=>resolve());});
    rmSync(home,{recursive:true,force:true});
  }
},30_000);
