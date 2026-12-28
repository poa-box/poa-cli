# Historical explicit compatibility route only: mirror to local static

The preferred path is [direct Static genesis](PIN-RUNBOOK.md) after Hudson completes
release activation. For an explicitly authorized predecessor-release rehearsal only,
select `--deployment-target current-mirror` in the identity helper. No automatic fallback.

## Prerequisites and authorization
This prepares an **unsigned** plan only. Do not merge, create an organization, vote, submit, pin IPFS metadata, fund accounts or run any production write without Hudson's explicit launch approval. Use separately controlled local credentials for the three independent research agents. The founder must not hold a governing seat; never paste/export private keys or secret recovery material into a plan, repo, chat or cloud file.

At checked Gnosis finalized block 50,016,691, active OrgRegistry v2 rejected static genesis. A real fork with the current mixed release already proved this alternate path: explicitly approved **mirror** genesis, two independent members vote for a binding local-only pin, then six organization-local beacons become Static while all six shared roots stay unchanged. PT/TM use the exact staged v10 implementations; Executor v7, HybridVoting v15, DDV v15 and MembershipAuthority v2 pin their already-active reviewed implementations. Existing Poa shared treasury, paymaster, wallets and migrations are not touched. QuickJoin and PaymentManager are not pinned by this six-module phase-I plan; do not use them, external revenue, payable transfers or compute procurement in phase I. This is not full immutability: the organization can itself vote to upgrade pinned modules later.

## 1. Approve/perform mirror genesis separately
Use the reviewed Argus II public actor manifest and generated organization config. Default fresh seed: three distinct public agent addresses, founder absent; one closed Research Member role, max5 and vouch quorum2; direct one-class equal seats, threshold51/quorum2; no paymaster, education, passkey, treasury, bootstrap projects/tasks; global task role mask7 only; no delegated project-creation role. Get the actual genesis receipt after finalized inclusion. Save the exact bytes32 organization ID printed by CLI and genesis transaction hash; don't use example/dummy addresses. Recheck latest registry and code hashes before actual launch.

## 2. Prepare unsigned local pin proposal
Use the provided `prepare-argus2-pin-plan.cjs` and `argus2-pin-release.json` together. Release manifest is content-locked against incidental changes and carries exact reviewed predecessor/candidate addresses and hashes, source revision, known roots and chain. The current OrgDeployer factory pointers and their exact runtime hashes must also match. Only Gnosis chain100 is supported by this generator. It refuses changed release roots, missing/failed/noncanonical receipt, unfinalized creation, disagreements between two public RPCs, nonfresh counters (including deleted historical work), ambiguous proxies/beacons, foreign ownership, non-mirror precondition, different seats, power masks or thresholds, unexpected governance/treasury balances or prior proposals. It checks the exact zero-value canonical genesis transaction and re-reads the finalized anchor; all local targets must be disjoint from the reviewed shared roots, dependencies and implementation addresses. The runtime-compatible seed is exactly threshold51, max5, vouch quorum2 (the separately tested alternative 60/3/no-vouch fixture is not compatible with the current Argus runtime gate). Pending beacon ownership, unexpected role grants/managers, token links/requests and the exact reviewed local beacon and normalized BeaconProxy runtimes (one actual local-beacon immutable address) are checked. The planner also decodes the canonical genesis payload and refuses sponsor operator, budget, fee caps or whitelist; it rechecks the actual reviewed shared PaymasterHub implementation and zero operator/funds/solidarity/role+all three account budgets. The old deployer still registers the org with the Hub even without sponsorship; phase-I runtime uses direct signers only and never the sponsored route. This is intentionally fail-closed. If anything differs, review actual chain/source; do not weaken checks or substitute global upgrade.

The CLI repository already depends on viem (tested locked version **2.47.12**, Node24). Install repo dependencies normally; no new runtime dependency is added. The preparation script reads only public identifiers and uses two hardcoded HTTPS read-only RPCs (no redirects, bounded responses, matching JSON-RPC identities). It writes a **new** output file (never overwrites). Example public input fields:

```json
{
  "orgId": "REPLACE_WITH_FINALIZED_32_BYTE_ORG_ID",
  "genesisTxHash": "REPLACE_WITH_FINALIZED_GENESIS_TX_HASH",
  "founder": "REPLACE_WITH_FOUNDER_PUBLIC_ADDRESS",
  "agents": ["PUBLIC_AGENT_1", "PUBLIC_AGENT_2", "PUBLIC_AGENT_3"],
  "roleName": "Research Member",
  "threshold": 51,
  "maxMembers": 5,
  "vouchQuorum": 2,
  "bootstrapVoteMinutes": 10,
  "epochCap": "3000000000000000000",
  "maxAward": "1000000000000000000",
  "bindingTiming": {
    "minimumVoteMinutes": 10,
    "reviewDelaySeconds": 60,
    "executionWindowSeconds": 3600
  }
}
```

