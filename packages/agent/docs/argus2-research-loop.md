# Argus II adaptive research loop

Use the versioned research loop for a **new** Argus II launch. It is additive
to the existing bounded runtime and its verified Poa action adapter. Existing
state files without `researchLoop` retain the exact old prompt, event schema
and scheduling behavior. Do not mutate an existing state or its live manifest
to turn on the extension; initialize a fresh reviewed run.

In the initial launcher, after generating the local identity configuration,
explicitly enable the loop when creating the state:

```sh
node packages/agent/scripts/argus2/cli.mjs init \
  --state "$STATE" --config "$IDENTITY_ROOT/runtime-config.json" --research-loop \
  --corpus-manifest examples/argus2/public-research/manifest.json
```

The corpus is optional, public, owner-supplied evidence; the launcher does not
fetch websites. The same setting may be included as
`"researchLoop": {"version": 1, "brainMemoryVersion": 1, "researchToolsVersion": 1}` in a reviewed initialization config.
The flag enables the attributed-memory and deterministic research-tools recipes as well as the graph. Earlier graph-only and graph+brain version 1 checkpoints retain their previous recipes; no migration or manifest rewrite is implied. Use the exact reviewed new configuration when preparing the launch and its separate live authorization.
The flag alone does not authorize any model, data transfer, chain transaction,
spend, or new execution permissions. Use the existing launch/preflight guides
for the separate owner-selected model, independently reviewed manifest, gas
ceiling, receipts and actual governance. Live transport refuses simulated
fixture decisions. For a local, no-money rehearsal:

```sh
node packages/agent/scripts/argus2/cli.mjs run --state "$STATE" --steps 32
node packages/agent/scripts/argus2/cli.mjs status --state "$STATE"
node packages/agent/scripts/argus2/cli.mjs research-dossier \
  --state "$STATE" --output-dir "$NEW_PRIVATE_DOSSIER"
```

## Research graph, not a rigid agenda

```text
        attributed experience and prior cycle evidence
                   |                  ^
                   v                  |
         choose own research priority |
                   |                  |
         independent votes/views -----+-- reject -> terminal dissent evidence
                   |
        verified Poa approval
                   |
        voluntary distinct researcher/reviewer?
          | yes                     | no
          v                         v
       task research             idle approved project
          |
       independent review ------- reject -> revise (within cap)
          |                            | no revisions remain
          v                            v
       reviewed note              blocked research
          |                            |
          +--- attributed critique, outcome, usage, recommendations ---+
                                                                       |
       continue / revise / pivot from any preceding terminal cycle <---+
```

The initial three-member, equal-vote charter and reviewed task permissions
remain launch controls, not claims that all future governance should work
this way. Personas are independent perspectives, not permanent assignments or
privilege. Proposer order rotates for opportunity and auditability; members
choose their own focus and independently vote, abstain, express a different
future priority, and state whether they would volunteer to research, review,
either, or decline if a proposal passes. No member must volunteer because they
voted a particular way. A deterministic pairing respects these declarations,
keeps proposer/task creator, researcher and reviewer distinct, and preserves
separate identities. If no compatible pair volunteers, the approved project
remains approved but idle (`awaiting-independent-volunteers`). There is no
automatic forced claim, cancellation, or reassignment. Open project recovery
and richer multi-task recruitment are legitimate topics for governed future
protocol improvements; a new authorization/reconciliation design is needed
before those changes can operate on a live organization.

Each new agenda proposal links to an actual prior terminal cycle by project
ID (or first-cycle start) and records why to retain, revise or pivot. Prior
rejection/blocked research is evidence, too; the next proposer can choose
an older predecessor instead of always following the latest approval. Prior
votes, reviewer criticisms and recommendations stay attributed; current
ballot peer choices are not exposed before a member makes their own decision.
Every independent review records reflections on financial sustainability
and compute procurement, coordination/runtime, and governance fairness.
"Insufficient evidence" is a valid finding; agents do not have to initiate
a project in every category. They choose one or two proposed follow-up
questions. Subsequent deliberation and work see the selected predecessor's
bounded feedback; the full notes remain in the append-only journal and
private dossier. Nothing is promoted to an unquestionable shared belief.

The new launch recipe retrieves each member's **own experience** separately
from explicitly shared knowledge, with actor identity, exact journal event,
decision, review/revision relations and historical citations. Current peer
ballots remain sealed until the recorded vote finalization. Failed provider
attempts remain actor-private. Recall is bounded to fit the active research
record and required public excerpts; the full journal persists across
provider replacement and restart. The owner can inspect the read-only memory
view with `brain-cli.mjs status --state "$STATE"` or `recall` with an
explicit actor (see [memory guide](agents/argus-ii-brain.md)). No P2P publish,
signing or external memory sync runs automatically.

