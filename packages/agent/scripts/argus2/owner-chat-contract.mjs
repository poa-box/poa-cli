// Explicit, read-only owner conversation. This is not a cooperative action.
import { boundedText } from './state.mjs';

export function validateChatRequest(request) {
 if(!request||typeof request!=='object'||Object.keys(request).sort().join(',')!=='actor,input,maxOutputTokens,system'
   ||typeof request.actor!=='string'||!/^[a-z][a-z0-9_]{2,31}$/.test(request.actor)
   ||typeof request.system!=='string'||typeof request.input!=='string'||request.system.length+request.input.length>14000
   ||!Number.isSafeInteger(request.maxOutputTokens)||request.maxOutputTokens<64||request.maxOutputTokens>1800)
  throw Error('Invalid bounded owner chat request');
 return request;
}
export function validateChatResponse(response) {
 if(!response||typeof response!=='object'||Array.isArray(response)||Object.keys(response).join(',')!=='reply')
  throw Error('Owner chat response must be exactly a reply object');
 return {reply:boundedText(response.reply,'owner chat reply',4000)};
}