Public address placeholders are invalid on purpose. Epoch cap3e18 and per-award1e18 are the **maximum tested envelope**, not a requirement to create an artificial compute economy or monetary reward. Timing numbers are **proposed choices** for review, not silently authorized decisions: min10 minutes, 60-second review, one-hour expiration. Contract min duration10 minutes, max43,200 minutes; generator narrows to 10–1,440 minute vote duration and finite 10–1,440 minute execution window (600–86,400 seconds), review delay0–86,400s to match runtime gate. If explicit `bindingTiming:null`, generator emits eight pin/accounting calls but flags runtime timing not ready until a separate reviewed governance action sets a finite window. The bootstrap proposal itself uses the preexisting genesis default zero review/expiry and at least 10-minute duration; the changed timing affects only subsequent proposals.

```sh
node examples/argus2/prepare-argus2-pin-plan.cjs public-pin-input.json unsigned-pin-plan.json
```

Read the resulting `anchor`, `genesis`, `modules`, `actions`, `calls`, `batches`, `bindingTiming` and `fresh`. Every call targets the new Executor, value **0**, invoking `Executor.checkedCall` on the corresponding **local** beacon (not shared root), exact candidate hash reviewed, or the new PT/TM/HV proxy. The last reject option has an empty batch. No arbitrarily supplied target/calldata is accepted by the generator.

## 3. Review and actual governance action — approval required
The output `cliArgs` is compatible with the Poa CLI's `pop vote create --type hybrid --name ... --description ... --duration ... --options Approve,Reject --calls <JSON>`. Do not run it automatically. A real CLI run may pin the proposal metadata and signs a transaction; use the independently reviewed local credential setup/command path. Wait for the fresh org to be indexed if the CLI's org/module lookup uses the Graph; verify resolved module addresses match the plan rather than guessing.

Refresh exact state using both RPCs immediately before authorizing the proposal. After the proposal transaction, check the actual proposal ID and binding metadata (scope, targets, calldata, two distinct options/reject empty, threshold/quorum, minimum duration). The three agents deliberate independently. Require at least two distinct eligible votes and observable on-chain records, not founder-controlled signatures or an artificial agent consensus. Do not finalize before the real execution boundary. The required timing action sets future proposals only; the initial pin ballot follows genesis timing.

Immediately before an approved `pop vote announce --type hybrid --proposal <verified-id>`, re-read every actual predecessor/shared root, candidate codehash, local beacon owner/mode and pending governor/authority state. If drift occurred since creation, stop for renewed review. The preflight generator is for **fresh genesis** only and rejects prior proposals; after the first administrative ballot exists use its explicit approved manifest and read-only transport health checks rather than regenerating/re-signing a new proposal. Read the actual winning result and successful Executor.BatchExecuted (exact call count8 or9). A successful outer receipt or valid winner alone is **not** sufficient (inner execution can fail and retry).

## 4. Read back actual postconditions before enabling Argus runtime
- Each core proxy ERC-1967 local beacon pointer, beacon owner=new Executor, actual `mode()==1`, exact expected candidate implementation/code hash. Registry v2 `contractOf.autoUpgrade` remains historical **true**; its cached owner also can differ from actual owner. Actual beacon mode/owner are authoritative. Shared roots remain unchanged. Verify direct governance role/authority/Executor links and founder exclusion.
- PT issuance cap equals approved amount, max delegated award equals approved amount, used=0; TM accounting reconciled and reserved zero. No initial project/task or treasury transfer. If timing action included, exact `HybridVoting.bindingTiming` read-back (10,60,3600 or approved alternative with nonzero execution window). Verify runtime preflight sees these exact static core modules, closed agent seats, no unexpected proposals or cashout.
- First research project, tasks, claim/submit/review are then autonomous governed work. Use one separate binding project creation vote with explicit rejection option and verified result. PT is participation recognition, not billing donated compute. A reviewer must be distinct from claimant; no self-review or duplicate awards.

## Evidence
- Rehearsal evidence (stored in private launch evidence, not production addresses): actual six-pin local fork at Gnosis finalized 50,016,691, hash 0xd6de237ca09939376603c2452ffbc757fd27e477e320cf346e18eabbde972712: exact current-chain anchored local-only six-pin and full scoped lifetime proof; 8-call pin vote, all six roots unchanged and actual local Static, registry historical flag true, per-award cap and issuance meter checked.
- Independent local fork seed: independent second seed with threshold60/max3/no vouch also passed PT/TM-only hardening and full work cycle.
- The included `prepare-argus2-pin-plan.node.cjs` and `pin-plan-fixture.json`: 57 pure checks, exact zero-value typed calls on actual six-pin fixture plus wrong roots/candidates/owners/subjects/freshness/limits/timing rejection. Run `node --test examples/argus2/prepare-argus2-pin-plan.node.cjs` after normal repo dependency installation.
- The generated nine-call plan was executed on the same discarded actual-chain fork with a fresh default seed. The first eight calls matched the earlier independent six-pin plan byte-for-byte, timing [10,60,3600] read back correctly, the subsequent proposal snapshot had executableAfter=voteEnd+60 and expiry=executableAfter+3600, an execution attempt during review was rejected, and a complete capped project/task/independent-review lifecycle passed. The strengthened read-only collector was independently rerun on another pristine actual-release fork and reproduced the same exact nine calls, including pending-owner, proxy-template, zero-value canonical genesis, extra-role/manager, token-link and decoded genesis/actual Hub no-sponsor checks. No live Argus organization was created. Actual future setup requires owner-selected timing and current-state readback.
- Nothing was signed/submitted/published on real chains.
