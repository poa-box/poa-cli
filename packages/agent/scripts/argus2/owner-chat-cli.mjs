#!/usr/bin/env node
// Owner conversation only: this command imports no chain or signing module.
import { parseArgs } from 'node:util';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { ownerChatSnapshot,ownerChatHistory,sendOwnerChat } from './owner-chat.mjs';
import { FixtureProvider,LocalHttpProvider } from './providers.mjs';
import { RemoteHttpProvider } from './providers-remote.mjs';

const help=`Argus II — talk directly to individual members or the whole cooperative
  members --state DIR
  send --state DIR --to all|ACTOR --message TEXT --provider local-http --endpoint URL --model NAME
  send --state DIR --to all|ACTOR --stdin --provider local-http --endpoint URL --model NAME
  talk --state DIR --to all|ACTOR --provider local-http --endpoint URL --model NAME
  history --state DIR [--to all|ACTOR]
  Add --json for machine-readable members/send/history.
  Explicit remote-http also requires --allow-external-inference and ARGUS_PROVIDER_API_KEY.
  Explicit --provider fixture is an offline test double, not an AI model.

Talk: type a question, use /to all or /to ACTOR, /history, /exit.
Messages to all get separately attributed independent replies. Actor contexts
never receive another member's private conversation or sibling group replies.
The local transcript is separate from the cooperative journal. No signing,
transactions, votes, governance decisions or autonomous calls. STOP blocks
inference; history remains available. Chat consumes separate provider allowance.`;
const base=['state','json'];
const flags={members:base,history:[...base,'to'],send:[...base,'to','message','stdin','provider','endpoint','model','allow-external-inference','token-limit-field'],
 talk:['state','to','provider','endpoint','model','allow-external-inference','token-limit-field']};
