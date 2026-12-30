# Argus II local-only Gnosis reads and simulation

Use the [Intel mini runbook](argus2-light-client-runbook.md) to install and
verify the digest-pinned Nethermind daemon on the same host. The
[real client smoke report](argus2-light-client-smoke.md) establishes
startup and local metadata only: no authenticated peer state could be
obtained in the cloud. No real Poa call, real revert or steady-state
performance is claimed.

The keyless CLI and previews use the strict read-method transport. The reviewed v2 live signer has a separately gated relay path. It connects directly
to a literal loopback socket, never forwards redirects or proxy settings,
allows at most four in-flight requests, bounds payloads and responses, and
does not expose signing/broadcast RPC. It relies on the operator to verify
the daemon binary, network and trusted recent checkpoint; localhost is
not by itself proof verification. The eight-second request and ninety-second
overall deadline are conservative; a cold proof fetch may exceed them.
A timeout is not a revert and is never followed by a public RPC request.

## Start and check

Build the reviewed CLI/agent checkout with Node 20 or 22 as in
[IDENTITIES.md](../../../examples/argus2/IDENTITIES.md). The local-only commands
are routed **before** dotenv/profile loading. They require explicit exported
configuration (not a key profile). The selected endpoint must be a literal
`http://127.0.0.1:PORT` or `http://[::1]:PORT`, root only, no credentials,
queries, fragments, numeric aliases, or implicit port; an explicit `--rpc`
or inherited `POP_RPC_URL` must match it. The standalone v1 light-client policy accepts the actually examined c753f37f preview build
only; a client update requires a review and revised pin. The default if unset is
`http://127.0.0.1:8545`.

```sh
export POP_GNOSIS_RPC=http://127.0.0.1:8545
unset POP_RPC_URL
node dist/index.js rpc doctor --chain 100 --local-only --json
node dist/index.js rpc read --kind head --local-only --json
node dist/index.js rpc read --kind balance --address "$PUBLIC_ACTOR_ADDRESS" --local-only --json
node dist/index.js rpc read --kind nonce --address "$PUBLIC_ACTOR_ADDRESS" --local-only --json
node dist/index.js rpc read --kind code --address "$PUBLIC_MODULE_ADDRESS" --local-only --json
```

The doctor reports the chain, version, startup, sync, execution peers,
authenticated fresh head, finalized metadata and independent real contract
read, estimate, genesis numeric/earliest and batch capability. Its
`ready` status means the *local read and estimate probe* succeeded, not
permission or ability to sign, deploy or bundle. It does not claim independent
beacon proof verification by Poa. The optional `eth_simulateV1` probe is a
fixed synthetic two-block sequence: first write 42 to a temporary slot using
a synthetic code override, then read that slot in a later block with no
override. It reports state carryover only if both calls succeed and the
second returns 42. It does not represent a dependent real Poa proposal or
any confirmed block/receipt. If the method is unsupported or fails, ordinary
single-call capability is reported separately.

The routine read surface deliberately only supports pinned public account
facts, not subgraph/index discovery. Other `pop ... --local-only` commands,
including `org deploy` even with `--dry-run`, fail before any provider,
index or signer is loaded. The 15M-gas original deployment gate is unchanged.
The 10M per call/batch daemon ceiling is enforced; there is no clamping,
synthetic splitting, independent-call-as-batch, or fallback.
A separately selected full RPC is required for the legacy v1 launch workflow. A reviewed v2 local manifest instead binds the explicitly selected local-light or local-full source; this document describes only its keyless diagnostic and simulation surface, not live authorization.
Before switching to ordinary launch CLI commands, explicitly unset
`POP_GNOSIS_RPC`, `POP_RPC_URL` and any `POP_LOCAL_ONLY` override or set the
reviewed HTTPS launch endpoint through the ordinary configuration; otherwise
normal CLI provider selection can inherit the loopback URL. Prefer a
command-scoped `POP_GNOSIS_RPC=http://127.0.0.1:8545` prefix for local-only commands.

