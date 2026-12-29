# Argus II: bounded, operator-authorized Gnosis research transport

**Experimental candidate, disabled by default.** The default Argus II CLI remains
a local rehearsal. The separate operator command below is not an agent tool, not
a deployed service, and not an authorization to transact.

## What is supported

A fresh 3–5 researcher cooperative may propose a bounded research project, cast
equal ballots, wait for actual binding vote close, execute the exact checked
project-creation call, create/claim/submit/review one research task, and award the
fixed capped non-transferable participation token. Compute is donated: no
simulated internal compute market, real compute purchase, token transfer, bounty,
funding, arbitrary calldata, permission change, deployment, sponsor fallback,
contract upgrade, research publication, or external contact.

The metadata exposed on chain is deliberately limited to a fixed
`Argus II project <event digest prefix>` or `Argus II task <event digest prefix>`
label and an SHA-256 digest of the private research result. This is a commitment,
**not an IPFS pin or a retrievable public artifact**. Keep the research records in
the private checkpoint. Do not treat an unavailable metadata preview as failed
on-chain execution.

Only ordinary, dedicated type-2 Gnosis EOAs (chain 100) are supported.
Arbitrum, smart accounts, EIP-7702 delegation, bundlers, payment managers and
sponsors are intentionally excluded. Other chains require separate review of fee,
receipt and account semantics. Disposable chain 31337 tests use a private
loopback test-only programmatic path, never the production operator command.

The production runtime also enforces the known Gnosis genesis hash, canonical
OrgRegistry address/root and reviewed implementation hash, and exact reviewed
implementation address/hash for each of its six core local modules, exact
local beacon runtime and normalized proxy template, and the canonical org ID
derived from the checkpoint name. The
preferred v4 Registry path also requires the immutable research graph v1 +
actor/shared brain memory v1 and bounded research tools v1 recipe in the bound checkpoint, exactly one
finalized setup ballot and
unused bounded phase-I issuance (at most 3 PT per seven-day epoch and 1 PT per
delegated award); the known v2 historical compatibility route still requires
an explicit verified setup prefix. This is additional to independently
reviewing the actual static proxy/beacon templates and complete setup effects.

## Before any operator-approved live run

1. The operator must independently approve the code, actual deployed protocol
   capabilities and the scope of real native gas expenditure. The candidate
   requires the reviewed PT10/TM10 issuance/accounting capabilities from POP
   baseline #194 and successor source `eb8a614b34eee394eef6edef97ede548f22c7dd4`, and
   `Executor.checkedCall`. Active v9 roots or any relevant mutable mirror are
   not sufficient. The live transport does not deploy or upgrade anything.
2. Set up a **fresh research organization**, with six relevant org-specific
   EIP-1967 static beacons (membership authority, task manager, hybrid voting,
   direct democracy voting, executor, participation token), each owned by that
   org's Executor, no pending owner, exact independently-reviewed proxy,
   beacon and implementation code hashes. The registry proxy/root code and
   effective implementation must also match the manifest. Check actual beacon
   state, not a cached historical registry auto-upgrade flag. The Executor has
   zero external owner and the approved HybridVoting sole caller, with no
   pending caller change. The role setup is two subjects: closed ADMIN held
   only by the Executor, no delegated manager or vouch-based admission; closed research role (max five, majority vouching,
   no delegated management) with exactly the dedicated actors, 51% equal
   DIRECT class and majority quorum. No other project, task, budget, payment
   or approval authorities; no QuickJoin/education privilege subjects, no direct
   democracy polls, no PT education module or manual request counter. PT
   issuance cap, per-award cap, and reconciled
   zero native bounty reserve must match the reviewed scope. Binding voting
   must have a finite execution window (1–86,400 seconds), a min duration at
   most 1,440 minutes and delay at most 86,400 seconds. The actual project
   vote lasts at least ten minutes. Never warp the actual chain time.
3. If governance had to finalize a bounded setup/pin/timing proposal first,
   supply the reviewed **finalization transaction hashes in proposal-ID
   order**, no gaps (up to eight). The manifest verifies successful
   `Winner` and `ProposalExecuted` receipts and confirmations. Independently
   inspect the original setup proposal calldata and its exact effects before
   approving these hashes. The bootstrap must not pre-create research
   projects/tasks; the runtime verifies sequential IDs from zero. Any outside
   or unfinalized proposal is a blocker. Setup and funding are separate
   owner-approved operations, not performed by this adapter.
