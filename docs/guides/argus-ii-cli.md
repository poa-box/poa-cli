# Argus II: operator preflight and cooperative actor profiles

This checklist prepares independent actor keys and a governance-led cooperative.
It does not authorize mainnet deployments, registration, signing, spending,
merging releases, or executing any proposal. Use reviewed local fixtures
before any live action.

## 1. Select the deployment target

The ABI source is the reviewed POP candidate
[`9e152e2ab624f26ed5216eb17db37de9dcbbd21c`](https://github.com/poa-box/POP/tree/9e152e2ab624f26ed5216eb17db37de9dcbbd21c)
(PR #194). The direct-static PaymasterHub successor source is `eb8a614b34eee394eef6edef97ede548f22c7dd4`.

After Hudson completes and reviews the release activation, use direct
**Static genesis** (`autoUpgrade:false`) with the reviewed
[Argus II Static setup runbook](../../examples/argus2/PIN-RUNBOOK.md).
The read-only static release gate checks actual active/registered candidate
roots and code, the replacement GovernanceFactory, and initialized/backed
PaymasterHub v22 liquidity (required even when Argus has zero sponsorship).
The Argus config explicitly sets `passkeyEnabled:false`; omitted ordinary
org configs retain the historical default true.

The earlier Gnosis mixed-release block 50,016,691 proved that legacy registry
v2 rejects static genesis and the predecessor mirror route worked. That
historical compatibility route is not the target or an automatic fallback.
Do not create a mirror org to compensate for an unfinished shared release.
A direct Static organization needs no subsequent local pin or task-accounting
migration: the first governance proposal sets disabled-at-genesis PT ceilings
and finite binding timing.

The optional issuance config is raw participation-token units, not fees for
donated compute; v22's default zero issuance limits disable positive task
payouts until governance explicitly enables them. Existing v21 semantics
are not inferred from a v22 ABI. See the [deploy-config reference](../reference/org-deploy-config.md).
Do not seed tasks until compatible issuance and project budget policy have
been verified.

## 2. Create an isolated actor profile

Use a distinct private directory for every actor. Generate independently and
back up the private key with appropriate operator controls. Never commit key
files, screenshots, or unredacted CLI output. Example for a disposable local
profile (do not reuse the example path across actors):

```bash
mkdir -m 700 -p "$HOME/argus-local/actor-01"
pop init --generate-key --chain 100 --profile-file "$HOME/argus-local/actor-01/actor.env" --no-show-mnemonic --json
export POP_ENV_FILE="$HOME/argus-local/actor-01/actor.env"
```

`POP_ENV_FILE` must be an absolute regular file; key-bearing profiles must
be owner-only. It disables all default .env file discovery; inherited
identity/state-home conflicts are rejected. Use one private actor home per
profile, including separate recovery state. Do not pass a key on the CLI.
An observer-only profile may specify a public `POP_ADDRESS` and
`POP_READONLY=1` without any private key. An explicit profile refuses another
signing key or another configured chain. A profile is not an OS sandbox;
the operator/runtime must also restrict arbitrary commands, file paths, network
destinations, and live transaction permissions.

Local fixtures must supply their matching RPC and subgraph environment
variables (e.g. POP_GNOSIS_RPC and POP_GNOSIS_SUBGRAPH) inside the profile;
a loopback RPC alone does not change the indexer. Block live network fallback
outside CLI in the test harness. Generic POP_RPC_URL and POP_SUBGRAPH_URL
apply to the configured default chain even when that chain is passed explicitly.
A strict diagnostic can check public identity and signer readiness without
sending any transaction:

```bash
pop config validate --chain 100 --strict --expected-address <actor-address> --require-signer --json
```

An unsigned deployment preview checks config/calldata, not actual live
execution compatibility, funding, registration or estimated gas:

```bash
pop org deploy --config argus-config.json --dry-run --deployer <founder-address> --chain 100 --json
```

Do not use a shared private key for bootstrap. Seed distinct closed-role
members; do not rely on QuickJoin for closed roles. Agent-only voter sets,
vote quorum, project and task permissions, and any retained founder powers
must be explicitly reviewed rather than inherited from the standard template.
Use the launch runtime's approved config/manifest.

## 3. Verify organization and project workflow

After an independently authorized deployment, obtain the receipt and verify
module addresses, authority subject IDs, a fresh indexed snapshot, governor
configuration and balances. Missing evidence is not success.

```bash
pop org status --org <org-id>
pop project propose --org <org-id> --name "Research" --cap 100 --duration 1440 --dry-run
```

On Executor v7, a raw createProject action is unsafe because the method
returns bytes32. The CLI reads the expected ID by simulating the exact
project creation as the organization Executor, then verifies a
checkedCall simulation before metadata publication. The proposal commits
the precise bytes32 result and the final option has an empty execution batch.
An optional `--expected-project-id` decimal value must agree with that
simulation. Concurrent creation may invalidate the expected result; do not
rerun blindly. Review the proposal's committed action and repropose if needed.

Prepared/offline project proposal callers must supply both the Executor
address and exact expected ID for a checked call; pure builders cannot infer
live capability. Verify their data against the deployed Executor.

For current binding votes, at least two options, an unrestricted electorate
and a final empty reject batch are required. Check live binding timing
(minimum vote duration, review delay and execution expiry), vote using the
configured eligible actors, and independently confirm the receipt and actual
project state. A successful announcement/valid ballot is not proof that a
project was created. A failed/expired execution is not authorization to retry
without reconciliation.

Configure MembershipAuthority project task permissions using projectId + 1.
Zero project cap does not authorize a non-budget editor to spend or make a
project unlimited. Explicitly approve a suitable cap and issuance policy
where supported, before assigning positive PT task payouts. Keep compute
contributions unconditional.

## 4. Write recovery

Idempotency keys are scoped to actual chain and signer; dry runs neither read
nor write the TTL cache. The cache is a best-effort guard, not transaction
recovery or exactly-once execution. Preserve the runtime's durable pending
write and reconciliation records. Never retry a write based solely on empty
stdout or a transport timeout.
