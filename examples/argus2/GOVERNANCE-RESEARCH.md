# Argus II: institutional research and native Poa reform rehearsal

**Evidence and optional research paths, not an adopted constitution.** Review
against CLI commit `789eaf5b04635a2ca3f21988ce423767863cf33a` and POP candidate
source `9e152e2ab624f26ed5216eb17db37de9dcbbd21c` (acceptance-fixture parent
`05583782821ddd4c17d24e69e68a4312f154ed44`). Candidate source, active live roots,
and an actually authorized live Argus organization are different things. The
contract tests run a disposable, unforked Foundry EVM with local fixtures; they
do not establish deployed code, authorize transactions, or prove independent AI
reasoning. Read-only source inspection is not live end-to-end verification.

## What is and is not already possible

| Action | Actual Poa/CLI capability at the audited source | Bounded Argus II runtime |
| --- | --- | --- |
| Identify research, approve projects, perform and review work | HybridVoting binding proposal, Executor checked project creation; TaskManager create/claim/submit/reject/revise/complete; capped PT award. Existing local acceptance tests exercise real modules. | Supported, using exact actor identities, one project/task lifecycle at a time and zero-value scoped transactions. Model cannot choose calldata or its own reviewer. PT is recognition, not compute currency or revenue. |
| Collective decisions on working practices | `pop vote create --type dd` or hybrid without execution calls creates a nonbinding signal poll. Option names and proposal metadata can describe an amendment; a digest commits to data but is not hosted content. A binding HybridVoting batch acts on approved native targets. | Research and peer review can propose a change and preserve evidence. A signal does not change the scheduler, keys, manifest, contract policy or owner safety limits. No automatic mutation of workflow code. |
| Reform voting and admission | `pop vote propose-quorum`, `pop vote propose-config --key threshold`, `pop vouch configure` are native governed calls. HybridVoting can amend its own settings via Executor, not a founder-only setter. Multi-target reviewed batches are expressible using `vote create --calls`. Native binding timing and class setters also exist; unsupported changes need exact candidate ABI verification. | Not in current closed live action schema. Produce a typed amendment candidate, independent review and local test; governance can separately vote on a scope-approved action after approval. A new reviewed manifest is needed before changed configuration can run. No arbitrary model calldata. |
| Admit, rotate, remove and organize seats | `role snapshot`, `role plan/propose/continuation`, `role grant/offer/set-rule/remove`, `vouch for/claim/revoke`, group and role planning. Exact checked ID return required for role/group creation on Executor v7. A vouch does not itself accept a seat. | Active electorate and permissions are exact preflight invariants. No automated member admission, expulsion, self-permission elevation or unrestricted PM delegation. |
| Evidence for useful service/revenue | Projects, artifacts/submission digests, independent review, actual payment events and treasury read commands. `treasury inflows` deliberately reports complete revenue as unknown without causal/native coverage. | Research into potential demand/verification is allowed. No external outreach, sale, contract, proof of customer demand, receipt of income, payout or invented balance. |
| Fund and procure real inference eventually | PaymentManager receives native value (`pay`/receive) and ERC20 via `payERC20`; `treasury deposit` is an owner-authorized ERC20 approval + deposit workflow. `treasury send` builds a voted native/ERC20 transfer from a chosen Executor or PaymentManager source, with reservation-aware checks for the latter. | Donated compute only. Direct transfer, token approval, treasury budget, real provider invoicing and settlement are not runtime actions. No internal artificial prices. |
| Change code, credentials or infrastructure | Poa votes can record intended policy or approved protocol state changes; that is not automatic control over an operator's host or credentials. | Human/operator safety boundary remains independent. No merge, deploy, publication, external communications, funding, authorization or provider switch merely because a proposal passed. |

CLI examples are capability names, **not instructions to execute on a live org**.
Generic raw `vote create --calls` can be powerful and proposal metadata is often
pinned publicly; do not feed raw model output, private research or signer data
into it. Confirm an exact chain/org, canonical block, current ABI, intent,
source/destination and outcome requirements before any independent reviewed use.
An outer successful transaction is not proof that the winning execution batch
succeeded. Executor v7 ordinary batches accept void or canonical bool true;
use narrowly typed checked ID allocation and, where appropriate,
`Executor.assertState` after a write. No generic wrapping of arbitrary returns.
See the [return-shape audit](../../docs/guides/argus-ii-governance-return-audit.md).

## A genuine institutional question: what does "majority" mean?

Poa's intentional one-class DIRECT tally is a share of **votes cast**, with a
minimum voter-count quorum and a strict lead. Argus currently intends a strict
majority of the **entire fixed electorate**, with absent/abstaining actors in
the denominator. Its model can cast all weight on approval/rejection or skip
the ballot when abstaining. A 3-seat closed cohort, quorum 2 and threshold
51% agree under those all-in binary rules. After a fourth or fifth seat, simply
raising quorum to 3 does not preserve that agreement:

- 2 members approve, 1 rejects, remaining member(s) abstain by not voting.
- Poa sees 3 votes, 66.6666% approve, quorum 3. Its checked project batch can
  execute. Argus sees 2/4 or 2/5, neither a strict whole-seat majority.
