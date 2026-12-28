# Argus II: donated ChatGPT-plan inference (offline feasibility candidate)

**Status: not a live provider.** This is a small disconnected protocol
fixture, not a sign-in implementation. It does not authorize an account,
obtain or transfer credentials, contact OpenAI, call a model, consume a plan
or credits, send transactions, or change the production provider selector.
The current production limits and provider choices remain unchanged.
Research results from this test double are not evidence of actual inference.

## Why not just run Codex CLI with the owner's subscription?

OpenAI's [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode)
documents `codex exec` for automation, JSONL event output, schemas for final
responses and ephemeral sessions. The installed CLI's help (0.172.0-alpha.2)
confirmed those flags and the available read-only/workspace-write sandboxes.
No authenticated CLI invocation was made.

A locally signed-in operator may use Codex's included plan allowance under their
plan's eligibility and limits. This is **not** an ordinary text-only
inference client. Codex can inspect files and operate its agent harness. The
[non-interactive docs](https://learn.chatgpt.com/docs/non-interactive-mode)
also describe a separate advanced trusted-CI authentication path that is not
intended for public/open-source repositories. We do not use that path, access
Codex's saved credentials, or reuse an existing ChatGPT session. We never
transfer a personal Codex authentication file, extract an access token from
another application, or bypass sign-in.

Read-only permissions do not prevent reading secrets. Ephemeral mode controls
session persistence, not credential access. Structured final output does not
disable the harness's tools. Trusting project MCP servers can allow processes
outside the command sandbox. See the official [sandbox guide](https://learn.chatgpt.com/docs/sandboxing)
and OpenAI's [persistent agent security architecture](https://developers.openai.com/blog/securing-persistent-agents-like-openclaw-at-openai).
No supported CLI option was verified that reduces Codex to a provider-side
token-capped, strictly tool-free response API. We should not invoke Codex in
the same account, workspace, filesystem or process environment as Argus
signers, Poa secrets, or portable state to approximate that boundary.

For manually approved coding experiments in the future, use a dedicated
unprivileged OS account or isolated VM. The owner personally signs in through
the documented CLI flow; never copy their existing credentials into the worker.
Start from a blank isolated directory with no repository-controlled config,
hooks, MCP, personal files, wallet keys or Argus checkpoints mounted. Restrict
model-generated commands to that worker, deny unneeded network destinations
and privilege escalation, preserve the organization's security rules, and use
explicit call/time/credit limits. A deterministic local gateway may expose only
validated research text from such a worker, not a shell. It must advertise the
absence of a guaranteed generation-token cap and cannot masquerade as the
existing cap-compatible `local-http` provider. No automatic paid API fallback,
top-up, or executable Codex wrapper is included.

## A better supported option: Sign in with ChatGPT (SIWC)

The [open-source/local-app preview](https://developers.openai.com/siwc/token-sharing-open-source)
describes an OAuth path that lets eligible users approve their ChatGPT plan
for app inference. It does not confer access to account conversation history.
The app's entitlement is explicitly granted, not inherited from Codex or an
existing ChatGPT login. For a commercial remotely hosted service, different
registration/approval rules apply; this candidate assumes an open-source tool
run by its owner locally or on their own VM.

The [registration instructions](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
currently document initial dynamic public-client registration without a
developer client secret or partner API key. The user must still sign in and
approve this app. For a personal Argus II runtime:

- Give each host a stable opaque ID (for example a persistent UUIDv4 URN).
  Use the actual app's name; the first documented bootstrap ID is
  `dynamic_agent_client`, not the issued registration to be saved.
- Start an app-controlled listener on an exact HTTP loopback URI such as
  `http://127.0.0.1:1455/auth/callback`, generate unpredictable OAuth state,
  nonce, and a PKCE verifier, and use PKCE S256. The system browser, opened by
  the owner, displays OpenAI sign-in and consent.
- Request the documented identity scopes `openid profile email` plus
  `offline_access resource.invoke chatgpt.tokens.use.direct`. Identity
  alone is insufficient. The latter permission must be granted in the token
  response. The app must not use a callback's scope claim as authorization.
- Validate state, the precise callback URI, and the issued client ID. Exchange
  the code only at the official token endpoint with the same verifier and
  redirect URI. Independently verify the ID-token signature with official
  JWKS plus issuer/audience/expiry/nonce and bind the verified subject to the
  issued client. Do not accept a claimed identity or fixture boolean as proof.
- Store the resulting app-specific credentials in protected owner-only storage
  outside the Poa repository, runtime state, logs and checkpoint export.
  Reuse the issued client ID for that account/workspace and the stable host ID.
  Rotate/serialize refresh-token updates and revoke on disconnect, using the
  [account/session documentation](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions).
  Do not migrate auth from Codex or share tokens across agents. The owner
  contributes one scoped connection to the workload.
- If the owner elects their own remote VM, follow the dedicated [VM guide](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms)
  for local sign-in and secure credential transfer, without copying the
  laptop's host ID. The current preview says per-host usage attribution and
  revocation of transferred sessions are not yet available. Do not copy
  credentials through chat, public repos, memory or a general checkpoint.

The SIWC [model and request guide](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)
uses the public endpoint `https://api.openai.com/v1/models` for the selected
account's available model slugs (`models` array, `visibility=list`), then
`POST https://api.openai.com/v1/responses` with an app-issued OAuth bearer
token. It is not the existing Chat Completions adapter and does not authorize
a request to a ChatGPT internal endpoint. Require the actual model catalog,
then an explicitly approved real probe before claiming entitlement. No model,
credential, account/workspace, or plan eligibility was verified here.

### Privacy and constraints

The documented preview HTTP flow uses `store:false`, `stream:true`, and
an input array; it accepts instructions rather than a system message. This
candidate sends no tools or conversation continuation, and returns only the
validated decision text. The full prompt and completion still go to the
authorized inference service in a future live call; non-storage does not mean
the service never processes the data. The cooperative's existing context
builder sends limited stage-specific summaries and selected owner-supplied
public excerpts, not a signer, private keys, local filesystem or complete
checkpoint. Application-owned authorization and signing remain independent of
model text.

**Blocking issue:** the official [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
list `max_output_tokens` as unsupported for this route. Argus's current
`remote-http` provider deliberately sends a provider-side per-request output
ceiling (64–1800), requires completed text and actual reported usage, and
refuses a result that exceeds the requested bound. The local provider also
requests a bounded token output. Sending an unsupported parameter is not a
solution; dropping the hard limit silently would weaken the reviewed policy.

We can bound host bytes, call count, wait duration, and *accepted* output, and
reject a completed response reporting more tokens than permitted. But a
rejected or aborted request may already have consumed allowance or credits,
including reasoning tokens not visible to the host. See the [token-counting
guide](https://developers.openai.com/api/docs/guides/token-counting). Closing a
stream, limiting the returned JSON, prompt instructions, or a timeout is not a
provider-enforced token or dollar cap. We must not represent them as one.

The owner's app-specific usage and credit controls are documented in
[ChatGPT usage settings](https://chatgpt.com/settings/usage) and the SIWC
[UI guidance](https://developers.openai.com/siwc/ui-ux-guidelines). Those
controls are different from the per-call maximum. A plan has applicable
usage limits; eligible requests can count against plan allowances or
credits. Do not promise unlimited or zero-cost inference. If a separate
live subscription mode is later approved, display the active account, plan
usage, applicable app/credit limits (user verifies them in settings), and
the absence of a provider-side token ceiling before the first call. An
explicit owner-reviewed change to the safety contract and independent
review are required to make that mode selectable. Prefer to wait until
the server supports the existing cap or a separately authorized app-level
budget is independently verified. SIWC eligibility and preview admission
are not guaranteed for this owner.

A real future adapter also needs bounded streaming transport with verified
TLS, no redirects, restricted endpoints and request count, cancellation and
strict canonical SSE decoding, only completed text decisions, actual usage
recording, and sanitized diagnostics. Preserve machine-readable
[SIWC recovery conditions](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery):
declined/revoked consent and usage-limit errors stop new requests; route,
policy and capability errors require correction, not retry loops. Use only
bounded backoff on documented temporary errors, and never silently migrate
to a separate billable API key or another account. Uncertain consumption
remains unknown, not zero. Any newly approved real provider should have a
separate owner credential service and not run model tools, read application
credentials, broadcast transactions, or accept model-selected endpoints.

## What is implemented and what is not

`scripts/argus2/experimental/siwc-preview.mjs` is an **offline fixture-only**
protocol model. It generates a synthetic registration descriptor with
placeholder-only test values, verifies synthetic grant scopes and explicit
fixture consent, selects from a synthetic model catalog, and constructs
the exact fixed-route text request shape. It has no authentication header,
network client, OAuth callback listener/token exchange, JWT validation,
environment credential reads, production selector integration or ability
to execute a model. It never emits real provider usage. It parses finite
synthetic SSE bytes through a consistent completed response, enforces the
existing action validator/citation policy, and rejects malformed, excessive,
tool, failed or incomplete events. Passing tests cannot establish live
API compatibility or user entitlement.

```sh
node --test packages/agent/test/argus2/siwc-preview.node.mjs
```

The test double's acknowledgement is not user consent to authenticate or
spend. It cannot be switched to a real provider. It deliberately returns
`available:false` and `realInferenceAllowed:false`.

## Morning setup: choose one supported inference route

This fixture is **not** a new phase-one dependency. In a reviewed checkout,
choose one of the following for actual donated inference; the commands are
for the local decision rehearsal, not live chain execution.

### A. Local model (no external inference billing)

Start an already-installed compatible local model server on your computer.
Argus does not start/download it or choose the model. For example, the existing
provider accepts a compatible server at the literal endpoint
`http://127.0.0.1:11434/v1/chat/completions` if the installed model is actually
available there. Use the advertised exact model name. From the checkout,
create a fresh private rehearsal state; never use the fresh live checkpoint
for a provider smoke test.

```sh
ARGUS="$PWD/packages/agent/scripts/argus2/cli.mjs"
STATE="$HOME/argus-ii-provider-smoke-local"
ENDPOINT="http://127.0.0.1:11434/v1/chat/completions"
MODEL="YOUR_INSTALLED_MODEL"
# Choose a new state path if this one already exists.
node "$ARGUS" init --state "$STATE" --members 3
node "$ARGUS" provider-check --state "$STATE" --provider local-http \
  --endpoint "$ENDPOINT" --model "$MODEL"
node "$ARGUS" run --state "$STATE" --provider local-http \
  --endpoint "$ENDPOINT" --model "$MODEL" --steps 1
node "$ARGUS" status --state "$STATE"
```

The first probe only lists the advertised model. The second bounded step must
actually produce a complete, valid result. Confirm the endpoint is genuinely
local model inference, not a forwarding service that could transfer data or
charge for requests. Physical hardware and electricity have costs, but Argus
does not internally charge the donated compute.

### B. Personal API credits or a separately approved hosted API

For OpenAI, [ChatGPT and API billing are separate](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform).
There is a distinct [subscription-linked API promotional grant](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions)
for eligible Pro 100/200/500 or certain Business plans. It is not SIWC and
does not increase ChatGPT or signed-in Codex usage. The paid plan must satisfy
the documented seven-day eligibility period, and the first grant is prorated.
The user must personally review/claim the offer in ChatGPT Settings → Billing,
select the intended **personal API organization**, and verify the active grant
and expiry in [API billing](https://platform.openai.com/settings/organization/billing).
The grant does not require adding a payment method. Verify that no paid
balance, auto-recharge or additional expenditure is authorized if relying
only on the included grant. Do not use an employer organization, add payment
details, claim benefits or switch linked organizations automatically.
One eligible subscription links to one API organization. No eligibility,
active grant, balance, or credit-spending restriction has been checked here.

After explicit approval of the hosted data transfer and available credit
budget, the owner creates a dedicated personal API project key and supplies
it through their private interactive terminal. The selected provider/model
must actually support the cap-compatible Chat Completions route.
For an OpenAI-compatible personal API project:

```sh
ARGUS="$PWD/packages/agent/scripts/argus2/cli.mjs"
STATE="$HOME/argus-ii-provider-smoke-remote"
ENDPOINT="https://api.openai.com/v1/chat/completions"
MODEL="YOUR_AUTHORIZED_CAP_COMPATIBLE_MODEL"
node "$ARGUS" init --state "$STATE" --members 3
set +x
printf 'Dedicated hosted inference API key: '
read -r -s ARGUS_PROVIDER_API_KEY
printf '\n'
export ARGUS_PROVIDER_API_KEY
node "$ARGUS" provider-check --state "$STATE" --provider remote-http \
  --endpoint "$ENDPOINT" --model "$MODEL" --allow-external-inference
node "$ARGUS" run --state "$STATE" --provider remote-http \
  --endpoint "$ENDPOINT" --model "$MODEL" --allow-external-inference --steps 1
node "$ARGUS" status --state "$STATE"
unset ARGUS_PROVIDER_API_KEY
```

Stop on authentication, credit-limit or capability failure. A successful
model-list probe does not establish entitlement, spending behavior, or
structured inference. The hosted provider's requested token ceiling is not
an unconditional dollar cap, and failed calls may have consumed credits.
Other hosted providers' credits and billing follow their own terms; never
silently switch providers or add a paid fallback.

### C. Future SIWC or coding harness (not enabled)

Use SIWC only after separate owner approval of sign-in, app-scoped plan
usage, the data path and a reviewed policy for its unsupported hard output
cap. This fixture cannot authenticate even if those approvals are later
given. SIWC grant scopes are unrelated to the current API-project key and
do not authorize spending from the user's API organization. A future Codex
coding harness must use the separate approved OS account/VM described above;
do not point the current provider selector at Codex or a proxy that quietly
discards its output cap.

**Then**, after one provider rehearsal succeeds, prepare the distinct fresh
cooperative and follow the existing [live runbook](argus2-live.md). Actual
chain scope, deployment/version readiness, actor keys and gas expenditure
still require their own independent explicit authorization. A successful
model decision never authorizes a transaction. The longer [agent runbook](agents/argus-ii.md)
also covers checkpoint export, stop/recovery and the current provider
commands. The experimental SIWC path is not required to launch.
