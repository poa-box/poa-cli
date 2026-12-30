// Explicit owner-operated hosted inference adapter. No SDK, shell, sign-in
// session, model tools, automatic URL discovery, redirect, retry or fallback.
import { createHash } from 'node:crypto';
import { request as httpsRequest, Agent } from 'node:https';
import { validateResult, validateUsage } from './cooperative.mjs';
import { validateChatRequest,validateChatResponse } from './owner-chat-contract.mjs';

const DECISION_BYTES = 65_536;
const MODELS_BYTES = 1_048_576;
const MAX_CALL_MS = 60_000;
const KEY_ENV = 'ARGUS_PROVIDER_API_KEY';
const SAFE_MODEL = /^[a-zA-Z0-9._:\-/]{1,120}$/;
const SAFE_TOKEN = /^[a-zA-Z0-9._~+\/-]+={0,2}$/;
const ACTIONS = new Set(['project.propose','vote.cast','task.create','task.submit','task.review']);

export function validateRemoteEndpoint(input) {
  // The operator supplies the complete Chat Completions route. Preserve a
  // vendor's prefix (e.g. /api/v1), but reject URL parser normalization tricks,
  // userinfo, URL-encoded credentials, query strings and arbitrary paths.
  if (typeof input !== 'string' || input.length > 500 ||
      !/^https:\/\/[a-zA-Z0-9.\-:\[\]]+(?:\/[a-zA-Z0-9_\-]+)*\/chat\/completions$/.test(input))
    throw new Error('Remote inference requires a credential-free HTTPS chat/completions URL');
  let url;
  try { url = new URL(input); }
  catch { throw new Error('Invalid remote inference URL'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !url.hostname || !url.pathname.endsWith('/chat/completions'))
    throw new Error('Invalid remote inference URL');
  const authority=input.slice(8).split('/')[0].toLowerCase();
  if(authority!==url.host.toLowerCase()&&authority!==url.host.toLowerCase()+':443')
    throw new Error('Remote inference URL must use a canonical hostname and port');
  return url.toString();
}

// TLS verification is explicitly on, even when an inherited Node option
// disables it globally. Use a private non-proxy Agent rather than following
// environment proxy settings. Only the exact host+route is ever contacted.
async function getJson(url, {method, key, signal, body, maxBytes, maxMs}) {
  if (signal?.aborted) throw new DOMException('Aborted','AbortError');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once:true });
  // Cover the race between checking and attaching the listener.
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, maxMs);
  const agent = new Agent({rejectUnauthorized:true, keepAlive:false, maxSockets:1});
  try {
    return await new Promise((resolve,reject) => {
      const fail = () => reject(controller.signal.aborted
        ? new DOMException('Aborted or timed out','AbortError')
        : new Error('Remote inference request failed'));
      const req = httpsRequest(url, {
        method, agent, signal:controller.signal, rejectUnauthorized:true,
        maxHeaderSize:16_384,
        headers:{authorization:'Bearer '+key, accept:'application/json',
          ...(body ? {'content-type':'application/json','content-length':Buffer.byteLength(body)} : {})}
      }, response => {
        // Native HTTPS does not follow redirects. Do not parse/log error
        // bodies: they may contain supplied credentials or private prompts.
        if (response.statusCode !== 200) {
          response.destroy(); reject(new Error('Remote provider returned an HTTP error')); return;
        }
        const chunks=[]; let size=0;
        response.on('data',chunk=>{
          size+=chunk.length;
          if(size>maxBytes){response.destroy();reject(new Error('Remote provider response exceeds byte limit'));return;}
          chunks.push(chunk);
        });
        response.on('aborted',fail);
        response.on('error',fail);
        response.on('end',()=>{
          if(!response.complete){fail();return;}
          try{
            const text = new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
            // A misbehaving endpoint could echo the authorization value.
            // Never log or retain it, including escaped JSON string forms.
            if(text.includes(key))throw new Error('Credential echo');
            const data=JSON.parse(text);
            if(JSON.stringify(data).includes(key))throw new Error('Credential echo');
            resolve(data);
          }catch{reject(new Error('Remote provider returned invalid or unsafe JSON'));}
        });
      });
      req.on('error',fail);
      req.end(body);
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort',abort);
    agent.destroy();
  }
}

export class RemoteHttpProvider {
  #key;
  #endpoint;
  #model;
  #tokenLimitField;
  #label;
  constructor({endpoint, model, tokenLimitField='max_completion_tokens', allowExternalInference=false}) {
    // Affirmative, per-invocation opt in: the configured model receives
    // selected private research context and may consume real paid credits.
    if(allowExternalInference!==true)
      throw new Error('Remote inference requires --allow-external-inference (external data transfer and possible cost)');
    this.#endpoint=validateRemoteEndpoint(endpoint);
    if(typeof model!=='string'||!SAFE_MODEL.test(model))throw new Error('Invalid remote model name');
    if(!['max_completion_tokens','max_tokens'].includes(tokenLimitField))throw new Error('Invalid --token-limit-field');
    // Dedicated variable ONLY, never OPENAI_API_KEY or existing Codex/ChatGPT
    // sessions. No key-bearing command-line options or checkpoint fields.
    const key=process.env[KEY_ENV];
    if(typeof key!=='string'||key.length<16||key.length>4096||!SAFE_TOKEN.test(key))
      throw new Error(KEY_ENV+' must contain an operator-supplied bearer credential');
    if(model.includes(key)||this.#endpoint.includes(key))throw new Error('Credential must not appear in endpoint or model');
    this.#key=key;this.#model=model;this.#tokenLimitField=tokenLimitField;
    const tag=createHash('sha256').update(this.#endpoint+'\n'+this.#tokenLimitField).digest('hex').slice(0,16);
    // Identify provider+model in journal without persisting endpoint or key.
    this.#label='remote-http:'+model.slice(0,90)+':'+tag;
  }
  get label(){return this.#label;}
  async probe() {
    const url=this.#endpoint.replace(/\/chat\/completions$/,'/models');
    const data=await getJson(url,{method:'GET',key:this.#key,maxBytes:MODELS_BYTES,maxMs:8000});
    if(!Array.isArray(data?.data)||!data.data.some(m=>m?.id===this.#model))
      throw new Error('Selected remote model is not advertised by the endpoint');
    return {available:true,model:this.#model,endpoint:this.#endpoint,
      inferenceVerified:false,usageAndCostVerified:false,
      note:'Model listed; no inference request made. Data handling, limits and credits remain operator-verified.'};
  }
  async generate(request,{signal}={}) {
    if(request?.action?.needsInference!==true || !ACTIONS.has(request.action.kind) || typeof request.system!=='string'||typeof request.input!=='string'||
        request.system.length+request.input.length>14_000||!Number.isSafeInteger(request.maxOutputTokens)||
        request.maxOutputTokens<64||request.maxOutputTokens>1800)
      throw new Error('Invalid bounded inference request');
    return this.#decision(request,signal,parsed=>validateResult(request.action,parsed));
  }
  async chat(request,{signal}={}) {
    validateChatRequest(request);
    return this.#decision(request,signal,validateChatResponse);
  }
  async #decision(request,signal,validate) {
    if(!signal || typeof signal.addEventListener!=='function')throw new Error('Provider calls require a bounded abort signal');
    if(signal.aborted)throw new DOMException('Aborted','AbortError');
    const body=JSON.stringify({
      model:this.#model, messages:[{role:'system',content:request.system},{role:'user',content:request.input}],
      [this.#tokenLimitField]:request.maxOutputTokens,stream:false,store:false,n:1,response_format:{type:'json_object'}
    });
    if(body.includes(this.#key))throw new Error('Credential must not appear in inference prompts');
    const data=await getJson(this.#endpoint,{method:'POST',key:this.#key,signal,body,maxBytes:DECISION_BYTES,maxMs:MAX_CALL_MS});
    const choice=data?.choices?.[0],message=choice?.message;
    // Reject truncated, refused, tool/function or non-text responses; no
    // output ever selects a provider, tools or permissions.
    if(!Array.isArray(data?.choices)||data.choices.length!==1||choice?.finish_reason!=='stop'||
        typeof message?.content!=='string'||message.content.length>7500||
        (message.role!=null&&message.role!=='assistant')||
        message.tool_calls!=null||message.function_call!=null||message.refusal!=null||message.audio!=null)
      throw new Error('Remote provider returned no complete text-only decision');
    let parsed;
    try {parsed=JSON.parse(message.content);}
    catch {throw new Error('Remote provider decision must be a JSON object');}
    if(JSON.stringify(parsed).includes(this.#key))throw new Error('Remote provider returned unsafe content');
    const result=validate(parsed);
    // Hosted consumption must be verifiable against the requested token
    // ceiling before accepting a decision. An unreported/failed attempt
    // remains accrued as unknown usage in the runner; never count it as zero.
    const u=data.usage;
    if(!u||!Number.isSafeInteger(u.prompt_tokens)||!Number.isSafeInteger(u.completion_tokens))
      throw new Error('Remote provider must report token usage');
    const usage=validateUsage({inputTokens:u.prompt_tokens,outputTokens:u.completion_tokens,source:'provider-reported'});
    if(usage.outputTokens>request.maxOutputTokens)throw new Error('Remote provider exceeded requested output token ceiling');
    return {result,usage};
  }
}
