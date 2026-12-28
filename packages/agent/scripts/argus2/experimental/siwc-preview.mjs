// OFFLINE SPECIFICATION / FIXTURE ONLY. Never imported by production provider
// selection. No sockets, HTTP client, child process, credentials, file reads,
// environment discovery, OAuth exchange, or model invocation. This models
// the documented SIWC preview shape while preserving Argus's real hard cap.
// See docs/argus2-siwc-preview.md for the blocking compatibility issue.
import { createHash } from 'node:crypto';
import { validateResult, validateUsage } from '../cooperative.mjs';

const ROUTES = Object.freeze({
  authorize: 'https://auth.openai.com/api/accounts/authorize',
  token: 'https://auth.openai.com/api/accounts/oauth/token',
  resource: 'https://api.openai.com/v1',
  models: 'https://api.openai.com/v1/models',
  responses: 'https://api.openai.com/v1/responses',
  usage: 'https://chatgpt.com/settings/usage',
});
const SCOPES = Object.freeze(['openid','profile','email','offline_access','resource.invoke','chatgpt.tokens.use.direct']);
const ACTIONS = new Set(['project.propose','vote.cast','task.create','task.submit','task.review']);
const HOST = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MOCK_CLIENT = /^oaiapp_fixture_[a-z0-9]{1,40}$/;
const MOCK_SECRETLESS = /^fixture-[A-Za-z0-9_-]{24,100}$/;
const MODEL = /^[a-zA-Z0-9._:\-/]{1,120}$/;
const MAX_WIRE_BYTES = 65_536;
const MAX_WIRE_EVENTS = 512;
// Only an inert fixture may acknowledge this limitation. There is no switch
// that enables an actual provider or spends the user's ChatGPT allowance.
export const FIXTURE_ACKNOWLEDGEMENT =
  'FIXTURE ONLY: provider-side output token ceiling unavailable; zero real inference or credits';

const fail = code => { throw new Error(code); };
function object(v, keys, code) {
  if(!v || typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join(',')!==[...keys].sort().join(',')) fail(code);
}
function checkFixture(v) {
  if(v !== true) fail('SIWC_PREVIEW_FIXTURE_ONLY');
}
export function siwcPreviewStatus() {
  return {
    available:false, fixtureOnly:true, reason:'SIWC_PREVIEW_NO_PROVIDER_SIDE_MAX_OUTPUT_TOKENS',
    requestedOutputCapAvailable:false, accountUsageCapIsPerRequestTokenCap:false,
    verifiedInference:false, creditUsageVerified:false, routes:ROUTES, requiredScopes:SCOPES,
  };
}

/**
 * Synthetic, never-opened registration descriptor. Real onboarding would
 * generate fresh unpredictable state/nonce/PKCE, bind the loopback listener
 * before opening a system browser, verify ID-token signature/identity and
 * handle tokens in a separate protected credential service.
 */
export function planMockAuthorization(x) {
  object(x,['fixtureOnly','hostId','callbackPort','state','nonce','verifier','issuedClientId'],'INVALID_SIWC_FIXTURE_REGISTRATION');
  checkFixture(x.fixtureOnly);
  if(!HOST.test(x.hostId)||!Number.isInteger(x.callbackPort)||x.callbackPort<1024||x.callbackPort>65535
    ||![x.state,x.nonce,x.verifier].every(v=>typeof v==='string'&&MOCK_SECRETLESS.test(v))
    ||x.verifier.length<43||new Set([x.state,x.nonce,x.verifier]).size!==3
    ||(x.issuedClientId!==null&&!MOCK_CLIENT.test(x.issuedClientId))) fail('INVALID_SIWC_FIXTURE_REGISTRATION');
  const newClient=x.issuedClientId===null;
  const params={
    client_id:newClient?'dynamic_agent_client':x.issuedClientId,
    ...(newClient?{agent_name_hint:'Argus II'}:{}),
    ext_agent_host_id:x.hostId,response_type:'code',
    redirect_uri:'http://127.0.0.1:'+x.callbackPort+'/auth/callback',
    scope:SCOPES.join(' '),resource:ROUTES.resource,state:x.state,nonce:x.nonce,
    code_challenge_method:'S256',code_challenge:createHash('sha256').update(x.verifier).digest('base64url'),
  };
  // The descriptor is NOT a valid authorization attempt:
  // fixture-specific values and no verifier/token persist in it.
  return Object.freeze({fixtureOnly:true,endpoint:ROUTES.authorize,parameters:Object.freeze(params),tokenEndpoint:ROUTES.token});
}

/** Validate only a synthetic grant model. No actual OAuth data or JWT is
 * accepted. A real implementation must establish the grant with a verified
 * OAuth exchange, not trust caller-supplied booleans or callback scope. */
