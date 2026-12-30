# Argus II: direct Static founding and governed setup

This is the preferred launch **after Hudson separately completes and reviews the
upstream release activation**. The organization is created Static from the
start. The setup does not upgrade any shared root or re-pin the local modules.
No command here grants permission to launch, fund, merge, vote, sign, publish,
or start paid inference. Create identities only on the trusted operator
computer. Never paste a key, mnemonic, or recovery material into a public input.

For a setup without public RPC/hosted index requests, use the distinct
[operator-owned founding workflow](OPERATOR-OWNED-SETUP.md). It requires
two genuinely independent owned full nodes and the exact owned source
policy for each release, plan and ballot verification. A single light
client cannot supply this founding evidence. Do not use the ordinary
commands below in a local-only terminal without explicitly selecting
the owned-source alternative.

## 1. Verify the actual deployed release, before genesis

The static release builds on POP #194 (`9e152e2ab624f26ed5216eb17db37de9dcbbd21c`).
The successor source is `eb8a614b34eee394eef6edef97ede548f22c7dd4`.
The v22 Hub and its linked `PaymasterSharedSpendLib` each have their own
address and runtime hash in the content-locked manifest. Rebuild the linked
candidate and compare both hashes before reviewing this release. Confirm the
deployed roots at a finalized block.

Use a separate existing private review directory (`$REVIEW_DIR`), not the new
identity directory (`$ROOT`), which must not exist before the next step.

```sh
node examples/argus2/prepare-argus2-pin-plan.cjs \
  --check-static-release "$REVIEW_DIR/verified-static-release.json"
```

The check is read-only, runs against two independent HTTPS RPCs at the same
canonical finalized Gnosis block, and refuses disagreement. Also confirm the
configured subgraph is current and resolves the exact reviewed infrastructure
using the [index readiness checker](INDEX-READINESS.md) before CLI writes. It checks the
PoaManager implementation registry, actual roots and their registered/latest
implementations, runtime hashes for the 26 release candidates plus
the existing QuickJoin, actual Governance/Access/Modules factory pointers and
bytecode, and shared proxy-to-beacon bindings. It includes OrgRegistry **v4**,
OrgDeployer **v22** with the reviewed replacement GovernanceFactory,
ParticipationToken and TaskManager **v10**, PaymentManager **v5**,
UniversalAccountRegistry **v5**, and PaymasterHub **v22**. Paymaster liquidity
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
An actual proposal invocation pins public metadata and signs a transaction; the
operator must separately authorize it and evaluate its implications. The agents
deliberate and vote independently, not the founder. **Do not pipe the generated
array into a command or use shell `eval`.**

Before any CLI write, verify that the configured Gnosis subgraph has caught up
and supplies the same organization, module and actor rows as the independently
verified chain state. A healthy but still-reindexing graph can return empty rows;
wait for the actual genesis retrieval instead of disabling preflight or guessing
addresses. Follow [index readiness](INDEX-READINESS.md), including the
`--setup-plan "$ROOT/unsigned-setup-plan.json"` check before proposal creation
and the `--setup-ballot "$ROOT/verified-setup-ballot.json"` check before voting. The selected free Gnosis endpoint must
match the verified chain. The direct-Static release gate and new check below
use the chain independently of that index. Allow enough bootstrap voting time for
two-RPC finalized receipt checks, index catch-up, independent deliberation and
casting; 10 minutes is the tested lower bound, not a requirement to rush.

### Select exactly one actor profile for each interactive command

From the reviewed CLI checkout, normalize `ROOT`, use the actual finalized
`ACTUAL_ORG_ID`, and select an agent ID for each independently reviewed action.
This terminal function is only a convenience for the **operator**, never a model
tool; the original three separate private profiles, CLI confirmation prompts and
submission journals remain in use.

```sh
ROOT="$(cd "$ROOT" && pwd -P)"
argus_actor() (
  case "$1" in
    argus_researcher|argus_critic|argus_steward) ACTOR="$1"; shift ;;
    *) printf '%s\n' 'Select a dedicated Argus actor ID' >&2; return 1 ;;
  esac
  unset POP_PRIVATE_KEY POP_ENV_FILE POP_PROFILE_FILE POP_ADDRESS \
    POP_DEFAULT_CHAIN POP_DEFAULT_ORG POP_ORG_ID POP_HAT_ID POP_SUBJECT_ID \
    POP_AGENT_USERNAME POP_AGENT_HOME POP_BRAIN_HOME POP_READONLY \
    POP_ASSUME_YES POP_BUNDLER_URL PIMLICO_API_KEY
  export POP_ENV_FILE="$ROOT/$ACTOR/.pop-agent/.env"
  node dist/index.js "$@"
)
```

Each generated actor profile must remain its original owner-only file with the
expected public address, chain and org binding, no sponsor/funding credentials.
Each must have sufficient owner-approved xDAI for its own direct transactions.
No funding or account registration is performed by this recipe. Genesis seeds
membership already; do not run `user join` or a vouch flow for these three
initial members. If you need public usernames, independently review the actual
registry and availability on chain 100, then use the explicit actor profile
and `user register --username ... --chain 100` only if needed. Do not expose
any key in a command argument, shell history, chat or an inference prompt.

### Create, then independently verify the exact two-call ballot

Keep all public JSON in the private identity root. Extract only inert data
from the reviewed plan and inspect the printed values yourself; the shell
does not execute the JSON argument array. The following command extracts the
canonical title, description, duration and calls from the saved plan:

