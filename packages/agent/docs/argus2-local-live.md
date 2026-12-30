# Argus II v2: manifest-bound local transaction transport

**Experimental, operator-reviewed candidate.** This is an implementation of
the local transaction lifecycle, not authorization to use it with real keys.
The existing HTTPS launch/runtime remains unchanged for version-one
manifests. V2 explicitly selects one operator-owned loopback source and
does not silently switch sources. Read-only diagnostics are separate from
the isolated, approved transaction signer. The model never receives a raw
send/sign tool or private profile.

## What is verified, and what still needs the mini

- In the isolated JSON-RPC fixtures the actual owner CLI, coordinator and
  private signer worker exercise reviewed manifest preparation, exact block
  hash-pinned call/estimate, disposable type-2 signing for distinct actors,
  transaction/receipt reconciliation, and typed Poa effects. Fixture RPC
  state/effects are simulated, not live proof-backed EVM executions.
- The pinned Nethermind preview boots on Linux x86-64; see [startup
  measurements](argus2-light-client-smoke.md) and [explicit checkpoint startup,
  restart and stale-input continuation](argus2-explicit-checkpoint-smoke.md).
  Actual authenticated Gnosis state, P2P relay/peer admission, steady-state
  CPU/RAM/disk, cold state-fetch latency, and stale authenticated journal
  recovery remain unverified because the cloud host could not connect to
  peers. No public transaction was submitted. Do not turn on production
  execution until the owner-run connected host gate is completed.
- The pinned light client's retained execution-history horizon is short:
  up to 256 ancestors (~21 minutes at five-second slots), often less for its
  transaction-hash index; the reviewed light anchor also expires after 1200s
  or 255 blocks. No local checksum is a canonicality proof. Continuous light-
  only runs longer than that and an unattended restart after the horizon are
  not established. The explicit owned full mode can verify retained history;
  a cryptographic finalized proof archive is future work.

## 1. Install and establish trust

Use the [Intel mini runbook](argus2-light-client-runbook.md) and review the
exact pinned image digest and revision. Start the daemon with Gnosis, a
private persistent data directory, literal loopback RPC and the independently
reviewed recent finalized **beacon root**, explicitly using `--checkpoint`.
Do not confuse beacon, execution and state roots. Omit hosted checkpoint URL
flags for the independent path. Keep P2P connectivity but do not publish raw
RPC to the internet or LAN. Isolate inference from the signer and raw socket
with separate OS account/container/network controls; a same-UID shell is not
a security boundary. See the OS isolation and private-source setup in
[OPERATOR-OWNED-SETUP.md](../../../examples/argus2/OPERATOR-OWNED-SETUP.md).

Keyless pre-launch diagnosis (no model or profile):

```sh
POP_GNOSIS_RPC=http://127.0.0.1:8545 node dist/index.js rpc doctor --chain 100 --local-only --json
```

Check chain 100, exact approved client build, peers, authenticated fresh latest
and finalized data, reviewed small contract read and estimate. Genesis block
zero unavailable is not fetched/verified genesis. A read-only ready result
does not prove signing, relay inclusion, history, or 15M founding capacity.

## 2. Founding and seed

