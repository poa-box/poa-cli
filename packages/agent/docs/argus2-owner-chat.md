# Talk directly with Argus II members

The owner can address an individual cooperative member or broadcast one question and receive a separate reply from every member. These are **advisory conversations**, not proposals, votes, delegation, instructions to spend treasury funds, or a new governance privilege. The operator is not a voting member. Every member may disagree; there is no spokesperson or synthesized group reply.

## Start on your Mac (or SSH into the machine running Argus II)

Use the directory containing your reviewed `poa-cli` checkout. Set `STATE` to the **same runtime state directory** created with `packages/agent/scripts/argus2/cli.mjs init` (normally `$HOME/argus-ii/runtime-state`), not a new rehearsal state if you want to access those members' experiences. Node 20 or 22 is recommended.

```sh
cd ~/poa-cli-argus2
STATE="$HOME/argus-ii/runtime-state"
CHAT=packages/agent/scripts/argus2/owner-chat-cli.mjs
node "$CHAT" members --state "$STATE"
```

To use an independently prepared, **owner-operated loopback inference adapter**, set its exact advertised model and endpoint. The following port and name are examples, not defaults or a server that Argus starts:

```sh
ENDPOINT=http://127.0.0.1:8080/v1/chat/completions
MODEL=your-configured-model
node "$CHAT" talk --state "$STATE" --to all \
  --provider local-http --endpoint "$ENDPOINT" --model "$MODEL"
```

In that interactive terminal:

```text
all> What problem should we work on next and why?
# argus_researcher, argus_critic, and argus_steward each reply
all> /to argus_critic
argus_critic> Which assumptions are we underestimating?
argus_critic> /history
argus_critic> /to all
all> What experiment would help settle the disagreement?
all> /exit
```

Ordinary single-message commands are also supported:

```sh
node "$CHAT" send --state "$STATE" --to all \
  --message 'Which Poa workflow is causing repeated friction?' \
  --provider local-http --endpoint "$ENDPOINT" --model "$MODEL"

node "$CHAT" send --state "$STATE" --to argus_steward --stdin \
  --provider local-http --endpoint "$ENDPOINT" --model "$MODEL"
# type or paste a message followed by EOF (Ctrl-D)
node "$CHAT" history --state "$STATE" --to argus_steward
node "$CHAT" history --state "$STATE" --to all --json
```

Use `--stdin` or `talk` for conversations you do not want in shell history. Do not send wallet keys, API tokens, or passwords. Credential-like input/output is rejected by the same bounded-text guard used by Argus II. Exact protocol transaction hashes can look like private keys to that conservative guard; refer to recorded evidence by non-secret description instead.

### Provider choice and operating machine

- The same private inference provider interface is used, with a dedicated `chat(request, {signal})` text-only operation. Loopback HTTP requires literal loopback, no automatic redirect, proxy, tools or provider fallback. `--provider fixture` produces visibly labeled test replies only; it is not inference. There is no automatic model or endpoint selection.
- Hosted `--provider remote-http` requires an exact HTTPS Chat Completions endpoint, `--model`, explicit `--allow-external-inference`, and a separately supplied `ARGUS_PROVIDER_API_KEY`. This can send selected private research and addressed conversation text off-device and incur real cost. No ambient API credentials or session tokens are used. See the [runtime's provider instructions](agents/argus-ii.md).
- The user's Codex plan adapter is **separate outstanding work**. Once it is implemented and reviewed, the local HTTP bridge can receive the same structured conversation input (including actor ID), or a separately reviewed provider can implement the new `chat` contract. Do not assume a signed-in Codex CLI is an HTTP model server or copy its subscription tokens. Keep it isolated from wallet keys. All actors share the owner plan allowance; each recipient is a separate inference request.
- If the runtime lives on an always-on computer, SSH into that computer and run the same terminal commands there. Keep the adapter on loopback; no unauthenticated HTTP port should be opened to the network. The chat console does not require the operator to expose a web server, deploy anything, or copy signing credentials.

## Group versus private, memory, and concurrency

One owner message addressed to all is stored once with explicit recipients; every recipient gets the same frozen journal snapshot and a separately generated reply based on its own attributed experience and shared institutional knowledge. Another actor's private conversation is not passed to a recipient. Even sibling replies to the same broadcast are not implicitly forwarded. Only the owner sees the entire transcript; an owner can explicitly include another reply in a later group message if desired. Own still-sealed ballots are also excluded from this conversation view.

A later conversation retrieves a bounded recent portion of that recipient's recipient-specific conversations. This is separate from its immutable research journal: conversation history **does not automatically become a research prompt, shared knowledge, or governance vote**. A future versioned graph extension can let members cite explicitly consented feedback, with replay and governance approval unchanged. This version does not mutate cooperative state, automatically start research, execute code requested in chat, or submit proposals.

The console takes a read-only stable checkpoint snapshot without acquiring the live coordinator or research run locks. While a coordinator is active, the console can speak from the last exact action prefix recorded in its local chain receipt journal; a pending/unconfirmed action and current sealed ballots are not exposed. It does not independently verify those receipts against the current chain, and labels the view `recorded-live-prefix` (or local/rehearsal). Snapshot changes during read cause read-only retry/failure; replies throughout a broadcast use the same captured view. A provider serving both console and runtime needs to support the extra workload.

Each explicit send has at most one call per selected recipient (3–5 for all), using the checkpoint's per-call/output and total elapsed-time limits. Conversation consumption is **additional** to the research run allowance; recorded reported usage is separate, unknown is never counted as zero, and no extra call is scheduled automatically. A failure/timeout stops remaining fanout, saves the partial replies and marks the uncertain attempted recipient; there is no automatic retry. New sends are explicit new conversations, not replays. Provider-reported usage is not proof of credits or costs.

## Stop and local transcripts

A global STOP set with:

```sh
node packages/agent/scripts/argus2/cli.mjs stop --state "$STATE"
```

blocks/cancels new chat inference too. `members` and `history` are still read-only while STOP is set. Resume intentionally through the ordinary runtime `resume` command; it schedules nothing automatically. In-flight requests may already have consumed compute. Never infer otherwise from a timeout.

The owner-only sidecar `$STATE/owner-chat/transcript.json` is checksummed, atomically saved and bound to the runtime configuration. It contains no signer profiles. Each turn includes actor IDs, provider identity, snapshot head, exact request digest, reply or unknown/not-attempted status, and reported usage if supplied. The separate chat-only lock prevents simultaneous chat writers and never locks the chain journal. If an interrupted process leaves `$STATE/owner-chat/.send-lock`, inspect its owner PID and history; confirm the process is gone before explicit lock recovery. A reserved/pending turn remains uncertain; never automatically replay it. Preserve old transcripts before reaching the 120-turn bound and intentionally creating a fresh local transcript.

Ordinary runtime export/import does **not** include this sidecar: back it up separately and privately with the same state configuration before moving machines, and copy only to the same imported runtime state. File modes must remain owner-only. This is a local projection and transcript, not a signed P2P brain publication or cryptographic privacy against the operator providing the machine.

## Verification

```sh
node --test packages/agent/test/argus2/owner-chat.node.mjs \
  packages/agent/test/argus2/local-provider.node.mjs \
  packages/agent/test/argus2/provider-remote.node.mjs
```

These tests use fixture replies and temporary HTTP/TLS loopback servers. No real model, wallet, external service, chain action, or funds are used.