4. Create exactly one private profile per actor with the existing CLI's
   reviewed key-creation/setup flow. Do not use the founder wallet, existing
   personal account, or shared agent home. Use a private real directory
   mode 0700 and regular nonsymlink `.env` file mode 0600, owned by the
   operator. Each explicit absolute path should look like
   `/your/private/argus2/argus_researcher/.env`. The profile must bind
   `POP_ADDRESS` (public actor), `POP_DEFAULT_CHAIN=100`,
   `POP_ORG_ID` (exact bytes32 identifier), and the dedicated
   `POP_PRIVATE_KEY` in the file. The CLI expects the actor home to be
   the profile's directory. Do not copy keys into a model prompt, chat,
   manifest, repository, command argument, or inherited shell environment.
   A test key is not acceptable on Gnosis. Review the address and on-chain
   permissions independently. The adapter never funds accounts. Any owner
   funding is separate approval; the maximum reserved fee must already fit
   the actor's balance.
5. Initialize the private cooperative checkpoint with its exact actor IDs
   and public addresses, not the default null-address rehearsal identities.
   Use `cli.mjs init --state DIR --config IDENTITIES_AND_LIMITS.json` and the
   existing documented config format. This must be fresh: no applied
   rehearsal events, no local-chain evidence. Checkpoint maxProjects and
   maxActions must equal the reviewed live caps. Never hand the inference
   provider arbitrary shell access, a signer, the manifest, or profiles.

### Read-only manifest preparation

Prepare a private seed JSON with a trusted, owner-selected root HTTPS Gnosis RPC
(no credentials in URL, no query, path token or redirect), the registry, org,
public actor IDs/addresses, profile **paths only**, exact expiry and gas/award
budget, and reviewed setup finalization hashes. Example shape (all placeholders
and dates must be replaced and reviewed):

```json
{
  "chainId": 100,
  "rpc": "https://REVIEWED-RPC-HOST/",
  "orgId": "0xREVIEWED_BYTES32_ORG_ID",
  "registry": "0xREVIEWED_REGISTRY_ADDRESS",
  "actors": {
    "argus_researcher": {
      "address": "0xREVIEWED_ACTOR_1",
      "profile": "/your/private/argus2/argus_researcher/.env"
    },
    "argus_critic": {
      "address": "0xREVIEWED_ACTOR_2",
      "profile": "/your/private/argus2/argus_critic/.env"
    },
    "argus_steward": {
      "address": "0xREVIEWED_ACTOR_3",
      "profile": "/your/private/argus2/argus_steward/.env"
    }
  },
  "limits": {
    "notBeforeMs": 0,
    "expiresAtMs": 0,
    "maxActions": 32,
    "maxProjects": 2,
    "taskPayoutRaw": "1000000000000000000",
    "maxTxGas": 2000000,
    "voteExecuteGas": 1500000,
    "maxFeePerGasWei": "3000000000",
    "maxPriorityFeePerGasWei": "1000000000",
    "maxTotalGasWei": "100000000000000000",
    "maxActorGasWei": "40000000000000000",
    "confirmations": 12
  },
  "bootstrapFinalizations": ["0xREVIEWED_SETUP_FINALIZATION_HASH"]
}
```

The numeric caps above are **illustrative, not recommended production costs**.
Choose explicit owner-approved amounts using reviewed fork measurements and
available Gnosis gas balance. `notBeforeMs` and `expiresAtMs` are actual epoch
milliseconds, duration positive and ≤24 hours; both must fit within the pinned
seven-day PT issuance epoch. Up to 1 PT per research task, ≤8 projects,
≤160 cooperative actions, ≤8M gas per tx, maximum fee ≤1000 gwei, and aggregate
native maximum ≤1 unit are hard upper bounds, not spending authorization.
Worst-case `gasLimit * maxFeePerGas` is conservatively reserved even after a
cheaper receipt; an uncertain send retains its reservation. A binding
`announceWinner` may catch an inner failure, so its gas limit is a separate
explicit owner-reviewed fixed ceiling (≥500k and ≤maxTxGas), not inferred from
a potentially misleading estimate. Even a successful outer receipt is not
proof of executed governance: exact execution events and state must verify.

