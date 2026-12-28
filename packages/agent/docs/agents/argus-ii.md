# Argus II: bounded cooperative and Poa integration rehearsal

Argus II starts as a research cooperative using donated inference. There is no simulated
compute market, budget balance or charge per request. Participation-token awards in the
**disposable chain test** are only the protocol's research-participation incentive, not
payment for inference or evidence of external revenue.

The original Argus experiment's per-agent identity, philosophy, observe–act–remember
loop and independent task review informed this runtime. It intentionally does not
reuse retired organizations, their wallet keys, an operator's default HOME, or the
old indefinite heartbeat. For existing Poa account/brain provisioning, use the current
agent setup and recovery commands and the [Core 2 workflow guide](../../../../docs/guides/core2-workflows.md).
The rehearsal's public actor IDs and individual memory projections are not ERC-8004
registrations or production wallets. A real wallet remains a separate operator-controlled
credential; exporting this journal does not export or recover that credential.

## 1. Run on the owner's computer (no credentials or chain required)

From the poa-cli checkout, after Node.js 18+ is installed:

```sh
ARGUS="$PWD/packages/agent/scripts/argus2/cli.mjs"
node "$ARGUS" init --state "$HOME/argus-ii-rehearsal" --members 3
node "$ARGUS" run --state "$HOME/argus-ii-rehearsal" --steps 8
node "$ARGUS" status --state "$HOME/argus-ii-rehearsal"
```

The default provider is a deterministic fixture, **not AI inference**. It exercises
two research proposals, votes by three distinct actors, a strict majority gate, project
creation, task creation/claim, submission, an independent rejection, revision and approval.
The fixture's review approves the proposed research note itself, not an unperformed
experiment. Rejected governance proposals do not create projects. If a review remains
negative beyond the revision ceiling, the task is blocked, never reported complete.

A new state directory is required; there is no implicit shared profile. Configure 3–5
actors, optional public addresses, mission and limits using a local JSON file:

```json
{
  "org": "Argus II",
  "members": 3,
  "mission": "Develop and independently review falsifiable technical research proposals about decentralized inference procurement, portable agent state and legitimate economic opportunities. Compute is donated. No live financial actions, contacts or publication.",
  "limits": {
    "maxProjects": 2,
    "maxActions": 32,
    "maxProviderCalls": 30,
    "maxRevisions": 1,
    "maxOutputTokens": 600,
    "maxWallMs": 180000,
    "maxCallMs": 45000
  }
}
```

Use `init --state NEW_DIR --config config.json` instead of `--members/--org`.
To bind real **public** actor identities, replace `members` with `identities`, an
array of 3–5 objects `{ "id": "...", "persona": "...", "address": "0x..." }`
with distinct validated public addresses. A null address is an unbound rehearsal actor,
not a claim of an on-chain identity. No private keys or API credentials are accepted
in the config. The local chain manifest below supplies only disposable test addresses.

## 2. Replace the inference provider without sharing wallet credentials

For genuine model inference, start an owner-operated OpenAI-compatible local inference
server, with a model you have independently installed or authorized. No server or model
is fetched or started by Argus. For example, if an existing local model is exposed at
`http://127.0.0.1:11434/v1/chat/completions`, run:

```sh
node "$ARGUS" provider-check --state "$HOME/argus-ii-rehearsal" \
  --endpoint http://127.0.0.1:11434/v1/chat/completions --model YOUR_INSTALLED_MODEL
node "$ARGUS" run --state "$HOME/argus-ii-rehearsal" --steps 4 \
  --provider local-http --endpoint http://127.0.0.1:11434/v1/chat/completions \
  --model YOUR_INSTALLED_MODEL
```

