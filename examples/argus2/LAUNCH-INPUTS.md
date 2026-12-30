# Local Argus II operator input assembly

The operator helper only assembles the two strict input JSON files used by
the read-only Static setup planner and live scope preparer. It is **not** a deployment,
key-creation, signing, funding, receipt verification or authorization tool.
It makes no network calls and does not open or check the existence of any
actor profile or credential. It prints an unverified local-input status,
never an execution approval digest.

Use the reviewed direct Static Gnosis founding path after independently approved
release activation described in the [founding configuration](README.md) and
[Static setup runbook](PIN-RUNBOOK.md). The old mirror input/plan remains an explicit compatibility path only. The owner
must approve each actual setup transaction, and independently verify actual
code/source, governance effects, balances and receipts.

## 1. Verify the local identity manifests

On the trusted operator computer, the existing identity setup flow creates
an owner-only root containing `public-manifest.json` and
`runtime-config.json`. The new helper reads precisely these two files and
checks that the three public addresses match the expected actor IDs/order,
the founder is distinct, and the organization name and runtime configuration
agree, including the exact graph/brain/research-tools recipe `{version:1,brainMemoryVersion:1,researchToolsVersion:1}` for new direct Static launches. Explicit legacy mirror identities retain the older graphless configuration. It does not inspect private keys.

Use normalized **absolute, real paths** (e.g. `ROOT="$(cd "$ROOT" && pwd -P)"`).
The root, state and output parent directories must be owner-only, and input
JSON files must be private, small, regular nonsymlink/nonhardlinked files.
All output files are exclusively created with mode 0600; choose a new
destination if one already exists. Keep outputs private even though the pin
input contains public identifiers, because the live seed contains local
profile path references.

## 2. Assemble the unsigned Static setup input

After the separately approved direct Static genesis, obtain its **actual finalized**
transaction hash and bytes32 organization ID. Supply them explicitly along
with the reviewed desired participation issuance limits and governance timing
values. The helper does not independently prove that the supplied hashes
are canonical or successful. It compares the explicitly supplied org ID to the
canonical core derivation of the selected manifest name, so another organization
with the same members cannot silently be substituted.

Set each shell variable below to the actual reviewed value; **there are no
default authorization amounts or suggested production fee values**.

```sh
node examples/argus2/prepare-argus2-launch-input.mjs setup \
  --identity-root "$ROOT" \
  --org-id "$ACTUAL_ORG_ID" \
  --genesis-tx-hash "$FINALIZED_GENESIS_TX_HASH" \
  --bootstrap-vote-minutes "$REVIEWED_BOOTSTRAP_MINUTES" \
  --epoch-cap-raw "$REVIEWED_EPOCH_PT_RAW" \
  --max-award-raw "$REVIEWED_MAX_AWARD_PT_RAW" \
  --min-vote-minutes "$REVIEWED_MIN_VOTE_MINUTES" \
  --review-delay-seconds "$REVIEWED_REVIEW_DELAY_SECONDS" \
  --execution-window-seconds "$REVIEWED_EXECUTION_WINDOW_SECONDS" \
  --out "$ROOT/public-setup-input.json"
```

The expected charter fields (Research Member, threshold 51, capacity 5,
vouch quorum 2) match the existing founding config and pin planner. They
are **expected** rather than observed contract state. The issuance and
timing values are explicitly chosen within the tested envelope, never
silently inferred from the current chain.

Then run the **separate read-only** Static setup planner, which must observe and
verify the actual finalized genesis, exact modules, fresh role/governance
state and reviewed release before it produces an unsigned proposal:

```sh
node examples/argus2/prepare-argus2-pin-plan.cjs \
  "$ROOT/public-setup-input.json" "$ROOT/unsigned-setup-plan.json"
```