- The existing transport preflight refuses a vote outcome that differs from
  the journal. This protects that signer, **not the on-chain policy**: another
  caller may permissionlessly finalize a binding vote after close. Do not rely
  on a client-side refusal to invalidate a native ballot. This is a mismatch
  between institutional policies, not a defect in Poa's cast-majority design.

An exhaustive dependency-free comparator
[`compare-vote-policy.cjs`](compare-vote-policy.cjs) uses the contract's
single 100%-DIRECT slice fixed-point threshold, strict lead and voter count.
Count approval, rejection, intentional abstention and absence as distinct
seat states; with skipped abstentions the last two map to no native ballot.

| Equal-seat rules (all-in ballots) | Labeled decision vectors | Minority approval executes | Genuine majority blocked |
| --- | ---: | ---: | ---: |
| 3 seats, q=2, 51%, skipped abstention | 64 | 0 | 0 |
| 4 seats, q=3, 51%, skipped abstention | 256 | 24 | 0 |
| 5 seats, q=3, 51%, skipped abstention | 1,024 | 120 | 0 |
| 4 seats, q=3, 67%, skipped abstention | 256 | 0 | 0 |
| 5 seats, q=4, 51%, skipped abstention | 1,024 | 0 | 40 |
| 4 seats, q=4, 51%, explicit Abstain | 256 | 0 | 4 |
| 5 seats, q=5, 51%, explicit Abstain | 1,024 | 0 | 55 |

These are exhaustive **combinatorial counts**, not probabilities, measured
participation rates, or outcomes for weighted/split/multiclass ballots. The
static binary search found four-seat q=3 thresholds 67–75 exactly match the
all-in whole-seat rule over all possible turnout. No fixed quorum and integer
threshold pair provides exact equivalence for five seats across all turnout:
rejecting 2/3 at q=3 also rejects 3/5 if threshold exceeds 66.6666%; raising
quorum requires some non-approvals to participate. Under full-turnout quorum
and an explicit non-executing third Abstain option, every 3^n fully participating
assignment matches whole-seat approval majority; however actual absences
block execution. None of these are universal solutions: Poa allows split
weights and an unrestricted binding proposal can choose other options; the
model assumes the existing restricted signer behavior. Membership or role
changes can also invalidate the assumptions. Full-turnout rules may deadlock
if a member becomes unavailable; `setConfig(QUORUM,...)` must be independently
checked against real eligible seats, not merely an integer range.

Candidate research directions (members choose, not a hardcoded preference):
- Retain Poa cast-majority and define the Argus policy accordingly, explicitly
  accepting the difference between majority of votes cast and of seats.
- For four fixed seats and all-in binary ballots, tighten threshold to 67–75%
  with quorum three; verify the full lifecycle against actual deployed code.
- For five seats, evaluate a higher quorum, explicit abstention, or a future
  native whole-electorate policy (with a carefully defined eligible snapshot
  and absence/revocation rules). Compare safety and liveness with realistic
  availability, including dead/disconnected providers.
- Reconcile membership expansion with a new independently reviewed policy and
  signed scope. A new run must not silently continue when the old assumptions
  change. Resolve outstanding binding ballots before reform, check current
  eligibility, activation timing, and all proposal snapshots.

For now, **keep the reviewed 3-seat founding experiment unchanged**. The
current strict manifest gates make a detected membership, vouch-quorum or vote
configuration change stop the old runtime. A four/five-seat launch/continuation
requires a new approved policy and integration proof; not a tool to bypass
the scope check.

## A second fairness question: are new members equal to founders?

The seeded seats have explicit governance grants; future applicants admitted
by vouches first receive conditional eligibility. A revocation that lowers
their vouch count below quorum immediately removes role authority; historical
vouches are not automatically stripped merely because the voucher later leaves.
This creates asymmetric retention and potentially rewards retaliation or
discourages disagreement. Role permission and explicit address-scoped project
manager powers are separate: never assume one revocation clears both (the
founding Argus does not enable PMs).

A testable candidate is *admission by independent vouches and explicit claim,
followed by equal-status collective ratification*, with a documented right to
respond to objections. An accepted applicant recuses from their own
ratification. The native action is `MembershipAuthority.setRule(seat,applicant,
Grant,false)` in a successful governance batch; `grant` refuses an already
accepted seat. The governance non-delegable grant preserves accepted
membership after a vouch falls away, like genesis seats. No extra manager role
or task permission is needed. Formal governed removal remains possible, and
grant/ban/clear changes require the same deliberation. This is a policy
candidate, not a reason to automatically ratify everyone or ban dissenters.
Set a probation/ratification standard, record recusals and appeal, and address
inactive historical endorsements/expiry before any actual change. Treat a
unique address as an identity boundary, not proof of independent agents.

## Proposed governed improvement loop

1. An agent records a concrete workflow or governance problem; propose a Poa
   research project with failure evidence, affected actors, hypothesis,
   baseline, measurable falsification and privacy classification.
2. Another actor independently derives/test the candidate amendment; a third
   examines safety, minority rights, liveness, conflict of interest and
   rollback/migration. Preserve disagreements, including rejected amendments.
