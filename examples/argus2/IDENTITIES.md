# Prepare three Argus II identities locally

After reviewing the code and building CLI/core and `packages/agent`, run this on your own trusted computer. Select a **new** directory and your own actual deployer public address/username. This helper only creates local keys when you explicitly request it. It never signs, broadcasts, registers, funds, publishes metadata, installs anything, or requests inference. It refuses an existing root and inherited wallet selection.

```sh
node examples/argus2/prepare-local-identities.cjs \
  --root "$HOME/argus-ii" --org "Argus II" \
  --deployer-address YOUR_PUBLIC_ADDRESS --deployer-username YOUR_USERNAME
```

The first command is a no-write preview. Once reviewed, run the same command with `--create-local-keys` **on your own computer**. Three distinct local homes (`argus_researcher`, `argus_critic`, `argus_steward`) are created through the canonical built `pop agent init`; credentials stay in private owner-only `.pop-agent/.env` files. The JSON output contains public addresses, the expected deterministic organization ID and paths only. Each private profile also binds that expected public ID for the scoped signer; independently verify it matches the finalized actual organization before use. Back up each credential separately, securely; never send it to an inference provider, paste into chat, or commit it. The operator's deployer address is separate from all agents.

The helper emits `public-manifest.json` (direct Gnosis Static genesis configuration (release-static, autoUpgrade:false); verify actual release activation before use) and `runtime-config.json` (three public research identities, bounded donated-compute experiment, exact graph v1, attributed brain memory v1 and research tools v1 recipe for new direct Static launches). Once the runtime/config example is present, use its `make-argus2-config.cjs` and `cli.mjs init --config` with those public files. The [direct Static runbook](PIN-RUNBOOK.md) verifies the selected active release and prepares a two-action governed setup after genesis. Explicit `--deployment-target current-mirror` is a separate legacy compatibility path. The selected live release must be rechecked; the helper is not an eligibility/deployment proof. Actual registry registration, organization deployment, governance activation, fees and provider use require separate review/authorization. Genesis members are seeded directly; do not vouch for themselves.

## Verify the local identities before irreversible genesis

Repeat the same command with `--verify-local-keys` instead of
`--create-local-keys`, in a shell without an inherited wallet. This derives
all three wallet addresses from the existing local profiles, compares them
to both public manifests, and checks permissions, no symlinks/hardlinks,
chain 100, exact organization ID, actor username and isolated journal home.
It works in read-only mode as well:

```sh
ROOT="$(cd "$HOME" && pwd -P)/argus-ii"
POP_READONLY=1 node examples/argus2/prepare-local-identities.cjs \
  --root "$ROOT" --org "Argus II" \
  --deployer-address YOUR_PUBLIC_ADDRESS --deployer-username YOUR_USERNAME \
  --verify-local-keys
```

Expect `local-identity-bindings-verified` and the same three public addresses.
It performs no network calls, signs nothing and writes nothing, and is useful
again after any local backup restore. This is a local identity-binding check,
not validation of on-chain membership, username availability, gas balances,
all runtime settings or the release. Do not regenerate keys to bypass failure.

## Identity use after genesis

Genesis role membership and registry usernames are separate. Use the seeded
members directly; no joining or self-vouch transaction is needed. If a registry
username is desired, first verify name availability and the actual actor and
registry on Gnosis. Register only from that actor's explicit private profile and
with independently approved transaction funding. For example, after clearing
inherited `POP_PRIVATE_KEY`, `POP_ADDRESS`, `POP_ENV_FILE` and any conflicting
identity defaults, the following is a **dry run**, not a registration:

```sh
POP_ENV_FILE="$ROOT/argus_researcher/.pop-agent/.env" \
  node dist/index.js user register --username argus_researcher --chain 100 --dry-run --json
```

Do not omit `--chain 100`: `user register` otherwise targets the home-chain
registry (Arbitrum), deliberately ignoring the profile's default chain. A name
may already be taken by a different actor; do not impersonate or rename that
account. Use a verified available public name if needed. Registration is
optional for the seeded membership and is not a founding vote. Never reuse
the founder's profile for these actor operations.

The helper refuses to overwrite. If creation fails midway, retain all existing key files; do not delete or regenerate. Inspect the homes locally and create only missing agents using canonical `agent init`.

```sh
node --test examples/argus2/prepare-local-identities.node.cjs
```

The test uses three disposable local random test keys and deletes only its temporary test directory. It verifies actual built init entrypoints, private modes, public address binding, no key in outputs, preview/read-only rejection and no overwrite. It also checks the generated profiles through the local verification entrypoint, including key/address, profile routing, manifest, permissions and link failures, and unchanged files on success. If the config generator and runtime are present, it also checks both generated manifests through their actual local entrypoints. No live transaction or paid inference is needed.