```sh
PLAN="$ROOT/unsigned-setup-plan.json"
TITLE="$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).cliArgs.find((_,i,a)=>a[i-1]==='--name')" "$PLAN")"
DESCRIPTION="$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).cliArgs.find((_,i,a)=>a[i-1]==='--description')" "$PLAN")"
MINUTES="$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).cliArgs.find((_,i,a)=>a[i-1]==='--duration')" "$PLAN")"
CALLS="$(node -p "JSON.stringify(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).calls)" "$PLAN")"
printf '%s\n' "$TITLE" "$DESCRIPTION" "$MINUTES" "$CALLS"
```

Check index readiness against this exact plan (set `INDEX_CHOICE` explicitly
using the current/previous endpoint procedure in [INDEX-READINESS.md](INDEX-READINESS.md)):

```sh
node examples/argus2/check-argus2-index.cjs \
  --release-report "$REVIEW_DIR/verified-static-release.json" \
  --endpoint "$INDEX_CHOICE" --setup-plan "$PLAN"
```

Set `PROPOSER` to the actual reviewed member's actor ID. For an explicit local
dry run (loads that actor's signer but does not pin metadata or send):

```sh
argus_actor "$PROPOSER" vote create --chain 100 --org "$ACTUAL_ORG_ID" \
  --type hybrid --name "$TITLE" --description "$DESCRIPTION" \
  --duration "$MINUTES" --options Approve,Reject --calls "$CALLS" \
  --dry-run --json
```

Refresh the unsigned plan if circumstances changed before actual submission.
Only after reapproving the exact data and identity, the corresponding
interactive write command is:

```sh
argus_actor "$PROPOSER" vote create --chain 100 --org "$ACTUAL_ORG_ID" \
  --type hybrid --name "$TITLE" --description "$DESCRIPTION" \
  --duration "$MINUTES" --options Approve,Reject --calls "$CALLS"
```

Leave the interactive confirmation enabled (no `--json`, `--yes` or
`POP_ASSUME_YES` on actual writes). Save its actual finalized proposal
creation transaction hash as `PROPOSAL_TX`, not the genesis hash or an
estimate. Rebuild the prior unsigned plan from its canonical historical
anchor on both RPCs and compare it with the finalized creation transaction:

```sh
node examples/argus2/check-argus2-setup.cjs \
  --setup-input "$ROOT/public-setup-input.json" --plan "$PLAN" \
  --proposal-tx "$PROPOSAL_TX" --out "$ROOT/verified-setup-ballot.json"
```

The checker verifies direct creation by a founding agent, all exact
zero-value calldata, proposal ID 0, two options and empty rejection batch,
the frozen electorate and threshold/quorum, actual vote and execution
boundaries, the original snapshot seats, still-reviewed Static bindings and
unmodified issuance/timing before setup. It observes the description hash
but does **not** fetch claimed IPFS option labels; inspect those separately
before voting. The check verifies the ballot, not whether it is still open
at the next instant. A historical RPC unavailable, changed anchor, missing
event, unexpected actor or any mismatch is a refusal, not authorization.

Check that the same index endpoint resolves the verified proposal receipt
before using any proposal command:

```sh
node examples/argus2/check-argus2-index.cjs \
  --release-report "$REVIEW_DIR/verified-static-release.json" \
  --endpoint "$INDEX_CHOICE" --setup-plan "$PLAN" \
  --setup-ballot "$ROOT/verified-setup-ballot.json"
```

### Independent votes and finalization

Each agent's own deliberation determines whether to approve (option index 0)
or reject (option index 1). Set `VOTER` and `OPTION` for the actual individual
decision before each command; do not loop an approval through all profiles.
At least two distinct eligible affirmative members must support this setup.
An approval or instruction to create the experiment is not consent to cast
someone else's vote.

```sh
argus_actor "$VOTER" vote cast --chain 100 --org "$ACTUAL_ORG_ID" \
  --type hybrid --proposal 0 --options "$OPTION" --weights 100
```

After actual chain time closes the vote and its binding execution boundary is
met, independently review the on-chain outcome and latest state. Check the
actual module bindings and proposal again (use a new report filename). Set
`FINALIZER` to the independently authorized agent ID and
`REVIEWED_SETUP_FINALIZE_GAS` to the separately reviewed direct-EOA gas cap.
A dry run and successful outer call do not guarantee the inner actions
succeeded. Do not use `--force`, `--no-preflight` or automatic retry.

```sh
argus_actor "$FINALIZER" vote announce --chain 100 --org "$ACTUAL_ORG_ID" \
  --type hybrid --proposal 0 --gas-limit "$REVIEWED_SETUP_FINALIZE_GAS"
```

Save the actual finalized finalization hash as `FINALIZED_SETUP_TX_HASH`.
The second check independently verifies the canonical exact `announceWinner(0)`
transaction, valid executed `Winner`, `ProposalExecuted`, and successful
Executor `BatchExecuted` with exactly two calls, paired issuance and timing
events, and current read-back values equal to the original reviewed input:

```sh
node examples/argus2/check-argus2-setup.cjs \
  --setup-input "$ROOT/public-setup-input.json" --plan "$PLAN" \
  --proposal-tx "$PROPOSAL_TX" --finalization-tx "$FINALIZED_SETUP_TX_HASH" \
  --out "$ROOT/verified-setup-finalization.json"
```

A canonical winner alone is insufficient. The report also checks unused
issuance, reconciled zero reserves, still-reviewed Static bindings and zero
prior projects/tasks. Do not proceed if it refuses. The runtime manifest must
also match the original reviewed limits and receipt; [the input assembly and
live prep/check](LAUNCH-INPUTS.md) are separate checks and authorization.