Do not proceed if that verification fails. Review the exact unsigned
proposal and its consequences. Follow the [interactive actor-profile commands
and independent ballot/finalization checks](PIN-RUNBOOK.md) in the Static
runbook. Any actual submission, voting or finalization remains under separate
authorization.

## 3. Assemble the live seed after verified setup execution

Initialize a **fresh** runtime state from the same identity runtime
configuration before any research inference:

```sh
node packages/agent/scripts/argus2/cli.mjs init \
  --state "$STATE" --config "$ROOT/runtime-config.json" \
  --corpus-manifest examples/argus2/public-research/manifest.json
```

The corpus flag is optional. The output seed never contains the corpus,
research context, a private key or an authorization digest. The later
live manifest binds the actual checkpoint configuration hash, including
any corpus and the exact graph, brain and research-tools configuration.

After the independently authorized and successfully finalized two-call setup
ballot (proposal ID 0), run the exact read-only
`check-argus2-setup.cjs --setup-input ... --plan ... --proposal-tx ...
--finalization-tx ... --out ...` verification in the
[Static runbook](PIN-RUNBOOK.md). It reconstructs the historical fresh-state
plan from both RPCs, compares the actual creation calldata and execution
effects to your original selected input and checks current state. Do not use
the seed helper to skip that review. Supply the one real verified finalization
transaction hash.
The direct Static path requires exactly one such hash, not a six-pin migration.
The separate legacy mirror compatibility path permits 1–8 in proposal order. The helper checks syntax/uniqueness and
matches the prior setup input identities and planned issuance limits; it
cannot determine finalization or transaction order offline.

```sh
node examples/argus2/prepare-argus2-launch-input.mjs live-seed \
  --identity-root "$ROOT" --state "$STATE" \
  --setup-input "$ROOT/public-setup-input.json" \
  --registry "$REVIEWED_ACTUAL_REGISTRY_ADDRESS" \
  --rpc "$REVIEWED_ROOT_HTTPS_RPC" \
  --setup-finalization "$FINALIZED_SETUP_TX_HASH" \
  --not-before-ms "$APPROVED_START_UNIX_MS" \
  --expires-at-ms "$APPROVED_EXPIRY_UNIX_MS" \
  --task-payout-raw "$APPROVED_TASK_PT_RAW" \
  --max-tx-gas "$APPROVED_MAX_TX_GAS" \
  --vote-execute-gas "$APPROVED_FINALIZE_GAS" \
  --max-fee-per-gas-wei "$APPROVED_MAX_FEE_WEI" \
  --max-priority-fee-per-gas-wei "$APPROVED_PRIORITY_FEE_WEI" \
  --max-total-gas-wei "$APPROVED_TOTAL_NATIVE_WEI" \
  --max-actor-gas-wei "$APPROVED_PER_ACTOR_NATIVE_WEI" \
  --confirmations "$APPROVED_CONFIRMATIONS" \
  --out "$ROOT/live-seed.json"
```

Use real Unix epoch **milliseconds** for the launch window (positive,
at most 24 hours, no crossing the planned seven-day issuance epoch). The
read-only prep command additionally checks current time and actual on-chain
epoch. The helper can assemble a future-window seed but never authorizes
it. Gas limit fields are gas units; fee fields are native wei per gas;
total/per-actor gas budgets are native wei. Participation reward fields
are raw PT units (18 decimals), never prices for donated compute. Choose
all values only after reviewing the actual fork measurements and balances.
The helper rejects values outside the tested envelope, inconsistent
issuance/award caps, and an actor cap too small to reserve even one of the
explicitly capped finalizations. It does not prove a complete future
campaign is affordable.

Action and project caps come from the exact matching, fresh checkpoint.
Profile path strings follow the identity helper layout
`ROOT/<actor-id>/.pop-agent/.env`. Profiles themselves are not read,
created, validated or modified; the later authorized signer independently
validates their owner, permissions, identity, chain and org binding.

## 4. Perform the actual read-only scope verification and independent review

