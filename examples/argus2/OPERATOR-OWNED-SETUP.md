# Independent operator-owned Argus II founding sources

The Intel mini light-client path is for routine Argus actions. **Founding is a
separate reviewed operation.** A local light client alone cannot satisfy the
existing two-independent-source release gate, historical setup receipt/snapshot
checks, or the original 15,000,000-gas deployment simulation. Use genuinely
independent operator-controlled full Gnosis nodes (or their independently
authenticated private tunnels), required history/state retention, and a verified
private index/metadata workflow. Two loopback ports, aliases, proxies or tunnels
to the **same node** do not meet this requirement. No need to install all of this
on the agent mini: independently owned sources can reside on separate machines,
with distinct loopback forwarding and OS-level access controls.

The alternate gate is explicit; existing public dual-HTTPS behavior is
unchanged for ordinary legacy mode. Setting `POP_LOCAL_ONLY=1` or a loopback
Gnosis RPC **without** an operator policy refuses public release/index reads.
No fallback is made from the independent path.

## 1. Two owned nodes and trusted startup

Run independent Gnosis execution **and** consensus clients, synchronized and
finalized, with sufficient historical state and receipts. Prefer independent
hosts, separate storage, network paths and client implementations where
possible. Disable public API listeners, retain endpoint ownership and exact
client builds in the operator's record. This guide does not certify a full-node
installation on the mini or its disk capacity; a full archival history node can
need substantial storage. See the official [Gnosis node guide](https://docs.gnosischain.com/node/)
and verify requirements for the chosen execution/consensus pair before
provisioning. A direct Argus EOA transaction does not require an ERC-4337
bundler. Keep Alto and its tracing/safe-mode requirements separate.

The earlier [light-client operator runbook](../../packages/agent/docs/argus2-light-client-runbook.md)
pins the actual preview image/revision and explicit `--checkpoint` startup.
For fully private bootstrap, independently obtain the recent finalized
**beacon block root**, not an execution hash, from the operator's two separate
Beacon APIs. For example, only after configuring two genuine owned sources:

```sh
BEACON_A=http://127.0.0.1:5052
BEACON_B=http://127.0.0.1:5053
# Require distinct independently administered consensus nodes, not aliases.
for endpoint in "$BEACON_A" "$BEACON_B"; do
  curl --noproxy '*' --fail --silent --show-error --max-time 10 \
    "$endpoint/eth/v1/beacon/genesis" | jq -e \
    '.data | (.genesis_time=="1638993340") and (.genesis_validators_root=="0xf5dcb5564e829aab27264b9becd5dfaa017085611224cb3036f573368dbb9d47")'
  curl --noproxy '*' --fail --silent --show-error --max-time 10 \
    "$endpoint/eth/v1/beacon/states/head/finality_checkpoints" | jq -e '.data.finalized'
done
```

Compare actual finalized epoch/root, require both exact same root and current
finality (retry later on disagreement; do not pick either as fallback). Check
the current clock, finalized epoch relative to genesis, source/network and
the independently selected root's finalized canonical status. The pinned
light-client source has a 256-epoch weak-subjectivity bound (about 5h41m at
Gnosis 5s slots and 16 slots per epoch); never use a root close to expiry.
Verify that each Beacon API resolves `/eth/v1/beacon/headers/<reviewed-root>`
to the identical root with canonical/finalized status where supplied. Reject
missing or contradictory evidence. Store root, epoch, selection time,
provenance and exact build privately. Then provide the actual verified value
as `TRUSTED_ROOT` to the pinned daemon command containing
`--checkpoint "$TRUSTED_ROOT"`. Do not omit the flag: the daemon's default
checkpoint path can otherwise access a hosted URL. Don't substitute a
state root or execution hash. P2P discovery/peer proof traffic is still
necessary. Local RPC does not make Codex inference offline.

The [actual cloud smoke](../../packages/agent/docs/argus2-light-client-smoke.md)
started the digest-pinned Linux preview c753f37f using an explicit root; the
same persisted volume/root restart recovered its P2P identity. All peer
counts remained zero and no authenticated execution head was available. That
experiment **did not** establish independent Beacon API verification,
post-sync persisted recovery, or recovery from a stale checkpoint. Do not
mistake startup or restored node identity for synchronized chain state. A
stale checkpoint recovery must have a newly independently reviewed recent
beacon root, preserved old volume and journal, and proof-backed successful
new startup on a separately scoped replacement volume. Never discard
evidence or reuse a pending transaction because a daemon was restarted.
See that runbook's actual install/restart/rollback and resource measurements.

### Runtime service isolation (Linux)

Loopback is host-local addressing, **not process authentication**. Every
local UID can ordinarily open the same TCP listener. Keep the raw daemon
and signing coordinator under trusted operator accounts. Hold signer
profiles and journals in owner-only directories with unchanged permissions;
run Codex/inference or untrusted agent tooling under a *different* Unix
account or container, without wallet/journal mounts, owner group membership,
sudo, host networking or a Docker administrator socket. The model receives
only the bounded structured context, not raw RPC access or the signer
worker. The trusted coordinator alone can dispatch reviewed signer work.

Put the untrusted process in a network namespace/container with no access
to the daemon's raw RPC socket on the host. If it needs keyless diagnostic
data, pass the trusted coordinator's bounded results or expose a separate
strict read-method-only gateway. Do not expose raw JSON-RPC through its
network. Linux loopback binding alone does not enforce this restriction;
on a shared host an operator can separately review namespace/firewall
policies (e.g. separate service UIDs and nftables owner-based output
policy restricting the raw local RPC port), including both IPv4 and IPv6
and any forwarded/container bridge paths. Keep external Codex provider
access explicitly separate from blockchain traffic. Confirm effective
access controls, using disposable clients rather than real keys, before
enabling live operation: inference cannot read signer files or access
the daemon's raw socket; trusted signer can reach only the approved
endpoint; no unexpected external RPC; denial causes a safe stop. The
JS allowlist applies to the reviewed CLI/worker, not to arbitrary
same-UID software. No OS service, firewall or account permissions were
changed or tested on the user's computer by this work.

## 2. Explicit owned release/receipt checks

Save a small owner-only policy file (replace example labels and endpoints
with the actual operator-approved independent sources). Endpoint syntax is
literal loopback HTTP with explicit port and root only. Local SSH tunnels are
acceptable only when they are bound to two distinct real independently
controlled full nodes and have appropriately verified host identities.
The policy digest binds the normalized source list and attestation; it
**does not** remotely prove physical independence or authenticate the processes
behind a socket. The operator must verify custody, setup and independence.

```sh
umask 077
cat > "$REVIEW_DIR/owned-sources.json" <<'JSON'
{
  "version": 1,
  "mode": "operator-independent",
  "independenceAttested": true,
  "sources": [
    {"id":"owned-a","endpoint":"http://127.0.0.1:18545","nodeId":"independent-host-a","kind":"full-node"},
    {"id":"owned-b","endpoint":"http://127.0.0.1:18546","nodeId":"independent-host-b","kind":"full-node"}
  ]
}
JSON
chmod 600 "$REVIEW_DIR/owned-sources.json"
unset POP_RPC_URL POP_GNOSIS_RPC
export POP_LOCAL_ONLY=1
node examples/argus2/prepare-argus2-pin-plan.cjs \
  --check-static-release "$REVIEW_DIR/owned-verified-release.json" \
  --operator-sources "$REVIEW_DIR/owned-sources.json"
```

Each source must actually return Gnosis chain ID and block zero with the
reviewed execution genesis hash (never synthesize it). Both report finalized
headers; the lower common height is read from each node, with exact block
number/hash/state root/timestamp agreement (including a node's tag when it
is the common height), no stale/future head (>1 hour old or >15s ahead),
and fresh reviewed release roots, candidate code, factories, shared links
and fully backed PaymasterHub. After collecting, the exact headers and
all state comparisons must still agree. Requests use direct HTTP to these
sockets, a read allowlist, bounded response/concurrency/deadline, no proxy,
no redirect, and no signed writes. A result is evidence from the two
operator-attested full nodes, not a stand-alone cryptographic proof of
operator independence.

The report contains `rpcPolicy` (including SHA-256 digest) and
`executionAnchor` with number/hash/stateRoot/timestamp as decimal strings
for numeric values and `provenance: "operator-independent:<policyDigest>"`.
These are fresh observations, suitable **only after independent owner
review** for the local-light runtime's execution-chain anchor. The execution
anchor is distinct from the trusted beacon checkpoint root. Refresh and
review a new anchor while it is still available in the light client's
retained ancestry; do not replace a reviewed anchor silently. Approval
and manifest migration must preserve all pending evidence. Generating a
new report does not change any active manifest or authorize submission.

For the direct Static setup plan and post-proposal/post-finalization
checks, keep exactly the same source policy. Add
`--operator-sources "$REVIEW_DIR/owned-sources.json"` to each command in
[PIN-RUNBOOK.md](PIN-RUNBOOK.md) that uses `prepare-argus2-pin-plan.cjs`
or `check-argus2-setup.cjs`. For example:

```sh
node examples/argus2/prepare-argus2-pin-plan.cjs \
  "$ROOT/public-setup-input.json" "$ROOT/owned-unsigned-setup-plan.json" \
  --operator-sources "$REVIEW_DIR/owned-sources.json"

# Only after the actual finalized proposal; add --finalization-tx when available.
node examples/argus2/check-argus2-setup.cjs \
  --setup-input "$ROOT/public-setup-input.json" --plan "$ROOT/owned-unsigned-setup-plan.json" \
  --proposal-tx "$PROPOSAL_TX" --out "$ROOT/owned-verified-setup-ballot.json" \
  --operator-sources "$REVIEW_DIR/owned-sources.json"
```

Once the setup transaction is actually finalized, obtain the canonical
locator and a fresh release anchor for v2 seed preparation (same owned-source
policy; neither writes nor creates a launch approval):

```sh
node examples/argus2/check-argus2-setup.cjs \
  --setup-input "$ROOT/public-setup-input.json" --plan "$ROOT/owned-unsigned-setup-plan.json" \
  --proposal-tx "$PROPOSAL_TX" --finalization-tx "$SETUP_FINAL_TX" \
  --out "$ROOT/owned-verified-setup-finalization.json" \
  --operator-sources "$REVIEW_DIR/owned-sources.json"
node examples/argus2/prepare-argus2-pin-plan.cjs \
  --check-static-release "$REVIEW_DIR/owned-verified-release-post-setup.json" \
  --operator-sources "$REVIEW_DIR/owned-sources.json"
```

Then follow [the owned-source v2 live seed section](LAUNCH-INPUTS.md#owned-source-v2-launch-seed-local-no-hand-edits).
Use the separately reviewed beacon root if choosing light mode, not the
execution block or state root. The generated seed is not a live approval.

The plan and ballot reports bind to the exact reviewed source policy; missing
or changed policy is refused before network. Do not skip historical snapshot,
canonical transaction, two-action receipt or treasury checks when a node
lacks history. Configure retained history on the owned sources first.

## 3. Private index and explicit 15M full-node founding workflow

The existing ordinary Poa CLI resolves infrastructure, organization and
proposal metadata through a Graph index, even for the verified unsigned
genesis dry-run. Its founding metadata publication can pin IPFS. Those
dependencies are **not** provided by the light client. Provision and verify
the reviewed Poa Gnosis subgraph on an operator-owned Graph node (the
actual checked schema/deployment and historical finalized block); for
metadata writes, an operator-owned Kubo or compatible pinning service and
gateway. Bind listeners to loopback and isolate network access. The local
release/setup collectors and runtime's routine fixed-label/digest-only
contract actions require neither hosted Graph nor IPFS publication; they
derive addresses and canonical state/receipt effects from reviewed chain
bindings and durable evidence.

```sh
GRAPH=http://127.0.0.1:8000/subgraphs/name/poa-gnosis
node examples/argus2/check-argus2-index.cjs \
  --release-report "$REVIEW_DIR/owned-verified-release.json" \
  --operator-index "$GRAPH"
```

The optional `--operator-index` checks actual latest and block-hash-pinned
Graph snapshots via direct loopback HTTP; use the same private endpoint for
all later checks and add the verified setup plan/ballot reports when relevant.
Private source mode refuses the default hosted Studio check. This validates
projection consistency, not chain authority. A failed/unavailable local
index blocks founding; no hosted substitute is permitted.

For the **separately selected private full node** genesis preflight, preserve
the original 15M-gas unsigned simulation. Example configuration, only after
verifying the local endpoints and the exact owner review above:

```sh
FULL_RPC=http://127.0.0.1:18545
# Choose this explicit separate workflow; the light-only mode blocks org deploy.
unset POP_LOCAL_ONLY POP_RPC_URL POP_SUBGRAPH_URL GRAPH_API_KEY
export POP_GNOSIS_RPC="$FULL_RPC" POP_SUBGRAPH_TIER=free POP_GNOSIS_SUBGRAPH="$GRAPH"
export POP_IPFS_API_URL=http://127.0.0.1:5001/api/v0
export POP_IPFS_GATEWAY_URL=http://127.0.0.1:8080/ipfs/
# Run the ordinary reviewed entrypoint inside a separately configured
# outbound firewall / private network namespace allowing ONLY owned RPC,
# index and IPFS endpoints for CLI. Do not let private profiles reintroduce
# hosted endpoints or proxy forwarding; verify before ANY actual write.
POP_READONLY=1 node dist/index.js org deploy --config "$ROOT/org.json" \
  --chain 100 --rpc "$FULL_RPC" --deployer "$FOUNDER_PUBLIC_ADDRESS" \
  --dry-run --verify-preflight --json
```

No live write command is authorized here. If deployed elsewhere, choose an
explicit, separately verified full node, preserve original review/preflight,
gas cap and signer/receipt checks and use the same owned infrastructure.
Ordinary CLI's IPFS gateway client appends public gateway fallback URLs
even if `POP_IPFS_GATEWAY_URL` is supplied. Thus ordinary founding operations
are **not automatically provider-independent** merely because of environment
variables; OS-level egress blocking and observed no-external-socket test
are necessary in an independent setup. Do not use that riskier ordinary
path for routine local-light simulation or claim hidden dependencies have
been eliminated. The new standalone independent gate/index commands do
not use this general fallback client. Explicit `free` Graph tier avoids
paid gateway selection (here the selected free endpoint is the local Graph
node). Do not clear safety flags or relax gas limits to get a passing result.

If you only have the mini's light client and no suitable full-node/index/IPFS
sources, the independent founding phase remains blocked; use the legacy
explicit external-provider workflow only if that is separately acceptable
to the operator. After an independently approved launch, never switch a
light-only live manifest to full-node or public provider on failure: review
a new bound policy/state according to the runtime's recovery procedure and
retain the pending or uncertain submission record.

## Verification

```sh
node --test examples/argus2/operator-rpc-sources.node.cjs
node --test examples/argus2/*.node.cjs
```

The tests use isolated synthetic HTTP servers and actual CLI process
egress guards: no hosted request, signer, actual on-chain state, full-node
installation or live funding/deployment tested here. A positive artificial
same-header response is not evidence of independent real hosts. The
unchanged exact code/role/receipt checks remain in the gate. This alternative
requires actual successful owned sources, fresh data and operator review
on the target environment.