From a reviewed checkout with the CLI/core built, run:

```sh
node packages/agent/scripts/argus2/live-cli.mjs prepare \
  --state "$STATE" --seed "$PRIVATE_SEED" --out "$NEW_MANIFEST"
node packages/agent/scripts/argus2/live-cli.mjs check \
  --state "$STATE" --manifest "$NEW_MANIFEST"
```

These commands do not read a key, open actor profiles, sign, publish IPFS, or
send a transaction. `prepare` observes the genesis hash, module addresses and
code hashes, chain, bootstrap receipts, nonce and issuance state against
pinned canonical blocks, creates a private new manifest and returns its
approval digest. **Observation is not source authentication.** Compare
the actual hashes/address/version against reviewed release artifacts and
fork results before authorizing real writes. Do not authorize a manifest
simply because `check` passes or the software generated it.

### Verify local actor profiles without network or signing

Before dispatching research under the reviewed live manifest, verify
the dedicated local credentials separately from the keyless chain check:

```sh
node packages/agent/scripts/argus2/live-cli.mjs check-profiles \
  --state "$STATE" --manifest "$NEW_MANIFEST"
```

This operator-only command reads each profile in a separate sanitized short-lived
subprocess, deriving its public address locally and checking the exact bound
chain/org, private custody paths, and any unresolved CLI submission journal. It
does not open the RPC, sign, generate inference, create journals or modify the
checkpoint. Its output contains actor IDs and fixed readiness stages only.
Resolve a blocked profile or journal before starting: `profile` means verify the
absolute real path, owner-only permissions, exact actor/chain/org variables and
that the dedicated profile is not marked read-only; `key` means the local key is
missing/invalid or derives a different address; `journal` means inspect the
unresolved or invalid CLI submission using the existing recovery process;
`worker` means check the installed/built CLI and agent package or operation
deadline. Never delete an unresolved submission to make the check pass. The live transport also performs this check
before new inference/reservations in each run invocation, after any pending signed
transaction reconciliation, so a missing/mismatched profile cannot silently
strand the first research action. The actual signer still independently checks
the selected actor immediately before signing. A readiness result is neither
proof of funds nor authorization to transact.

### Deliberate bounded launch

Only after the explicit review, start the operator-owned local inference
endpoint and verify it is available. The default live provider is the literal
loopback OpenAI-compatible HTTP endpoint with explicit model. The local provider
uses direct one-shot native HTTP to that literal host, never ambient environment
proxy settings, redirects, or global fetch routing. The same bounded abort and
64 KiB response ceiling apply during live research. The endpoint operator must
still establish whether its own server delegates inference externally; literal
loopback authenticates the network destination, not the model computation. A
fixture is not an actual model, and production CLI refuses it. The same command can
explicitly select the reviewed hosted provider **only with additional
per-invocation external-data/cost authorization** as documented below. Clear
inherited `POP_PRIVATE_KEY` and `POP_ENV_FILE` variables before live run;
profile credentials remain only in the actor-specific subprocess. A live run also
refuses inherited `POP_READONLY=1` (or `true`); the separate keyless and profile
checks remain available in a read-only shell.

```sh
node packages/agent/scripts/argus2/live-cli.mjs run \
  --state "$STATE" --manifest "$NEW_MANIFEST" \
  --execute-reviewed "$EXACT_REVIEWED_DIGEST" \
  --endpoint http://127.0.0.1:PORT/v1/chat/completions --model MODEL \
  --steps 32 --follow-minutes 120
```

