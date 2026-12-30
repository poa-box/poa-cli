import { request as httpRequest } from 'node:http';
import { validateResult,validateUsage } from './cooperative.mjs';
import { validateChatRequest,validateChatResponse } from './owner-chat-contract.mjs';

const topics=[
 {title:'Portable inference receipts',objective:'Compare provider-neutral receipts against replay, prompt substitution and unavailable memory; propose an observable, falsifiable experiment.',falsification:'Reject the mechanism if an altered prompt or output is accepted under the same claimed receipt.'},
 {title:'Recoverable cooperative memory',objective:'Specify a portable checkpoint and replay test across two independent environments without granting an operator ownership of the account.',falsification:'Reject the design if restoring state changes agent identity, duplicates an acknowledged action or leaks a private key.'},
 {title:'Real net demand test',objective:'Design a study that separates external willingness to pay for research work from internal reward accounting; no offers are sent.',falsification:'Reject economic independence claims unless external revenue and all real operating costs are independently measured.'}
];
/** Explicit test double. It simulates role decisions; it does not call any model. */
export class FixtureProvider {
  label='fixture-not-a-model';
  async chat(request,{signal}={}) {
    validateChatRequest(request);
    if(!signal||signal.aborted)throw new DOMException('Aborted','AbortError');
    return {result:{reply:'Offline fixture reply from '+request.actor+'; no model was invoked.'},usage:null};
  }
  async generate(request) {
    const a=request.action, context=JSON.parse(request.input);
    const topic=topics[(a.project-1)%topics.length];
    let result;
    switch(a.kind){
    case 'project.propose':result=topic;break;
    case 'vote.cast':result={choice:a.actor==='argus_critic'?'reject':'approve',rationale:a.actor==='argus_critic'
      ?'A protocol receipt alone is not independent proof of the physical model computation; the scope needs care.'
      :'A reproducible threat model is a useful bounded research deliverable and needs no new financial authority.'};break;
    case 'task.create':result={title:'Draft falsification protocol',description:'Write an evidence-oriented technical note for the proposed research question, separating hypotheses from measurements.',
      acceptanceCriteria:['State a concrete threat model or failure mode.','Give a reproducible test with a clear rejection outcome.','Record limitations instead of claiming an unperformed test.']};break;
    case 'task.submit':result={artifact:context.task.review
      ?'Revised: make the attacker model explicit. Bind version, actor and request ID to the canonical record; change one field, replay against the verifier and reject on mismatch. Separately withhold memory and check restore fails closed. These are proposed checks, not measured outcomes.'
      :'Initial note: record the experiment inputs and compare provider outputs. Only a mismatch in the canonical record can establish a failed binding; no test has been run.',
      limitations:context.task.review?'This remains a hypothesis; provenance, availability and model-computation correctness are independent properties.':'The detailed adversarial cases have not yet been specified.',
      nextExperiment:'Run a small local mutation test and compare the observed rejection result against a frozen reference implementation.'};break;
    case 'task.review':result=context.task.review
      ? {decision:'approve',rationale:'The revision gives an explicit attacker model, mutation test, negative criterion and limitations. This approves the draft research note, not the unperformed experiments.'}
      : {decision:'reject',rationale:'The initial submission lacks a concrete adversarial case and a fail-closed availability test. Revise the test protocol before accepting the note.'};break;
    default:throw new Error('Unexpected fixture request');
    }
    // Explicit graph test double. These recommendations are deliberately
    // synthetic and never count as external experiments or revenue.
    if(request.loopEvidence){
      if(a.kind==='project.propose'){
        const predecessor=context.researchLoop.priorCycleIndex.at(-1)?.project??null;
        result={...result,feedback:{focus:predecessor===null?'compute-procurement':'runtime-coordination',
          predecessor,relation:predecessor===null?'start':'revise',
          rationale:predecessor===null?'Test a concrete accountable inference procurement hypothesis.':'Use the preceding review and dissent to improve recovery and cooperation, still without purchases.'}};
      }else if(a.kind==='vote.cast')result={...result,individualView:{
        priority:{focus:a.actor==='argus_critic'?'governance-fairness':a.actor==='argus_researcher'?'compute-procurement':'revenue',
          question:'What independent evidence would falsify this candidate from my perspective?'},
        reason:'My own research perspective identifies a counterexample and a testable next question.',
        // Exercise non-default volunteer selection in the actual-chain graph
        // fixture. Other fixtures and real providers choose independently.
        participation:a.project===1&&a.actor==='argus_critic'?'review':a.project===1&&a.actor==='argus_steward'?'research':'either'}};
      else if(a.kind==='task.review')result={...result,reflection:{
        economics:'No genuine revenue or compute purchase was measured. Compare verifiable receipts with actual operating costs.',
        coordination:'Retain the independent review; improve checkpoint portability and make the next hypothesis explicit.',
        governance:'A majority vote is not evidence of truth or fairness. Preserve dissent and test reviewer accountability.',
        nextPriorities:[{focus:'runtime-coordination',question:'Does restoring the research record preserve independent dissent and the next agenda?'}]}};
    }
    // New graph recipe exercises real local arithmetic on one initial
    // proposal ballot and one synthetic workload. Later revisions may
    // voluntarily omit another experiment. No inference model is involved.
    if(request.researchToolsVersion===1&&a.kind==='task.submit'&&!context.task.review){
      result={...result,experiment:a.project===1?{mode:'current-ballot',rules:[
        {id:'whole-electorate',quorumBps:10000,approvalBps:5000,approvalDenominator:'eligible',approvalComparison:'strictly-greater'},
        {id:'supermajority',quorumBps:6666,approvalBps:7500,approvalDenominator:'eligible',approvalComparison:'at-least'}
      ]}:{mode:'synthetic',input:{version:1,kind:'inference-cost-comparison',inputEvidence:'synthetic-assumption',currency:'USD',
        batches:[{id:'sample-workload',requests:10,inputTokensPerRequest:1000,outputTokensPerRequest:100}],
        quotes:[{id:'assumed-a',inputMicrosPerMillionTokens:'1000000',outputMicrosPerMillionTokens:'2000000',perRequestMicros:'0',fixedWorkloadMicros:'0',maxInputTokensPerRequest:2000,maxOutputTokensPerRequest:500},
          {id:'assumed-b',inputMicrosPerMillionTokens:'1500000',outputMicrosPerMillionTokens:'1000000',perRequestMicros:'20',fixedWorkloadMicros:'0',maxInputTokensPerRequest:2000,maxOutputTokensPerRequest:500}],ceilingMicros:'20000'}}};
    }
    // Only the scripted corpus fixture exercises citation linkage; the
    // reference does not mean this deterministic test double read a source.
    if(request.researchEvidence)result={...result,citations:request.researchEvidence.excerptIds.slice(0,1)};
    return {result:validateResult(a,result),usage:null};
  }
}
export function validateLocalEndpoint(input) {
  if(typeof input!=='string'||!/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[1-9][0-9]{0,4}\/v1\/chat\/completions$/.test(input))throw new Error('Inference endpoint must be literal loopback HTTP.');
  let u;
  try{u=new URL(input);}catch{throw new Error('Invalid local inference URL');}
  // Require a literal loopback IP; reject DNS names, credentials, fragments,
  // query parameters and alternate routes. Never follow redirects.
  if(u.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(u.hostname)||!u.port||u.username||u.password||u.search||u.hash||u.pathname!=='/v1/chat/completions')throw new Error('Inference endpoint must be http://127.0.0.1:<port>/v1/chat/completions or IPv6 loopback.');
  return u.toString();
}
// Native HTTP with a one-shot private agent is deliberately used instead of
// global fetch: Node's ambient HTTP_PROXY/NODE_USE_ENV_PROXY or a global
// undici dispatcher could route even a literal loopback URL to an external
// proxy. This local provider must never hand a research prompt to that proxy.
function directLoopbackJson(input,{method,body,signal,maxBytes=65536}) {
  const url=new URL(input);
  if(url.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(url.hostname)||!url.port||
    url.username||url.password||url.search||url.hash||
    !((method==='GET'&&url.pathname==='/v1/models')||(method==='POST'&&url.pathname==='/v1/chat/completions')))
    throw new Error('Invalid direct local inference URL');
  if(!signal)throw new Error('Provider calls require a bounded abort signal');
  if(body!==undefined&&Buffer.byteLength(body)>65536)throw new Error('Provider request exceeds limit');
  return new Promise((resolve,reject)=>{
    const headers={accept:'application/json',...(body===undefined?{}:{'content-type':'application/json','content-length':Buffer.byteLength(body)})};
    const req=httpRequest(url,{method,headers,signal,agent:false},response=>{
      // No automatic redirects, decompression, authentication or retries.
      response.on('error',()=>reject(new Error('Provider response failed')));
      response.on('aborted',()=>reject(new Error('Provider response was interrupted')));
      const refuse=message=>{reject(new Error(message));response.destroy();};
      if(response.statusCode<200||response.statusCode>=300){refuse('Provider returned an HTTP error');return;}
      if(response.headers['content-encoding']&&response.headers['content-encoding']!=='identity'){
        refuse('Unsupported provider response encoding');return;
      }
      const declared=response.headers['content-length'];
      if(declared!==undefined&&(!/^[0-9]+$/.test(declared)||Number(declared)>maxBytes)){
        refuse('Provider response exceeds limit');return;
      }
      const chunks=[];let n=0;
      response.on('data',chunk=>{
        n+=chunk.length;
        if(n>maxBytes){refuse('Provider response exceeds limit');return;}
        chunks.push(chunk);
      });
      response.on('end',()=>{
        try{resolve(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))));}
        catch{reject(new Error('Provider response is not valid JSON'));}
      });
    });
    req.on('error',error=>reject(error?.name==='AbortError'?error:new Error('Local inference request failed')));
    req.end(body);
  });
}
/**
 * OpenAI-compatible, operator-started LOCAL server (e.g. local inference
 * engine). Network, model and limits are chosen by the operator, never by the
 * model. No API credentials, billing, model downloads, tools or shell access.
 */
