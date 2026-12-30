// Report only fixed protocol status labels, never raw endpoint/RPC errors,
// signer paths, transaction bytes, stack traces, or model content.
const codes=new Set([
 'anchor-not-finalized','client-not-ready','conflicting-endpoint','connection-failed','contradictory-finality','finality-unavailable','gas-cap','genesis-mismatch','head-changed','http-error',
 'invalid-authenticated-header','invalid-client-version','invalid-local-full-provenance','invalid-params','invalid-response','invalid-reviewed-finalized-anchor','local-transport-mode-mismatch',
 'peers-unavailable','policy-rejected','redirect-rejected','request-too-large','response-too-large','reviewed-anchor-changed','reviewed-anchor-expired','reviewed-anchor-mismatch',
 'reviewed-anchor-unavailable','rpc-error','rpc-limit','stale-finality','stale-head','state-unavailable','unreviewed-client-build','unreviewed-genesis-policy','unreviewed-light-client-policy',
 'unsafe-endpoint','unsupported-capability','unsupported-local-live-manifest','unsupported-local-live-mode','wrong-chain','timeout','revert',
 'history-unavailable','history-reorg','history-unknown','history-bound','history-inconsistent',
]);
export function safeLocalBlocker(error){return codes.has(error?.code)?error.code:null;}
