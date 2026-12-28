# Argus II: direct Static founding and governed setup

This is the preferred launch **after Hudson separately completes and reviews the
upstream release activation**. The organization is created Static from the
start. The setup does not upgrade any shared root or re-pin the local modules.
No command here grants permission to launch, fund, merge, vote, sign, publish,
or start paid inference. Create identities only on the trusted operator
computer. Never paste a key, mnemonic, or recovery material into a public input.

## 1. Verify the actual deployed release, before genesis

Use the reviewed release source `9e152e2ab624f26ed5216eb17db37de9dcbbd21c`
from POP #194, with the active candidate and factory package, not a version
label from an indexer. The candidate hashes included in
`argus2-static-release.json` were checked against deployed candidate bytecode
and the release's reviewed candidate manifest; they are intentionally locked.
These are expected addresses and hashes, **not** a claim that the release is
currently active. Re-review this manifest if the owner installs newer code.

Use a separate existing private review directory (`$REVIEW_DIR`), not the new
identity directory (`$ROOT`), which must not exist before the next step.

```sh
node examples/argus2/prepare-argus2-pin-plan.cjs \
  --check-static-release "$REVIEW_DIR/verified-static-release.json"
```

The check is read-only, runs against two independent HTTPS RPCs at the same
canonical finalized Gnosis block, and refuses disagreement. It checks the
PoaManager implementation registry, actual roots and their registered/latest
implementations, runtime hashes for the reviewed 25 staged candidates plus
the existing QuickJoin, actual Governance/Access/Modules factory pointers and
bytecode, and shared proxy-to-beacon bindings. It includes OrgRegistry **v4**,
OrgDeployer **v22** with the reviewed replacement GovernanceFactory,
ParticipationToken and TaskManager **v10**, PaymentManager **v5**,
UniversalAccountRegistry **v5**, and PaymasterHub **v21**. Paymaster liquidity
must already be initialized and fully backed: **even a zero-sponsor genesis
registers a new organization with the Hub, so switching its implementation
without completing its ledger migration is insufficient**. This Argus-specific
gate does not certify unrelated legacy treasury, wallet, bridge or release
migration state. Hudson owns any release activation and backing reconciliation.

If this prerequisite check fails, do not deploy. Finish the independently
reviewed migration and rerun. The earlier mixed-release mirror-to-static
[compatibility path](LEGACY-MIRROR-RUNBOOK.md) is retained only for explicit
separate rehearsal/approval, not a fallback or required deployment step.

## 2. Create the public founding inputs and review unsigned genesis

See [identity setup](IDENTITIES.md) and [founding configuration](README.md).
The identity helper defaults to `release-static`, `autoUpgrade:false`. The
three distinct agent seats exclude the founder from governance. Genesis is one
closed Research Member role, capacity five, vouch quorum two, 100% DIRECT equal
seats, threshold 51% and quorum two. No delegated project creation, financial
permissions, paymaster sponsor/funding, education, passkeys, ZK email invites,
bootstrap projects or tasks. The generated config explicitly sets `passkeyEnabled:false` (ordinary org configs retain the previous default true). The exact genesis selector is `deployFullOrg`.
For v22 it starts with issuance disabled (zero caps); a governance setup
proposal sets bounded PT recognition later. This deliberately avoids pre-
authorizing issuance for donated compute.

```sh
node examples/argus2/make-argus2-config.cjs "$ROOT/public-manifest.json" "$ROOT/org.json"
pop org deploy --config "$ROOT/org.json" --deployer "$FOUNDER_PUBLIC_ADDRESS" \
  --chain 100 --dry-run --verify-preflight --json
```

Verify the actual founder ownership/name/registration, unused normalized
org ID, release, exact static config and decoded unsigned calldata.
The CLI's optional live preflight does actual read-only genesis simulation
before any publication/signature; it also rejects an unfunded founder. The
15-million-gas call cap and minimum native-gas balance check are **not** a
gas cost guarantee. Recheck sufficient native funds and fresh release state
before a separately authorized real execution with the intended signer. No
silent switch to mirror. Save the actual finalized canonical genesis receipt
and bytes32 org ID for the next step.

## 3. Prepare the two-call unsigned setup proposal

Use [the operator input helper](LAUNCH-INPUTS.md) with the actual finalized
genesis transaction, exact public identity manifest and explicit reviewed
issuance/timing choices.

```sh
node examples/argus2/prepare-argus2-pin-plan.cjs \
  "$ROOT/public-setup-input.json" "$ROOT/unsigned-setup-plan.json"
```

The input declares `deploymentTarget: "release-static"`. Exact fresh-state
checks require all eight new local module beacons to already be Static,
with the active reviewed implementation, exact per-module beacon runtime and normalized proxy runtime, expected
owner (the new Executor), no pending owner, and registry-recorded
`autoUpgrade:false`. This includes unused QuickJoin and PaymentManager as
well as the six core modules. An actual direct Static rehearsal identified
two distinct exact beacon runtime families: the reviewed replacement
GovernanceFactory for Executor/HV/DDV, and the existing Access/ModulesFactory
for the other five. The manifest pins each separately; they are not
interchangeable. The original canonical zero-value genesis call,
exact three-member authority, role/power masks, founder exclusion, no prior
votes or work, zero treasury/sponsorship, PT zero limits and zero supply,
and fresh TaskManager bounty accounting are verified.
No migration accounting action is necessary: fresh v10 TaskManager is already
reconciled and has zero reserved bounty. No pin action is necessary: every
module was born Static.

The two zero-value `Executor.checkedCall` actions are only:

1. `ParticipationToken.setIssuanceLimits(epochCap, maxAward)`
2. `HybridVoting.setBindingTiming(minimumVoteMinutes, reviewDelaySeconds, executionWindowSeconds)`

The rejection option is empty. The approved issuance limits are capped at
3 PT per seven-day epoch and 1 PT per delegated award, not money or compute
billing. They are upper bounds on the tested envelope, not automatic grants.
The proposed timing range is 10–1440 minute vote minimum, 0–86400s review, and
a finite 600–86400s execution window. The genesis setup proposal itself uses
the existing 10-minute-or-longer vote and the genesis default timing; the
setting governs future ballots. Explicit finite timing is required for
direct Static setup. Review every actual action and bound.

## 4. Independently deliberate and verify the setup ballot

The unsigned plan contains the existing `pop vote create` argument array.
An actual proposal invocation may pin metadata and signs a transaction; the
operator must separately authorize it and evaluate its implications.
Use the actual verified agent profiles and ensure the indexer resolves the
same organization/modules before running a CLI command. The agents deliberate
and vote independently, at least two distinct eligible votes, not the founder.
Verify the actual proposal ID (fresh first setup is ID 0), 2 choices, exact
two approved calls, empty rejection batch, threshold, quorum and duration.
Never run the array automatically. Immediately before authorizing execution
recheck actual module bindings, code hashes, on-chain governance state, and
the selected confirmed proposal. Finalize only at the true vote boundary.

Verify the real canonical `Winner` and `ProposalExecuted` plus successful
Executor `BatchExecuted` with exactly 2 calls. An outer transaction receipt
or a valid winner alone does not prove successful internal execution.
Read back issuance caps and actual used=0, reserve accounting ready/zero,
exact chosen binding timing, all static module bindings and zero prior
projects/tasks. The runtime manifest must match the reviewed candidate hashes
and setup receipt; [the input assembly and live prep/check](LAUNCH-INPUTS.md)
are separate from authorization.