## V2 manifest-bound keyless diagnostics

For an already prepared version-two manifest, its reviewed literal loopback
RPC selects the transport. No `POP_GNOSIS_RPC` is necessary; if set, it
and `--rpc` and `POP_RPC_URL` must match exactly after canonical root-path
normalization. Version-one preview behavior is unchanged. For v2
`local-light`, the pinned daemon, recent independently reviewed execution
anchor, reviewed checkpoint root and fresh finalized/current ancestry are
required. A missing numeric genesis is reported explicitly as
`unavailable-anchor-verified`, never substituted with the expected hash.
For v2 `local-full`, the explicitly owned node must prove numeric genesis,
fresh current/finalized headers and peer readiness. Neither path can
automatically switch source or contact HTTPS.

```sh
node dist/index.js rpc doctor --chain 100 --manifest "$MANIFEST" --local-only --json
node dist/index.js rpc doctor --chain 100 --manifest "$MANIFEST" --state "$STATE" --local-only --json
node dist/index.js rpc read --kind head --manifest "$MANIFEST" --local-only --json
node dist/index.js rpc read --kind balance --address "$PUBLIC_ACTOR_ADDRESS" --manifest "$MANIFEST" --local-only --json
```

With a v2 manifest, generic reads of head, balance, code digest or confirmed
nonce authenticate that same source and pin the exact head. They are public
account facts, never checkpoint scope, a pending nonce guarantee, or launch
authorization. A manifest without state checks transport identity, not checkpoint scope.
Adding `--state` validates the manifest against the exact read-only
checkpoint/evidence snapshot, checks present actor and reviewed static
module bindings, and attempts the recorded prefix. The doctor also samples
one finalized block's full ordered transaction and receipt lists; an
empty block only demonstrates response shape, not a nonempty envelope or
complete run recovery. Unsupported/pruned/mismatched history is reported
separately. The light client can retain at most about 256 blocks (~21
minutes on Gnosis), and a specific proof or body may be unavailable
earlier. An owned full node has its own retention limits. For long runs,
select the appropriate source in the reviewed manifest, never by fallback.

The doctor uses read-only methods exclusively. Relay capability is
documentation/owner metadata only; it never calls `eth_sendRawTransaction`
or sends a test transaction. `ready` is only successful current registry
and gas-estimate probes; `launchReady` is always false on this keyless
command. `launchBlockers` explains failed probes, missing checkpoint
scope, untested relay, and the need for separate actual launch, setup,
funding and signer review. Even a positive synthetic simulation probe is
not a successful real transaction or a deployment gate.

The same `argus2 next` and `argus2 simulate` commands below use v2's
manifest-bound transport and authenticated head when given a v2 manifest.
They still never read credentials, write evidence, reserve a nonce, or
sign/send. Graph simulation verifies the prefix on the exact same pinned
head; a changed head or missing history blocks rather than retrying on a
different chain or weakening the gate. Complete-intent mode remains
history-unverified, never live authority.

## Exact next research action, keylessly

Complete the existing [launch/readiness procedure](../../../examples/argus2/PIN-RUNBOOK.md)
and retain its owner-reviewed live manifest. This command needs the same
checkpoint and manifest because actor identities, reviewed module
bindings, limits and prior project/task identifiers must be exact. It
does **not** open any signer profiles, use a v1 manifest's HTTPS endpoint,
edit the manifest, dispatch a provider request, create a reservation, or
write a checkpoint/evidence file. Use real, private directories and JSON
files with owner-only permissions; symlink/hardlink/credential inputs are
rejected. On macOS use a canonical absolute path (e.g. `pwd -P`).

```sh
ROOT="$HOME/argus-ii"
STATE="$ROOT/runtime-state"
MANIFEST="$ROOT/live-manifest.json"
node dist/index.js argus2 next --state "$STATE" --manifest "$MANIFEST" --actor argus_researcher --local-only --json
```

