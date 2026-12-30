#!/usr/bin/env node
// No dotenv or profile loading. This entry point never imports a signer,
// launches another process, or accepts arbitrary raw RPC calldata.
import { parseArgs } from 'node:util';
import { doctorLocal,localRead,simulateLocalFile,nextLocalFile } from './local-gnosis-simulate.mjs';
const HELP=`Read-only local Gnosis commands (requires --local-only)
  pop rpc doctor --chain 100 [--manifest FILE [--state DIR]] --local-only --json
  pop rpc read --kind head|balance|code|nonce [--address PUBLIC_ADDRESS] [--manifest FILE] --local-only --json
  pop argus2 next --state DIR --manifest FILE --actor ACTOR --local-only --json
  pop argus2 simulate --state DIR --manifest FILE --actor ACTOR --action FILE [--intent-only] --local-only --json
Owner endpoint: v2 manifest rpc (any override must match); otherwise POP_GNOSIS_RPC (default http://127.0.0.1:8545).
No local-only support for Graph/IPFS-backed discovery or any signing. No fallback.
`;
const opts={chain:{type:'string'},rpc:{type:'string'},'local-only':{type:'boolean'},json:{type:'boolean'},kind:{type:'string'},address:{type:'string'},state:{type:'string'},manifest:{type:'string'},actor:{type:'string'},action:{type:'string'},'intent-only':{type:'boolean'},help:{type:'boolean'}};
function rejected(code='policy-rejected'){return {version:1,status:code,source:'owner-configured-loopback-light-client',localOnly:true,signed:false,sent:false,writeAuthorized:false};}
async function main(argv){
 const domain=argv[0],action=argv[1];
 if(argv.includes('--help')&&['rpc','argus2'].includes(domain)){console.log(HELP);return;}
 if(!['rpc doctor','rpc read','argus2 next','argus2 simulate'].includes(domain+' '+action))return rejected('unsupported-local-only-command');
 let values,tokens;
 try{({values,tokens}=parseArgs({args:argv.slice(2),options:opts,tokens:true,strict:true,allowPositionals:false}));}catch{return rejected();}
 if(tokens.some(t=>t.kind==='option'&&tokens.filter(z=>z.kind==='option'&&z.name===t.name).length!==1))return rejected();
 if(values['local-only']!==true||values.chain!==undefined&&values.chain!=='100')return rejected(values.chain!==undefined&&values.chain!=='100'?'wrong-chain':'explicit-local-only-required');
 const common=['chain','rpc','local-only','json'];
 const extra=domain==='argus2'?['state','manifest','actor',...(action==='simulate'?['action']:[])]:action==='read'?['kind','address','manifest']:['manifest','state'];
 if(Object.keys(values).some(k=>!common.concat(extra,domain==='argus2'&&action==='simulate'?['intent-only']:[]).includes(k)))return rejected();
 const options={chain:100,rpc:values.rpc};
 if(domain==='argus2'){
  if(extra.some(k=>!values[k]))return rejected();
  if(action==='next')return nextLocalFile({dir:values.state,manifestFile:values.manifest,actor:values.actor,...options});
  return simulateLocalFile({dir:values.state,manifestFile:values.manifest,actor:values.actor,actionFile:values.action,intentOnly:values['intent-only']===true,...options});
 }
 if(action==='read')return localRead({kind:values.kind,address:values.address,manifestFile:values.manifest,...options});
 if(values.state&&!values.manifest)return rejected();
 return doctorLocal({manifestFile:values.manifest,dir:values.state,...options});
}
try{
 const r=await main(process.argv.slice(2));
 if(r){console.log(JSON.stringify(r,null,2));if(!['ok','ready','simulated','simulated-intent','no-transaction','waiting-for-vote-close'].includes(r.status))process.exitCode=1;}
}catch{console.log(JSON.stringify(rejected()));process.exitCode=1;}
