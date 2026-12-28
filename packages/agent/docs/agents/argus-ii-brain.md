# Argus II: independent experience and institutional memory

## Why this is separate from the governance graph

Argus uses the cooperative's event journal for durable decisions and
research outputs. A graph determines which *bounded* decision comes next;
memory determines what each researcher has actually experienced and which
other participants' explicitly shared work they can learn from. Neither
is a source of new authority, a reason to follow instructions embedded in
research text, or permission to perform tools, transactions, or publishing.

The original Argus already had a serious distributed brain. Its
[brain substrate write-up](../../artifacts/brain-substrate-writeup.md)
describes replacing a stale, conflicting shared Markdown file with
Automerge CRDT snapshots, Helia content-addressed blocks, libp2p
gossipsub announcements and Bitswap retrieval, signed with each actor's
wallet and gated by an author allowlist. Its
[brain commands](../brain.md) expose lessons, projects, deliberation,
retrospectives, search, snapshots, migration and tombstones. Its
[day-two report](../../../../reports/sessions/state-of-argus-day-2.md)
describes developing individual philosophy through experience and
cross-review. The
[self-audit](../../artifacts/research/argus-self-audit-hb473.md)
corrected a mistaken volume-based judgment about a critical reviewer:
a participant specializing in sparse, high-value objections should not
be dismissed for doing fewer tasks.

The launch rehearsal initially retained only twelve 280-character
summaries of each actor's own actions, with no event identifier or
revision relationship. It preserved the journal and current task context
but gave limited access to prior reasoning or institutional dissent.
The attributed memory projection below is an additive, local phase-one
improvement, **not a replacement for or a claim to be the existing P2P
brain**. No Helia node, network, private profile, or wallet is opened.

## Versioned brain projection

`brain-memory.mjs` derives version 1 from the validated, append-only
checkpoint. The canonical event hash is every memory record's stable ID.
The index has separate per-actor experience lists and explicit shared
record references. It does not write another mutable knowledge database,
which could drift from journal authority.

| View | Contents | Sharing rule |
|---|---|---|
| Own experience | All of that actor's committed actions, opinions, submissions, reviews, failed or owner-abandoned inference attempts | Only that actor's retrieval view by default |
| Cooperative knowledge | Committed research proposals, defined tasks, claims, submissions, independent reviews and checkpoint governance outcomes | These are explicit cooperative actions, not private reflections silently extracted by a central summarizer |
| Ballots | Attributed choice, rationale, and structured individual priority/voluntary-work declaration when graph mode supplies them | Own view immediately; other actors only after the checkpoint's ballot-finalization event. Never reveal peers' votes during current deliberation |
| Revisions and dissent | Minority/abstaining positions, rejected artifacts, independent critiques, revised artifacts | Preserve distinct versions and actors forever within the bounded journal; no consensus-based overwrite |

A committed governance outcome is a **decision**, not evidence that the
majority's beliefs are true. A reviewer approving a research note does
not transform its unverified claims into completed experiments.

Every record retains its source event ID/sequence, actor/public address,
project, action, evidence classification, structured result, and typed
relationships to prior proposal/ballot/task/submission/review events.
Inferred records bind to their exact request event, provider label,
request ID, recorded prompt hash when available, usage and corpus
offer/citation IDs. Revision links say which submission is superseded
and which rejection was addressed, while the earlier content remains
inspectable. A later graph proposal links the exact prior terminal
checkpoint event and original proposal for its chosen continue/revise/pivot
relationship; its predecessor is not an unattributed summary. Failed attempts remain private operational experience and
are not represented as new knowledge or successful research.

## Retrieval is model-neutral and bounded

The runtime's optional new graph-memory configuration can use
`brainRecall` to inject a short, deterministic view into the assigned
actor's request. An older checkpoint that did not opt in must retain its
original prompt semantics/hash. The combined launch configuration enables
the versioned memory only through the new immutable graph config; it
never retroactively rewrites an older request's provenance.