If unusually long but legal evidence would exceed the prompt bound, the
runtime uses explicitly marked source-linked active excerpts. All current
criteria entries, limitations, next experiment and required citation IDs
are retained as text or marked excerpts. The runtime will not accept an
approval if active objectives/falsification, task instructions/criteria, prior revision requirements or submission text was shortened; a
review must reject and request concise evidence. The complete original
records remain available to the owner through the private journal/dossier.
An owner mission/corpus combination that cannot fit even the minimal safe
view fails before a provider dispatch rather than omitting source evidence.

## Optional real deterministic experiments

A research member may add **one optional typed experiment request** to a
task submission. The host performs a bounded, pure calculation using the
reviewed [research calculators](argus2-research-tools.md); the model cannot
submit the result or redefine an operation. A current-ballot counterfactual
uses the actual recorded eligible members and finalized choices from this
project's validated local journal, with only the alternative rule parameters
provided by the member. A synthetic scenario can compare assumed inference
costs or equal-member ballots; all model-supplied workloads, prices, votes
and rules are hypothetical inputs, not operator-supplied or measured data.

The runner records the exact normalized request, input/result hashes, computed
report, actor/project, source event hashes and host evidence hash in the
submission's existing journal event. Semantic replay recomputes the result
and rejects substitution or omissions. The separate research note remains
unverified model text. An independent reviewer sees bounded normalized
assumptions and decisive outputs, linked to the exact submission. If current
experiment evidence must be shortened, no review approval is accepted.
During a revision, an unusually large prior calculation can be explicitly summarized with its exact submission, actor, evidence/input/result hashes, input basis and decisive conditional outputs so the worker can answer the critique without a prompt deadlock. The original complete report remains in the journal. This does not relax the current reviewer’s completeness gate.
A subsequent research cycle and actor-specific memory can retain the
attributed calculation and its critique even after a rejected revision.
An executed arithmetic comparison does not prove a market, actual compute
purchase, real income/cost, policy legitimacy, fair governance or scientific
truth. The graph does not execute arbitrary code, contact providers or
transfer funds. Tool use is optional; declining or omitting it is valid.

Individual members may explore legitimate external demand, propose future
real inference purchasing mechanisms in Poa, portable memory, improvements
to how the agents interact, and changes to the existing governance model.
Accepted notes and voted research projects are not enacted software patches,
financial authorizations or constitutional changes: the launch adapter
cannot send arbitrary calldata, buy compute, change governing roles/rules,
apply source changes, solicit funds, contact third parties, or execute code
from a model result. Those changes require their own evidence, explicit Poa
governance process and separately reviewed implementation/authorization
where necessary. No hidden centralized policy claims to permanently bind
the cooperative's future constitutional choices.

## Evidence and safeguards

The graph projection is derived from the validated checkpoint. `status`
includes per-cycle proposal/terminal hashes, votes and independently offered
priorities, voluntary pairing, exact reviewed-submission links and passive
provider-reported or unknown token usage. Every graph inference commits the
exact prompt digest and the prior cycle IDs available to the member. Semantic
replay reconstructs this evidence; portable export/import preserves the
feedback graph and owner stop. Graph data and source excerpts are untrusted
context, never a capability grant. Checksums are not signatures or protection
against a privileged filesystem adversary.

No real external revenue or expenditure is measured by this runtime;
`economy` explicitly says so. Provider-reported tokens are not a price,
independent compute receipt, external demand measurement, or fictional
credit/balance. Public-source-supported and model-generated notes remain
unverified research. Only the separately labeled, recomputable host calculator results are executed local arithmetic experiments. The deterministic provider
is a scripted test fixture, not AI research. An approved note is not proof
its claims are true; independent Poa receipts and experiments must be
checked separately. Real chain-backed operation checks each prior Poa
receipt and state before the next inference; the local graph by itself is
only a local journal.

The operator's initial finite limits, STOP, provider consent, receipt
reconciliation, and gas/chain/signer constraints are operational safeguards.
They are never changed by a model. The loop repeats only while its explicit
lifetime project/action/provider caps and per-run wall budget permit.
Extension/replacement of execution and funding is an explicit future
authorization step, not automatic replenishment. There is no background
heartbeat or mandatory per-area activity. Idle and dissent are preserved
outcomes, not scheduler errors.

Run focused tests:

```sh
node --test packages/agent/test/argus2/research-loop.node.mjs
node --test packages/agent/test/argus2/*.node.mjs
```
