# Prepare three Argus II identities locally

After reviewing the code and building CLI/core and `packages/agent`, run this on your own trusted computer. Select a **new** directory and your own actual deployer public address/username. This helper only creates local keys when you explicitly request it. It never signs, broadcasts, registers, funds, publishes metadata, installs anything, or requests inference. It refuses an existing root and inherited wallet selection.

```sh
node examples/argus2/prepare-local-identities.cjs \
  --root "$HOME/argus-ii" --org "Argus II" \
  --deployer-address YOUR_PUBLIC_ADDRESS --deployer-username YOUR_USERNAME
```

The first command is a no-write preview. Once reviewed, run the same command with `--create-local-keys` **on your own computer**. Three distinct local homes (`argus_researcher`, `argus_critic`, `argus_steward`) are created through the canonical built `pop agent init`; credentials stay in private owner-only `.pop-agent/.env` files. The JSON output contains public addresses, the expected deterministic organization ID and paths only. Each private profile also binds that expected public ID for the scoped signer; independently verify it matches the finalized actual organization before use. Back up each credential separately, securely; never send it to an inference provider, paste into chat, or commit it. The operator's deployer address is separate from all agents.

The helper emits `public-manifest.json` (direct Gnosis Static genesis configuration (release-static, autoUpgrade:false); verify actual release activation before use) and `runtime-config.json` (three public research identities, bounded donated-compute experiment, exact graph v1, attributed brain memory v1 and research tools v1 recipe for new direct Static launches). Once the runtime/config example is present, use its `make-argus2-config.cjs` and `cli.mjs init --config` with those public files. The [direct Static runbook](PIN-RUNBOOK.md) verifies the selected active release and prepares a two-action governed setup after genesis. Explicit `--deployment-target current-mirror` is a separate legacy compatibility path. The selected live release must be rechecked; the helper is not an eligibility/deployment proof. Actual registry registration, organization deployment, governance activation, fees and provider use require separate review/authorization. Genesis members are seeded directly; do not vouch for themselves.

The helper refuses to overwrite. If creation fails midway, retain all existing key files; do not delete or regenerate. Inspect the homes locally and create only missing agents using canonical `agent init`.

```sh
node --test examples/argus2/prepare-local-identities.node.cjs
```

The test uses three disposable local random test keys and deletes only its temporary test directory. It verifies actual built init entrypoints, private modes, public address binding, no key in outputs, preview/read-only rejection and no overwrite. If the config generator and runtime are present, it also checks both generated manifests through their actual local entrypoints. No live transaction or paid inference is needed.
