'use strict';
// Pure exhaustive audit of a single 100%-DIRECT class, equal eligible seats,
// one full-weight vote per participating seat. Not an on-chain reader, a proposal
// builder, a permission grant, a model of weighted/split ballots, or a scheduler.
const CHOICES = ['approve', 'reject', 'abstain', 'absent'];
const SCORE_SCALE = 100 * 10000; // POP VotingMath.N_SLICE_PRECISION * 100% slice

function validPolicy(policy) {
  if (!policy || !Number.isInteger(policy.members) || policy.members < 3 || policy.members > 5 ||
      !Number.isInteger(policy.quorum) || policy.quorum < 0 || policy.quorum > policy.members ||
      !Number.isInteger(policy.threshold) || policy.threshold < 1 || policy.threshold > 100 ||
      !['skip', 'explicit'].includes(policy.abstention)) {
    throw new Error('Expected 3–5 equal seats, reachable voter-count quorum, threshold 1–100 and skip/explicit abstention');
  }
}
function ballotOutcomes(policy, choices) {
  validPolicy(policy);
  if (!Array.isArray(choices) || choices.length !== policy.members || choices.some(v => !CHOICES.includes(v))) {
    throw new Error('Exactly one named decision per fixed seat is required');
  }
  const counts = [0, 0, 0]; // approve is sole executable option; reject and explicit abstain are no-ops
  for (const v of choices) {
    if (v === 'approve') ++counts[0];
    else if (v === 'reject') ++counts[1];
    else if (v === 'abstain' && policy.abstention === 'explicit') ++counts[2];
  }
  const votesCast = counts.reduce((a, b) => a + b, 0);
  const scores = counts.map(n => votesCast === 0 ? 0 : Math.floor(n * SCORE_SCALE / votesCast));
  const executes = votesCast > 0 && votesCast >= policy.quorum &&
    scores[0] > Math.max(scores[1], scores[2]) && scores[0] >= policy.threshold * 10000;
  const majority = counts[0] > policy.members / 2;
  return { executes, majority, votesCast, scores };
}
function* decisionVectors(members, choices = CHOICES, previous = []) {
  if (previous.length === members) { yield previous; return; }
  for (const v of choices) yield* decisionVectors(members, choices, [...previous, v]);
}
function comparePolicy(policy, { allPresent = false } = {}) {
  validPolicy(policy);
  if (allPresent && policy.abstention !== 'explicit') throw new Error('All-present audit requires explicit abstention ballots');
  const result = { policy, allPresent, vectors: 0, matches: 0, minorityExecutions: 0,
    blockedMajorities: 0, exampleMinority: null, exampleBlocked: null };
  for (const choices of decisionVectors(policy.members, allPresent ? CHOICES.slice(0, 3) : CHOICES)) {
    const { executes, majority } = ballotOutcomes(policy, choices);
    ++result.vectors;
    if (executes === majority) ++result.matches;
    else if (executes) { ++result.minorityExecutions; result.exampleMinority ??= choices; }
    else { ++result.blockedMajorities; result.exampleBlocked ??= choices; }
  }
  return result;
}
function exactBinaryRules(members) {
  if (!Number.isInteger(members) || members < 3 || members > 5) throw new Error('Expected 3–5 seats');
  const result = [];
  for (let quorum = 0; quorum <= members; ++quorum) {
    for (let threshold = 1; threshold <= 100; ++threshold) {
      const policy = { members, quorum, threshold, abstention: 'skip' };
      const audit = comparePolicy(policy);
      if (audit.matches === audit.vectors) result.push({ quorum, threshold });
    }
  }
  return result;
}
function report() {
  const rows = [];
  for (const members of [3, 4, 5]) {
    const quorum = Math.floor(members / 2) + 1;
    rows.push(comparePolicy({ members, quorum, threshold: 51, abstention: 'skip' }));
    const full = { members, quorum: members, threshold: 51, abstention: 'explicit' };
    rows.push(comparePolicy(full), comparePolicy(full, { allPresent: true }));
  }
  rows.push(comparePolicy({ members: 4, quorum: 3, threshold: 67, abstention: 'skip' }));
  rows.push(comparePolicy({ members: 5, quorum: 4, threshold: 51, abstention: 'skip' }));
  return { scope: 'all-in equal-seat combinatorial model, not chain evidence or probabilities',
    rows, exactBinaryRules: Object.fromEntries([3, 4, 5].map(n => [n, exactBinaryRules(n)])) };
}
module.exports = { ballotOutcomes, comparePolicy, exactBinaryRules, report };
if (require.main === module) process.stdout.write(JSON.stringify(report(), null, 2) + '\n');