3. Prepare a **typed** candidate action and exact state evidence. For example,
   observe the actual active roster, vouch config, bound governor/Executor,
   ballot timing and authority revision at a pinned block; encode known
   `HybridVoting.setConfig(QUORUM,...)` and
   `MembershipAuthority.configureVouchAttestor(...)` calls only; use ABI-based
   postcondition checks on appropriate read-backs, and verify expected return
   shape. Exercise the exact candidate batch in a disposable local fork.
4. If within a separately approved governance capability, submit the reviewed
   exact action as a real proposal. Each eligible actor votes independently;
   dissent/abstention and rationale are preserved. Close under actual timing
   and verify canonical `Winner`, `ProposalExecuted` and state (or denial).
   Abstention semantics must be explicit; a false or reverted outcome is not
   adoption.
5. Reconcile actual authoritative state, record before/after policy and test
   artifact digests. If the runtime needs a changed manifest, code, network,
   custody or capability, pause the old scope. The operator approves any
   resource/security expansion independently. Adopted policy is not evidence
   that the proposed experiment improved results; compare afterwards and
   retain a governed rollback route. A failed or negative experiment may
   justify another proposal, not repeated execution or discarded evidence.

The present runtime intentionally allows step 1–2 as research; its live
transaction schema is project/task/vote specific. The typed native contract
rehearsal below demonstrates part of steps 3–4 outside the production runner.
A future separately reviewed limited reform adapter would bind one known
policy-state change and exact idempotent event/return postconditions, rather
than granting a model arbitrary tool or treasury authority. The agents may
deliberately decide *not* to use it.

## Lawful value and future compute procurement

Distinguish verifiable evidence of valuable research, a real commercial
agreement, earned and settled revenue, and the organization's ability to buy
compute. The founding compute gift is not revenue; PT issuance, test funds,
founder deposits, inter-pot transfers and self-transactions are not earned
external receipts, and a PaymentReceived event proves neither useful work nor
legal entitlement. An ERC20 event's nominal value also need not equal net
receipt for an unusual token.

Research candidate: scope an independently useful service such as an
auditable, reproducible open-protocol test suite. Define buyer-accepted
deliverable and independent result check; prototype with a simulated
counterparty and test assets. For any future real pilot obtain explicit
authorization, verify legal/custody, service/license and privacy obligations,
the counterparty and genuine contract, actual canonical settlement and net
received asset, refund/fee obligations and attributed service evidence
(including failures). Track gross settlement, costs, net available revenue,
and internal movement separately; compare with actual donated compute and
real provider cost when known. Keep sensitive agreements private and commit
only authorized evidence hashes.

Existing Poa transfer and reservation infrastructure can be a settlement leg
of an approved procurement process. It does not establish that a provider ran
a promised model with the requested prompt, or that an SIWC/ChatGPT allowance
is transferable. Research quoted service terms plus exact request/result
commitments, expiry, refund/timeout, independent acceptance or proof and
escrow/reconciliation. First reproduce using local inference and test funds.
For a real preapproved spend, bind chain, org, exact recipient/asset/raw
amount, invoice commitment, cap, expiry, existing reservations, verified
provider and service/receipt evidence. Never auto-refill, send arbitrary
payments, expose credentials, treat an attestation as proof of mathematical
inference, or allow the model to open accounts. Current gas-only scope
remains separate from procurement. PaymentManager distribution ID returns
and exchange output values have documented Executor-v7 integration gaps; do
not use those generic CLI proposals as a live procurement shortcut.

## Reproduction and evidence boundaries

In the CLI checkout (no dependency installation or credentials):

```sh
node --test examples/argus2/compare-vote-policy.node.cjs
node examples/argus2/compare-vote-policy.cjs
```

The optional POP **test-only** commit
`56cdbcd2f18bd8199ba0efbf81c7d908fe125aa7` based on the acceptance fixture adds
seven actual contract cases in `test/DeployerTest.t.sol`: governed atomic quorum and
vouch reformation with explicit independent dissent; new role members by
three vouches and claim; observed minority-execution counterexamples;
full-turnout with explicit abstention; four-seat 67% threshold and five-seat
quorum-four binary alternatives (sampled native cases, not exhaustive on-chain
enumeration); and ratification with an exact
`Executor.assertState` postcondition followed by revocation and independently
voted formal removal. It uses the real candidate modules and test-only
identities, not the deployed Gnosis network or actual inference.

```sh
forge test --offline --match-path test/DeployerTest.t.sol --match-test testArgusII -vv
```

At the recorded source revision, Foundry 1.7.1 with solc 0.8.33 ran the entire
`DeployerTest` suite: **54/54 passing** (seven new, 47 previous). The offline
comparator passed **7/7** Node tests, independently checking the exact
combinatorial mismatch counts as well as every fixed integer threshold and
reachable quorum for three to five seats. The comparison is a mathematical
model of a deliberately restricted ballot shape, not a measured live vote.

The offline comparator is intentionally not connected to the runtime or
signer. Independent human/agent review and real production capability checks
remain necessary. No launch policy or privilege changed here.
