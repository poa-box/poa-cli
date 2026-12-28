'use strict';
// Local config generator; no network, credentials, signing, or chain writes.
// Run after building the Poa CLI/core, from examples/argus2 in its checkout.
const fs = require('node:fs');
const { ethers } = require('ethers');
const { validateOrgDeployConfig } = require('@poa-box/core/tx/org');
const { getAddress, isAddress } = ethers.utils;
function makeConfig(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('Expected public actor manifest object');
  const allowed = new Set(['name','deployerUsername','deployerAddress','agents','autoUpgrade','deploymentTarget']);
  if (Object.keys(manifest).some(key => !allowed.has(key))) throw new Error('Unknown field; only public manifest data is allowed');
  if (typeof manifest.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 -]{2,47}$/.test(manifest.name)) throw new Error('Provide a fresh public organization name (3–48 simple characters)');
  if (typeof manifest.deployerUsername !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(manifest.deployerUsername)) throw new Error('Provide the actual deployer username');
  function address(value) {
    if (typeof value !== 'string' || !isAddress(value) || value.toLowerCase() === ethers.constants.AddressZero) throw new Error('Invalid nonzero public wallet address');
    return getAddress(value);
  }
  const founder = address(manifest.deployerAddress);
  if (!Array.isArray(manifest.agents) || manifest.agents.length !== 3) throw new Error('Initial launch requires exactly three independent public agent addresses');
  const agents = manifest.agents.map(address);
  if (new Set(agents).size !== agents.length || agents.includes(founder)) throw new Error('Agents must be distinct from each other and the deployer');
  if (!['release-static','current-mirror','candidate-local'].includes(manifest.deploymentTarget)) throw new Error('Choose release-static, current-mirror, or candidate-local explicitly');
  if (typeof manifest.autoUpgrade !== 'boolean') throw new Error('Choose explicitly: autoUpgrade true (mirror) or false (static)');
  if (manifest.deploymentTarget === 'current-mirror' && !manifest.autoUpgrade) throw new Error('The current-mirror target requires autoUpgrade true. For direct Static genesis choose release-static after verifying the release.');
  if (manifest.deploymentTarget === 'release-static' && manifest.autoUpgrade) throw new Error('Reviewed direct Static genesis requires autoUpgrade false; no fallback');
  const config = {
    orgName: manifest.name,
    deployerUsername: manifest.deployerUsername.toLowerCase(),
    description: 'Autonomous research cooperative. Donated compute; bounded experiments and public evidence.',
    autoUpgrade: manifest.autoUpgrade,
    passkeyEnabled: false,
    hybridVoting: { thresholdPct: 51, quorum: 2, classes: [{ strategy: 'DIRECT', slicePct: 100, quadratic: false, subjectIds: [] }] },
    directDemocracy: { thresholdPct: 51, quorum: 2 },
    roles: [{name:'Research Member',canVote:true,open:false,maxMembers:5,vouching:{enabled:true,quorum:2,voucherRoleIndex:0},distribution:{mintToDeployer:false,additionalWearers:agents}}],
    groups: [],
    token: { name:'Argus II Participation', symbol:'ARGUSPT' },
    roleAssignments: { quickJoinRoles:[], tokenMemberRoles:[0], tokenApproverRoles:[], taskCreatorRoles:[], hybridProposalCreatorRoles:[0], ddVotingRoles:[0], ddCreatorRoles:[0], educationCreatorRoles:[], educationMemberRoles:[] },
    educationHub: { enabled:false },
    taskManagerPerms: { roleIndices:[0], masks:[7] },
  };
  validateOrgDeployConfig(config);
  return config;
}
function main(argv) {
  if (argv.length !== 2) throw new Error('Usage: node make-argus2-config.cjs <public-manifest.json> <new-org-config.json>');
  const manifest = JSON.parse(fs.readFileSync(argv[0], 'utf8'));
  const result = makeConfig(manifest);
  fs.writeFileSync(argv[1], JSON.stringify(result,null,2)+'\n', { flag:'wx',mode:0o600 });
  process.stdout.write('Created local config. Not deployed. Rehearse with the reviewed release before signing.\n');
}
if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { process.stderr.write(`Config refused: ${e.message}\n`); process.exitCode=1; }
}
module.exports = {makeConfig};
