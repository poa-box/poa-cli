# Explicit Gnosis checkpoint startup, restart and stale-anchor continuation

Date: 2026-12-30 10:19–10:22 UTC, native extracted pinned executable on Debian GNU/Linux 13.7 x86_64. The exact upstream preview image digest, runtime extraction/check verification and preceding 217.34s peer bootstrap test are recorded in [the original smoke report](argus2-light-client-smoke.md). Actual executable version: Nethermind/v2.4.0-preview+c753f37f/linux-x64/dotnet11.0.1. No system installation, chain writes, signer, transaction, production interaction or public execution-RPC fallback.

## Development trust inputs

At 10:19 UTC the public HTTPS Beacon APIs https://checkpoint.gnosischain.com/eth/v1/beacon/states/head/finality_checkpoints and https://rpc-gbc.gnosischain.com/eth/v1/beacon/states/head/finality_checkpoints both reported epoch 1995405 and root 0xfe1980a5c22253398690a3126530f66f054a8d263efefb5888074233f320921c. Both /eth/v1/beacon/genesis responses matched the Gnosis genesis time 1638993340 and validators root 0xf5dcb5564e829aab27264b9becd5dfaa017085611224cb3036f573368dbb9d47. Distinct implementation version responses were Checkpointz/v0.31.0-1c81f68/linux and Lighthouse/v8.3.3-57c2abc/x86_64-linux. The Lighthouse exact-root header response reported finalized=true, canonical=true, execution_optimistic=false, slot 31926480 (2026-12-30 10:15:40 UTC). This is **corroboration from different advertised implementations within the same domain/operator family, not independent trusted operators**; do not use it as dual-independent trust or as a production anchor. The Checkpointz exact-root header request timed out. Six candidate other consensus hostnames did not supply a usable response (404 and/or timeout), so no independent controller attestation. The two successful hosts later gave different epochs for a separate states/finalized/finality_checkpoints endpoint; no claim that every current view matches. Use the exact-root canonical check rather than inferring agreement on later heads.

At 10:20:49 UTC a separate public Lighthouse /eth/v1/beacon/headers/31921480 response returned finalized=true, canonical=true, execution_optimistic=false, root 0xe8e5799a653b6659df80cd23ca3d7a7572e32276313c3647219e1bff2d9236cf. That slot corresponds to 03:19:00 UTC, age approximately 7h02m (5000 slots older than fresh), exceeding the pinned client's 256 epochs / 5h41m20s Gnosis bound. It is a negative test input, not a permissible launch anchor. All public HTTP was deliberate, development-only consensus source lookup prior to daemon start; no private actor or Poa inputs were supplied.

## Actual explicit-flag tests

Four bounded sequential launches of the same pinned executable, with literal loopback / local-only app, distinct P2P test ports (QUIC disabled), and no checkpoint URL/check URL:

```sh
env DOTNET_ROOT=<verified-extracted-runtime> DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=true \
  <verified-extracted-app>/Nethermind.LightClient --network gnosis \
  --urls http://127.0.0.1:18547 --data-dir <isolated-private-dir> \
  --checkpoint <the-selected-beacon-block-root> --beacon-port 19052 \
  --beacon-quic-port 0 --execution-port 19079 --log-level Info
```

| Run | Time (sec, inc stop) | HTTP status responses / attempts | Deepest observed status | Exit |
|---|---:|---:|---|---:|
| Fresh root + fresh directory | 17.33 | 14/15 | bootstrap | 0 |
| Same root + retained directory | 15.76 | 14/15 | bootstrap | 0 |
| Stale root + separate directory | 21.54 | 12/15 | beacon | 0 |
| Explicit fresh replacement in stale directory | 15.73 | 13/15 | beacon | 0 |

All runs showed exact requested root in the daemon banner and reached the loopback listener. All reported rpcInitialized=false, latest/finalized=null; no proof-backed execution state was observed. SIGINT produced "Light client stopped" and all processes exited 0. Fresh restart preserved exact same P2P identity; stale directory had a distinct private P2P identity, itself retained when the operator explicitly changed to the fresh root. Fresh dir occupied 476 KiB and stale dir 480 KiB after short runs; no provider-selected checkpoint or consensus journal file existed, so these are pre-bootstrap persistence checks, **not authenticated journal replay or stale-state recovery**. Do not distribute data directories (they contain private daemon node/protection keys). Repeated OS messages "Could not enumerate local network interfaces: Operation not permitted", external IP unresolved, io_uring operation not permitted establish continued environment restriction.

During the fresh run the exact v1 actual built Poa CLI command was executed:

```sh
POP_GNOSIS_RPC=http://127.0.0.1:18547 node <v1-cli-repo>/dist/index.js rpc doctor --chain 100 --local-only --json
```

Actual exit1, status client-not-ready, ready=false, chain100 and pinned version, syncing with zero execution peers, listening=false, startupStage=beacon, rpcInitialized=false. contractRead, estimate, batch, genesisNumeric, genesisEarliest and finalized not-attempted; signed=false, sent=false, writeAuthorized=false. Raw result retained in private test records. No genuine verified anchor exists here for the v2 manifest; v2 real proof-backed smoke cannot be claimed.

## Source-backed explicit HTTP and stale behavior

Pinned Program.cs at https://github.com/NethermindEth/nethermind/blob/c753f37f95c889beeb88b770d5cc2b0a714bda1f/src/Nethermind/Nethermind.LightClient/Program.cs#L221-L240 shows explicit checkpoint parsed directly, optional independent HTTPS CrossCheckAsync only when checkpoint-check-url present; otherwise the checkpoint URL/default and ResolveAsync HTTP occur only in the absent-explicit-root branch. The banner/logs showed the explicit root, never provider-selection logging, and no provider provenance file. This is source-path confirmation, not measured absence of network egress; strace PTRACE_TRACEME returned Operation not permitted, no bypass attempted.

Pinned README.md lines 132–169 describes a 256 epoch recent authenticated-header bound, verified journal replay can allow old original anchors, and new explicit root creates a separate journal; retained trust cannot be silently replaced. Consensus/ConsensusSync.cs lines 145–177 shows replay via LoadAsync(currentSlot) first, then authenticated fetchBootstrap if absent; candidate must validate checkpoint proof before future/age checks; RequireRecent can raise the documented terminal trusted-checkpoint-age error only from authenticated data. Hence the stale negative test could not reach age check without P2P bootstrap proof; observed waiting while unavailable, not actual stale-root rejection. Explicit replacement started with the approved command-line root and retained P2P identity, but no authenticated state to recover. Actual full stale journal refusal/recovery remains deferred to owner-run connected Linux host, using verified test-only volume, current independently approved finalized root, trustworthy wall clock and no silent provider fallback.

Raw per-run commands, sampled status and exit evidence are retained privately. Matching logs show exact daemon banner, identity preservation and clean shutdown. No private daemon data directories or node keys are included.