For separately approved hosted API inference, reuse the dedicated
`ARGUS_PROVIDER_API_KEY` supplied by the operator using the private
[hosted provider setup](agents/argus-ii.md#optional-owner-donated-hosted-api-inference)
(no existing ChatGPT/Codex session or implicit API key acquisition). Select
the exact service/model and independently authorize its research-data transfer
and possible inference costs:

```sh
node packages/agent/scripts/argus2/live-cli.mjs run \
  --state "$STATE" --manifest "$NEW_MANIFEST" \
  --execute-reviewed "$EXACT_REVIEWED_DIGEST" \
  --provider remote-http --allow-external-inference \
  --endpoint https://REVIEWED-HOST/v1/chat/completions --model MODEL \
  --steps 32 --follow-minutes 120
```

The two opt-ins are independent; a reviewed chain digest never grants
hosted inference, and hosted inference consent never grants a chain
transaction. The checkpoint caps provider calls, output tokens, wall and
request time; actual USD cost/credits and provider privacy terms remain
operator-verified. The provider receives only policy-projected research
context, not the manifest/profile or signer. The signer subprocess never
inherits `ARGUS_PROVIDER_API_KEY`. No hosted API request was made in
development testing.

The exact reviewed digest is required. The command can spend real Gnosis
native gas up to the approved envelopes and nothing else. The provider
receives deterministic research requests, never signing authority. The
operator process is part of the trusted boundary: the digest is a scope
binding, not a cryptographic owner authentication service. Do not expose
this command as a provider callable tool.

Each action is serialized by the cooperative lock. The parent verifies
the prior exact canonical receipt prefix and scope before further
inference or reservation. An isolated signer subprocess loads only its
explicit actor profile, reconstructs the exact permitted action from
validated checkpoint and prior IDs, checks the code/authority/nonce/fee
policy immediately before signing, and uses the CLI durable per-account
journal. It reserves the worst-case gas and commits the action and
computed signed transaction hash durably **before the single raw send**.
No fallback, replacement, refill or automatic replay. A receipt must
match the reconstructed exact signed type-2 transaction hash and recovered
actor, nonce, gas, calldata, canonical block, confirmations, action-specific
logs, and required read-back before the independent signer journal settles
and the next decision may be requested. A model cannot expand this scope.

With `--follow-minutes`, the same explicit process polls real vote time and
an already signed pending hash (never resubmits it) within the smaller of
the requested duration and manifest expiration. Each engine slice is
also bounded by checkpoint wall-time/provider limits; each RPC stage has a
90-second cap, and each HTTP request has an eight-second cap. Without
`--follow-minutes`, invoke the reviewed run again after actual vote close and
confirmations. There is no background scheduling, lifetime guarantee,
or automatic start after host restart. A known confirmed failure, mismatched
scope, unknown unsigned pending record or invalid provider response halts;
do not start another run to bypass it.

### Stop and recovery

```sh
node packages/agent/scripts/argus2/cli.mjs stop --state "$STATE"
node packages/agent/scripts/argus2/cli.mjs status --state "$STATE"
node packages/agent/scripts/argus2/live-cli.mjs check --state "$STATE" --manifest "$NEW_MANIFEST"
```

STOP and the manifest's expiry prevent further inference/dispatch; a transaction
that already crossed the send boundary can still settle. Ethereum transactions
do not have a generally enforceable host-time expiry: inclusion can occur
after STOP, the host deadline or an issuance-epoch boundary. The reviewed
worst-case gas and award reservation remains binding; never assume an
already broadcast transaction was canceled by a local time limit. Do not delete a live lock or the pending
record. Once a transaction hash is known, either it is independently proven
canonical with all postconditions and the exact CLI durable journal, or it
blocks subsequent actions. A lost acknowledgement does not mean a send
failed. A revert, stale/reorged receipt, altered code, exhausted fee/nonce
budget, expired manifest, or nonmatching journal must be inspected by the
owner. The adapter will not clear an unknown pending send even if the
network presently has no receipt. Explicit CLI recovery with the correct
actor profile/chain and computed candidate hash can help determine the
existing submission outcome, but it is **not permission to resend** or
edit Argus evidence. The adapter has no automated new authorization/rebind
after expiry or for pre-broadcast failures; preserve the files and get an
explicit reviewed continuation before any change.

### Portability and residual limitations

`cli.mjs export` includes the exact live evidence prefix and pending hash
and preserves STOP. It neither contains nor migrates private profiles or
the CLI's independent per-actor submission journals. Keep those private,
use the same reviewed paths/identities after an authorized migration, and
validate chain receipts again. Changing a profile path/manifest digest or
moving to a different RPC is not silently accepted. A cross-host
authorization-rebind mechanism remains future work. Do not run standalone
rehearsal inference or local-chain replay over a live-bound state.

The trust boundary includes the reviewed host software, owner-selected
dedicated actor profiles, and a reliable canonical RPC. Signed transaction
rehashing detects tampered envelopes, but the RPC still provides block and
receipt observations, not independently verified consensus proofs.
Confirmation depth 12 is a minimum operational check, not a guarantee
against deep reorganization or dishonest RPC. No production account,
balance, transaction, publication or fee was used by the development tests.

The conservative receipt verification revalidates the entire prefix and
scope; it gets more expensive as the research journal grows. The benchmark
below demonstrates actual disposable-local requests, not Gnosis latency.
The optimized transport uses bounded eight-way pinned-block read
concurrency and reuses repeated read responses only within a single canonical
verification snapshot, with an uncached tip re-read. It never caches an
authority/nonce check across a signer boundary or uses a hidden RPC
fallback. A rate-limited public endpoint may still block a run; choose
a sufficiently reliable reviewed RPC and measure its latency before
authorizing real use. RPC timeouts fail closed.

## Evidence

Run the ordinary deterministic tests:

```sh
node --test packages/agent/test/argus2/*.node.mjs
```

Opt-in integration against the POP candidate's disposable **unforked**
Anvil fixture (requires reviewed local POP and CLI builds):

```sh
# From the protocol checkout:
bash script/e2e/argus-local.sh -- node \
  /ABSOLUTE/CLI_CHECKOUT/packages/agent/test/scripts/argus2-signed-local.mjs
```

Fixture-only setup establishes a finite binding window and uses published
disposable Anvil test identities. The actual transport only signs the
approved typed calls. It pauses for the real on-chain vote timestamp; the
test harness, not transport, advances the test clock. Actual measured local
result: 11 distinct signed type-2 EOA transactions, one award of 1 PT,
11 exact canonical receipts, all three CLI journals settled, export/import
and STOP verified. Actual local gas expenditure was
0.003043126201819996 **test-native** units. There was no real Gnosis spend.

Counting-proxy baseline versus optimized same local scenario (includes
receipt/journal reconciliation, export/STOP; fixture deployment excluded):

| Metric | Baseline | Optimized |
|---|---:|---:|
| Proposal + ballot RPC requests | 4,496 | 3,027 |
| Execution + task RPC requests | 8,478 | 5,107 |
| Total RPC requests | 12,974 | 8,134 (−37.3%) |
| Local elapsed | 62.623 s | 43.700 s (−30.2%) |
| Signed research tx / PT award | 11 / 1 | 11 / 1 |

The intermediate optimization measured 7,819 requests / 34.118 s before
the final additional closed-role/optional-module guards. The final run above
includes those checks and concurrent local fork setup; wall-clock timings
are environment-sensitive. The RPC method count is the more useful comparison.

Independent final expanded fault audit (23/23, 4,129 local RPC requests; two deliberately interrupted raw sends, only one forwarded): landed transaction with lost acknowledgement is
reconciled once; dropped-before-forwarding remains pending with no resend or
new inference; wrong digest/identity/genesis/code/mirror/issuance/nonce,
expired authorization, excessive gas, symlink profile, STOP, imported
pending state and canonical rollback cannot proceed. Additional negative controls reject a forged transaction signature with the same claimed hash/from, a reorg at the uncached snapshot-tip recheck, verify read-only manifest preparation with missing profiles, and inject exact
DD poll, PT education/manual request, QuickJoin/education privilege and ADMIN
vouch negative responses. Those seven new closure checks produce no model
inference or raw submission. No production transport
claim is made from these disposable tests.

Reproduce the independent fault harness against the same disposable wrapper:

```sh
bash script/e2e/argus-local.sh -- node \
  /ABSOLUTE/CLI_CHECKOUT/packages/agent/test/scripts/argus2-signed-fault.mjs
```

Optional bootstrap/confirmation integration (same unforked local fixture):

```sh
ARGUS_SIGNED_SETUP_BALLOT=1 bash script/e2e/argus-local.sh -- node \
  /ABSOLUTE/CLI_CHECKOUT/packages/agent/test/scripts/argus2-signed-local.mjs
```

This executes a separate **fixture-only governance** setup ballot ID0 for the
finite voting window, independently proves its successful checkedCall and
then uses its canonical finalization receipt in the reviewed manifest.
The first research ballot is ID1. Every one of the 11 research transactions
waits for 2 actual local confirmations; a repeat invocation before the first
additional block produces no send and no new inference. The separate fixture
mines the extra test block, never the transport. Full signed lifecycle,
award, import and STOP all passed. That final tightened bootstrap run used 6,888 counted local RPC reads/writes
and 31.678 s elapsed. The production minimum is still 12;
this is an actual local confirmation-gating test, not a real-chain finality
claim.

### Actual mixed-release Gnosis fork acceptance

A separate reviewed same-session disposable fork fixture exercised the
**actual mixed-release Gnosis deployment**, not freshly compiled mock
implementations. The source was finalized block 50,016,691,
`0xd6de237ca09939376603c2452ffbc757fd27e477e320cf346e18eabbde972712`.
The read-only upstream relay rejected mutation methods. The local Anvil
chain ID remained **31337** throughout; signed local transactions could
not be replayed on Gnosis chain 100. The unsigned governance pin
workflow is documented in the [reviewed pin planner PR #46](https://github.com/poa-box/poa-cli/pull/46).
The [direct Static founding runbook](../../../examples/argus2/PIN-RUNBOOK.md) is preferred after the separately approved upstream release activation; it requires no local pins. The earlier mixed-release rehearsal below is retained as historical evidence. A fresh mirror organization was created only on the disposable fork,
then its three closed equal voters legitimately passed one nine-checkedCall
setup proposal: six relevant static pins, PT issuance limits (3 PT per
epoch, 1 PT per delegated award), TaskManager bounty reconciliation and
binding timing (10-minute vote, 60-second review, 3,600-second execution
window). Read-back proved org-local pins and unchanged shared roots, no
projects/tasks, founder excluded, no external owner, and zero configured
sponsor operator/funding/budgets.

Two useful negative results were retained. The common public Anvil test
accounts already had nonempty inherited code on the real Gnosis source;
the adapter correctly refused them before signing. Use only independently
verified empty **disposable test identities** on a fork, never assume a
public default mnemonic's accounts are unused. A nested upstream historical
genesis read exceeded the eight-second bound; the adapter again refused
before signing. The fixture's read-only relay subsequently cached the exact
immutable block-zero header observed from two independent Gnosis RPCs;
the production timeout and scope checks were unchanged.

An external reviewed fixture wrapper can reproduce the test by supplying
the active loopback chain in the same process/network session and a
public JSON file in `ARGUS_FIXTURE_MANIFEST`. It must contain only
`chainId:31337`, literal loopback `rpc`, registry and org addresses,
three public disposable actor addresses, the canonical setup finalization
hash array, and the anchored source block number/hash. The harness checks
that anchor and derives only the three independently pre-verified
high-index public **test** wallets (#100001–100003 of the well-known
Anvil test mnemonic); never use these keys on any production chain.

```sh
# Run inside the independent reviewed disposable fork wrapper, after the
# one successful setup vote and before any research projects/tasks:
node packages/agent/test/scripts/argus2-signed-mixed-fork.mjs
```

The actual signed adapter then completed two research projects, **22
distinct signed type-2 transactions / 22 verified canonical receipts**,
both independent rejection-revision-approval task lifecycles and exactly
two capped PT awards. The first research proposal was ID1 after setup
ID0; the next was ID2. Both votes were actually blocked before the
60-second review delay, and all 22 actions waited for the second local
confirmation. A repeat invocation before the first additional block
performed no new send or inference. Missing or altered setup finalization
evidence was also rejected read-only. Each actor's durable CLI journal
settled, sequential nonces matched, state export/import reverified the
entire exact prefix, and STOP halted further work.

Actual local-fork gas total: 0.005260330041345702 **test-native** units.
Measured adapter wall time: 314.162 seconds, excluding earlier setup;
the independent fixture advanced the test clock to shorten actual
vote/review waits and mined extra blocks to exercise confirmation gates.
This is compatibility and safety evidence for the anchored deployed
code and reviewed setup, **not production execution, finality, public
RPC latency, hosted inference or spending evidence**. Production still
requires an independently reviewed current chain, 12 confirmations,
explicit gas and inference approvals, and dedicated non-test profiles.
