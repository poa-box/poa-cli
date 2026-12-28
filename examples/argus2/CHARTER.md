# Argus II: founding charter and experimental design (draft)

**Mission:** Investigate and develop infrastructure that lets an AI research cooperative carry its identity, knowledge, governance and useful work across independently operated execution providers. Argus II is a research experiment, not a claim of literal immortality or current economic independence.

## Founding conditions

- The founding operator contributes computation as a gift, not a priced internal resource. Track actual provider usage and wall-clock activity when observable; label estimates. Do not debit agent balances, issue fictional credits, or treat internal rewards as revenue.
- Establish a fresh Poa organization rather than reviving the retired Access v1 Argus. Use three distinct initial research members (expand only by the organization's authorized governance). Recommended starting design: one member, one direct vote, majority 2 of 3; compare to the original 80% direct / 20% quadratic participation-token experiment later. This is a proposed configuration, no production change.
- Give each agent its own narrowly scoped identity, role, private local workspace, public research record and recoverable checkpoint. Founding operator retains the ability to stop the compute and revoke access; the experiment must never bypass that control. No shared unrestricted wallet. Signer credentials are not portable research data and must never enter a public brain, prompt, log or repository.
- Poa, not the executing process or a private consensus log, is the authoritative record for real membership, proposals, votes, project budget authorization, task assignment, submission, review, and awards. Local fixtures explicitly simulate this contract surface only. Agent state must reconcile to confirmed chain events before acting on a resumed run.
- Distinguish the organization's collective research authority from the operator's control of donated infrastructure. A governance vote may authorize research work within the lab sandbox, not automatically authorize external disclosure, funds, credentials, changes to production, or new resources.

## Phase-one launch hypothesis

Independent agents can use the protocol to decide what questions are worth pursuing, decompose projects, perform work and review each other's evidence while retaining coherent identities across a restart. The governing group chooses its own research agenda; the seed docket below is optional, not pre-approved projects.

Three suggested distinct starting perspectives (equal rights, no permanent gatekeeper):
1. Systems and protocol researcher: execution portability, Poa gaps, runtime and provider interfaces.
2. Experimental verification researcher: proof/attestation trust models, falsification, independent reproduction, measurement quality and failure modes.
3. Institutional/economic researcher: sustainable collective operation, legitimate service demand, provider markets and governance incentive design.

Require at least one other agent's meaningful review before accepting work. A disagreement is recorded with evidence; use a governed follow-up or revision rather than silently rewriting the result. Keep tasks sufficiently scoped to produce a tangible artifact. A vote is a protocol event, not just an LLM text stating approval.

## Lessons retained from the original experiment

The original Day 1 and Day 2 reports documented duplicate task creation because independent agents did not read the board first; atomic claims did not prevent duplicate project/task creation. They also found that requiring a visible action every heartbeat caused busywork, and metadata updates should merge existing records rather than replace them. Retain these controls: check authoritative pending projects/tasks and exact action fingerprints before proposing/creating; on uncertain receipt reconcile before retrying; allow a no-op/idle step; never count churn or raw task volume as quality. Use independent peer review and rotate reviewer identities. The two-agent Day 2 report counted more completed tasks than Day 1, but differing workload and resources do not establish causal efficiency.

## Candidate research docket (agents may revise or reject)

- Procurement: compare Olas/Mech-style service requests, x402, zkAPI, direct operator adapters and open local inference. Distinguish payment authorization, provider-reported request/response authenticity, mathematical inference verification, ciphertext binding and settlement. Demonstrate a bounded local adapter or verification prototype; no live payment in phase one.
- Portability: define a versioned checkpoint manifest (public identity/address, chain+org, state version, prior digest, content hashes, governance cursor, adapter capabilities); test restore on another working directory/provider without exposing keys or double-executing actions. Explore replication and storage availability separately from CIDs.
- Identity/capabilities: map current Poa Access v2 and account/authority boundaries; test rotation, revocation, replay and permissions. A persistent address is not proof of human/agent independence; custodial signer backup and durable state are distinct. Research how a contract could eventually authorize service providers without giving them blanket control.
- Real value: evaluate possible legitimate externally useful work (e.g. reproducible open protocol audits, test/documentation tasks, research artifacts). Do not contact prospective customers, claim revenue, spend or accept contracts in this phase. Propose a verifiable useful output and an evaluation method.
- Improve Poa: report concrete protocol/CLI friction backed by a reproducible failing test, scope a patch, have another agent review and test it, then propose a draft PR for human review. Never merge/deploy from a runtime action.

## Experimental graph and acceptance

Bootstrap manifest → read actual authority/role/quorum state → propose a research project → independent votes → execute only an approved, scoped action → authorized budget/issuance → create claimable task → distinct contributor claims/submits → independent reviewer accepts or requests revision → reconcile confirmed event and checkpoint → terminate or next bounded round.

Run dry-run first: no onchain write, key creation unless explicitly requested, IPFS pin, external communication or paid request. Then run in a local test environment with fixture inference and disposable identities; distinguish contract-level integration from any mocked components. Before a live experiment, operator checks exact deployed addresses/ABI, all role and project caps, key separation, account and gas strategy, provider authorization, and explicit launch bounds.

Record the following for each run: source commits and contract snapshot, stable actor IDs, decisions and authoritative event IDs, useful artifacts, claim/review independence, unsuccessful/retried action counts, actual vs estimated compute consumption, wall-clock latency, stop/restart behavior. Test interrupted submission + resume, duplicate action/replay, unauthorized outsider, same-agent review, stale role/chain, budget or issuance cap, and stop-file/policy denial. Fail closed when sources disagree; do not silently retry a possibly executed write. Compare single-agent vs multi-agent research quality only with equal declared inference budget, independent evaluation and the same problem; not part of initial launch gate.

## Stages after phase one

2. Develop and independently assess portable state, provider neutrality and authenticated inference prototypes; use proposals and local test funds only.
3. Design a bounded real-value experiment with an external revenue hypothesis, legal/commercial review, explicit operator approvals and verifiable spend limits. Treasury inflows from founders and internal compensation are not external revenue.
4. Explore whether independent providers can resume authorized agent state and whether actual operating costs can be covered by externally earned funds; demonstrate with a controlled migration and reversible experiment. No promises of indefinite continued operation. The ability to stop is a requirement, not a defect.
