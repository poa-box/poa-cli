# Argus II: Gnosis light-client operator runbook

**Scope:** one Linux Intel Mac mini running a proof-verifying light client and the three Argus actors. Only local read-only observations and unsigned simulations are authorized by this work. Keep the reviewed Gnosis release and funding/launch process separate. The CLI local-only policy is not an authorization to sign, submit, deploy, sponsor, change keys, change the live manifest, or trust an unauthenticated RPC response.

## Pin and provenance

The preview image actually examined (not a claim of stable release or live-chain readiness) is:

- Tag: `nethermindeth/nethermind:light-client-2.4.0-preview` published 2026-12-28.
- Multiarch OCI index digest: `sha256:c03f209e3594cddcbbb85a468af3e7182525b251d32419d755dab06be4e915c8`.
- Intel/Linux amd64 manifest digest: `sha256:1049984ef9009087bcd535bf12f1cbd7888b6a15661a9f3d06da9cb58b479e25`.
- Config hash: `sha256:2f78aaa64f19ae0ec98c993f1be94db16ef4b091c3b453237d6c53b74574e003`.
- Build revision in OCI label and actual client version: `c753f37f95c889beeb88b770d5cc2b0a714bda1f`; reported `Nethermind/v2.4.0-preview+c753f37f/linux-x64/dotnet11.0.1`.
- The actual app and runtime were extracted from SHA-256-checked image blobs and launched without Docker on Debian 13.7 x86_64. The Docker operator command below was not executed in this cloud (no Docker binary). Its configuration flags and host/volume conventions are checked against the pinned image and upstream source.