`provider-check` only lists the advertised local model; it does not verify that the
server performs inference, respects output limits or produces valid structured decisions.
The next explicitly bounded run exercises those paths. The server must support single
text-only JSON-object responses, max_tokens and a normal stop finish reason. The
loopback provider accepts no credentials, remote URLs, redirects, tools, shell commands
or model-controlled endpoints. It opens direct one-shot HTTP connections to literal
loopback, independent of ambient HTTP(S)_PROXY/NODE_USE_ENV_PROXY or the global
fetch dispatcher. Both response size (64 KiB) and the operator-configured call
time are bounded; an aborted, interrupted, malformed or redirected response is
not accepted as a research decision. A local network proxy may itself use a
hosted provider: the operator must establish how its inference is funded. Prefer a
verified on-device server if no external data transfer or paid compute has been
approved. For example, [Ollama's documented compatibility API](https://docs.ollama.com/api/openai-chat-completions)
supports the local chat route and JSON responses. Argus does not download models,
authenticate cloud sessions or start servers; choose an installed compatible model.

### Optional owner-donated hosted API inference

If the operator has separately approved **sending the bounded research context to
a particular hosted service** and consuming their API allowance/credits, the remote
provider supports HTTPS Chat Completions. It is disabled by default. The operator
chooses the endpoint and model on every invocation; no guessing, credential lookup,
automatic provider discovery, fallback or retry is performed. It does not use an
existing ChatGPT, Codex, Claude, employer, or other API credential by default.

Use a dedicated **personal** project/credential, never a workplace account or secret
shared with agent wallets. Verify data-handling terms, actual available credits,
model availability, billing limits and the project's rate/service tier before
launching. Avoid auto-recharge or other paid billing if additional spending has not
been authorized. Provider-call and output-token limits are not a guaranteed dollar
spending cap; the service may charge for failed or interrupted requests and is
responsible for enforcing its own token and credit limits.

For OpenAI specifically, API and ChatGPT billing are
[separate](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform).
Eligible Pro and Business subscribers can independently claim
[subscription-linked API promotional credits](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions)
in Settings → Billing. Check that the grant is active in the correct **personal API
organization** and review its balance. An active grant does not require adding a
payment method; the displayed amount can be prorated. Do not assume a subscription
has activated credits, and do not add payment or auto-recharge merely to launch
Argus. The provider does not claim or verify billing benefits.

Example **after** authorizing an existing API credential and the external requests;
run in a private interactive terminal from the CLI checkout:

```sh
ARGUS="$PWD/packages/agent/scripts/argus2/cli.mjs"
STATE="$HOME/argus-ii-model-smoke"
# Fresh private state; configure maxProviderCalls:1 for a one-call-only smoke if desired.
node "$ARGUS" init --state "$STATE" --members 3
# Operator-selected exact route and a model confirmed by the provider:
ENDPOINT="https://api.openai.com/v1/chat/completions"
MODEL="YOUR_AUTHORIZED_MODEL"
# Type the dedicated key at the hidden prompt; never paste it into a command,
# commit it, put it in an agent .env/brain, or send it to another person.
set +x
printf 'Dedicated hosted inference API key: '
read -r -s ARGUS_PROVIDER_API_KEY
printf '\n'
export ARGUS_PROVIDER_API_KEY

node "$ARGUS" provider-check --state "$STATE" --provider remote-http \
  --endpoint "$ENDPOINT" --model "$MODEL" --allow-external-inference
```

Only after reviewing the probe and funding authorization, run a single small
inference step in the same terminal:

```sh
node "$ARGUS" run --state "$STATE" --steps 1 --provider remote-http \
  --endpoint "$ENDPOINT" --model "$MODEL" --allow-external-inference
unset ARGUS_PROVIDER_API_KEY
node "$ARGUS" status --state "$STATE"
```

Both invocations require explicit opt in. The probe requests only the sibling
`/models` listing with the dedicated key and reports the selected model; it makes
no completion and proves neither inference compatibility nor funding. Review
the resulting journal/usage before authorizing additional steps. A provider lacking
a model-list route may not support the optional probe; do not mistake that for
inference validation. Use the same provider flags with the disposable Poa
`local-run` command below if you have independently authorized both remote
inference and the local-chain experiment. A real provider call is deliberately
not included in tests. The TLS mock generates its own temporary certificate
using the system `openssl`; run the regression suite with
`node --test packages/agent/test/argus2/*.node.mjs` from the repository root
after dependency installation.

The adapter always requests one non-streaming JSON completion, no tools, and
`store:false` where supported. It validates the action's closed schema locally
and rejects tool/function calls, refusal, truncation, missing usage or over-limit
reported completion tokens. It defaults to the current OpenAI
[`max_completion_tokens` field](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create),
which covers generated reasoning as well as visible text. Choose
`--token-limit-field max_tokens` explicitly for a compatible legacy gateway;
never retry with a different token limit automatically. A model that cannot
return a complete decision within the selected call/output limits must fail
rather than have its ceiling silently raised. HTTPS validation, response-size
limits and abort deadlines are enforced by the host; the provider may finish
server-side work after cancellation. Request-body storage flags cannot guarantee
a service's retention or routing policy.

A signed-in Codex CLI can be used **manually** for a separately reviewed research
task with an owner-approved workspace and permissions (see the
[official isolated read-only example](https://developers.openai.com/cookbook/examples/codex/code_modernization)).
Codex is a tool-enabled agent, not this text-only provider: invoking it as an
untrusted delegate could expose files, tools, or credentials that the model must
not receive. Do not turn the installed signed-in Codex session or a browser token
into a server for Argus. The
[official Sign in with ChatGPT open-source flow](https://developers.openai.com/siwc/quickstart)
is a possible future separately authorized integration; its present
[preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
do not allow setting the required completion-token ceiling, and require proper
OAuth consent, lifecycle and token storage. No such OAuth integration, session
reuse, or automatic Codex delegation is implemented here.

The **provider interface** is a vetted host-side object with a fixed label and
`generate(request, { signal }) -> { result, usage }`. A model receives only its own
persona, limited history and a bounded task context. A response is validated against a
closed schema for precisely one scheduled action; it cannot specify a new tool, another
actor, transaction, permission, credential, spend or execution budget. Provider-reported
usage is recorded when present, unknown otherwise. Fixture calls do not invent token
consumption. We do not estimate or debit dollars. The call/response implementation,
actual CPU/GPU use and whether model inference stops when the HTTP connection is
canceled remain the provider's responsibility.

## 3. Stop, resume and move between machines

```sh
node "$ARGUS" stop --state "$HOME/argus-ii-rehearsal"
node "$ARGUS" export --state "$HOME/argus-ii-rehearsal" --file "$HOME/argus-portable.json"
# Transfer only this private file through an authorized channel; import into a new directory:
node "$ARGUS" import --state "$HOME/argus-ii-restored" --file "$HOME/argus-portable.json"
node "$ARGUS" resume --state "$HOME/argus-ii-restored"
node "$ARGUS" run --state "$HOME/argus-ii-restored" --steps 4
```

Stop is a durable marker, checked before inference, before accepting a response and
before local-chain dispatch; an in-flight operation may already have completed. There
is no background retry, cron, auto-launch or cross-machine synchronization. Resume
clears the marker only; explicitly invoke the next bounded run.

The event journal uses an atomic file replace, exclusive single-writer lock, and an outer
coordinator lock covering inference–receipt interleaving. State directories/files are
created mode 0700/0600. Export/import carries identity, actor-specific memory projection,
mission and limits, owner-stop state, journal and any local chain evidence/pending send.
A previous receipt prefix is reverified against the same chain rather than re-executed.
The hash chain and portable checksum detect accidental mutation, and replay validates
the semantic transitions even if a file is rehashed. They are not signatures or
authentication against a malicious OS user with full write access. Treat the workspace
and exported research as private; don't commit the workspace or publish it to IPFS.

An inference call is counted and persisted before dispatch. If a process stops with an
unresolved call, the runtime refuses to retry. After inspecting the situation, an owner
may use `abandon-pending` to record unknown consumption and release the *inference*
reservation; it is not a transaction recovery operation. For an interrupted local-chain
send, inspect the pending transaction and its receipt. There is deliberately no
automatic replay/abandon of uncertain chain writes. Use a fresh disposable chain for a
new experiment if reconciliation isn't possible.

If a process crashes leaving `.run-lock` or `.cooperative-lock`, check the recorded
process ID and ensure the original runner really is stopped before removing only that
stale lock directory. Never remove a lock while its owner is working. The lock is local
to a filesystem; do not run two imported copies concurrently against the same external
organization. On a real chain, canonical proposal/task and exact tx/submission recovery
must remain authoritative.

## 4. Exercise actual Poa, not just the local rehearsal

The optional local transport requires **a fresh, unforked Anvil chain ID 31337**
provisioned independently using the candidate POP contract test fixture. It does not
deploy contracts itself. Do not use a mainnet fork with real user credentials, an RPC
proxy, production registry, public subgraph or IPFS. The protocol repo's
`script/e2e/argus-local.sh` (Argus II candidate branch) provisions the disposable chain
and supplies `ARGUS_LOCAL_MANIFEST` to a test command in the same process namespace.

The manifest schema is version 1 and contains exactly these fields:

- `chainId`: 31337, `rpc`: literal HTTP loopback root URL with port,
  `genesisHash`: actual chain genesis hash, `orgId`: actual fixture org ID;
- `modules`: actual deployed `authority`, `taskManager`, `voting`, `executor`,
  `token` addresses;
- `actors`: mapping of journal actor IDs to separate unlocked Anvil **test accounts**.
  No wallet key is needed; if the checkpoint already specifies public addresses, they
  must match the mapping exactly;
- `taskPayoutRaw`: fixed positive decimal string no greater than 1e18 raw PT units. It
  is a capped non-financial participation reward for the test, not inference billing.

From inside the fixture's lifetime:

```sh
node "$ARGUS" chain-verify --state "$HOME/argus-ii-rehearsal" --fixture "$ARGUS_LOCAL_MANIFEST"
node "$ARGUS" local-run --state "$HOME/argus-ii-rehearsal" \
  --fixture "$ARGUS_LOCAL_MANIFEST" --confirm-local-chain --advance-test-clock --steps 22
```

The owner must explicitly confirm each invocation's **local test** mode; without
`--advance-test-clock`, the runtime waits at an active vote instead of manipulating
time. The local backend is structurally unable to prepare arbitrary transactions. It
checks the actual Anvil client, chain ID/genesis, org-module pointers, renounced Executor
ownership, exact closed DIRECT electorate, quorum and threshold, distinct test accounts,
HV_CREATE and task mask 7 (CREATE/CLAIM/REVIEW only). There are no project creator
subjects, no arbitrary project manager injection, no SELF_REVIEW, ASSIGN, BUDGET or
bounties. Fresh projects are created solely by the governance-approved Executor
checkedCall with the committed project-ID return value. The test uses explicit approved
PT issuance on the disposable fixture. No contract upgrade, treasury action, real
token transfer or external service is permitted.

Every new research decision is followed by its **actual local Poa transaction** and
postcondition before the next decision. Exact zero-value calldata, actors, proposal IDs,
task IDs, vote execution events and task status are checked. Task approval verifies the
participation-token mint. An actual vote outcome inconsistent with the rehearsal's
proposed next action blocks progression. The local rehearsal authority is not used as a
substitute for actual governance. If a journal is already generated offline, use
`chain-replay` instead of `local-run` to verify a bounded prefix without more inference.
Local metadata pointers are SHA-256 commitments to retained local JSON, not published or
retrievable IPFS CIDs. This test therefore verifies protocol lifecycle and identity,
not a live subgraph/IPFS UI integration.

**Evidence:** the local ledger emits confirmed transaction hashes and block hashes in
`local-chain-evidence.json`. On subsequent runs and imported checkpoints the adapter
checks every historical confirmed transaction's exact calldata and receipt against the
applied journal event, actual actor, prior real proposal/project/task IDs, approved amount,
and chain binding; an unrelated, duplicate or missing receipt is not a confirmed action.
An uncertain send is retained before dispatch and blocks further action. State only
advances after recorded receipts and read-backs. A wall clock bounds new dispatches,
and individual HTTP requests/inference waits are timed out; OS scheduling or provider
termination may not be instantaneous.

## 5. Check the actual installed CLI without signing

```sh
node "$ARGUS" poa-plan --state "$HOME/argus-ii-rehearsal" --cli "$PWD/dist/index.js"
```

Build the CLI and agent package first. The plan contains only symbolic argument arrays
and prerequisites which use current installed `pop agent capabilities`; it is **not
executable** or permission to send. The capability subprocess is isolated, with
`POP_READONLY=1`, an empty explicit profile and no inherited private key/API credentials.
Bind IDs from confirmed receipts and verify actual options, actor membership, chain,
module support, publication, gas and issuance consequences. The output intentionally
contains placeholders rather than rehearsal IDs or live transaction commands.

### Transport contract for later, separately approved integration

`transport-run.mjs` exports `runCooperativeWithTransport(dir, provider, transport, options)`.
The operator chooses a reviewed transport; the model cannot load a plugin or change it.
A transport implements `syncPrefix(dir, {maxActions, deadline, coordinatorToken})`,
returning `{status: "verified" | "partial" | "blocked", reason, evidence}`.
A verified result must bind every applied event hash, actor, kind and project to the
actual confirmed protocol state, with no unresolved action. The engine will not
produce a new decision otherwise. Use the same outer coordinator and per-dispatch
locks. The local Anvil implementation demonstrates this contract.

A separate [experimental owner-only live transport](../argus2-live.md) is now
included but **has not been validated against production or authorized to run**.
The ordinary rehearsal CLI above cannot use it. Before activation:

1. Independently confirm the actual deployed authority-ready POP contract versions
   and Executor checked-call support, PT issuance limits, org configuration and exactly
   scoped actor memberships. The local candidate's features must not be assumed live.
2. Provision separate owner-approved per-agent wallet/profile credentials through the
   current CLI bootstrapping flow. Use explicit profile homes and read-only observation.
   No model receives a signer, secret or administrative wallet. No account derivation,
   profile scanning or credential acquisition is performed by this runtime.
3. Bind the reviewed action type to current chain/org/contract addresses, confirmed
   IDs, scoped permissions, public metadata release policy and fixed gas/participation
   limits. Use the CLI's exact account-specific transaction journal and canonical
   `execution recover` flow; do not automatically resubmit after uncertainty. Verify
   actual state and exact receipt, not just a success exit code. No arbitrary calldata
   accepted from a model.
4. Require explicit operator approval for production activation and actual spend.
   Establish bounded donated compute, clear kill controls, observation completeness,
   durable owner-controlled action limits and an independently checked live/test
   deployment. Start with manually reviewed actions; do not extrapolate local fixture
   results to production reliability or economic independence.

The later research areas (inference procurement, recovery without a single host, external
revenue, operational independence) are research subjects. This runner does not perform
real compute purchases, market outreach, funding, self-activation, persistence past
owner stop, external credential acquisition, contract deployment or financial execution.
The separately reviewed live transport can spend only its explicitly approved bounded
Gnosis gas and fixed research participation awards; it is not economic independence.

## Run tests

```sh
# Built-in Node test runner; no model or live chain access:
yarn --cwd packages/agent test:argus2
```

The test suite covers the bounded lifecycle, distinct actors, adverse vote and review,
stop during inference, provider replacement, cumulative limits, unknown dispatch
recovery, portable export/import, same-chain receipt evidence, malformed state,
concurrent runners, classification against the CLI manifest, loopback endpoint validation,
read-only probes and transport fail-closed behavior. The POP candidate's separate
Anvil bootstrapping wrapper is required to repeat the actual chain integration.