function requireMockConsent(x) {
  object(x,['fixtureOnly','issuedClientId','hostId','mockIdentityVerified','grantedScopes','explicitFixtureConsent'],'INVALID_SIWC_FIXTURE_CONSENT');
  checkFixture(x.fixtureOnly);
  if(!MOCK_CLIENT.test(x.issuedClientId)||!HOST.test(x.hostId)||x.mockIdentityVerified!==true||
    x.explicitFixtureConsent!==FIXTURE_ACKNOWLEDGEMENT||!Array.isArray(x.grantedScopes)||
    new Set(x.grantedScopes).size!==x.grantedScopes.length||
    x.grantedScopes.some(s=>!SCOPES.includes(s))||!SCOPES.every(s=>x.grantedScopes.includes(s)))
    fail('SIWC_PREVIEW_CONSENT_NOT_PROVEN');
}
function validRequest(request) {
  if(request?.action?.needsInference!==true||!ACTIONS.has(request.action.kind)||
    typeof request.system!=='string'||typeof request.input!=='string'||!request.system.length||!request.input.length||
    request.system.length+request.input.length>14_000||!Number.isSafeInteger(request.maxOutputTokens)||
    request.maxOutputTokens<64||request.maxOutputTokens>1800) fail('INVALID_SIWC_FIXTURE_REQUEST');
}
function requireMockModel(model,catalog) {
  // Fixture catalog mirrors the documented account-specific /v1/models result.
  object(catalog,['fixtureOnly','models'],'INVALID_SIWC_FIXTURE_MODELS');
  checkFixture(catalog.fixtureOnly);
  if(typeof model!=='string'||!MODEL.test(model)||!Array.isArray(catalog.models)||catalog.models.length>256||
    catalog.models.some(x=>!x||typeof x.slug!=='string'||!MODEL.test(x.slug)||typeof x.visibility!=='string')||
    new Set(catalog.models.map(x=>x.slug)).size!==catalog.models.length||
    catalog.models.filter(x=>x.slug===model&&x.visibility==='list').length!==1)
    fail('SIWC_PREVIEW_MODEL_NOT_LISTED');
}

/** Deliberately no Authorization header. The mock packet cannot perform real
 * inference. The actual API route rejects max_output_tokens, so the limit on
 * accepted completed output does not bound incurred usage. */
export function buildMockResponseRequest(x) {
  object(x,['consent','model','catalog','request'],'INVALID_SIWC_FIXTURE_PACKET');
  const {consent,model,catalog,request}=x;
  requireMockConsent(consent);requireMockModel(model,catalog);validRequest(request);
  const body=Object.freeze({
    model,instructions:request.system,
    input:Object.freeze([Object.freeze({role:'user',content:request.input})]),
    store:false,stream:true,
  });
  return Object.freeze({fixtureOnly:true,endpoint:ROUTES.responses,method:'POST',body,
    providerSideTokenCap:false,acceptedOutputTokenLimit:request.maxOutputTokens,realInferenceAllowed:false});
}

function failFrame() { fail('SIWC_PREVIEW_INVALID_STREAM'); }
function decodeWire(chunks, signal) {
  if(!Array.isArray(chunks)||chunks.length<1||chunks.length>MAX_WIRE_EVENTS) failFrame();
  let n=0; const parts=[];
  for(const chunk of chunks) {
    if(signal?.aborted) fail('SIWC_PREVIEW_FIXTURE_ABORTED');
    if(typeof chunk!=='string'&&!(chunk instanceof Uint8Array)) failFrame();
    const b=Buffer.from(chunk); n+=b.length;
    if(n>MAX_WIRE_BYTES) fail('SIWC_PREVIEW_FIXTURE_WIRE_LIMIT');
    parts.push(b);
  }
  let text;
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts));}catch{failFrame();}
  // Normalize network CRLF/CR then parse complete SSE frames. Reject an
  // unterminated final event instead of accepting a truncated object.
  text=text.replace(/\r\n|\r/g,'\n');
  if(!text.endsWith('\n\n')) failFrame();
  const frames=text.split('\n\n').filter(Boolean);
  if(frames.length<1||frames.length>MAX_WIRE_EVENTS) failFrame();
  return frames.map(frame=>{
    let event=null, data=[];
    for(const line of frame.split('\n')) {
      if(line.startsWith(':')) continue;
      if(line.startsWith('event:')) {
        if(event!==null) failFrame();
        event=line.slice(6).trim();
      } else if(line.startsWith('data:')) data.push(line.slice(5).replace(/^ /,''));
      else failFrame();
    }
    if(!data.length) { if(event) failFrame(); return null; }
    const body=data.join('\n');
    if(body==='[DONE]') { if(event) failFrame(); return {type:'fixture.stream.done'}; }
    let item; try{item=JSON.parse(body);}catch{failFrame();}
    if(!item||typeof item.type!=='string'||Array.isArray(item)||(event&&event!==item.type)) failFrame();
    return item;
  }).filter(Boolean);
}
function textItem(item) {
  if(item?.type!=='message'||item.role!=='assistant'||!Array.isArray(item.content)||
    item.content.some(v=>v?.type!=='output_text'||typeof v.text!=='string')) fail('SIWC_PREVIEW_NON_TEXT_OUTPUT');
}
function safeOutputItem(item) {
  if(item?.tool_calls!=null||item?.function_call!=null||item?.recipient!=null)fail('SIWC_PREVIEW_NON_TEXT_OUTPUT');
  if(item?.type==='reasoning')return; // Never persist or return reasoning.
  textItem(item);
}

