# Pinned Gnosis light-client experiment — 2026-12-30

## What actually executed

The public preview image `nethermindeth/nethermind:light-client-2.4.0-preview` was queried through the official registry. Index sha256:c03f209e3594cddcbbb85a468af3e7182525b251d32419d755dab06be4e915c8; amd64 manifest sha256:1049984ef9009087bcd535bf12f1cbd7888b6a15661a9f3d06da9cb58b479e25; config sha256:2f78aaa64f19ae0ec98c993f1be94db16ef4b091c3b453237d6c53b74574e003. The manifest and config bytes plus every nontrivial inspected compressed layer were checked against their advertised SHA-256. The .NET 11.0.1 runtime and application tree were extracted from verified layers to an isolated writable directory (187 MiB). No system installation, Docker privileges or user wallet resources. The actual executable reported `Nethermind/v2.4.0-preview+c753f37f/linux-x64/dotnet11.0.1`, matching image revision c753f37f95c889beeb88b770d5cc2b0a714bda1f. It ran natively on Debian GNU/Linux 13.7 (trixie), kernel 6.18.64, x86_64 (glibc 2.41). Intel mini physical host and Docker installation instructions remain untested.

The official Gnosis HTTPS checkpoint service returned genesis time 1638993340, validators root 0xf5dcb5564e829aab27264b9becd5dfaa017085611224cb3036f573368dbb9d47, fork version 0x00000064, and finalized beacon root 0x92bd285b0196921f791d95c3be7285a1f3721ea3ba2d873ca4d1a9debad7ac6e at epoch 1995381. This was an operator-selected recent trust input for the smoke test, **not** a validated fresh checkpoint for future reuse. Attempts at independent public Beacon API endpoints returned timeouts/404/503 and yielded no cross-verification. No execution RPC was used as a replacement.

Actual start command (test-only local ports; use a newly reviewed root when reproducing):

```sh
env DOTNET_ROOT=<extracted-runtime-dir> DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=true \
  <extracted-app-dir>/Nethermind.LightClient --network gnosis \
  --urls http://127.0.0.1:18546 --data-dir <isolated-private-data-dir> \
  --checkpoint <reviewed-fresh-finalized-beacon-root> \
  --beacon-port 19051 --beacon-quic-port 0 --execution-port 19078 --log-level Info
```

## Result

The actual bounded startup run reached the loopback listener and initialized beacon and execution P2P discovery, but remained in bootstrap with all peer counts zero and no authenticated head. Logs report "Could not enumerate local network interfaces: Operation not permitted", "External IP could not be resolved", and repeated "Waiting for beacon light-client data; connected peers: 0". Cleanup logged "Light client stopped" and exit code 0. The execution sandbox additionally reported io_uring operation not permitted. This does not establish that the client is faulty on a normal Linux host; no authenticated peer state could be observed here, plausibly due the cloud network/sandbox restrictions. No restriction was bypassed.

| Measurement | Observed |
|---|---|
| Startup ready | No; bounded run 217.34 s including shutdown |
| Status endpoints | 17 successful HTTP responses / 18 attempts (initial immediate connection refused) |
| Local metadata methods | 17/17 each: eth_chainId, clientVersion, net_peerCount, net_listening, eth_syncing |
| Actual chain ID | 0x64 |
| Latest/finalized | null/null in every initialized HTTP status sample; rpcInitialized false |
| Execution peers / beacon peers | 0 / 0 (status count and logs) |
| Status latency (first successful / median / max) | 293.36 / 7.72 / 293.36 ms |
| Chain ID metadata latency (first / median / max) | 67.14 / 2.92 / 67.14 ms |
| Client ID metadata latency (first / median / max) | 11.31 / 2.02 / 11.31 ms |
| Sampled peak HWM / RSS | 510240 KiB / 510240 KiB (~498 MiB) |
| Final data disk before shutdown | 76448 KiB (~74.66 MiB) |
| Native extracted app/runtime | 187 MiB |
| Authenticated Poa contract read, pinned call/estimate, known revert, actual 3-actor concurrency | **Not verified** (no ready peer-backed execution state) |
| Cold/warm real state/latency, time to healthy readiness, steady-state RAM/disk | **Not measured**; local metadata latency is not state performance |

Repeated start from exactly the same retained data+checkpoint recovered the same P2P peer identity. The separate diagnostic commands for numeric `eth_getBlockByNumber("0x0",false)` and tag `eth_getBlockByNumber("earliest",false)` both actually waited 8.009 seconds during startup and timed out/cancelled because there was no completed authenticated P2P bootstrap. They are **not** post-bootstrap semantic results. Pinned source review independently establishes that `earliest` produces an explicit -32001 genesis-outside-history error, while numeric 0 resolves via SelectHistoryAnchor; at any contemporary finalized height the bounded block ancestry window refuses it with -32001 "Block is outside the verified history window." The client serving network genesis to its peers is not equivalent to exposing RPC historical genesis. No synthesis; existing live HTTPS genesis check stays intact.

Redacted actual diagnostic output:

```json
{"probe":"status","status":"success","elapsed_ms":155.45,"result":{"startupStage":"beacon","rpcInitialized":false,"latest":null,"finalized":null,"hostedAccounts":[],"history":null}}
{"probe":"chain","status":"success","elapsed_ms":87.37,"result":"0x64"}
{"probe":"version","status":"success","elapsed_ms":8.52,"result":"Nethermind/v2.4.0-preview+c753f37f/linux-x64/dotnet11.0.1"}
{"probe":"execution_peers","status":"success","elapsed_ms":11.46,"result":"0x0"}
{"status":"not-ready","nothing_signed_or_sent":true}
{"probe":"numeric_block_zero","status":"connection-or-timeout","elapsed_ms":8009.52}
{"probe":"earliest_tag","status":"connection-or-timeout","elapsed_ms":8009.87}
```

The diagnostic CLI `local-smoke-probe.py` additionally passed three synthetic loopback fixture scenarios via actual process entry point: good response, reorg (expected exit 2), and unsupported estimate (expected exit 2), each sending exactly 16 allowlisted synthetic RPCs, one expected revert, five good calls (first/warm + three concurrent), pinned EIP-1898 selectors and separate genesis checks. Endpoint alternate numeric spelling and syntax check passed. Those are fixture tests, not authenticated-node success. No paid inference, signing, direct send methods, wallet or production changes.

See [the operator runbook](argus2-light-client-runbook.md) and [local-smoke-probe.py](../../../examples/argus2/local-smoke-probe.py) for exact repeatable Linux-mini commands. Preserve no-fallback behavior while unavailable; launch protocol itself remains separately reviewed.
