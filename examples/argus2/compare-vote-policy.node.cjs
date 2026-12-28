'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ballotOutcomes, comparePolicy, exactBinaryRules, report } = require('./compare-vote-policy.cjs');
const policy = (members, quorum = Math.floor(members / 2) + 1, threshold = 51, abstention = 'skip') =>
  ({ members, quorum, threshold, abstention });

test('three-seat founding binary policy exactly matches whole-seat majority for all all-in assignments', () => {
  const audit = comparePolicy(policy(3));
  assert.equal(audit.vectors, 64);
  assert.equal(audit.matches, 64);
  assert.equal(audit.minorityExecutions, 0);
  assert.equal(audit.blockedMajorities, 0);
});
for (const members of [4, 5]) {
  test(members + '-seat majority quorum plus 51% of votes cast can execute a minority approval', () => {
    const choices = ['approve', 'approve', 'reject', ...Array(members - 3).fill('abstain')];
    const outcomes = ballotOutcomes(policy(members), choices);
    assert.deepEqual(outcomes, { executes: true, majority: false, votesCast: 3, scores: [666666, 333333, 0] });
    const audit = comparePolicy(policy(members));
    assert.equal(audit.vectors, 4 ** members);
    // Exactly two approvals, one reject and all others nonvoting:
    // nC2 * (n-2) * 2^(n-3) labeled choices (absent or skipped-abstain).
    assert.equal(audit.minorityExecutions, members * (members - 1) / 2 * (members - 2) * 2 ** (members - 3));
    assert.equal(audit.blockedMajorities, 0);
  });
  test(members + '-seat explicit abstention with full quorum excludes minority, trades absence liveness', () => {
    const p = policy(members, members, 51, 'explicit');
    const all = comparePolicy(p);
    const present = comparePolicy(p, { allPresent: true });
    assert.equal(all.minorityExecutions, 0);
    // Four seats: one absence + three approvals. Five seats: four
    // approvals plus one absence, or three approvals and at least one
    // absence in the other two seats (5 labeled combinations).
    assert.equal(all.blockedMajorities, members === 4 ? 4 : 55);
    assert.equal(present.vectors, 3 ** members);
    assert.equal(present.matches, present.vectors);
    assert.equal(present.minorityExecutions, 0);
    assert.equal(present.blockedMajorities, 0);
  });
}
test('exhaust all available static binary quorum/threshold pairs: four can match; five cannot', () => {
  assert.deepEqual(exactBinaryRules(3), Array.from({length:66}, (_,i) => ({quorum:2, threshold:1+i})));
  assert.deepEqual(exactBinaryRules(4), Array.from({length:9}, (_,i) => ({quorum:3, threshold:67+i})));
  assert.deepEqual(exactBinaryRules(5), []);
  const n5 = comparePolicy(policy(5,4,51));
  assert.equal(n5.minorityExecutions, 0);
  assert.equal(n5.blockedMajorities, 40);
});
test('strict tie, quorum and threshold, missing/split decision and out-of-range policy boundaries', () => {
  assert.equal(ballotOutcomes(policy(4), ['approve','reject','abstain','absent']).executes, false);
  assert.equal(ballotOutcomes(policy(4,2,50), ['approve','reject','absent','absent']).executes, false);
  assert.throws(() => ballotOutcomes(policy(3,4), ['approve','approve','reject']));
  assert.throws(() => comparePolicy(policy(6)));
  assert.throws(() => comparePolicy(policy(3), { allPresent:true }));
  assert.throws(() => ballotOutcomes(policy(3), ['approve','reject']));
  assert.throws(() => ballotOutcomes(policy(3), ['approve','reject','0.51 approve']));
  assert.equal(report().scope.startsWith('all-in'), true);
});