/** Parse only inert fixture bytes, against the original bounded request.
 * Requires one completed, text-only decision and reported MOCK usage,
 * matching the text deltas and final result. The usage field is deliberately
 * named simulatedUsage; this does not expose a production provider.generate.
 */
export function parseMockResponse(x) {
  object(x,['consent','model','catalog','request','chunks',...(Object.hasOwn(x??{},'signal')?['signal']:[])],'INVALID_SIWC_FIXTURE_PACKET');
  const {consent,model,catalog,request,chunks,signal}=x;
  buildMockResponseRequest({consent,model,catalog,request});
  if(signal?.aborted) fail('SIWC_PREVIEW_FIXTURE_ABORTED');
  const events=decodeWire(chunks,signal);
  let id=null,completed=null,text='',messageId=null,textDone=false,done=false;
  for(const e of events) {
    if(completed) {
      if(e.type==='fixture.stream.done'&&!done){done=true;continue;}
      failFrame();
    }
    if(!id&&e.type!=='response.created')failFrame();
    switch(e.type) {
    case 'response.created':
      if(id!==null||typeof e.response?.id!=='string'||e.response.model!==model||e.response.status!=='in_progress')failFrame();
      id=e.response.id;break;
    case 'response.in_progress':
      if(e.response?.id!==id||e.response.status!=='in_progress')failFrame();break;
    case 'response.output_item.added':case 'response.output_item.done':
      safeOutputItem(e.item);break;
    case 'response.content_part.added':case 'response.content_part.done':
      if(e.part?.type!=='output_text'||typeof e.part.text!=='string')fail('SIWC_PREVIEW_NON_TEXT_OUTPUT');break;
    case 'response.output_text.delta':
      if(textDone||typeof e.delta!=='string'||typeof e.item_id!=='string'||(messageId!==null&&messageId!==e.item_id))failFrame();
      messageId=e.item_id;text+=e.delta;
      if(text.length>7500)fail('SIWC_PREVIEW_FIXTURE_TEXT_LIMIT');break;
    case 'response.output_text.done':
      if(textDone||messageId===null||e.item_id!==messageId||e.text!==text)failFrame();
      textDone=true;break;
    case 'response.reasoning_summary_part.added':case 'response.reasoning_summary_part.done':
    case 'response.reasoning_summary_text.delta':case 'response.reasoning_summary_text.done':
      // Do not return or log any reasoning-related event.
      break;
    case 'response.completed':
      if(e.response?.id!==id||e.response.status!=='completed'||e.response.model!==model||
        !Array.isArray(e.response.output)||!textDone)failFrame();
      for(const item of e.response.output)safeOutputItem(item);
      {
        const messages=e.response.output.filter(x=>x.type==='message');
        if(messages.length!==1||messages[0].id!==messageId||messages[0].status!=='completed'||
          messages[0].content.length!==1||messages[0].content[0].text!==text)failFrame();
      }
      completed=e.response;break;
    case 'response.failed':case 'response.incomplete':case 'error':
      fail('SIWC_PREVIEW_FIXTURE_NOT_COMPLETED');break;
    default: fail('SIWC_PREVIEW_FIXTURE_UNSUPPORTED_EVENT');
    }
  }
  if(!completed||!text||signal?.aborted) fail('SIWC_PREVIEW_FIXTURE_NOT_COMPLETED');
  const u=completed.usage;
  if(!u||!Number.isSafeInteger(u.input_tokens)||!Number.isSafeInteger(u.output_tokens)) fail('SIWC_PREVIEW_FIXTURE_USAGE_UNKNOWN');
  // Check numeric usage as the coordinator would, but NEVER return simulated
  // usage in the provider's actual provider-reported accounting field.
  validateUsage({inputTokens:u.input_tokens,outputTokens:u.output_tokens,source:'provider-reported'});
  if(u.output_tokens>request.maxOutputTokens)fail('SIWC_PREVIEW_ACCEPTED_OUTPUT_LIMIT_EXCEEDED');
  let json;try{json=JSON.parse(text);}catch{fail('SIWC_PREVIEW_FIXTURE_DECISION_NOT_JSON');}
  const result=validateResult(request.action,json,request.researchEvidence?.excerptIds??null);
  return {fixtureOnly:true,result,simulatedUsage:{inputTokens:u.input_tokens,outputTokens:u.output_tokens},
    providerSideTokenCap:false,realInferenceAllowed:false};
}
