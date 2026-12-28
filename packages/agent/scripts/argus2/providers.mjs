import { validateResult,validateUsage } from './cooperative.mjs';

const topics=[
 {title:'Portable inference receipts',objective:'Compare provider-neutral receipts against replay, prompt substitution and unavailable memory; propose an observable, falsifiable experiment.',falsification:'Reject the mechanism if an altered prompt or output is accepted under the same claimed receipt.'},
 {title:'Recoverable cooperative memory',objective:'Specify a portable checkpoint and replay test across two independent environments without granting an operator ownership of the account.',falsification:'Reject the design if restoring state changes agent identity, duplicates an acknowledged action or leaks a private key.'},
 {title:'Real net demand test',objective:'Design a study that separates external willingness to pay for research work from internal reward accounting; no offers are sent.',falsification:'Reject economic independence claims unless external revenue and all real operating costs are independently measured.'}
];
/** Explicit test double. It simulates role decisions; it does not call any model. */
export class FixtureProvider {
  label='fixture-not-a-model';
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
async function limitedJson(response, maxBytes=65536) {
  if(!response.ok)throw new Error('Provider returned an HTTP error');
  if(!response.body)throw new Error('Provider returned no response body');
  const reader=response.body.getReader();const chunks=[];let n=0;
  try{
    while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>maxBytes)throw new Error('Provider response exceeds limit');chunks.push(Buffer.from(value));}
  }finally{await reader.cancel().catch(()=>{}); reader.releaseLock();}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new Error('Provider response is not valid JSON');}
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
    const response=await fetch(modelsUrl,{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000)});
    const body=await limitedJson(response);
    if(!Array.isArray(body.data)||!body.data.some(m=>m?.id===this.model))throw new Error('Selected local model is not advertised by the loopback server');
    return {available:true,model:this.model,endpoint:this.endpoint,inferenceVerified:false,note:'Model is listed; actual structured output is verified by a bounded run.'};
  }
  async generate(request,{signal}={}) {
    if(!signal)throw new Error('Provider calls require a bounded abort signal');
    const response=await fetch(this.endpoint,{
      method:'POST',redirect:'error',signal,
      headers:{'content-type':'application/json'},
      body:JSON.stringify({model:this.model,messages:[
        {role:'system',content:request.system},{role:'user',content:request.input}],
        stream:false,max_tokens:request.maxOutputTokens,temperature:0.3,response_format:{type:'json_object'}})
    });
    const data=await limitedJson(response);
    const choice=data.choices?.[0];
    if(!choice||data.choices.length!==1||choice.finish_reason!=='stop'||typeof choice.message?.content!=='string'||choice.message.tool_calls)throw new Error('Provider returned no complete text-only decision');
    if(choice.message.content.length>7500)throw new Error('Provider decision exceeds limit');
    let parsed;
    try{parsed=JSON.parse(choice.message.content);}catch{throw new Error('Provider decision must be a JSON object');}
    let usage=null;
    const u=data.usage;
    if(u && Number.isSafeInteger(u.prompt_tokens)&&Number.isSafeInteger(u.completion_tokens)) {
      usage=validateUsage({inputTokens:u.prompt_tokens,outputTokens:u.completion_tokens,source:'provider-reported'});
      if(usage.outputTokens>request.maxOutputTokens)throw new Error('Provider exceeded requested output token ceiling');
    }
    return {result:validateResult(request.action,parsed),usage};
  }
}