For the independent founding profile provide two genuinely independent
operator-controlled history-capable full nodes, private index and metadata
service. Follow [owned setup](../../../examples/argus2/OPERATOR-OWNED-SETUP.md)
and [launch inputs](../../../examples/argus2/LAUNCH-INPUTS.md#owned-source-v2-launch-seed-local-no-hand-edits).
The full-node 15M founding simulation is not clamped to the light client's
10M limit. The two sources compare the exact finalized header and reviewed
contract deployment/code; the owner attests physical independence, not
merely different ports. Do not use a light daemon for both sources.

After finalized founding setup, use the seed helper's explicit transport
policy and independently verified setup locator/report/anchor. Choose
local-light with vetted client revision, checkpoint root and independently
reviewed execution anchor, or local-full with explicit owned-source
provenance. It writes a new seed, not an authorized manifest. The existing
v1 HTTPS path remains a separately selected operator choice.

## 3. Prepare and review the new manifest

Use the same state directory/identities. Start from the built reviewed
checkout. Never paste secret keys into shell arguments, manifests or models.

```sh
ROOT="$HOME/argus-ii"
STATE="$ROOT/runtime-state"
CLI=packages/agent/scripts/argus2/live-cli.mjs
MANIFEST="$ROOT/local-live-manifest.json"
# POP_LOCAL_ONLY was used for read-only setup commands; it intentionally
# refuses all live-cli commands, including key/profile readiness.
unset POP_LOCAL_ONLY POP_GNOSIS_RPC POP_RPC_URL
unset POP_PRIVATE_KEY POP_ENV_FILE POP_PROFILE_FILE
POP_READONLY=1 node "$CLI" prepare --state "$STATE" --seed "$ROOT/live-seed.json" --out "$MANIFEST"
POP_READONLY=1 node "$CLI" check --state "$STATE" --manifest "$MANIFEST"
node "$CLI" check-profiles --state "$STATE" --manifest "$MANIFEST"
node dist/index.js rpc doctor --manifest "$MANIFEST" --state "$STATE" --local-only --json
```

The candidate digest must be explicitly reviewed, including exact actor
addresses, chain and binding, selected endpoint, client/checkpoint/anchor
policy, setup locator, expiry and aggregate gas budget. Each actor requires
its own dedicated EOA and private nonce journal. The profile check validates
only actor custody/journal readiness, not real model access or relay.

The version-two digest binds the endpoint; neither an environment variable
nor a model may choose another RPC. The endpoint argument to `run` below
is **inference**, not the blockchain daemon. Codex subscription inference
still needs the separately reviewed and tested adapter.

```sh
# Only after actual operator review and connected-client acceptance.
unset POP_READONLY POP_LOCAL_ONLY
node "$CLI" run --state "$STATE" --manifest "$MANIFEST" \
  --execute-reviewed "$REVIEWED_DIGEST" --endpoint "$INFERENCE_ENDPOINT" \
  --model "$REVIEWED_MODEL" --steps 32 --follow-minutes 120
```

No `--local-preview` for v2: it already uses the same pinned local
simulation and isolated sender. The signer verifies actual signed hash
and persists it before possible relay. Acceptance by local daemon only
signals local validation/queueing; only exact authenticated canonical
inclusion, matching receipt status/effects and confirmation policy
advances the graph. Routine fixed-label/digest-only Poa actions do not
use Graph or hosted metadata. Inference connectivity is separate.

## 4. Recover, renew or explicitly migrate

Use existing STOP/status, retain all state and private journals, and never
delete/overwrite an active manifest or retry an uncertain nonce.

```sh
node packages/agent/scripts/argus2/cli.mjs status --state "$STATE"
node packages/agent/scripts/argus2/cli.mjs stop --state "$STATE"
```

The owner-only `recover-local` command reconciles an exact pending signed
hash and may use the complete independently verified block locator.
It performs no model call, signing, new relay or next task. A mined revert
consumes gas/nonce and remains a terminal failed pending event.

```sh
node "$CLI" recover-local --state "$STATE" --manifest "$MANIFEST" \
  --execute-reviewed "$REVIEWED_DIGEST"
# Optional exact locator, if independently checked: --block-number N
# --block-hash HASH --transaction-index N (decimal N)
```

Renew a light anchor before it ages out. Obtain a new independently verified
finalized execution header, make a separate owner-only replacement manifest
that differs *only* in transport.anchor, review both exact digests, and run
the explicit rebind. This atomically changes the evidence approval binding,
not either manifest; old and new anchors, entire receipt prefix, exact
private journals and scope must remain verifiable. A pending or unresolved
action prevents anchor renewal. Never forge a refreshed anchor from RPC
self-description or alter the old evidence manually.

```sh
node "$CLI" renew-anchor --state "$STATE" --manifest "$MANIFEST" \
  --replacement "$NEW_MANIFEST" --previous-reviewed "$REVIEWED_DIGEST" \
  --execute-reviewed "$NEW_REVIEWED_DIGEST"
```

If older local-light history becomes unavailable, a separately reviewed
owned full-node migration is an explicit alternative, not a fallback.
Prepare a new manifest with only the allowed RPC/transport change and
exact same authority/limits/actors. The selected owned full node must prove
the prior anchor, exact whole prefix, and exact pending inclusion if any.
Migration preserves the pending evidence and journals; it does not settle
or resend it. If no exact inclusion can be established, remain blocked.

```sh
node "$CLI" migrate-to-full --state "$STATE" --manifest "$MANIFEST" \
  --replacement "$OWNED_FULL_MANIFEST" --previous-reviewed "$REVIEWED_DIGEST" \
  --execute-reviewed "$NEW_REVIEWED_DIGEST"
```

After successful migration use the new exact manifest and approval for
`recover-local`. See [history and proof limits](argus2-live-history-recovery.md).
Any unknown inclusion, expired authorization, changed nonce, absent history,
binding or anchor discrepancy is a blocker. Never auto-sign again from
absence of a hash. Maintain one authoritative writer per actor. For rollback,
stop the coordinator, retain original and replacement manifests, all digests,
checkpoint/evidence and individual private signer journals; a previous
approval cannot be reused after a rebind. Do not copy plaintext keys to a
different account or start a second coordinator against the same signer.

## 5. Connected-host acceptance, before production

On the Intel Linux mini, verify the pinned daemon with the explicit recent
trusted beacon root, authenticated head/finality, execution peers, known
contract call/revert and exact estimate; separately test cold/warm latency,
three-request concurrency and resource usage. Repeat after stopping/restarting
a disposable test-only daemon data directory; investigate stale checkpoint
handling rather than silently resetting trust. The existing eight-second
per-request and ninety-second operation limits intentionally fail closed;
do not loosen live signing deadlines to hide cold P2P proof failures.

A subsequent isolated network relay test using disposable keys, no Gnosis
funds, with exact receipt and nonce reconciliation is required to demonstrate
the actual Nethermind P2P relay stack. Do not broadcast a Gnosis transaction
to test whether relay is enabled. Fixture-based tests use a bounded loopback
RPC state machine and actual signatures; not real peer admission or EVM
consensus. Preserve raw diagnostic results privately; do not export P2P data
directories or signer files.
