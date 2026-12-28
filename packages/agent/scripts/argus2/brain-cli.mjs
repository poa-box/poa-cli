#!/usr/bin/env node
// Owner-only, read-only inspection of derived Argus II memory. This is not
// the existing pop brain signed network client.
import { parseArgs } from 'node:util';
import path from 'node:path';
import { loadState } from './state.mjs';
import { replay } from './cooperative.mjs';
import { projectBrainMemory,brainStats,brainRecall,brainEntry,sharedLessonDrafts } from './brain-memory.mjs';

const help=`Argus II attributed memory (read-only local checkpoint)
  status --state DIR
  recall --state DIR --actor ID [--query TEXT] [--project N] [--max-chars N]
  entry --state DIR --actor ID --event EVENT_HASH
  drafts --state DIR --actor ID
drafts emits unsigned existing-brain-compatible shared lessons for ONE actor.
No network, signing, publication, memory mutation or provider invocation.
The owner can inspect any actor view; this is projection, not host access control.
`;
const integer=(v,def,min,max)=>{if(v===undefined)return def;if(!/^[0-9]+$/.test(v)||!Number.isSafeInteger(Number(v))||Number(v)<min||Number(v)>max)throw Error('Invalid numeric option');return Number(v);};
function main(argv){
 if(!argv.length||['--help','help'].includes(argv[0])){console.log(help);return;}
 const cmd=argv[0],{values}=parseArgs({args:argv.slice(1),strict:true,allowPositionals:false,options:{state:{type:'string'},actor:{type:'string'},query:{type:'string'},project:{type:'string'},'max-chars':{type:'string'},event:{type:'string'}}});
 const allowed={status:['state'],recall:['state','actor','query','project','max-chars'],entry:['state','actor','event'],drafts:['state','actor']};
 if(!Object.hasOwn(allowed,cmd)||!values.state||Object.keys(values).some(k=>!allowed[cmd].includes(k)))throw Error('Invalid command or options');
 if(cmd!=='status'&&!values.actor)throw Error('Explicit --actor required');
 const cp=loadState(path.resolve(values.state));replay(cp); // verify semantic history before any view
 const m=projectBrainMemory(cp);
 let result;
 switch(cmd){
 case 'status':result=brainStats(m);break;
 case 'recall':result=brainRecall(m,{actor:values.actor,query:values.query??'',project:integer(values.project,null,1,8),maxChars:integer(values['max-chars'],2600,0,6000)});break;
 case 'entry':result=brainEntry(m,{actor:values.actor,event:values.event});break;
 case 'drafts':result=sharedLessonDrafts(m,{actor:values.actor});break;
 }
 console.log(JSON.stringify(result, null, 2));
}
try{main(process.argv.slice(2));}catch{
 // Never echo raw checkpoint/model/provider errors, paths or credentials.
 console.error('Brain view blocked: invalid command, actor, unshared event, or checkpoint integrity. No mutation.');
 process.exitCode=1;
}
