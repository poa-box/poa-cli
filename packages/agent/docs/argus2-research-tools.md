# Argus II: optional deterministic research calculators

These are genuine, bounded local calculations, not model-generated claims.
They are pure functions with a standalone CLI and a versioned, optional
project/task graph integration. Neither route grants shell, filesystem,
network, financial, or governance capabilities. They do not procure inference, spend, earn revenue, change Poa
rules or dispatch any transaction.

## Reproduce two experiments

From the repository root with Node.js 18+:

```sh
TOOL=packages/agent/scripts/argus2/research-tools-cli.mjs
node "$TOOL" < examples/argus2/research-experiments/inference-cost-synthetic.json
node "$TOOL" < examples/argus2/research-experiments/ballot-rules-synthetic.json
node --test packages/agent/test/argus2/research-tools.node.mjs
```

Both example input files contain **explicitly synthetic test assumptions**,
not provider prices, available funds or actual member votes. The calculations
are executed and reproducible; the inputs are not verified real observations.

1. **Cost-workload experiment.** The example compares three hypothetical
   offers for 1,100 requests: 1.9 million input and 0.6 million output tokens.
   Integer micro-unit arithmetic yields 971,000 / 910,000 / 155,000 hypothetical
   micro-USD. Only the second of the two options fitting the stated token
   limits falls below the synthetic 950,000 ceiling. The third is infeasible
   under its stated input limit for the review batch even though its
   conditional arithmetic cost is smaller. A cost comparison alone establishes
   neither model equivalence nor an authorized procurement.
2. **Counterfactual institutional rules.** On six explicit synthetic ballots
   with three eligible members, majority-of-eligible approves two, majority
   of non-abstaining ballots approves three, and unanimity-of-eligible
   approves one. The changed outcomes expose the impact of abstention and
   quorum definitions, including an undefined approval ratio when all abstain.
   Removing individual recorded votes while preserving the roster measures
   sensitivity to participation; it cannot decide which rule is fairest.

The tests include 100 seeded workloads independently summed request by request,
all 64 three-member vote/abstention/absence profiles under four rules with
independent outcome and removal-sensitivity calculations, exact arithmetic
and rounding/overflow checks, strict schema refusal, actual CLI entry-point
checks, and integration with the existing immutable public evidence corpus.
The reports include normalized input, SHA-256 digests of canonical input and
result, and the actual calculation, permitting independent reruns.

## Use with reviewed data, not guessed facts

No data is fetched. The operator supplies an explicit, non-sensitive JSON
document on stdin (16 KiB maximum). Unsupported fields, malformed bytes,
noncanonical rate strings, duplicate votes and oversized reports are rejected.
Use anonymous short IDs; never paste credentials, addresses or sensitive
member identities into a report. No files, URLs, shell commands, arbitrary
functions or credentials are accepted as input. The standalone tool only
writes a bounded result to stdout.

Currency is a common three-letter label, not a conversion operation. A price
or ceiling is a nonnegative **integer decimal string in millionths of that
currency**; e.g. 1 USD = 1,000,000 micro-USD. Token rates are per million tokens;
request charges per request; fixed workload fees are charged once for all
supplied batches together. The cost model rounds the combined rational token
cost up once over the workload, then adds integer fees. It makes no claim
about a real provider's tariff rounding, taxes, retries, hidden charges,
quality, availability or actual billing. Supply real observations only if
independently obtained and permitted; select `operator-supplied-unverified`
rather than implying that this tool authenticated the data. Unknown or
not-measured usage requires an explicit conditional workload, not an invented
estimate labeled as fact. A null ceiling or limit means not supplied.

Ballots have an explicit equal-voice eligibility roster. Quorum is at least
the supplied basis-point fraction of eligible members participating
(including abstentions). Approval denominator is explicitly one of eligible,
participating or non-abstaining; approval comparison is at-least or
strictly-greater than the supplied basis-point threshold. Uncast ballots and
abstentions remain distinct. Undefined approval is not approval. This is
mathematical counterfactual analysis, not contract semantics validation.
Neither outcome changes nor "pivotal" participation establish fairness.
A different rule may change behavior, not just arithmetic.

## Make a computed result available to the research graph

An operator can produce a bounded Markdown report:

```sh
node "$TOOL" --markdown < examples/argus2/research-experiments/ballot-rules-synthetic.json > ballot-report.md
sha256sum ballot-report.md
```

Only if the report is reviewed and suitable for the existing **public-owner-
supplied** research corpus, manually place it beneath a corpus manifest's
directory and add an explicitly declared source with a unique ID, title,
relative `.md` path and the exact printed SHA-256. No source URL is required
for a locally generated report. Initialize a new bounded research state
using its reviewed manifest through the existing `--corpus-manifest` flag.
The existing corpus importer checks exact bytes and the existing prompting
and citation controls can present the result as research evidence; they do
not run this calculator as an agent tool. No report is automatically
published or transferred. Avoid including private material in a public
corpus; hosted inference still requires its own authorization.

## Versioned graph-selected experiments

The new explicit `--research-loop` initialization recipe sets
`researchLoop.researchToolsVersion: 1` alongside the graph and attributed
brain versions. Unlike the previous operator-only workflow, a member can
optionally select one deterministic calculation during `task.submit`:

- `{"mode":"synthetic","input":{...}}` uses the same v1 calculator input
  schemas above. A model must label all input `synthetic-assumption`;
  it cannot declare operator-supplied or verified market information.
- `{"mode":"current-ballot","rules":[...]}` accepts only the alternative
  counterfactual rule fields. The host constructs the eligibility roster and
  recorded choices from the current finalized project ballot in the validated
  journal and preserves exact proposal, decision and vote event links.
  `inputBasis` explicitly distinguishes committed local choices and hypothetical
  rule parameters from a wholly synthetic scenario. Neither is evidence of
  actual chain receipt, governance change or legitimacy by itself.

The runner uses the pure calculator implementation, enforces stricter graph
input/report/reviewer-view bounds, stores the full host-computed evidence in
the original task submission event, and independently recomputes it during
semantic replay. Any forged, extra, omitted or altered result/source is
invalid. The reviewer gets bounded assumptions and decisive numerical
outputs; if the prompt cannot include critical current evidence, it must
reject rather than grant approval. An attributed result and dissent can be
retained in the next research cycle and actor memory. No new chain action
type, payment, price fetch, execution endpoint or model-coded function is
introduced. The original operator-only CLI remains available; earlier
checkpoints keep their original recipes. See [the graph guide](argus2-research-loop.md).
