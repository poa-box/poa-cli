'use strict';
// Read-only index readiness for the reviewed Argus II Gnosis release.
// This checks an indexer's projection, not transaction or deployment authority.
// No credentials, keys, publication, signing, wallet reads, or RPC writes.
const fs = require('node:fs');
const path = require('node:path');
const owned=require('./operator-rpc-sources.cjs');
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'argus2-static-release.json'), 'utf8'));
const ENDPOINTS = Object.freeze({
  latest: 'https://api.studio.thegraph.com/query/73367/poa-gnosis-v-1/version/latest',
  previous: 'https://api.studio.thegraph.com/query/73367/poa-gnosis-v-1/4956ed9',
  // Version labels come from the actual successful subgraph CI deployment, not /version/<label>.
  current: 'https://api.studio.thegraph.com/query/73367/poa-gnosis-v-1/461d29e',
});
const NAMED_DEPLOYMENTS = Object.freeze({
  previous:'QmVW25xLhHraWkJjWGUnv3fvbVxiGFvGoRADtN32UwFWiE',
  current:'QmbzW8G8bypEC1Xd1Bd79rsqupje46MK8Dykea3CzTGe8a',
});
const ORG_FIELDS = Object.freeze({
  Executor:'executorContract', HybridVoting:'hybridVoting', DirectDemocracyVoting:'directDemocracyVoting',
  MembershipAuthority:'membershipAuthority', ParticipationToken:'participationToken',
  TaskManager:'taskManager', QuickJoin:'quickJoin', PaymentManager:'paymentManager',
});
const ROOT_NAMES = Object.keys(manifest.activeRoots);
const same = (a,b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const must = (ok, message) => { if (!ok) throw new Error(message); };
const isAddress = a => typeof a === 'string' && /^0x[0-9a-f]{40}$/i.test(a) && !/^0x0{40}$/i.test(a);
const isHash = a => typeof a === 'string' && /^0x[0-9a-f]{64}$/i.test(a) && !/^0x0{64}$/i.test(a);
function blockNumber(x) {
  must((typeof x === 'number' && Number.isSafeInteger(x)) ||
    (typeof x === 'string' && /^(?:0x[0-9a-f]+|[0-9]+)$/i.test(x)), 'Invalid block number');
  const value = Number(x);
  must(Number.isSafeInteger(value) && value > 0, 'Invalid block number');
  return value;
}
function anchor(x) {
  must(x && isHash(x.hash), 'Invalid reviewed block hash');
  return {number:blockNumber(x.number), hash:x.hash};
}
function parseInputs(release, setup, ballot) {
  must(release?.status === 'STATIC_RELEASE_READ_ONLY_VERIFIED' && release.chainId === 100 &&
    release.source === manifest.sourceCommit, 'Provide the exact fresh read-only release gate report');
  must(Array.isArray(release.release?.roots) && release.release.roots.length === ROOT_NAMES.length &&
    ROOT_NAMES.every(name => {
      const rows = release.release.roots.filter(x => x.name === name), m = manifest.activeRoots[name];
      return rows.length === 1 && same(rows[0].root, m.root) && same(rows[0].implementation, m.implementation) && rows[0].version === m.version;
    }), 'Reviewed release report roots differ from pinned manifest');
  let at = anchor(release.anchor), org, proposal;
  const rpcPolicy=release.rpcPolicy;
  if(rpcPolicy!==undefined){const {policyDigest,...raw}=rpcPolicy;owned.samePolicy(rpcPolicy,raw);must(typeof policyDigest==='string','Missing owned source policy binding');}
  must(at.number >= manifest.observedBlock, 'Release report predates pinned release');
  if (setup !== undefined) {
    must(JSON.stringify(setup.rpcPolicy)===JSON.stringify(rpcPolicy),'Setup and release source policies differ');
    must(setup?.status === 'UNSIGNED_REVIEW_ONLY' && setup.chainId === 100 &&
      setup.deploymentTarget === 'release-static' && setup.releaseSource === manifest.sourceCommit,
      'Provide the independently verified fresh direct Static setup plan');
    const s = anchor(setup.anchor), genesis = setup.genesis;
    must(s.number >= manifest.observedBlock && (s.number !== at.number || same(s.hash, at.hash)),
      'Setup and release report anchors disagree');
    if (s.number > at.number) at = s;
    must(genesis && isHash(genesis.orgId) && isHash(genesis.hash) && blockNumber(genesis.block) <= s.number,
      'Invalid reviewed genesis facts');
    must(Array.isArray(setup.modules) && setup.modules.length === Object.keys(ORG_FIELDS).length, 'Invalid reviewed module list');
    const modules = {};
    for (const [type, field] of Object.entries(ORG_FIELDS)) {
      const matches = setup.modules.filter(x => x.type === type);
      must(matches.length === 1 && isAddress(matches[0].proxy) && isAddress(matches[0].beacon) &&
        same(matches[0].candidate,manifest.modules[type].candidate), 'Missing or unreviewed module '+type);
      modules[field] = matches[0].proxy;
    }
    must(new Set(Object.values(modules).map(x=>x.toLowerCase())).size === Object.keys(ORG_FIELDS).length &&
      same(modules.executorContract, genesis.executor), 'Reviewed module identities disagree');
    org = {id:genesis.orgId,tx:genesis.hash,block:blockNumber(genesis.block),modules};
  }
  if (ballot !== undefined) {
    must(JSON.stringify(ballot.rpcPolicy)===JSON.stringify(rpcPolicy),'Ballot and release source policies differ');
    must(org && setup, 'Verified setup ballot requires the independently verified setup plan');
    must(['STATIC_SETUP_BALLOT_READ_ONLY_VERIFIED','STATIC_SETUP_FINALIZATION_READ_ONLY_VERIFIED'].includes(ballot?.status) &&
      ballot.chainId===100 && ballot.source===manifest.sourceCommit && same(ballot.orgId,org.id) &&
      same(ballot.genesisTxHash,org.tx), 'Verified ballot identity/release differs from the reviewed setup plan');
    const prior=anchor(ballot.planAnchor), expected=anchor(setup.anchor), verified=anchor(ballot.anchor);
    must(prior.number===expected.number && same(prior.hash,expected.hash) && verified.number>=prior.number &&
      (verified.number!==at.number || same(verified.hash,at.hash)), 'Verified ballot anchors disagree');
    const p=ballot.proposal;
    must(p && p.id==='0' && isHash(p.txHash) && isHash(p.blockHash), 'Expected verified initial proposal zero');
    const block=blockNumber(p.blockNumber);
    must(block>=org.block && block<=verified.number,'Verified proposal block is outside reviewed anchors');
    const bindings=ballot.current?.bindings;
    must(Array.isArray(bindings) && bindings.length===Object.keys(ORG_FIELDS).length &&
      Object.entries(ORG_FIELDS).every(([type,field])=>{
        const matches=bindings.filter(x=>x.type===type), planned=setup.modules.find(x=>x.type===type);
        return matches.length===1 && same(matches[0].proxy,org.modules[field]) && isAddress(planned.beacon) &&
          same(matches[0].beacon,planned.beacon) && same(matches[0].implementation,planned.candidate);
      }), 'Verified ballot module identities differ from reviewed setup plan');
    if (verified.number>at.number) at=verified;
    proposal={id:org.modules.hybridVoting.toLowerCase()+'-0',proposalId:'0',tx:p.txHash,block};
  }
  return {at,org,proposal,...(rpcPolicy?{rpcPolicy}:{})};
}
// These are exactly the ordinary FETCH_INFRASTRUCTURE_ADDRESSES selections,
// extended only with a pinned block argument and _meta. Tested for parity.
const INFRA = `
    universalAccountRegistries(first: 1, block: $at) {
      id
      totalAccounts
    }
    poaManagerContracts(first: 1, block: $at) {
      id
      registry
      orgDeployerProxy
      orgRegistryProxy
      paymasterHubProxy
      globalAccountRegistryProxy
    }
    orgRegistryContracts(first: 1, block: $at) {
      id
      totalOrgs
    }
    beacons(block: $at) {
      id
      typeName
      beaconAddress
      currentImplementation
      version
    }`;
function makeQuery(input, includeOrg) {
  const {org,proposal}=input;
  const orgSelected=includeOrg && org, proposalSelected=includeOrg && proposal;
  const variables = ['$at: Block_height',...(orgSelected ? ['$orgId: Bytes!']:[]),...(proposalSelected ? ['$proposalCompositeId: ID!']:[])];
  return `query ArgusIndexReadiness(${variables.join(', ')}) {
    _meta(block: $at) { block { number hash timestamp } deployment hasIndexingErrors }
    ${INFRA}
    ${orgSelected ? `organization(id: $orgId, block: $at) {
      id transactionHash deployedAtBlock
      ${Object.values(ORG_FIELDS).filter(x=>x!=='membershipAuthority').map(x=>x+' { id }').join(' ')}
      membershipAuthority { id isRouterBound cutoverAt }
    }`:''}
    ${proposalSelected ? `proposal(id: $proposalCompositeId, block: $at) {
      id proposalId transactionHash createdAtBlock numOptions hybridVoting { id }
    }`:''}
  }`;
}
function validateSnapshot(data, input, pinned) {
  const meta = data?._meta;
  must(meta && meta.hasIndexingErrors === false && typeof meta.deployment === 'string' && meta.deployment.length > 0 &&
    meta.block && isHash(meta.block.hash) && Number.isSafeInteger(meta.block.timestamp) && meta.block.timestamp>0, 'Indexer metadata lacks an error-free canonical block/deployment');
  const number=blockNumber(meta.block.number);
  const minimum=pinned ? input.at.number : Math.max(input.at.number,input.proposal?.block ?? 0);
  must(number >= minimum, `Indexer behind reviewed block: ${number} < ${minimum}; wait for catch-up`);
  if (pinned) must(number===input.at.number && same(meta.block.hash,input.at.hash),'Indexer does not serve the reviewed finalized block hash');
  const expected = {
    id:manifest.manager,registry:manifest.implementationRegistry,
    orgDeployerProxy:manifest.deployer,orgRegistryProxy:manifest.registry,
    paymasterHubProxy:manifest.paymasterHub.proxy,globalAccountRegistryProxy:manifest.accountRegistry,
  };
  const manager=data.poaManagerContracts;
  must(Array.isArray(manager) && manager.length===1 && Object.entries(expected).every(([k,v])=>same(manager[0][k],v)),
    'Indexed PoaManager infrastructure is missing or differs from reviewed release');
  for (const [table,id] of [['universalAccountRegistries',manifest.accountRegistry],['orgRegistryContracts',manifest.registry]]) {
    must(Array.isArray(data[table]) && data[table].length===1 && same(data[table][0].id,id),
      'Indexed '+table+' is missing or differs from reviewed release');
  }
  must(Array.isArray(data.beacons),'Indexed root rows unavailable');
  for (const name of ROOT_NAMES) {
    const rows=data.beacons.filter(x=>x.typeName===name), root=manifest.activeRoots[name];
    must(rows.length===1 && same(rows[0].beaconAddress,root.root) &&
      same(rows[0].currentImplementation,root.implementation) && rows[0].version===root.version,
      'Indexed root/address/version differs or is missing: '+name);
  }
  // The optional latest checks bind the index to concrete reviewed receipt/module facts.
  if (!pinned && input.org) {
    const org=data.organization, expectedOrg=input.org;
    must(org && same(org.id,expectedOrg.id) && same(org.transactionHash,expectedOrg.tx) &&
      blockNumber(org.deployedAtBlock)===expectedOrg.block &&
      Object.entries(expectedOrg.modules).every(([field,addr])=>same(org[field]?.id,addr)),
      'Indexer has not reflected the reviewed genesis receipt and eight local modules');
    must(org.membershipAuthority.isRouterBound===true && blockNumber(org.membershipAuthority.cutoverAt)>0,
      'Indexed organization is not MembershipAuthority-ready');
  }
  if (!pinned && input.proposal) {
    const p=data.proposal, expectedProposal=input.proposal;
    must(p && same(p.id,expectedProposal.id) && String(p.proposalId)===expectedProposal.proposalId &&
      same(p.transactionHash,expectedProposal.tx) && blockNumber(p.createdAtBlock)===expectedProposal.block &&
      p.numOptions===2 && same(p.hybridVoting?.id,input.org.modules.hybridVoting),
      'Indexer has not reflected the independently reviewed setup proposal receipt');
  }
  return {number,hash:meta.block.hash,timestamp:meta.block.timestamp,deployment:meta.deployment};
}
async function readSmallBody(r) {
  const chunks=[], reader=r.body?.getReader();
  must(reader,'Empty Graph response');
  let count=0;
  try { while (true) {
    const {value,done}=await reader.read(); if(done)break;
    count+=value.byteLength;must(count<=1_000_000,'Oversized Graph response');
    chunks.push(Buffer.from(value));
  }} finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
  let parsed;try{parsed=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('Graph response is not JSON');}
  must(parsed && typeof parsed.data==='object' && parsed.data!==null &&
    (parsed.errors===undefined || (Array.isArray(parsed.errors)&&parsed.errors.length===0)),
    'Graph query refused or returned errors; index readiness is unknown');
  return parsed.data;
}
async function request(fetchImpl,url,query,variables) {
  let response;
  try {
    response=await fetchImpl(url,{method:'POST',redirect:'error',headers:{'content-type':'application/json'},
      body:JSON.stringify({query,variables}),signal:AbortSignal.timeout(30_000)});
  } catch {throw Error('Graph endpoint could not be reached without credentials');}
  must(response.ok,'Graph HTTP error '+response.status);
  return readSmallBody(response);
}
async function checkIndex(input, endpoint='latest', fetchImpl=fetch, {operatorIndex}={}) {
  const independent=input.rpcPolicy!==undefined||owned.independentEnv();
  must(!independent||operatorIndex,'Independent setup requires an explicit --operator-index loopback Graph node; no hosted fallback');
  let url, label, query;
  if(operatorIndex){
    must(endpoint==='latest','Do not combine an owned index and a hosted endpoint selection');
    url=owned.literal(operatorIndex,{graph:true}).endpoint;label='operator-owned';
    query=async(q,variables)=>{
      const parsed=await owned.directPost(url,{query:q,variables},{graph:true,timeoutMs:30000,maxBytes:1_000_000});
      must(parsed&&typeof parsed.data==='object'&&parsed.data!==null&&(parsed.errors===undefined||(Array.isArray(parsed.errors)&&parsed.errors.length===0)),'Owned Graph query refused or returned errors');
      return parsed.data;
    };
  }else{
    must(Object.hasOwn(ENDPOINTS,endpoint),'Choose reviewed endpoint label: latest, current, or previous');
    url=ENDPOINTS[endpoint];label=endpoint;query=(q,vars)=>request(fetchImpl,url,q,vars);
  }
  const variables={at:null,...(input.org?{orgId:input.org.id}:{}),
    ...(input.proposal?{proposalCompositeId:input.proposal.id}:{})};
  const latest=validateSnapshot(await query(makeQuery(input,true),variables),input,false);
  if (!operatorIndex && NAMED_DEPLOYMENTS[endpoint]) must(latest.deployment===NAMED_DEPLOYMENTS[endpoint], 'Named endpoint deployment CID differs from verified publication; refuse');
  // Graph _meta for a historical *number* may omit its hash; pin by the reviewed hash.
  const pinned=validateSnapshot(await query(makeQuery(input,false),{at:{hash:input.at.hash}}),input,true);
  must(latest.deployment===pinned.deployment,'Indexer deployment changed during readiness check; retry');
  return {status:'ARGUS_INDEX_READ_ONLY_VERIFIED', endpoint:url, label, head:latest,
    reviewedBlock:pinned, matchingRoots:ROOT_NAMES.length,
    ...(input.org?{indexedGenesis:input.org.tx}:{}),...(input.proposal?{indexedProposal:input.proposal.tx}:{}),
    note:'Index projection only. Re-run on-chain release and receipt gates before every reviewed write. No signing, publication or authorization performed.'};
}
function readJSON(file) {
  must(typeof file==='string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,126}\.json$/i.test(path.basename(file)), 'Use a visible reviewed public JSON file');
  let fd;
  try {
    fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
    const st=fs.fstatSync(fd);must(st.isFile()&&st.nlink===1&&st.size<=1_000_000,'Unsafe input');
    const buf=Buffer.alloc(st.size+1);let n=0;
    while(n<buf.length){const got=fs.readSync(fd,buf,n,buf.length-n,null);if(!got)break;n+=got;}
    must(n===st.size,'Input changed during read');
    return JSON.parse(buf.subarray(0,n).toString('utf8'));
  } catch { throw Error('Expected a small, regular reviewed JSON file; never pass a key/profile file'); }
  finally { if(fd!==undefined)fs.closeSync(fd); }
}
async function main(argv) {
  const {parseArgs}=require('node:util');
  let values;
  try {
    const parsed=parseArgs({args:argv,strict:true,allowPositionals:false,tokens:true,options:{
      'release-report':{type:'string'},'setup-plan':{type:'string'},'setup-ballot':{type:'string'},
      endpoint:{type:'string',default:'latest'},'operator-index':{type:'string'},help:{type:'boolean'},
    }});
    const names=parsed.tokens.filter(x=>x.kind==='option').map(x=>x.name);
    must(new Set(names).size===names.length,'Duplicate option');
    must(!parsed.values['operator-index']||!names.includes('endpoint'),'Choose either owned index or hosted endpoint, not both');
    values=parsed.values;
  } catch {throw Error('Invalid index readiness arguments; see --help and never pass credentials');}
  if (values.help) {console.log('Usage: node check-argus2-index.cjs --release-report FILE [--endpoint latest|current|previous | --operator-index LOOPBACK_GRAPH_URL] [--setup-plan FILE [--setup-ballot FILE]]');return;}
  must(values['release-report'],'Missing --release-report');
  const input=parseInputs(readJSON(values['release-report']),
    values['setup-plan']?readJSON(values['setup-plan']):undefined,
    values['setup-ballot']?readJSON(values['setup-ballot']):undefined);
  console.log(JSON.stringify(await checkIndex(input,values.endpoint,fetch,{operatorIndex:values['operator-index']}),null,2));
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error('Index readiness refused: '+e.message);process.exitCode=1;});
module.exports={ENDPOINTS,NAMED_DEPLOYMENTS,INFRA,ORG_FIELDS,manifest,parseInputs,makeQuery,validateSnapshot,checkIndex};
