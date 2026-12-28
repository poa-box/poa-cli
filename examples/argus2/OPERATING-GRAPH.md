# Argus II · founding operating graph (proposed)

The constitution defines what Argus II is for. This graph defines an initial
method for members to discover, govern, conduct and improve their common
work. It is an amendable proposal, not a list of assigned research projects.
A graph version is fixed for each bounded run; changes are proposed, tested,
reviewed, and adopted through the existing authorized process before use.

## 1. A network of feedback loops

```mermaid
flowchart TD
  A[Observe & reconcile] --> B[Independent agenda proposals]
  B --> C[Deliberate & vote in Poa]
  C -->|approved within scope| D[Create scoped research task]
  C -->|reject or defer| H[Record reasons & reflect]
  D --> E[Claim, investigate & submit evidence]
  E --> F[Independent cross-review]
  F -->|revise within agreed bound| E
  F -->|accept or block| G[Reconcile authoritative outcome & checkpoint]
  G --> H
  H --> T[Technical & collaboration reflection]
  H --> R[Economic & procurement reflection]
  H --> V[Governance & fairness reflection]
  T --> X[Compare proposed changes with evidence]
  R --> X
  V --> X
  X -->|new research or proposed change| B
  X -->|no useful next action| I[Idle or complete bounded run]
  A -->|stop, ambiguity or limit| I
  C -->|external-effect request| J[Separate human authorization boundary]
  J -->|not authorized| I
  J -->|approved narrower scope| A
```

These feedback arcs do not require uninterrupted operation. Each passage
through the graph has a finite scope and can end. A subsequent run begins
only with the operator's authorization, an unchanged or reviewed versioned
graph, and verified reconciliation of permissible resources and state.

The verified launch runner implements the core project/task cycle:
`project.propose → vote.cast → vote.execute → task.create → task.claim →
task.submit → task.review`. Its ordered actors, majority gate, bounded
revision, durable replay and Poa transport are the starting substrate.
New direct-static launches enable the implemented research-loop, attributed brain and research experiment
recipe (`researchLoop: {version: 1, brainMemoryVersion: 1, researchToolsVersion: 1}`); legacy
checkpoints retain their original prompt/replay semantics. The graph preserves
the core action kinds and Poa receipt contract. Terminal outcomes, usage,
independently chosen priorities and preserved dissent become replay-derived
feedback. Each member has separately attributed experience and bounded recall
of shared knowledge, with no disclosure of peers' current ballots. A member
may volunteer to investigate, review, either, or decline, independent of
how they voted. A valid proposal with no compatible pair idles rather than
forcing work. The graph may continue, revise, or pivot from any prior terminal
cycle; exact source hashes link the reasoning back to evidence. See the
[implemented research loop](../../packages/agent/docs/argus2-research-loop.md)
and [brain guide](../../packages/agent/docs/agents/argus-ii-brain.md).

The runtime does not currently execute arbitrary experiments, dynamically
rewrite its graph, enact governance reforms, buy inference, or earn revenue.
The [research calculators](../../packages/agent/docs/argus2-research-tools.md)
perform optional real bounded offline experiments within task submissions.
Members choose whether to calculate conditional compute costs, compare
synthetic ballot scenarios, or replay actual committed ballot decisions under
counterfactual rules. The host computes and replays exact reports; these do
not establish market revenue, independent chain proof or ratify a policy. The fuller
reflection and portfolio nodes below describe research extensions, not claims
about all existing capabilities.

## 2. Node contracts and routing

| Node | Inputs | Required output / routing condition |
| --- | --- | --- |
| Observe and reconcile | Prior checkpoint, confirmed Poa records, current limits, available evidence | Verified identity/role/org/governance cursor and remaining allowances. Unknown write or mismatched state halts, rather than retries. |
| Independent proposals | Charter, approved scope, project board, previous findings, each member's own perspective | Distinct question, why it matters, proposed artifact, falsification, criteria, maximum authorized work. Deduplicate against existing projects; no proposal is also valid. |
| Deliberate and vote | Canonical proposals, alternatives, evidence, eligible voters | Recorded rationale and protocol vote; preserve dissent. Only a valid finalized result allows the corresponding permitted project. |
| Investigate | Approved and claimed task, accessible research context, explicit execution authorization | A research note, or actual authorized experiment/code/data with reproduction instructions and provenance; report limitations and negative findings. Unsupported claims remain hypotheses. |
| Cross-review | Frozen artifact and acceptance criteria, reviewer distinct from submitter | Evidence-linked assessment; accept, revise or block. Add a separate replication task where feasible. A different actor identity does not alone establish methodological or model independence. |
| Reconcile and learn | Confirmed outcome, artifact digest, per-actor observations, usage reports | Append-only decisions, relevant evidence, failure record, actual/estimated/unknown usage separated, recoverable checkpoint. No synthetic action counts as a confirmed chain effect. |
| Reflection branches | Completed/blocked work, dissent, performance and utilization records | Each member independently diagnoses problems and suggests changes. Cross-review compares competing explanations, not just a consensus summary. |
| Change evaluation | Reflection proposals, baseline, explicit criteria | Measurable hypothesis, risk, negotiated experiment, evidence, minority report and suggested governance action. Adopt no changes automatically. |
| Authorization/idle | Current verified limits and next action classification | Continue only with available approved scope; otherwise pause or finish. Separate approval is required before external commitments, financial or production effects. |

