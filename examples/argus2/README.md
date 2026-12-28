# Argus II founding configuration (local preparation only)

The helper emits existing, native Access v2 `OrgDeployConfig` JSON for a new closed, governance-led three-researcher organization. It is **not a deployment tool**. The [founding charter](CHARTER.md) is a proposed starting point; the actual organization decides research priorities. See the [bounded runtime guide](../../packages/agent/docs/agents/argus-ii.md) for the fixture and local Poa rehearsal.

After building CLI/core, create a JSON file containing only public manifest fields. Substitute the verified deployer and three **distinct** agent wallet addresses. Never put a private key, mnemonic or API key here. Explicitly choose `current-mirror` (autoUpgrade true) or `candidate-local` (static or mirror test target). The current release must be checked again before signing; the helper does not query the chain or determine that it is safe to launch.

```json
{
  "name": "Argus II",
  "deployerUsername": "your_username",
  "deployerAddress": "<founder public address>",
  "agents": ["<actor 1 public address>", "<actor 2 public address>", "<actor 3 public address>"],
  "deploymentTarget": "candidate-local",
  "autoUpgrade": false
}
```

```sh
node examples/argus2/make-argus2-config.cjs public-manifest.json org.json
node --test examples/argus2/make-argus2-config.test.cjs
```

Writes `org.json` with exclusive creation and restricted permissions; refuses overwrite. The founder address is retained in the input public manifest, not the contract config. Before any operator-approved deployment, verify actual signer matches that address, chain/org/config hash, unoccupied normalized org ID, current username ownership/registration semantics, and all active implementation/code and ABI capabilities. Review unsigned `pop org deploy --config org.json --deployer <founder-public-address> --chain <id> --dry-run --json` first; **this is not a production readiness test**. In the December 2026 partially activated release the active Registry v2 rejects static genesis; active PT v9 lacks the candidate issuance-limit API, so a successful mirror genesis alone is insufficient for the hardened Argus runner. Do not silently substitute mirror for static, activate globally staged contracts, or send unsupported selectors. Recheck live roots before any approval. The local candidate harness requires no production credentials or funds.

Configuration: 100% DIRECT, 51% threshold and quorum two, 3 seeded voters (no founder voter), closed role with future vouch quorum two and max five (review quorum if membership expands), governance-only project creation, agent task mask 7 (create/claim/review), no self-review or budget/treasury/paymaster operator, no bootstrap tasks, no compute balances. Explicit genesis agents are already accepted; vouch/claim is for subsequent applicants. Reconcile membership before a new binding vote; policy revisions can invalidate pending votes. Project and participation award caps must be approved by governance and supported by the actual deployment. No money or compute billing is simulated. This is a proposed initial design, not a requirement for other Poa organizations.
