# Argus II Gnosis index readiness (read-only)

The release gate proves active **on-chain** implementation/factory hashes and
Paymaster backing. It does not prove that the CLI's GraphQL endpoint is caught
up. Do not infer index readiness from an HTTP 200, empty query results, or a
successful Studio deployment job. The CLI never substitutes a cached index or
disables its on-chain preflight in order to launch.

After running the dual-RPC release gate from the
[Static founding runbook](PIN-RUNBOOK.md), use its actual fresh public report:

```sh
node examples/argus2/check-argus2-index.cjs \
  --release-report "$REVIEW_DIR/verified-static-release.json" --endpoint latest
```

This performs two read-only GraphQL queries: one latest snapshot and one pinned
by the reviewed finalized **block hash**, with the ordinary CLI infrastructure
query's exact fields. Both must identify the same error-free deployment and
all 14 expected root/address/version rows, the exact PoaManager and registry
addresses, with the latest indexed block at or beyond the reviewed anchor.
The script uses no credentials and never writes, signs, publishes, or grants
authorization. It reads only the reviewed public JSON reports, not profiles.

For the distinct [operator-owned setup](OPERATOR-OWNED-SETUP.md), pass
the owned release report and explicit `--operator-index` literal loopback
Graph node URL (instead of `--endpoint`). With owned-source evidence or
the local-only environment, a hosted endpoint is refused, and plan/ballot
source-policy bindings must agree with the release report. No hosted
fallback. This alternative requires a separately provisioned, verified
local or privately forwarded index of the reviewed deployment.

## Index catch-up contingency

The December 28/29 subgraph deployment with version label `461d29e` reindexes
historical events. The previous Studio version `4956ed9` remained available
and current during this deployment; its exact URL has **no** `/version/`
component before the named label. Use the latest deployment if it passes.
If latest is catching up, choose the previous label **explicitly** and run the
same checks, including the reviewed immutable named deployment CID (there is no
automatic or cached fallback):

```sh
node examples/argus2/check-argus2-index.cjs \
  --release-report "$REVIEW_DIR/verified-static-release.json" --endpoint previous
```

Only upon success, select the **same verified** endpoint for your subsequent
CLI invocations in this terminal:

```sh
export POP_SUBGRAPH_TIER=free
# If --endpoint latest passed:
export POP_GNOSIS_SUBGRAPH=https://api.studio.thegraph.com/query/73367/poa-gnosis-v-1/version/latest
# Or, if --endpoint previous passed instead, choose the verified named version:
# export POP_GNOSIS_SUBGRAPH=https://api.studio.thegraph.com/query/73367/poa-gnosis-v-1/4956ed9
```

These are session overrides; no permanent configuration change is necessary.
The prior schema may not contain the newest governance indexing diagnostics.
Do not assume those features have appeared until the new deployment catches
up. The earlier version is only a contingency for the reviewed bootstrap
flow, not a substitute for current schema release validation. Recheck freshness
if using it later. If neither verifies, wait; do not force deployment or disable
recipient, RPC, or preflight checks. `--endpoint current` explicitly tests the
same newly deployed version by its CI version label, not a different index.

## After actual genesis and before voting

The new org may not be queryable immediately after its finalized receipt.
Generate the actual read-only unsigned plan as in
[launch input assembly](LAUNCH-INPUTS.md); it binds the real genesis and eight
local module addresses. Wait until the same verified index also resolves those
exact addresses, the canonical genesis transaction and block, and the
MembershipAuthority router/cutover fields that the CLI's organization resolver
requires.

```sh
node examples/argus2/check-argus2-index.cjs \
  --release-report "$REVIEW_DIR/verified-static-release.json" \
  --setup-plan "$ROOT/unsigned-setup-plan.json" --endpoint latest
```

If using a separately passed previous endpoint, replace `latest` with
`previous` in this and subsequent checks.

After creating the initial setup proposal and independently verifying its
canonical ballot report using the setup checker in the Static runbook, the
index check can also match that exact proposal (ID 0, transaction hash,
creation block, voting proxy and two options). E.g.:

```sh
node examples/argus2/check-argus2-index.cjs \
  --release-report "$REVIEW_DIR/verified-static-release.json" \
  --setup-plan "$ROOT/unsigned-setup-plan.json" \
  --setup-ballot "$ROOT/verified-setup-ballot.json" --endpoint latest
```

This compares the public verified ballot report with the plan and current index;
it does not establish that votes or finalization were authorized, and does not
independently authenticate a local report. Continue to use the reviewed
on-chain setup checks, actual finalized receipts and exact governance state
before every write. Do not publish raw private research records or agent keys
as proposal metadata.

## Evidence and limits

The newly deployed Studio endpoint responded HTTP 200 but at block 45,407,961
with empty infrastructure arrays; the earlier named endpoint had complete
infrastructure and all 14 matching roots. The helper was exercised against
both with the dual-RPC verified anchor 50,031,219, whose hash is
`0x706424a7906bb2c788553306f91645042696bba4a7cf4bce1fbbea2d4dec16df`:
the earlier endpoint passed, the still-reindexing latest endpoint refused.
These December 29 UTC observations are not a guarantee of tomorrow's status.

Synthetic fixtures exercise exact ordinary CLI query-field parity, valid
snapshots, stale or malformed data, wrong roots and proxies, index/deployment
changes, bad HTTP/JSON, reviewed-genesis matches and optional ballot reports.
Run them with:

```sh
node --test examples/argus2/check-argus2-index.node.cjs
```

Actual genesis and ballot records do not exist on the production chain until
the operator launches. Their index checks are fixture-tested, not evidence of
a live Argus II launch. The metadata publication endpoint can be reached by a
read-only version request, but actual IPFS uploads are external side effects
and are not tested by this helper. The ordinary approved deployment and
proposal CLI steps may publish metadata before signing; a failure must be
diagnosed rather than blindly resubmitting a possibly already-signed tx.
