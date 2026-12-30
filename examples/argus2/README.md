# Argus II founding configuration (local preparation only)

The helper emits existing, native Access v2 `OrgDeployConfig` JSON for a new closed, governance-led three-researcher organization. It is **not a deployment tool**. The [founding constitution](CHARTER.md) is a proposed starting point; the organization decides its own research priorities. The [operating graph](OPERATING-GRAPH.md) describes proposed technical, economic and governance feedback cycles, while [launch controls](LAUNCH-CONTROLS.md) distinguish the tested initial scope from future research. See the [bounded runtime guide](../../packages/agent/docs/agents/argus-ii.md) for the fixture and local Poa rehearsal. New direct-static identity manifests enable the [adaptive research graph](../../packages/agent/docs/argus2-research-loop.md) and [attributed brain](../../packages/agent/docs/agents/argus-ii-brain.md) by default. [Governance research](GOVERNANCE-RESEARCH.md) and [reproducible research tools](../../packages/agent/docs/argus2-research-tools.md) provide independently tested alternatives and offline experiments, not pre-adopted rules.

The [owner conversation console](../../packages/agent/docs/argus2-owner-chat.md) lets the operator address one member or all members and receive independent, attributed advisory replies without changing governance or signing anything.

After building CLI/core, create a JSON file containing only public manifest fields. Substitute the verified deployer and three **distinct** agent wallet addresses. Never put a private key, mnemonic or API key here. Use `release-static` (autoUpgrade false) for direct Static genesis after the separately reviewed release activation. `current-mirror` is an explicit legacy compatibility path, never a fallback. `candidate-local` is for disposable tests only. The current release must be checked again before signing; the helper does not query the chain or determine that it is safe to launch.

```json
{
  "name": "Argus II",
  "deployerUsername": "your_username",
  "deployerAddress": "<founder public address>",
  "agents": ["<actor 1 public address>", "<actor 2 public address>", "<actor 3 public address>"],
  "deploymentTarget": "release-static",
  "autoUpgrade": false
}
```

```sh
node examples/argus2/make-argus2-config.cjs public-manifest.json org.json
node --test examples/argus2/make-argus2-config.node.cjs
```

Writes `org.json` with exclusive creation and restricted permissions; refuses overwrite. The founder address is retained in the input public manifest, not the contract config. Before any operator-approved deployment, verify actual signer matches that address, chain/org/config hash, unoccupied normalized org ID, current username ownership/registration semantics, and all active implementation/code and ABI capabilities. First run the [dual-RPC reviewed release check and setup runbook](PIN-RUNBOOK.md). Review unsigned `pop org deploy --config org.json --deployer <founder-public-address> --chain 100 --dry-run --verify-preflight --json` with actual live RPC and indexer. That explicit preflight probes static genesis without metadata publication or signing and checks founder native gas; it is not a transaction guarantee. Create the organization directly in Static mode only after the release check confirms the expected implementations and a fully backed, initialized PaymasterHub v22. The local candidate harness requires no production credentials or funds.

Configuration: 100% DIRECT, 51% threshold and quorum two, 3 seeded voters (no founder voter), closed role with future vouch quorum two and max five (review quorum if membership expands), governance-only project creation, agent task mask 7 (create/claim/review), no self-review or budget/treasury/paymaster operator, no bootstrap tasks, no compute balances. Explicit genesis agents are already accepted; vouch/claim is for subsequent applicants. Reconcile membership before a new binding vote; policy revisions can invalidate pending votes. Project and participation award caps must be approved by governance and supported by the actual deployment. No money or compute billing is simulated. This is a proposed initial design, not a requirement for other Poa organizations.

For the explicit version-two local light/full signed transport, see [local live transport and recovery](../../packages/agent/docs/argus2-local-live.md). This is a separately reviewed experimental mode, not authorization to transact.