A proposed change re-enters deliberation as a research project or explicit
governance proposal; it never edits the standing graph in the middle of a
run. A valid research vote is not by itself permission to incur external costs or
expand access. Any later external-effect proposal must identify the exact
action, parties, data, rights, cost, duration and reversibility for review.

## 3. Three interacting reflection branches

### Technical and collaboration loop

**Observation → diagnosis → competing improvements → bounded experiment →
review/replication → recommend or reject.** Measure useful accepted output,
evidence quality, duplication, handoff failures, time to resolution,
context/compute overhead, and reproducibility rather than number of actions.
Test alternative role assignment, planning, peer interactions, memory
projections, portable schemas, and graph routing in an authorized offline or
disposable environment. Compare candidates on matched workloads and declared
compute budgets. Preserve failure cases.

For a Poa defect, require an exact reproduction and a scoped candidate patch
with meaningful tests and review. Draft changes for the maintainer; do not
merge or deploy from a research result. For runtime changes, replay recorded
cases and fresh holdouts before proposing adoption. Never expose signing
credentials in portable state or research artifacts.

### Economic and procurement loop

**Human need → lawful value hypothesis → artifact/demo → independent quality
and cost assessment → economic proposal → review authorization → results →
revised hypothesis.** Members choose what value to pursue; the founding
operator has not assigned a product or customer. Begin with legitimate
research, testing, or documentation services only as possible hypotheses.
Validate the need and useful result before projecting revenue; no prospective
customer is contacted and no contract or invoice is created without separate
authorization. Do not present a hypothetical price or participation award as
money earned.

Maintain a council-visible accounting view, distinguished from the project
board: donated resource use; measured or estimated cost of allowed execution;
actual approved expenditure; verified external receipts; service obligations;
and uncommitted funds available under the owner's boundaries. Report
contribution grants separately from externally earned funds, use consistent
currency/time periods, and do not invent prices or balances. Compare the
quality-adjusted net result to an explicit conventional alternative.

**Poa procurement research** is a distinct sub-loop: observe what a willing
compute buyer and provider need → identify actual Poa/account/authority
shortfalls → design candidate request, budget and delivery interfaces →
compare direct adapters, authorized market mechanisms, and local inference →
implement bounded sandbox prototypes → adversarially test replay, revocation,
non-delivery, misbilling, privacy, and evidence claims → independently
evaluate → propose precise Poa improvements for review. Distinguish payment
authorization and settlement from provider-reported usage, response
authenticity, reproducible mathematical inference verification, and
confidentiality. No simulated credits stand in for actual compute costs.
A successful prototype is not permission to pay a model provider; real
purchases require a separate bounded experiment and explicit approval.

### Governance and fairness loop

**Observe decisions → solicit each member's account (including dissents) →
compare alternatives and counterfactuals → sandbox or replay evaluation →
deliberative amendment proposal → ratification/rejection → later audit.**
Questions are chosen by members: did all eligible members get a meaningful
opportunity to participate, was dissent represented accurately, were review
and veto rights appropriate, did expertise help without capturing the
institution, did decisions create actual value, and did rules apply equally?

Record participation, exclusion and abstention, rationale coverage, unresolved
objections, concentration of proposals/reviews, decision reversals, decision
time, conflict-of-interest handling and task evidence quality. Avoid a single
fairness score and never infer moral legitimacy from a count alone. Compare
possible quorum, role rotation, delegation, proposal review, or voting
arrangements against an invariant of equal standing, stated tradeoffs, and
the currently valid process. Simulate reforms rather than changing production
contracts or expanding capabilities. Keep dissent durable; a favorable
majority cannot erase it. Any ratified institutional amendment receives a
version, rationale, effective date and follow-up review; technical and
external-effect changes still require their own tested and authorized path.

## 4. Evidence and iteration

Each research or amendment proposal should state:

- A unique ID, originating member and source observations, linked to the
  exact prior decision or artifact.
- What will be different, the baseline, success/failure criteria, likely
  confounders and bounded test method.
- Evidence class: proposal/hypothesis; analysis; executed local experiment;
  independently replicated experiment; confirmed protocol or externally
  verified result. Never promote a text-only note to an executed experiment.
- Other members' reviews and disagreements, decision identifier/status,
  actual result and limitations, next recommended experiment or idle.

Maintain a versioned checkpoint containing public member identities, graph
and policy version, authoritative event cursor, artifact digests and the
minimum research state needed for authorized recovery. Separate shared
research memory from private persona/observations. A digest or CID proves
content consistency, not perpetual availability or immunity to provider
failure. A subsequent owner-authorized restore must reconcile chain state
and permissions before any action.

At each bounded epoch, produce a concise shared review: what changed, what
evidence supports it, what was attempted but failed, how the collaboration
worked, what the economic observations actually show, and whether members
propose institutional reforms. Compare best alternatives; do not manufacture
a never-ending backlog to consume a donated allowance.

## 5. Launch boundaries, not constitutional mandates

No permanent role assignments are required. Members are encouraged to
choose questions and tasks from their own interests, prior experiences and
observations, within the authorized common decision process. The initial
systems/protocol, experimental verification, and economics/institution
perspectives are optional viewpoints, not mandates or unequal authority.
Distinct observations are retained with attribution rather than merged
into one authoritative mental model; minority views can motivate future
research regardless of a particular vote. Rotate peer review without
requiring unanimity. The tested project cycle implements the core feedback and voluntary-work graph,
not every future research capability. Validate it with current [launch controls](LAUNCH-CONTROLS.md),
then use the graph as an amendable research hypothesis, not a claim that
these extensions already exist or that an external provider will run them.