Read the [pinned light-client guide](https://github.com/NethermindEth/nethermind/blob/c753f37f95c889beeb88b770d5cc2b0a714bda1f/src/Nethermind/Nethermind.LightClient/README.md) and [deployment guide](https://github.com/NethermindEth/nethermind/blob/c753f37f95c889beeb88b770d5cc2b0a714bda1f/src/Nethermind/Nethermind.LightClient/Deployment/README.md); the newer source referenced in the initial request was aacc09aab8a23dcdccb096474ca9f5cd52d4cfb0, not the built revision. Both document the same core EIP-1898 call and estimate capability, but do not conflate them. A digest proves matching bytes, not a security audit or a signed-release trust guarantee. Confirm the intended maintainer image/revision and review changes before upgrading; do not use mutable latest.

## Host setup

Prefer supported x86_64 Linux (Debian/Ubuntu) on the Intel mini, or a Linux VM if retaining macOS. Install supported Docker Engine **28.0.0 or newer**, current security updates, curl, jq and Python 3. Linux build is packaged; native macOS performance/support was not tested. Do not install a full-chain database, validator client, wallet key store, or paid provider for this purpose. Connect Ethernet, enable NTP and ensure the host is not sleeping. Confirm clock and free disk:

```sh
uname -m
docker version
timedatectl status
df -h
```

Initial observed native app and .NET runtime occupied 187 MiB after extraction, with around 75 MiB of bootstrap data before state availability. Do not treat startup memory as steady-state loaded memory. Upstream has separate caches, a 1 GiB log-history disk-write admission cap (compaction may exceed it), a bounded 128 MiB consensus journal, and up to 1 GiB of admitted HTTP batch response reservations plus other runtime overhead. Allocate several GB free RAM and at least several GB local disk, then monitor actual consumption. No requirement to split a 2 TB drive between minis. Don't configure hosted accounts or full history backfill just for Poa.

## Initial trust anchor

The client must be given a recent **finalized beacon block root**, not the execution hash or beacon state root. Gnosis chain 100 has genesis time 1638993340 and genesis validators root 0xf5dcb5564e829aab27264b9becd5dfaa017085611224cb3036f573368dbb9d47. Verify separately through trusted sources, then select an operator-approved recent root.

```sh
CHECKPOINT_PROVIDER=https://checkpoint.gnosischain.com
curl --fail --silent --show-error --max-time 10 "$CHECKPOINT_PROVIDER/eth/v1/beacon/genesis" | jq .data
curl --fail --silent --show-error --max-time 10 "$CHECKPOINT_PROVIDER/eth/v1/beacon/states/head/finality_checkpoints" | jq .data.finalized
# Copy the independently reviewed finalized .root, not .epoch or .state_root.
# Do not reuse an example root or paste an old smoke-test anchor.
read -r -p 'Reviewed finalized beacon root: ' TRUSTED_ROOT
case "$TRUSTED_ROOT" in 0x*) ;; *) echo 'Invalid root' >&2; exit 1;; esac
[ "${#TRUSTED_ROOT}" -eq 66 ] && printf '%s\n' "$TRUSTED_ROOT" | grep -Eq '^0x[0-9a-fA-F]{64}$' || exit 1
```

Cross-check with an independently trusted, different Beacon API operator where available; `--checkpoint-check-url https://OTHER-TRUSTED-BEACON-API` checks that the selected root is finalized and canonical on the same network. A second provider is a distinct assertion, not independent execution validation. The cloud sanity check obtained a current root from the official Gnosis provider, but attempted second public endpoints did not provide usable responses; do not claim dual verification from those attempts. Default `--network gnosis` uses Gnosis' HTTPS checkpoint provider; explicit root avoids that HTTP bootstrap request. After selection, state and updates are derived from peer-to-peer proofs, not forwarded upstream execution JSON-RPC. Peer proof requests reveal requested state data and can leak access patterns; this setup prevents a public execution RPC from seeing the complete simulation request, not all network privacy leakage.

The pinned guide bounds initial/replayed/live authentication to 256 epochs, 5 h 41 m 20 s on Gnosis, with narrow documented timeout recovery. Do not reuse a stale anchor simply because an old file exists. A finalized head can itself be weak if it follows a logged timeout-recovery committee advance; inspect warnings. Optimistic `latest` can be low-participation and is not finality. Select an appropriately fresh finalized head for operations requiring finality, subject to availability and history bounds. Do not present any local unsigned result as authorization.

## Start one pinned daemon

The host publishes only its loopback RPC listener. The container internally binds 0.0.0.0, which is safe only with the restricted host publication shown below; do not substitute host networking or publish 8545 to LAN. Docker networking on pre-28 engines has a documented localhost port-publication exposure risk. The user application should run on the same host and use its own approved loopback client policy.

```sh
IMAGE='nethermindeth/nethermind@sha256:1049984ef9009087bcd535bf12f1cbd7888b6a15661a9f3d06da9cb58b479e25'
docker pull --platform linux/amd64 "$IMAGE"
docker image inspect "$IMAGE" --format '{{json .Config.Labels}}'
# Check org.opencontainers.image.revision equals the pinned c753f37f... above.
docker volume create argus-gnosis-lightclient-v24preview
docker run -d --name argus-gnosis-lightclient --platform linux/amd64 \
  --restart unless-stopped --log-opt max-size=10m --log-opt max-file=3 \
  -p 127.0.0.1:8545:8545 \
  --mount type=volume,src=argus-gnosis-lightclient-v24preview,dst=/data \
  "$IMAGE" --network gnosis --checkpoint "$TRUSTED_ROOT" \
  --urls http://0.0.0.0:8545 --data-dir /data \
  --beacon-port 9050 --beacon-quic-port 0 --execution-port 30303 --log-level Info

docker logs -f --tail 100 argus-gnosis-lightclient
```

This starts one daemon with outbound peer discovery and native TCP transport. If using Linux image's included QUIC runtime, test with `--beacon-quic-port 9051` on a separately reviewed restart; QUIC may be disabled safely, as in our cloud test. For improved inbound peer reachability, consider selectively publishing **only** beacon TCP/UDP 9050, beacon QUIC UDP 9051 (if enabled), and execution TCP/UDP 30303 with explicit firewall/router review. Outbound peer connections to arbitrary discovered ports and UDP discovery must work; inbound port forwarding alone cannot fix blocked egress. Do not change firewall/SIP/router automatically. Gnosis execution discovery uses chain bootnodes for discv4 + discv5, without the Ethereum ethdisco DNS tree. An externally NATed host can still initiate outbound discovery; zero peers after startup is not a healthy simulation endpoint.

Daemon security: this light client exposes raw signed-transaction relay methods, despite not storing signing keys. Poa's local-only client must reject all write RPCs (including raw send methods), not accept them as a feature. Do not give model tools direct unrestricted network access to the daemon or wallet files. Restrict raw access to the trusted client/isolated process or add a strict read-method-only gateway if needed. `--send-policy-rules` exists, but a rule file guards only explicitly named `from` addresses; unlisted senders are exempt. Empty rules do **not** disable global sends. A no-destination/zero-fee rule for explicit actor addresses may be defense-in-depth, not a substitute for the read-only boundary. No guard-and-relay behavior was tested on real funds.

## Readiness and raw smoke test

The integrated Poa CLI commands, exact input formats, and graph integration are documented in [argus2-local-rpc.md](argus2-local-rpc.md). The [actual cloud smoke report](argus2-light-client-smoke.md) documents the limits of the verified client startup.

```sh
URL=http://127.0.0.1:8545
rpc() {
  curl --noproxy '*' --fail --silent --show-error --max-time 8 \
    -H 'Content-Type: application/json' --data "$1" "$URL/"
}
curl --noproxy '*' --fail --silent --show-error --max-time 4 "$URL/status" | jq .
rpc '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}'
rpc '{"jsonrpc":"2.0","method":"web3_clientVersion","params":[],"id":2}'
rpc '{"jsonrpc":"2.0","method":"net_peerCount","params":[],"id":3}'
rpc '{"jsonrpc":"2.0","method":"eth_syncing","params":[],"id":4}'
docker stats --no-stream argus-gnosis-lightclient
```

Do not assume HTTP 200 or `net_listening` means readiness. Require chain `0x64`, intended pinned version, `startupStage: "running"`, `rpcInitialized: true`, a valid fresh `latest` (or selected fresh `finalized` as required) with blockNumber/blockHash/beaconSlot, peer availability plus a real proof-backed read, and valid authenticated header timestamp. `eth_syncing:false` only means consensus freshness. `net_peerCount` measures execution peers, not SNAP suitability or beacon peers; logs and metrics show these separately. `/status` head fields use decimal JSON numbers, RPC header quantities use hex. At the pinned source, current-head freshness in the RPC section is 120 seconds (24 Gnosis slots), finalized one hour. The status freshness field is authoritative for the daemon's own gate; independently compare the actual returned header timestamp. Historic explicit hashes bypass freshness gates. Pin one authenticated hash using EIP-1898 for state reads, calculate/estimate only on that state, independently re-fetch the same number/hash after, discard if changed, and label state as simulated at that block only.

Repeat the following **separately**; neither answer may be synthesized from configuration. The pinned code rejects `earliest` directly and resolves numeric 0 via bounded authenticated ancestry, not a magic config genesis response. The live launch's full genesis check stays unchanged; if this source cannot retrieve block 0, don't downgrade the check.

```sh
rpc '{"jsonrpc":"2.0","method":"eth_getBlockByNumber","params":["0x0",false],"id":5}'
rpc '{"jsonrpc":"2.0","method":"eth_getBlockByNumber","params":["earliest",false],"id":6}'
rpc '{"jsonrpc":"2.0","method":"eth_getHeaderByNumber","params":["latest"],"id":7}'
```

A cold query may take longer than Poa's current eight-second RPC deadline. Measure rather than loosening live-signing deadlines. The upstream limits include four concurrent simulation calls, two simultaneous historical state calls (five-second waiting capacity), 10M gas per call, 128 distinct state-fetch rounds, 60s call deadline and HTTP 90s request deadline. Historical state window is 128 ancestors of newest authenticated execution head (finalized may be outside it); bodies/receipts are separately bounded to 256 ancestors; selected roots may be unavailable from SNAP peers. Do not fall back remotely. A read success does not imply estimate success. The existing 15M genesis call preflight must be preserved as a separately selected full-RPC workflow; an oversized local simulation must fail rather than clamp/split. `eth_simulateV1` if supported allows 16 blocks/64 calls/10M total with dependent state; its synthetic state root/hash are not actual chain state. Independent calls are not a stateful batch.

Use the supplied local-smoke-probe.py once initialized to record header-based proof reads, cold/warm call latencies, pinned estimates, three concurrent public reads, a separately reviewed known revert, and an exact canonical hash recheck. For three actor actions use the integrated Poa CLI doctor/simulate entry points in its implementation docs, with each actor's public profile and complete unsigned action input (never actual keys). Test one valid permitted action against already deployed public Poa state, an independently known revert, and a dependent sequence only if feature-detected batch support is enabled. Keep sample JSON private and redact before sharing. No real Argus deployment is necessary merely to test the daemon. Don't claim a known revert if the error actually indicates timeout/missing state/freshness.

```sh
python3 -B examples/argus2/local-smoke-probe.py --endpoint http://127.0.0.1:8545 --head latest
# Supply two independently reviewed public transaction objects; each requires
# from, to, data, value, optional gas/fee fields. No key or signature fields.
python3 -B examples/argus2/local-smoke-probe.py --endpoint http://127.0.0.1:8545 --head latest \
  --call-json permitted-unsigned-action.json --revert-json known-revert-unsigned-action.json
# Test a longer local simulation deadline separately if the cold probe times out;
# do NOT change Poa's existing live-signing deadline on that basis.
python3 -B examples/argus2/local-smoke-probe.py --endpoint http://127.0.0.1:8545 --timeout 60 \
  --call-json permitted-unsigned-action.json --revert-json known-revert-unsigned-action.json
```

The first call may already benefit from code cache warming by the preceding contract read, so its time is a first simulation on that pinned state, not a guaranteed pristine-cold benchmark. Restart the daemon/verify readiness and use different reviewed state targets to assess true cold misses; three identical concurrent reads in this diagnostic measure shared-cache concurrency, not the three independent actor actions. Use the Poa CLI's actor-specific inputs for the latter. Report failed/timed-out attempts as such.


## Restart, recovery, rollback

```sh
docker stop -t 30 argus-gnosis-lightclient
docker start argus-gnosis-lightclient
curl --noproxy '*' -fsS "$URL/status" | jq .
```

Normal restart retains the same verified checkpoint and data volume, replaying the bounded consensus journal, private node identity and peer caches; in-memory SNAP/transaction/receipt caches are not persistent. Never share this daemon P2P node identity between simultaneously running instances or move keys from a signer into its volume. Keep exact image digest, trusted root, source/selection time and distinct volume recorded. Preserve volume and logs if diagnosing failures, and use a new volume/explicitly newly approved recent checkpoint if replay fails after long outage or weak-subjectivity expiry. Do not silently abandon old checkpoint trust. A stale, missing, or disagreeing result is failure. Check machine clock and network reachability first. If no peers, don't claim readiness and don't route local-only calls to a public fallback. If you authorise a separately selected full RPC workflow, make it explicit and preserve all original production gates.

Rollback: stop the daemon, remove only its identified container if desired; **do not** delete its data volume by default. Disable the operator's local-only CLI configuration and use the prior explicit reviewed HTTPS release/launch workflow. No automatic fallback and no change to active live manifests. Ensure the three agents never see wallet keys in local chat or inference prompts. Hosting the daemon and the agent coordinator on the same mini is fine; for remote operation use SSH into the host and leave the RPC private.

## Future local live transport: technically plausible, not implemented or validated

The pinned native client exposes `eth_sendRawTransaction` and `eth_sendRawTransactionSync`, performs envelope/chain/nonce/fee/balance checks and locally queues signed raw transactions for P2P ETH relay. It does not sign. Returned hash means locally validated/queued; there is no peer admission acknowledgment. Its 32 MiB relay retains submissions ten minutes, does not prove global mempool state, and peers can infer origin. Pending nonce advances from authenticated nonce over consecutive affordable locally announced transactions only. Receipt/hash lookup scans a bounded recent range, plus an observed in-memory index lost on restart; null is unknown outside that scope, not evidence of no mining or permission to resend. Older receipt/nonce/genesis evidence may be inaccessible. No actual send was tested or authorized.

A future live implementation can explore dedicated signers with journal-bound exact immutable signed hashes, pinned locally authenticated canonical headers and receipt roots, bounded immediate receipt observation, persisted block/tx evidence independently revalidated after restart, and explicit failure on unknown or rolled-out history. Must retain reviewed deployment/genesis/release checks, dual independent HTTPS active-root gates unless a separately reviewed assurance replacement exists, signer isolation, no stale/resumed approval, explicit gas/chain scope, pending reconciliation and STOP. Must test failure/reorg/delayed receipts/relay restart/nonce competition, audit third-party local client verification, and prove sufficient evidence before every authorized send. Merely swapping m.rpc from HTTPS to loopback or believing a returned hash means inclusion is insufficient. The local simulator does not modify any of this.

Bundler is a separate service. Alto's safety path expects a custom JavaScript tracer; this native client supports only bounded callTracer and not arbitrary JS tracer, so do not disable Alto safe mode or point at it as a compatible production bundler. Use separately reviewed full execution plus compatible tracing for a bundler if desired.

## References

- [Pinned Nethermind source and RPC guide](https://github.com/NethermindEth/nethermind/blob/c753f37f95c889beeb88b770d5cc2b0a714bda1f/src/Nethermind/Nethermind.LightClient/README.md)
- [Pinned status implementation](https://github.com/NethermindEth/nethermind/blob/c753f37f95c889beeb88b770d5cc2b0a714bda1f/src/Nethermind/Nethermind.LightClient/Rpc/LightClientStatus.cs)
- [Pinned selector/backend source](https://github.com/NethermindEth/nethermind/blob/c753f37f95c889beeb88b770d5cc2b0a714bda1f/src/Nethermind/Nethermind.LightClient/Rpc/RpcBackend.cs)
- [Pinned daemon SendPolicy rule semantics](https://github.com/NethermindEth/nethermind/blob/c753f37f95c889beeb88b770d5cc2b0a714bda1f/src/Nethermind/Nethermind.SendPolicy.Plugin/SendPolicyRules.cs)
- [Nethermind deployment guide](https://github.com/NethermindEth/nethermind/blob/c753f37f95c889beeb88b770d5cc2b0a714bda1f/src/Nethermind/Nethermind.LightClient/Deployment/README.md)
- [Gnosis checkpoint operator guide](https://docs.gnosischain.com/node/manual/beacon/teku)
- [Alto self-hosting requirements](https://docs.pimlico.io/references/bundler/self-host)
