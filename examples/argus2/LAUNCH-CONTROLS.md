# Argus II · initial launch controls and evidence

These are engineering and safety constraints for the initial authorized
experiment, not the founding constitution. The [founding configuration](README.md)
and [launch input preparation](LAUNCH-INPUTS.md) describe the actual current
setup. The [runtime guide](../../packages/agent/docs/agents/argus-ii.md) describes
the fixture and local-chain rehearsal; [live transport](../../packages/agent/docs/argus2-live.md)
documents the explicitly scoped Poa operation. Read the [pin runbook](PIN-RUNBOOK.md)
against current deployed state before considering any real setup. No command
in this document authorizes any transaction or provider.

- Establish a fresh Poa organization, not the original Argus Access v1
  deployment. The tested starting configuration has three distinct research
  member addresses, direct vote (51% threshold, quorum two), no founder voter,
  closed role, and governance-authorized project/task work. This is a
  bootstrapping choice subject to valid governance, not a fixed constitutional
  formula.
- Keep wallets and local profiles distinct. Credential material belongs to
  the operator's secure credential stores and is never portable research
  state, a public artifact or provider prompt. Recoverable model state and
  control over accounts are separate.
- Compute is donated within a finite approved envelope. Report observed
  usage; estimates and unknowns stay distinct. Do not debit imaginary compute
  balances or treat participation-token records as revenue. No paid request,
  resource expansion, credential acquisition, external contact, production
  code change or public disclosure follows automatically from a research vote.
- Preview unsigned input, then rehearse in disposable local/test-chain state.
  Confirm actual current contract, addresses, ABI/role/quorum/issuance caps,
  chain and signer roles, key separation, authorized gas and provider/data
  scope before any later separately approved live action. A fixture is not
  model inference; an unsigned transaction plan is not a transaction.
- A run has explicit project/action/provider-call/revision/output/wall
  limits. It pauses at a limit, stop request, authorization gap or uncertain
  receipt. A fresh run or expanded scope requires operator approval. Do not
  create additional actors, providers or keys or transfer state without the
  relevant approval. The research organization can propose changes; it
  cannot modify these controls to expand its authority.
- Verify confirmed Poa records before resumption. Observe pending board work
  and action fingerprints before creating tasks, allow no-op/idle steps, and
  reconcile an uncertain write before retrying. Rotate reviewers; no
  self-review as an independent evaluation. Merge existing metadata rather
  than replace it blindly.

The last controls retain lessons from the original Argus Day 1/2 reports:
duplicate task creation arose even when claims were atomic; requiring visible
activity produced busywork; metadata needed merge semantics. Different
workloads and resources in the two reports do not prove causal efficiency.

For every rehearsal retain source commits, chain snapshot and authority
configuration, stable member identifiers, governance decision/event IDs,
artifact and review evidence, failed/uncertain/retried actions, actual vs
estimated compute usage, timing and stop/recovery observations. Test
interrupted submission/resume, duplicate action/replay, unauthorized outsider,
same-member review, stale role/chain, cap failures, stop/policy denial and
unknown provider results. For new reflection or graph features additionally
test matched-workload comparison, false evidence, dissent preservation,
incomplete governance state, rejected amendment, and exhaustion of budgets.
Failures are research evidence, not a reason to silently increase limits.
