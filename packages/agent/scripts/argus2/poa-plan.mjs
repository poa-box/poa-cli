// An operator-reviewable binding to the installed Poa CLI. Plans are not
// executed here. The capabilities command is the only child command this
// module runs; it never receives a private key or inherited CLI configuration.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { replay } from './cooperative.mjs';

export function planPoa(cp) {
  replay(cp);
  const entries=[];
  for(const e of cp.events.filter(x=>x.type==='action.applied')){
    const {action:a,result:r}=e.data;
    let command,args,requires=[];
    const ref='project-'+a.project;
    switch(a.kind){
      case 'project.propose':
        command='project propose';
        args=['--name',r.title,'--description',r.objective+'\nFalsification: '+r.falsification,'--cap','<APPROVED_PT_CAP>','--duration','<APPROVED_VOTE_MINUTES>'];
        requires=['authority-ready closed organization','actor HV_CREATE','Executor v7 checked return/postcondition support','positive approved PT issuance/cap; not a compute charge','review public metadata before pinning'];break;
      case 'vote.cast':
        if(r.choice==='abstain'){entries.push({eventHash:e.hash,actor:a.actor,action:a.kind,skip:'abstention'});continue;}
        command='vote cast';args=['--type','hybrid','--proposal','<CONFIRMED_HYBRID_PROPOSAL_ID:'+ref+'>','--options',r.choice==='approve'?'0':'1','--weights','100'];
        requires=['inspect actual option names, voting class/eligibility and proposal deadline'];break;
      case 'vote.execute':
        command='vote execute';args=['--proposal','<CONFIRMED_HYBRID_PROPOSAL_ID:'+ref+'>'];requires=['proposal ended','verify governor winner and actual execution receipt, not local tally','independently approved execution and gas'];break;
      case 'task.create':
        command='task create';args=['--project','<CONFIRMED_EXECUTED_PROJECT_ID:'+ref+'>','--name',r.title,'--description',r.description+'\n'+r.acceptanceCriteria.join('\n'),'--payout','<APPROVED_PT_PAYOUT>'];
        requires=['project created by valid governance execution','approved issuance and positive project cap','CREATE permission, no bounty, no compute charge'];break;
      case 'task.claim':
        command='task claim';args=['--task','<CONFIRMED_TASK_ID:'+ref+'>'];requires=['unclaimed task, direct claim allowed, current actor CLAIM permission'];break;
      case 'task.submit':
        command='task submit';args=['--task','<CONFIRMED_TASK_ID:'+ref+'>','--submission',r.artifact+'\nLimitations: '+r.limitations+'\nNext experiment: '+r.nextExperiment];
        requires=['current actor is confirmed claimer','metadata read/merge and privacy review'];break;
      case 'task.review':
        command='task review';args=['--task','<CONFIRMED_TASK_ID:'+ref+'>','--action',r.decision,...(r.decision==='reject'?['--reason',r.rationale]:[])];
        requires=['task is submitted, distinct reviewer with REVIEW only','PT award consequence explicitly bounded'];break;
      default:throw new Error('Unsupported plan action');
    }
    entries.push({eventHash:e.hash,actor:a.actor,action:a.kind,command,args:[...args,'--org','<VERIFIED_ORG_ID>','--chain','<VERIFIED_CHAIN_ID>','--json'],
      requires,executable:false});
  }
  return {schemaVersion:1,mode:'operator-review-only',broadcast:false,liveAuthorityVerified:false,orgLabel:cp.config.org,
    note:'These are symbolic argument templates, not transactions or permission. Never use rehearsal IDs or local majority as Poa authority. Bind confirmed live/test receipts and reads; no automatic resend.',entries};
}
export function discoverCapabilities(cliPath) {
  const absolute=path.resolve(cliPath);
  if(!fs.statSync(absolute).isFile())throw new Error('CLI entrypoint must be a built JS file');
  const sandbox=fs.mkdtempSync(path.join(tmpdir(),'argus2-cli-observer-'));
  try{
    const envfile=path.join(sandbox,'empty.env');fs.writeFileSync(envfile,'',{flag:'wx',mode:0o600});
    const child=spawnSync(process.execPath,[absolute,'agent','capabilities','--json'],{
      env:{PATH:process.env.PATH??'/usr/bin:/bin',HOME:sandbox,USERPROFILE:sandbox,POP_READONLY:'1',POP_ENV_FILE:envfile,POP_AGENT_MODE:'1'},
      cwd:sandbox,encoding:'utf8',timeout:20000,maxBuffer:4*1024*1024,stdio:['ignore','pipe','pipe']
    });
    if(child.error||child.status!==0)throw new Error('Installed CLI capability probe failed; build CLI and agent package before retrying');
    let result;try{result=JSON.parse(child.stdout);}catch{throw new Error('CLI capability output was not JSON');}
    if(result.schemaVersion!==1||!Array.isArray(result.commands))throw new Error('Unsupported installed CLI manifest');
    return result;
  }finally{fs.rmSync(sandbox,{recursive:true,force:true});}
}
export function auditPlan(plan,manifest) {
  const commands=new Map(manifest.commands.map(x=>[x.name,x]));
  const issues=[];
  for(const e of plan.entries){
    if(!e.command)continue;
    const schema=commands.get(e.command);
    if(!schema){issues.push({command:e.command,issue:'missing command'});continue;}
    if(schema.broadcasts!==true){issues.push({command:e.command,issue:'expected write command classification'});}
    for(let i=0;i<e.args.length;i+=2){
      const flag=e.args[i];
      if(flag==='--json')continue;
      if(flag?.startsWith('--')&&!['org','chain'].includes(flag.slice(2))&&!Object.hasOwn(schema.options??{},flag.slice(2)))issues.push({command:e.command,issue:'missing flag '+flag});
    }
  }
  return {commandsChecked:[...new Set(plan.entries.filter(x=>x.command).map(x=>x.command))],issues,cliVersion:manifest.cliVersion??null,pass:issues.length===0,authorizationVerified:false};
}