The `next` command is offline and uses actual scheduler state. It returns
`candidate` containing either the next `action` and `result:null` if a
real decision is needed, an empty result for deterministic actions, or the
event hash of the recorded next unconfirmed action. Use the *scheduled*
actor ID, not a different member's name or address. For a hypothetical
owner-supplied decision, fill the complete typed result exactly as the
existing graph and corpus schemas require. The existing scheduler and
result validators replay it on a detached copy; no inference is claimed.
For an already-recorded action, provide the event hash exactly. For example,
after the actual scheduler produced the next proposal or vote, save the
candidate (owner-only, i.e. `umask 077`) as `unsigned-action.json`:

```json
{"version":1,"eventHash":"<exact 64-hex journal event hash without 0x>"}
```

Or use `{"version":1,"action":{...},"result":{...}}` with the complete
scheduler-provided action tuple and typed result, including required graph
feedback/citations. There is no arbitrary `from`, `to`, calldata or amount
input. The actor address is resolved from the reviewed manifest. The
builder is the original exact unsigned action construction used by the
live runner, including the project-ID return-value commitment. The final
call/estimate use identical explicit sender, destination, data, value,
gas and fee fields at the same EIP-1898 block hash. All state-dependent
reads use that hash, and the selected block number/hash/state root and
freshness are checked again before accepting a result.

```sh
ACTOR=argus_researcher # or the actually scheduled argus_critic / argus_steward
node dist/index.js argus2 simulate --state "$STATE" --manifest "$MANIFEST" \
  --actor "$ACTOR" --action "$ROOT/unsigned-action.json" --local-only --json
```

All actors share the same loopback daemon, each using its own public
address. A local-only simulation does not advance the task scheduler.
An illustrative redacted result from the offline fixture:

```json
{
  "status":"simulated","chainId":100,
  "actor":"argus_researcher","action":"project.propose",
  "source":"owner-configured-loopback-light-client",
  "candidateKind":"hypothetical-next-action",
  "block":{"number":"4096","hash":"<fixture hash>","stateRoot":"<fixture state root>","ageSeconds":1},
  "intent":{"from":"<public actor>","to":"<reviewed module>","value":"0x0","calldataHash":"<hash>","selector":"<selector>"},
  "call":{"status":"ok","returnHash":"<hash>","returnBytes":0},
  "estimate":{"gas":"100000","reviewedGas":"125000","maxCostWei":"375000000000000"},
  "genesisNumeric":{"status":"state-unavailable"},
  "pendingNonce":"unknown-no-resend-authority",
  "localOnly":true,"signed":false,"sent":false,"writeAuthorized":false
}
```

Fixture values are illustrative, not network measurements or cost advice.
Known ABI errors expose signature/selector or panic code without arbitrary
revert strings; unknown data is not echoed. Each non-success condition
(stale or changed head, client not ready, no peers, missing/pruned state,
unsupported estimate, policy/binding mismatch, gas or budget rejection,
timeout, revert, unknown pending action) has a separate stable status.
No result is treated as a binding authorization. Unavailable history can
block exact prior project/task ID reconstruction; there is no implicit
subgraph or receipt fallback. Numeric zero and earliest genesis access
are reported independently by the doctor; missing genesis is not synthesized
and cannot satisfy the existing live gate.

## Complete public intent after receipt history expires

The strict next-action/live graph mode deliberately revalidates every receipt
used to derive IDs. The pinned light client only retains a bounded recent
receipt/transaction index and scans a recent chain window; at 5-second Gnosis
slots 256 ancestors is only about 21 minutes, often less, and the in-memory
index does not survive restart. A 45-minute founding vote or two-hour run
can exceed local history. The exact graph mode then stops with
`history-unavailable`; the original live HTTPS gate is not weakened.

For an already fully assembled unsigned **public** intent from a reviewed
source, an operator can instead request a one-shot execution-only check.
A currently valid reviewed manifest is still required; expired scope is not
accepted even when historical receipts are unavailable.
This explicit alternate shape never runs in the graph/live-preview gate:

```json
{"version":1,"intent":{"kind":"task.claim","from":"<reviewed actor address>","to":"<reviewed TaskManager proxy>","data":"<canonical ABI-encoded claimTask(uint256)>","value":"0x0"}}
```

```sh
node dist/index.js argus2 simulate --state "$STATE" --manifest "$MANIFEST" \
 --actor "$ACTOR" --action "$ROOT/unsigned-intent.json" --intent-only --local-only --json
```

The complete calldata is explicit, owner-selected and validated against the
same reviewed actor/module bindings, exact canonical ABI encoding,
zero-value action method, allowed Argus project proposal checked-call
shape, vote weight/options, and task payout/deadline/bounty constraints.
Arbitrary targets, nonzero transfers or arbitrary nested calldata are
rejected before RPC. The actual selected state and identical call/estimate
envelopes are pinned as above. A successful `simulated-intent` result
always reports `history: "unverified-no-receipt-prefix"` and
`policy: "typed-reviewed-module-shape-only"`. It has not proven historical
project/task IDs, journal choice, governance state, pending nonce or remaining
live authorization; the budget check is against recorded limits/balance,
not verified history. A stored vote execution can run the already stored
batches in the EVM simulation; the returned winner/valid is not agreement
with a journal decision. Never accept this result as a live gate or resend
permission.

## Integration with the existing live task loop

The original operator-run `live-cli.mjs run` can explicitly add
`--local-preview`. After the real bounded graph yields an
`action.applied` event, and before reserving its transaction or invoking
its signer, the *same* local-only simulator receives the exact typed event
and receipt prefix, validates the reviewed actor/modules, and either
returns a successful simulation / no-transaction or blocks that action.
An unavailable daemon, missing history, failed call/estimate or reorg
stops the local preview; no remote substitute is used for it. Vote wait
is preserved. The operator receives `local-preview-blocked` on failure.

This opt-in is an additional read-only check on the existing live workflow,
not a new write workflow or automatic submission authorization. The
unchanged existing HTTPS release/index checks, live preflight, gas
reservation, nonce/receipt reconciliation, signer and STOP all remain
mandatory. Choosing `--local-preview` does not modify or replace the live
manifest's HTTPS RPC. Existing runs without it are unchanged. Never use
`run` to merely simulate: use the standalone local-only command. An
explicit local-only environment refuses the live run.

The current actual research engine can consume the typed next action via
this gate; model prompts cannot choose alternate endpoints, arbitrary
commands, calldata, live signers or permissions. No additional provider
calls or inference fees were required. The future fully-local live
transport must prove actual chain genesis, authoritative nonce, receipt
history after restart, canonical confirmations and reviewed deployment
evidence before every send; it is not implemented here.

## Verification and reproducibility

```sh
node --test packages/agent/test/argus2/local-gnosis.node.mjs
node --test packages/agent/test/argus2/*.node.mjs
node --import tsx scripts/generate-cli-docs.ts --check
node --import tsx scripts/check-doc-links.ts
```

The offline fixture uses public reviewed runtime bytecode (verified against
REVIEWED_RELEASE hashes, including both factory-specific local beacon
runtimes), deterministic HTTP responses, the actual compiled Poa
entrypoint and no secret profiles. Fixture-code provenance: the registry,
registry beacon/implementation and the six reviewed module implementations
were read as public bytecode at the reviewed release addresses in a
separate development-only step. The older local beacon runtime is embedded
in AccessFactory creation bytes; the newer runtime is embedded in
GovernanceFactory creation bytes and is instantiated with the reviewed
root beacon hash in the two immutable slots. Both recovered runtimes
matched the code hashes in REVIEWED_RELEASE; no live action calldata
was sent to the public provider. The runtime fixture includes only these
verified bytes, compressed, and is reproducible offline. The fixture does
not run a real EVM or claim actual peer proof verification. A test-only
socket/profile guard fails on unexpected egress or profile access.
The real client startup evidence is separate; rerun authenticated smoke
on the actual mini with P2P access before deployment claims.
