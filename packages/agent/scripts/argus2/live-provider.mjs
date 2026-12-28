// Explicit provider selection for the owner-only live command. The chain
// digest gate is independent and is checked before this constructor runs.
import { LocalHttpProvider } from './providers.mjs';
import { RemoteHttpProvider } from './providers-remote.mjs';
export function selectLiveProvider(values){
 const kind=values.provider??'local-http';
 if(kind==='remote-http')return new RemoteHttpProvider({endpoint:values.endpoint,model:values.model,
  tokenLimitField:values['token-limit-field'],allowExternalInference:values['allow-external-inference']===true});
 if(values['allow-external-inference']!==undefined||values['token-limit-field']!==undefined)
  throw new Error('External inference flags only permitted with --provider remote-http');
 if(kind==='local-http')return new LocalHttpProvider({endpoint:values.endpoint,model:values.model});
 // The test fixture is deliberately unavailable for owner-authorized
 // production execution; it is simulated decisions, not real research.
 throw new Error('Live run requires explicit local-http or consented remote-http inference');
}