export class LocalHttpProvider {
  constructor({endpoint,model}) {
    this.endpoint=validateLocalEndpoint(endpoint);
    if(typeof model!=='string'||! /^[a-zA-Z0-9._:\-/]{1,120}$/.test(model))throw new Error('Invalid local model name');
    this.model=model;this.label='local-http:'+model;
  }
  async probe() {
    const modelsUrl=new URL('/v1/models',this.endpoint);
    const body=await directLoopbackJson(modelsUrl,{method:'GET',signal:AbortSignal.timeout(8000)});
    if(!Array.isArray(body.data)||!body.data.some(m=>m?.id===this.model))throw new Error('Selected local model is not advertised by the loopback server');
    return {available:true,model:this.model,endpoint:this.endpoint,inferenceVerified:false,note:'Model is listed; actual structured output is verified by a bounded run.'};
  }
  async generate(request,{signal}={}) {
    return this.#decision(request,signal,parsed=>validateResult(request.action,parsed));
  }
  async chat(request,{signal}={}) {
    validateChatRequest(request);
    return this.#decision(request,signal,validateChatResponse);
  }
  async #decision(request,signal,validate) {
    if(!signal)throw new Error('Provider calls require a bounded abort signal');
    const data=await directLoopbackJson(this.endpoint,{
      method:'POST',signal,
      body:JSON.stringify({model:this.model,messages:[
        {role:'system',content:request.system},{role:'user',content:request.input}],
        stream:false,max_tokens:request.maxOutputTokens,temperature:0.3,response_format:{type:'json_object'}})
    });
    const choice=data?.choices?.[0],message=choice?.message;
    if(!Array.isArray(data?.choices)||data.choices.length!==1||choice?.finish_reason!=='stop'||
      typeof message?.content!=='string'||(message.role!==undefined&&message.role!=='assistant')||
      message.tool_calls!=null||message.function_call!=null||message.refusal!=null||message.audio!=null)
      throw new Error('Provider returned no complete text-only decision');
    if(choice.message.content.length>7500)throw new Error('Provider decision exceeds limit');
    let parsed;
    try{parsed=JSON.parse(choice.message.content);}catch{throw new Error('Provider decision must be a JSON object');}
    let usage=null;
    const u=data.usage;
    if(u && Number.isSafeInteger(u.prompt_tokens)&&Number.isSafeInteger(u.completion_tokens)) {
      usage=validateUsage({inputTokens:u.prompt_tokens,outputTokens:u.completion_tokens,source:'provider-reported'});
      if(usage.outputTokens>request.maxOutputTokens)throw new Error('Provider exceeded requested output token ceiling');
    }
    return {result:validate(parsed),usage};
  }
}