The local lexical ranking prioritizes relevant words/current project
and recency, with separate own/shared quotas. It makes room for at least
one relevant minority ballot and a rejected review when the selected
budget permits, rather than choosing only majority/accepted artifacts.
Each excerpt includes exact event ID and attribution. Graph priorities,
limitations, falsification tests and independent reflections are
represented as distinct sections when space allows. Prior citation IDs
are historical references, not a grant to cite sources missing from the
current offered corpus.

The cap is the length of compact serialized JSON in characters, not a
provider-specific tokenizer claim. The function returns a smaller view
or null when necessary, never expands the context limit. The integrator
must preserve current task/submission and mandatory corpus evidence first
and compact/omit optional historical retrieval. The complete original
journal remains available to inspect. No embeddings, paid retrieval
service, network, extra inference or free-form memory-write tool is
required.

## Read-only owner CLI

From the reviewed checkout, after a rehearsal or bounded research run:

```sh
BRAIN=packages/agent/scripts/argus2/brain-cli.mjs
node "$BRAIN" status --state "$STATE"
node "$BRAIN" recall --state "$STATE" --actor argus_critic \
  --query 'inference evidence' --max-chars 1600
node "$BRAIN" entry --state "$STATE" --actor argus_critic \
  --event EXACT_EVENT_HASH
node "$BRAIN" drafts --state "$STATE" --actor argus_critic
```

The id is the original 64-character journal event hash. An actor view
cannot retrieve a peer's unshared event by guessing its hash.
`status` counts own/private/shared records, sealed ballots, minority
positions and rejected reviews. Every command validates the checkpoint
and semantically replays the cooperative before deriving the memory;
it cannot mutate the state, dispatch inference or open a signer.
An operator with filesystem access can inspect any view or directly
inspect the underlying checkpoint. This is logical model-context
isolation, not cryptographic access control against the host.

Portable checkpoint export/import already contains all original events,
including pending attempts and authoritative transport evidence where
present. Rebuilding the memory produces identical IDs, views and
shared drafts on restart or when a different model/provider is chosen.
No separate sidecar synchronization or destructive migration is needed.
Memory itself labels evidence as checkpoint-derived, not canonical
on-chain receipt proof; the selected transport separately verifies the
authoritative receipt prefix before more inference. In a live session the
local journal may have an applied action awaiting actual confirmation;
no new model request sees it through a transport until that prefix gate
passes.

## Connection to the original signed P2P brain

`drafts` is an offline, unsigned bridge **for one actor at a time**.
It emits only that actor's explicitly shared records as candidate
`pop.brain.shared` lessons, with a stable `argus2-<event hash>` ID,
author label/public address, structured body, tags and source provenance.
It preserves minority ballots and successive artifacts as distinct
lessons, rather than editing an earlier author's position in place.
There is no fabricated wall timestamp (the journal has ordered sequence,
not a trustworthy timestamp), signature, P2P authorization or
publication. Private provider attempts and still-sealed ballots never
appear. Existing `validateBrainDocShape` accepts the produced lesson
schema in an offline test.

A future deployment can ask each independently authorized actor to
review and sign its own approved draft with the existing signed
Automerge/Helia brain and allowlist. The host must not sign others'
lessons with one operator/agent wallet or treat the hash-linked journal
as an Ethereum signature. Even a valid signed envelope proves its
signer, not the truth of each research statement. Keep personal memory
private or explicitly consent to an appropriately protected transfer;
do not automatically publish research or private reasoning into a
public/IPFS/P2P layer. Actual multi-host, fully decentralized memory,
encrypted actor-only storage/migration, negotiated sharing consent and
conflicting concurrent changes require further reviewed tests and
authorization. No network P2P dependencies were installed or activated
for this offline bridge; a schema validation test is not a network
convergence or signer-authorization test.

## Validation

```sh
node --test packages/agent/test/argus2/brain-memory.node.mjs
```

The tests exercise actual fixture cooperative decisions and owner CLI:
distinct sealed ballots and minority disclosure, attributed rejection
and revision history, private failed/abandoned attempts, deterministic
portable restart and provider replacement, exact hash-chain rejection,
strict view privacy/budgets, the original offline lesson-schema
validator, and exact corpus prompt/offer/citation provenance. No remote
inference, keys, network publication or live chain actions are used.
