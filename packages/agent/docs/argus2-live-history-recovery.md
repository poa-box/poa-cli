# Argus II local-live history and interrupted submissions

This is the receipt/transaction safety contract for the separate, explicitly
reviewed local-light/local-full transport. It is not evidence that the pinned
light client completed authenticated Gnosis synchronization in the cloud.
It never signs or sends a transaction, reads key profiles, edits active
manifests, chooses a new RPC provider or consults an index. An RPC response
from the vetted daemon is trusted to authenticate its block/header/receipt
roots; these helpers check those responses and exact signed envelopes rather
than independently implementing Gnosis consensus.

## Before send

The isolated actor worker owns nonce allocation and the private submission
journal. Before its one allowed relay call it persists the computed signed
transaction hash, event/intent, actor, nonce, gas reservation, and freshly
authenticated `fromBlock` (decimal) and `fromBlockHash`. Do not log or export
raw signed bytes. Missing acknowledgement means uncertain, not failed send.
The host must not infer non-submission from a null transaction/receipt lookup,
a disconnected daemon, pending nonce, or an exhausted search window.

## Reopen or recover without resending

A confirmed local-mode receipt records `blockNumber` (decimal),
`blockHash`, `transactionIndex` (decimal), the verified signed transaction
hash, and actual gas. For every live prefix verification the selected daemon
must provide the authenticated full block body and `eth_getBlockReceipts`.
The verification helper binds the expected hash to the exact block/index,
checks ordered body and receipt membership, unique hashes, cumulative gas,
canonicality and the authenticated selected tip, then independently reconstructs
the type-2 signature, exact intended calldata, nonce, gas envelope and effects.
It compares the RPC effective price to the authenticated block base fee and
signed fee/priority ceilings. Prior event logs and canonical action IDs are still
checked by the existing protocol prefix verifier.

If a crash happened before the mined block location was recorded, a direct
hash lookup is only a location hint. The helper independently validates
the hinted block body and receipts; contradictory hints refuse. If the
daemon's in-memory hash index has been lost, it searches from the recorded
before-send anchor to the authenticated tip (at most 256 blocks), descending
through authenticated parent links. It rechecks canonicality, validates
the actual included full body/receipt list, and records the resulting
block location on successful reconciliation. A complete scan without a
matching hash returns *unknown*. It cannot authorize a new send, replacement,
nonce reuse, or advance to the next action.

A mined status-0 receipt that matches the exact authorized transaction is
a consumed nonce and spent gas, not a successful task event. The terminal
failure marker includes hash, block location and actual gas; the private
signer journal settles as failed, while the host retains the pending event
with the failure marker. No automatic retry/refund/replacement. If recovery
or marker verification fails, preserve the existing pending state and STOP.

## Unavailable history is a real operational blocker

The pinned light client's old hash index may disappear on restart, and
the authenticated block/receipt history is bounded (up to 256 ancestors,
approximately 21 minutes at 5-second Gnosis slots; actual discovery may
have a shorter window). A known old block outside the retained horizon
refuses rather than use an unchecked success flag. An unknown transaction
inclusion scan beyond the configured bound also refuses even in full mode.
A timeout/limit is separate from an unavailable or contradictory result.

If available in the reviewed local-full mode, exact recorded block/index
can be verified by the explicitly selected operator-owned history-capable
full node. That mode is distinct from local-light; there is no public-RPC
or full-node fallback. Do not change an active manifest or edit a pending
journal to point to another source. The explicit operator-only [migrate-to-full command](argus2-local-live.md#4-recover-renew-or-explicitly-migrate) requires renewed
owner approval, exact preserved pending envelope/hash and independently
verified canonical evidence on the selected source. If that cannot be
established, remain blocked. Inspect the public transaction hash, recorded
start block and actor nonce in the private owner journal; retain the
checkpoint, evidence file, manifest and all signer journals. Nothing in
this helper authorizes manual transaction replacement or replay.

### Future all-light durable proof route

Longer offline operation beyond the light-client horizon is not yet
established. A compact, independently verifiable finalized archive would
retain the canonical execution block headers and a bridge of authenticated
header hashes to a later independently reviewed finalized anchor. For
each observed transaction store typed transaction inclusion (exact signed
transaction hash and transaction-trie proof), typed receipt inclusion
(receipt-trie proof, status, logs and cumulative gas), and the preceding
receipt's cumulative gas proof where the transaction index is nonzero.
Derive effective price from authenticated base fee and signed fee caps.
Reconstruct the canonical header hash with the correct network/fork
fields; verify both trie roots and paths at the exact transaction index,
then verify the header ancestry bridge against the renewed finalized
anchor. Before the daemon's history expires, record the bridge; after a
long offline gap where no authenticated bridge can be recovered, refuse
or use separately approved owned history. This is an explicit future
design, not an implemented proof archive or an unchecked persisted result.

## Test evidence

`node --test packages/agent/test/argus2/live-history.node.mjs` exercises
in-memory authenticated-response fixtures and disposable signing keys
without any network calls or external sends. Cases include recorded
location when the hash index is gone, never-recorded inclusion on restart,
empty scans, history limits, full-mode known old location, contradictory
hash index, missing/altered bodies or receipts, canonicality changes,
exact signed-envelope/fee mismatches, insufficient confirmations and
mined status-0 receipt/marker. Real peer synchronization and relay are
separate from these fixture tests.
