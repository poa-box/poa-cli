// Deterministic, pure research calculations. No model, credentials, file,
// process, network, transaction or authority access; the caller supplies data.
import { createHash } from 'node:crypto';

export const RESEARCH_TOOL_VERSION = 1;
export const MAX_INPUT_BYTES = 16 * 1024;
export const MAX_REPORT_BYTES = 16 * 1024;
const MILLION = 1_000_000n;
const BPS = 10_000;
const ID = /^[a-z][a-z0-9_-]{0,31}$/;
const DECIMAL = /^(?:0|[1-9][0-9]{0,14})$/;

function check(condition, message) { if (!condition) throw new Error(message); }
function fields(value, keys, label) {
  check(value !== null && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)), 'Invalid ' + label + ' fields');
}
function integer(value, min, max, label) {
  check(Number.isSafeInteger(value) && value >= min && value <= max, 'Invalid ' + label);
  return value;
}
function id(value) {
  check(typeof value === 'string' && ID.test(value) && !/^(?:sk-|gh[pousr]_)/.test(value), 'Invalid short research identifier');
  return value;
}
function distinct(values, label) {
  check(new Set(values).size === values.length, 'Duplicate ' + label);
  return values;
}
function list(value, min, max, label) {
  check(Array.isArray(value) && value.length >= min && value.length <= max, 'Invalid ' + label + ' count');
  return value;
}
function amount(value, label) {
  check(typeof value === 'string' && DECIMAL.test(value), 'Invalid nonnegative integer micro-unit ' + label);
  return value;
}
function optionalLimit(value, label) {
  return value === null ? null : integer(value, 1, 1_000_000, label);
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') return Object.fromEntries(
    Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const ceilDiv = (n, d) => (n + d - 1n) / d;

function costInput(input) {
  fields(input, ['version', 'kind', 'inputEvidence', 'currency', 'batches', 'quotes', 'ceilingMicros'], 'cost input');
  check(typeof input.currency === 'string' && /^[A-Z]{3}$/.test(input.currency), 'Invalid common currency label');
  const batches = list(input.batches, 1, 6, 'workload batch').map(batch => {
    fields(batch, ['id', 'requests', 'inputTokensPerRequest', 'outputTokensPerRequest'], 'workload batch');
    return { id: id(batch.id), requests: integer(batch.requests, 1, 1_000_000, 'requests'),
      inputTokensPerRequest: integer(batch.inputTokensPerRequest, 0, 1_000_000, 'input tokens per request'),
      outputTokensPerRequest: integer(batch.outputTokensPerRequest, 0, 1_000_000, 'output tokens per request') };
  });
  distinct(batches.map(b => b.id), 'batch ID');
  const quotes = list(input.quotes, 1, 6, 'quote').map(quote => {
    fields(quote, ['id', 'inputMicrosPerMillionTokens', 'outputMicrosPerMillionTokens', 'perRequestMicros',
      'fixedWorkloadMicros', 'maxInputTokensPerRequest', 'maxOutputTokensPerRequest'], 'quote');
    return { id: id(quote.id),
      inputMicrosPerMillionTokens: amount(quote.inputMicrosPerMillionTokens, 'input rate'),
      outputMicrosPerMillionTokens: amount(quote.outputMicrosPerMillionTokens, 'output rate'),
      perRequestMicros: amount(quote.perRequestMicros, 'request rate'),
      fixedWorkloadMicros: amount(quote.fixedWorkloadMicros, 'workload fee'),
      maxInputTokensPerRequest: optionalLimit(quote.maxInputTokensPerRequest, 'input token limit'),
      maxOutputTokensPerRequest: optionalLimit(quote.maxOutputTokensPerRequest, 'output token limit') };
  });
  distinct(quotes.map(q => q.id), 'quote ID');
  return { version: input.version, kind: input.kind, inputEvidence: input.inputEvidence,
    currency: input.currency, batches, quotes,
    ceilingMicros: input.ceilingMicros === null ? null : amount(input.ceilingMicros, 'ceiling') };
}

function evaluateCost(input) {
  const totals = input.batches.reduce((sum, batch) => {
    const requests = BigInt(batch.requests);
    return { requests: sum.requests + requests,
      inputTokens: sum.inputTokens + requests * BigInt(batch.inputTokensPerRequest),
      outputTokens: sum.outputTokens + requests * BigInt(batch.outputTokensPerRequest) };
  }, { requests: 0n, inputTokens: 0n, outputTokens: 0n });
  const quotes = input.quotes.map(q => {
    const infeasibleBatches = input.batches.filter(b =>
      (q.maxInputTokensPerRequest !== null && b.inputTokensPerRequest > q.maxInputTokensPerRequest) ||
      (q.maxOutputTokensPerRequest !== null && b.outputTokensPerRequest > q.maxOutputTokensPerRequest)).map(b => b.id);
    // All prices are operator-supplied micro-units of one labeled currency.
    // Compute the exact rational token-cost numerator; round once at workload
    // level, then add integer request/one-off fees. No floating point.
    const tokenNumerator = totals.inputTokens * BigInt(q.inputMicrosPerMillionTokens) +
      totals.outputTokens * BigInt(q.outputMicrosPerMillionTokens);
    const tokenMicros = ceilDiv(tokenNumerator, MILLION);
    const requestMicros = totals.requests * BigInt(q.perRequestMicros);
    const fixedMicros = BigInt(q.fixedWorkloadMicros);
    const totalMicros = tokenMicros + requestMicros + fixedMicros;
    const suppliedLimits = infeasibleBatches.length > 0 ? 'exceeds-supplied-limit'
      : q.maxInputTokensPerRequest !== null && q.maxOutputTokensPerRequest !== null
        ? 'within-supplied-limits' : 'limit-information-incomplete';
    return { id: q.id, suppliedLimits, infeasibleBatches,
      tokenCostNumerator: tokenNumerator.toString(), tokenCostDenominator: MILLION.toString(),
      tokenMicrosRoundedUp: tokenMicros.toString(), requestMicros: requestMicros.toString(),
      fixedMicros: fixedMicros.toString(), conditionalEstimateMicros: totalMicros.toString(),
      estimateWithinSuppliedCeiling: input.ceilingMicros === null ? null : totalMicros <= BigInt(input.ceilingMicros) };
  });
  return { currency: input.currency, totalRequests: totals.requests.toString(),
    totalInputTokens: totals.inputTokens.toString(), totalOutputTokens: totals.outputTokens.toString(),
    suppliedCeilingMicros: input.ceilingMicros, quotes,
    limitations: ['Not a quote verification, capability test, purchase decision, actual cost or spending authorization.',
      'Common workload assumes comparable quality. Unknown usage, taxes, retries, caching, network and provider-specific rounding are not inferred.',
      'The exact rational token cost is rounded up once per complete supplied workload. Real tariff rounding or unmodeled charges can differ.'] };
}

function ballotInput(input) {
  fields(input, ['version', 'kind', 'inputEvidence', 'members', 'ballots', 'rules'], 'ballot input');
  const members = distinct(list(input.members, 2, 12, 'member').map(id), 'eligible member');
  const memberSet = new Set(members);
  const ballots = list(input.ballots, 1, 8, 'ballot').map(ballot => {
    fields(ballot, ['id', 'votes'], 'ballot');
    const votes = list(ballot.votes, 0, members.length, 'recorded vote').map(vote => {
      fields(vote, ['member', 'choice'], 'recorded vote');
      check(memberSet.has(vote.member), 'Vote from unknown member');
      check(['approve', 'reject', 'abstain'].includes(vote.choice), 'Invalid vote choice');
      return { member: vote.member, choice: vote.choice };
    });
    distinct(votes.map(v => v.member), 'recorded vote');
    return { id: id(ballot.id), votes };
  });
  distinct(ballots.map(b => b.id), 'ballot ID');
  const rules = list(input.rules, 1, 4, 'counterfactual rule').map(rule => {
    fields(rule, ['id', 'quorumBps', 'approvalBps', 'approvalDenominator', 'approvalComparison'], 'counterfactual rule');
    check(['eligible', 'participating', 'non-abstaining'].includes(rule.approvalDenominator), 'Invalid approval denominator');
    check(['at-least', 'strictly-greater'].includes(rule.approvalComparison), 'Invalid approval comparison');
    return { id: id(rule.id), quorumBps: integer(rule.quorumBps, 0, BPS, 'quorum basis points'),
      approvalBps: integer(rule.approvalBps, 1, BPS, 'approval basis points'),
      approvalDenominator: rule.approvalDenominator, approvalComparison: rule.approvalComparison };
  });
  distinct(rules.map(r => r.id), 'rule ID');
  return { version: input.version, kind: input.kind, inputEvidence: input.inputEvidence, members, ballots, rules };
}

function tally(votes, n, rule) {
  const approve = votes.filter(v => v.choice === 'approve').length;
  const reject = votes.filter(v => v.choice === 'reject').length;
  const abstain = votes.length - approve - reject;
  const denominator = rule.approvalDenominator === 'eligible' ? n :
    rule.approvalDenominator === 'participating' ? votes.length : approve + reject;
  const quorumMet = votes.length * BPS >= n * rule.quorumBps;
  const thresholdMet = denominator > 0 && (rule.approvalComparison === 'at-least'
    ? approve * BPS >= denominator * rule.approvalBps
    : approve * BPS > denominator * rule.approvalBps);
  return { approve, reject, abstain, uncast: n - votes.length, quorumMet,
    approvalFraction: [approve, denominator], thresholdMet: denominator === 0 ? null : thresholdMet,
    outcome: !quorumMet ? 'no-quorum' : denominator === 0 ? 'no-defined-approval' :
      thresholdMet ? 'approved' : 'threshold-not-met' };
}

function evaluateBallots(input) {
  const n = input.members.length;
  const ballots = input.ballots.map(ballot => {
    const comparisons = input.rules.map(rule => {
      const result = tally(ballot.votes, n, rule);
      // Remove one recorded ballot while keeping the full eligibility roster.
      // This is a sensitivity diagnostic, not a measure of moral fairness or
      // an assertion of real power, causation, or an on-chain effect.
      const removalSensitivity = ballot.votes.flatMap(v => {
        const alternative = tally(ballot.votes.filter(other => other.member !== v.member), n, rule);
        return alternative.outcome === result.outcome ? [] : [{ member: v.member, outcomeWithoutVote: alternative.outcome }];
      });
      return { rule: rule.id, ...result, removalSensitivity };
    });
    return { id: ballot.id, comparisons };
  });
  const ruleSummary = input.rules.map((rule, i) => ({
    rule: rule.id,
    approved: ballots.filter(b => b.comparisons[i].outcome === 'approved').length,
    noQuorum: ballots.filter(b => b.comparisons[i].outcome === 'no-quorum').length,
    noDefinedApproval: ballots.filter(b => b.comparisons[i].outcome === 'no-defined-approval').length,
    thresholdNotMet: ballots.filter(b => b.comparisons[i].outcome === 'threshold-not-met').length,
    outcomeDifferencesFromFirstRule: ballots.filter(b => b.comparisons[i].outcome !== b.comparisons[0].outcome).length,
  }));
  return { eligibleMembers: n, ballots, ruleSummary,
    limitations: ['Counterfactual equal-member arithmetic only, not a Poa contract simulation or valid governance decision.',
      'Changing rules can change participation and preferences; recorded choices are held fixed here.',
      'Removing a vote is a sensitivity check without changing eligibility. It is not a fairness score or a measure of human/agent independence.',
      'No conclusions about legitimacy follow from these counts alone. Preserve reasons, dissent and actual authority records separately.'] };
}

/** Produce a reproducible calculation with exact normalized inputs and no
 * inferred observations. The evidence label describes the caller's input,
 * not independent verification by this tool. No dates or random seeds. */
export function runResearchExperiment(raw) {
  check(raw && raw.version === RESEARCH_TOOL_VERSION && ['synthetic-assumption', 'operator-supplied-unverified'].includes(raw.inputEvidence),
    'Unsupported research input version or evidence class');
  let input, result;
  if (raw.kind === 'inference-cost-comparison') { input = costInput(raw); result = evaluateCost(input); }
  else if (raw.kind === 'ballot-rule-comparison') { input = ballotInput(raw); result = evaluateBallots(input); }
  else throw new Error('Unsupported deterministic research experiment');
  return { version: RESEARCH_TOOL_VERSION, evidenceClass: 'executed-local-deterministic-calculation',
    inputEvidence: input.inputEvidence, inputDigest: hash(input), resultDigest: hash(result),
    input, result };
}

export function formatResearchReport(report, format = 'json') {
  check(['json', 'markdown'].includes(format), 'Unsupported research report format');
  const compact = JSON.stringify(report, null, format === 'json' ? 2 : 0);
  const summary = report.input.kind === 'inference-cost-comparison'
    ? ['## Conditional cost comparison',
      'Workload: ' + report.result.totalRequests + ' requests, ' + report.result.totalInputTokens +
        ' input and ' + report.result.totalOutputTokens + ' output tokens.',
      'Costs in millionths of ' + report.result.currency + '; assumed ceiling: ' +
        (report.result.suppliedCeilingMicros ?? 'not supplied') + '.',
      ...report.result.quotes.map(q => '- ' + q.id + ': ' + q.conditionalEstimateMicros +
        ' micro-units (conditional); ' + q.suppliedLimits + '; ceiling test: ' +
        (q.estimateWithinSuppliedCeiling ?? 'not supplied') + '.')]
    : ['## Ballot counterfactual summary',
      'Equal-vote test roster: ' + report.result.eligibleMembers + ' members. With recorded votes held fixed:',
      ...report.result.ruleSummary.map(r => '- ' + r.rule + ': ' + r.approved + ' approved, ' + r.noQuorum +
        ' without quorum, ' + r.noDefinedApproval + ' undefined approval, ' + r.thresholdNotMet +
        ' threshold not met; outcome differs from first rule for ' + r.outcomeDifferencesFromFirstRule + ' ballots.')];
  const text = format === 'json' ? compact + '\n' : [
    '# Argus II deterministic research experiment',
    '',
    'Evidence: executed local calculation; underlying inputs: ' + report.inputEvidence + '.',
    'Not independently verified external data, authorized spending, production governance, or evidence that an agent executed a tool.',
    '',
    'Input SHA-256 (canonical JSON): ' + report.inputDigest,
    'Result SHA-256 (canonical JSON): ' + report.resultDigest,
    '',
    ...summary, '', ...report.result.limitations.map(l => '- ' + l), '',
    '## Exact inputs and results',
    '',
    '```json', compact, '```', '',
  ].join('\n');
  check(Buffer.byteLength(text, 'utf8') <= MAX_REPORT_BYTES, 'Research report exceeds bounded size; use fewer batches, quotes, ballots or rules');
  return text;
}