function provider(v){
 if(!v.provider)throw Error('Explicit provider required');
 if(v.provider==='remote-http')return new RemoteHttpProvider({endpoint:v.endpoint,model:v.model,tokenLimitField:v['token-limit-field'],allowExternalInference:v['allow-external-inference']===true});
 if(v['allow-external-inference']!==undefined||v['token-limit-field']!==undefined)throw Error('External inference flags require remote-http');
 if(v.provider==='local-http')return new LocalHttpProvider({endpoint:v.endpoint,model:v.model});
 if(v.provider==='fixture'&&!v.endpoint&&!v.model)return new FixtureProvider();
 throw Error('Unknown or invalid explicit chat provider');
}
// Strip terminal control and bidi formatting; data still preserved in private
// owner transcript. No model text can execute terminal escape sequences.
const safe=s=>String(s).replace(/[\u0000-\u0008\u000B\u000C\u000D-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g,'?');
const jsonText=value=>JSON.stringify(value,null,2).replace(/[\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
function printTurn(t){
 console.log('\nYou → '+(t.recipients.length>1?'group':t.recipients[0])+': '+safe(t.message));
 for(const r of t.responses){
  console.log('\n'+r.actor+': '+(r.status==='replied'?safe(r.reply):'['+r.status+'; not retried]'));
 }
 console.log('\nProvider: '+safe(t.provider)+' · '+t.snapshot.scope+' · '+t.snapshot.sequence+' journal events');
}
async function stdin(){
 const chunks=[];let size=0;
 for await(const chunk of process.stdin){
  size+=chunk.length;if(size>16000)throw Error('Message exceeds byte limit');
  chunks.push(chunk);
 }
 return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
}
function printHistory(dir,to,json){
 const result=ownerChatHistory(dir,{to});
 if(json)console.log(jsonText(result));
 else if(result.turns.length)result.turns.forEach(printTurn);
 else console.log('No local conversations yet.');
}
function checkRecipient(s,to){if(to!=='all'&&!s.config.actors.some(a=>a.id===to))throw Error('Unknown recipient');}
async function main(argv){
 const cmd=argv[0];
 if(!cmd||cmd==='help'||cmd==='--help'){console.log(help);return;}
 if(!Object.hasOwn(flags,cmd))throw Error('Unknown chat command');
 const {values:v}=parseArgs({args:argv.slice(1),strict:true,allowPositionals:false,options:{state:{type:'string'},to:{type:'string'},message:{type:'string'},stdin:{type:'boolean'},json:{type:'boolean'},provider:{type:'string'},endpoint:{type:'string'},model:{type:'string'},'allow-external-inference':{type:'boolean'},'token-limit-field':{type:'string'}}});
 if(!v.state||Object.keys(v).some(k=>!flags[cmd].includes(k)))throw Error('Invalid chat flags');
 const dir=path.resolve(v.state);
 if(cmd==='members'){
  const s=ownerChatSnapshot(dir),actors=s.config.actors;
  if(v.json)console.log(jsonText({actors:actors.map(({id,persona})=>({id,persona}))}));
  else actors.forEach(a=>console.log(a.id+' — '+safe(a.persona)));
  return;
 }
 if(cmd==='history'){printHistory(dir,v.to??'all',v.json);return;}
 const s=ownerChatSnapshot(dir);checkRecipient(s,v.to);
 const p=provider(v);
 if(cmd==='send'){
  if((v.stdin===true)===(v.message!==undefined))throw Error('Choose one of --message or --stdin');
  const result=await sendOwnerChat(dir,p,{to:v.to,message:v.stdin?await stdin():v.message});
  if(v.json)console.log(jsonText(result));else printTurn(result.turn);
  if(result.turn.responses.some(r=>r.status!=='replied'))process.exitCode=1;
  return;
 }
 // Interactive loop makes no inference until owner supplies a line. Each new
 // message is explicit, separately journaled; no background polling for work.
 if(!process.stdin.isTTY||!process.stdout.isTTY)throw Error('talk requires a terminal; use send --stdin for scripts');
 let to=v.to;
 const rl=createInterface({input:process.stdin,output:process.stdout,terminal:true});
 console.log('Talk to Argus II ('+to+'). /to ACTOR or all · /history · /exit');
 try {
  while(true){
   const line=(await rl.question('\n'+to+'> ')).trim();
   if(!line)continue;
   if(line==='/exit')break;
   if(line==='/history'){printHistory(dir,to,false);continue;}
   if(line.startsWith('/to ')){const next=line.slice(4).trim();try{checkRecipient(ownerChatSnapshot(dir),next);to=next;}catch{console.error('Unknown recipient; use members to list IDs.');}continue;}
   if(line.startsWith('/')){console.error('Unknown command. Use /to, /history, /exit.');continue;}
   const result=await sendOwnerChat(dir,p,{to,message:line});
   printTurn(result.turn);
   if(result.turn.responses.some(r=>r.status!=='replied')){process.exitCode=1;break;}
  }
 }finally{rl.close();}
}
main(process.argv.slice(2)).catch(error=>{
 // No raw provider/checkpoint/config error or user prompt is emitted.
 const known={
  'Owner STOP is present; history remains available':'Owner STOP is set. Existing history is available; no new inference.',
  'Owner STOP is present':'Owner STOP is set. Existing history is available; no new inference.',
  'Another chat is active or interrupted. Inspect history; never remove a live lock.':'Another conversation is active or interrupted. Inspect history and verify the old process is stopped before lock recovery.',
  'Unknown recipient':'Unknown recipient. Use members to list IDs.',
  'Explicit provider required':'Choose an explicit chat provider (see help).',
  'Choose one of --message or --stdin':'Choose exactly one message input: --message or --stdin.',
  'talk requires a terminal; use send --stdin for scripts':'talk needs an interactive terminal. Use send --stdin for scripts.',
  'Chat transcript turn limit reached; archive privately before explicitly starting a new transcript':'Transcript limit reached; back up the owner-chat transcript, then explicitly start a new one.',
 };
 console.error(known[error?.message]??'Chat blocked: check help, recipient/provider flags, private state and transcript integrity. No automatic retry. Use history to inspect reserved attempts.');
 process.exitCode=1;
});
