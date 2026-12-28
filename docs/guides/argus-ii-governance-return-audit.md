# Argus II governance return-shape audit

Candidate POP #194 source `9e152e2ab624f26ed5216eb17db37de9dcbbd21c`;
CLI parent `034321894e83c387f92561eaf06943a96c8b064f`.
Executor v7 `executeBatch` permits only void and canonical bool-true return
shapes. Nonvoid ABI results must use an explicitly reviewed checked action;
a value equal to 1 is accidental compatibility, not a safe general path.

| Target/entry point | Governance path | Treatment |
| --- | --- | --- |
| TaskManager.createProject -> bytes32 | Project proposal | Parent CLI change checked exact return |
| MembershipAuthority.createRole/createGroup -> uint256 | Role/group proposals; staged and compound core plans | This change, scoped exact checked return |
| PaymentManager.createDistribution -> uint256 | Treasury distribution proposal | Unresolved; do not use on Executor v7 until independently checked, treasury outside Argus II phase one |
| Curve pool.exchange -> uint256 | Treasury swap proposal | Unresolved; dynamic output needs parameter/state/slippage-specific postcondition, not a guessed return |
| Authority delegatedGrant/Offer/Remove -> uint256 | Direct delegated actions | Not a governed batch, do not wrap |
| TaskManager.createAndAssignTask/createTasksBatch/bootstrapProjectsAndTasks | Direct task/deployer calls | Not a governed batch, do not wrap |
| Executor.configureModule -> bytes | Owner command | Owner-only, not a routine governance target |
| HybridVoting.announceWinner -> (uint256,bool) | Direct finalization | Inspect execution events, not outer return alone |
| ZkEmail passkey registration and Paymaster validation | Direct registration / EntryPoint callbacks | Outside governance batch |
| Arbitrary vote create --calls | Host-supplied targets | No automatic wrapper or claim of return-shape safety |

The simulated return is exact for the pinned block, not a reservation: later
allocation invalidates it. For compound plans, the live returned ID must also
match the actual predicted ID used by subsequent actions. Unknown capability,
module-binding mismatch or noncanonical result must block; no generic arbitrary
wrapper is inserted. Legacy Executor behavior is retained when its observed
implementation lacks the selector; this is a capability check, not bytecode
attestation of every possible third-party proxy.

## Reproduce actual candidate contract test

Using the dependent POP acceptance branch and an isolated local Forge/Anvil
toolchain, build the test script with the existing dev dependency esbuild:

```sh
./node_modules/.bin/esbuild scripts/test-argus-authority-local.ts \
  --bundle --platform=node --format=cjs --packages=external \
  --outfile=.argus-authority-local.cjs
# Set ANVIL_BIN, FORGE_BIN, SOLC_PATH as needed; run in the same shell.
../POP/script/e2e/argus-local.sh -- \
  node "$PWD/.argus-authority-local.cjs" --confirm-disposable-local
rm .argus-authority-local.cjs
```

Only the fresh loopback chain 31337 fixture with public unlocked development
identities is accepted. The test proves raw role rollback, checked role/group
creation, exact group composition, stale allocator failure rollback, and actual
canonical receipts/created-subject continuation. Its indexed view is synthesized
from real local read-back, not a live Graph index. No live transactions or
production deployment decisions are made. The fixture uses development bytecode,
not a claim of production deployability.

The local test also experimentally compares the ordinary CLI 120% estimate
with the explicit 3M local gas cap from identical state (snapshot/revert).
Example measurement: checked Role estimate 325,991, successful use 315,046,
120% passed; checked Group estimate 339,083, successful use 485,842, 120%
failed. The 3M cap succeeded for both and is not a claim about the required cap
for arbitrary live proposals. Explicit gas cap support does not create an
automatic replay loop or authorize live expenditure.