```sh
node packages/agent/scripts/argus2/live-cli.mjs prepare \
  --state "$STATE" --seed "$ROOT/live-seed.json" --out "$ROOT/live-manifest.json"
node packages/agent/scripts/argus2/live-cli.mjs check \
  --state "$STATE" --manifest "$ROOT/live-manifest.json"
```

Those commands must derive the actual genesis hash, contract bindings/code
hashes, actor nonces, finalized setup receipts, issuance state and other
postconditions. Compare actual observed issuance, timing and setup proposal
effects against the reviewed setup input; do not rely solely on a passing check.
Neither this assembly helper nor successful read-only preparation proves
independently reviewed source identity. Follow the
[experimental live transport guide](../../packages/agent/docs/argus2-live.md)
and separately review/authorize the exact manifest, expenditure and
inference provider. This helper never invokes `run`, clears STOP, or
substitutes an inferred signer.

Test locally with:

```sh
node --test examples/argus2/prepare-argus2-launch-input.node.mjs
```

Tests use synthetic public identities/hashes and deliberately absent actor
profiles, verify exact downstream shapes, and prevent network access. They
are not evidence of any actual user deployment or receipt.

## Owned-source v2 launch seed (local, no hand edits)

Run the independent owned-node release, setup-plan, ballot, and finalization
checks in [OPERATOR-OWNED-SETUP.md](OPERATOR-OWNED-SETUP.md). Create a fresh
owned release report **after** setup finalization, using the same two-source
policy. Keep the generated JSON files on the operator's private filesystem.
The independent finalization report must contain an actual matching transaction
index from the transaction and receipt; the seed helper never invents one.

Explicitly choose one routine transport, using the exact reviewed socket.
The light client is not an appropriate substitute for the full node used to
found the organization (the founding transaction may need 15M gas).
For the reviewed local-full source with id `owned-a` (matching the runbook example):

```sh
umask 077
printf '%s\n' '{"mode":"local-full","provenance":"operator-owned:owned-a"}' > "$REVIEW_DIR/transport.json"
RPC=http://127.0.0.1:18545/  # Replace with the exact owned-a endpoint in your reviewed policy.
```

For the pinned local-light preview, first obtain the independently reviewed
finalized **beacon** root using the operator startup runbook; do not use
an execution block hash or state root. Select the actual light client
socket. The release anchor comes from the independent full-node report:

```sh
umask 077
jq -n --slurpfile release "$REVIEW_DIR/owned-verified-release-post-setup.json" \
  --arg root "$TRUSTED_BEACON_ROOT" \
  '{mode:"local-light",clientRevision:"c753f37f95c889beeb88b770d5cc2b0a714bda1f",checkpointRoot:$root,anchor:$release[0].executionAnchor}' \
  > "$REVIEW_DIR/transport.json"
RPC=http://127.0.0.1:8545/  # Replace with the independently reviewed light-client socket.
```

Use the live-seed command from section 3 with these additional flags
(before `--out`), the explicit local `--rpc "$RPC"`, and the one actual
`--setup-finalization "$SETUP_FINAL_TX"`:

```sh
--transport-policy "$REVIEW_DIR/transport.json" \
--setup-finalization-report "$ROOT/owned-verified-setup-finalization.json" \
--release-report "$REVIEW_DIR/owned-verified-release-post-setup.json"
```

Set `POP_LOCAL_ONLY=1`, unset conflicting RPC overrides, and ensure the
artifact paths are absolute, regular owner-only files. The seed helper is
offline; it verifies exact policy, reviewed release shape, canonical setup
locator, cap/timing, source/anchor consistency and recent execution anchor.
It cannot prove that the operator's two independent sources were honest,
that a supplied beacon root is authentic, or that an isolated provider is
live. The runtime must independently check all actual chain and mode-specific
facts, establish a fresh manifest and obtain the operator's explicit approval
before writes. Nothing in this command migrates an existing live manifest.
