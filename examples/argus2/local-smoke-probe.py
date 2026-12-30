#!/usr/bin/env python3
"""Diagnostic only. Read one local Nethermind light client, no signing or transport writes."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import re
import sys
import time
import urllib.error
import urllib.request

VERSION = "Nethermind/v2.4.0-preview+c753f37f/"
ADDRESS = re.compile(r"^0x[0-9a-fA-F]{40}$")
HASH = re.compile(r"^0x[0-9a-fA-F]{64}$")
QUANTITY = re.compile(r"^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$")
DATA = re.compile(r"^0x(?:[0-9a-fA-F]{2})*$")
MAX_BODY = 8 * 1024 * 1024
ALLOWED = ("eth_chainId", "web3_clientVersion", "net_peerCount", "eth_syncing",
           "eth_getBlockByNumber", "eth_getHeaderByHash", "eth_getHeaderByNumber",
           "eth_getCode", "eth_call", "eth_estimateGas")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise urllib.error.HTTPError(req.full_url, code, "redirect refused", headers, fp)


def integer(value):
    if not isinstance(value, str) or not QUANTITY.fullmatch(value):
        raise ValueError("expected canonical hex quantity")
    return int(value, 16)


def txfile(path):
    if not path:
        return None
    with open(path, "rb") as fp:
        raw = fp.read(262145)
    if len(raw) > 262144:
        raise ValueError("transaction file too large")
    tx = json.loads(raw)
    allowed = {"from", "to", "data", "value", "gas", "gasPrice",
               "maxFeePerGas", "maxPriorityFeePerGas"}
    if not isinstance(tx, dict) or not {"from", "to", "data", "value"} <= set(tx) or set(tx) - allowed:
        raise ValueError("expected complete unsigned public transaction: from,to,data,value and optional gas/fee fields")
    for key in ("from", "to"):
        if not isinstance(tx[key], str) or not ADDRESS.fullmatch(tx[key]):
            raise ValueError("bad public address")
    if not isinstance(tx["data"], str) or not DATA.fullmatch(tx["data"]):
        raise ValueError("bad calldata")
    for key in set(tx) - {"from", "to", "data"}:
        integer(tx[key])
    if "gas" in tx and integer(tx["gas"]) > 10_000_000:
        raise ValueError("gas exceeds local 10M cap; do not clamp")
    if "gasPrice" in tx and set(tx) & {"maxFeePerGas", "maxPriorityFeePerGas"}:
        raise ValueError("mixed fee representations")
    return tx


class Probe:
    def __init__(self, endpoint, timeout):
        # Deliberately reject alternate numeric spellings, DNS, credentials, paths,
        # query, fragments, proxy configuration, and redirects before any request.
        match = re.fullmatch(r"http://127\.0\.0\.1:([1-9][0-9]{0,4})", endpoint)
        if not match or not 1 <= int(match[1]) <= 65535:
            raise ValueError("literal approved loopback URL with explicit port required")
        self.endpoint = endpoint
        self.timeout = timeout

    def request(self, method=None, params=None, timeout=None):
        if method is not None and method not in ALLOWED:
            raise ValueError("RPC method not in diagnostic allowlist")
        payload = None if method is None else json.dumps(
            {"jsonrpc": "2.0", "method": method, "params": params or [], "id": 1}
        ).encode()
        req = urllib.request.Request(self.endpoint + ("/status" if method is None else "/"),
                                     data=payload,
                                     headers={"Content-Type": "application/json"})
        t = time.monotonic()
        report = {}
        body = None
        try:
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
            with opener.open(req, timeout=self.timeout if timeout is None else timeout) as response:
                raw = response.read(MAX_BODY + 1)
                if len(raw) > MAX_BODY:
                    raise ValueError("oversized response")
                body = json.loads(raw)
            if method is not None and (
                not isinstance(body, dict) or body.get("jsonrpc") != "2.0" or body.get("id") != 1
                or (("result" in body) == ("error" in body))
            ):
                raise ValueError("malformed JSON-RPC response")
            if method is not None and "error" in body:
                error = body["error"]
                code = error.get("code") if isinstance(error, dict) else None
                message = error.get("message", "") if isinstance(error, dict) else ""
                # Deliberately don't print raw returned error data/calldata.
                report = {"status": "rpc-error", "code": code,
                          "revert_indicated": isinstance(message, str) and
                              (code == 3 or "revert" in message.lower()) and
                              code not in (-32001, -32005, -32601)}
            else:
                report = {"status": "success"}
        except urllib.error.HTTPError as err:
            report = {"status": "http-error", "code": err.code}
        except (urllib.error.URLError, TimeoutError, OSError):
            report = {"status": "connection-or-timeout"}
        except (ValueError, TypeError):
            report = {"status": "invalid-response"}
        report["elapsed_ms"] = round((time.monotonic() - t) * 1000, 2)
        return report, body

    def show(self, name, method=None, params=None, keep=False, timeout=None):
        report, body = self.request(method, params, timeout)
        result = (body.get("result") if method is not None and isinstance(body, dict) else body)
        if report["status"] == "success":
            if keep:
                report["result"] = result
            else:
                raw = json.dumps(result, separators=(",", ":"), sort_keys=True).encode()
                report["result_sha256"] = hashlib.sha256(raw).hexdigest()
                report["result_is_null"] = result is None
                report["bytes"] = len(raw)
        print(json.dumps({"probe": name, **report}, separators=(",", ":")), flush=True)
        return report, result


def genesis(probe):
    # These two requests are intentionally separate even if startup is blocked.
    probe.show("numeric_block_zero", "eth_getBlockByNumber", ["0x0", False])
    probe.show("earliest_tag", "eth_getBlockByNumber", ["earliest", False])


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--endpoint", default="http://127.0.0.1:8545")
    p.add_argument("--timeout", type=float, default=8)
    p.add_argument("--head", choices=("latest", "finalized"), default="latest")
    p.add_argument("--code-address", default="0x3744b372abc41589226313F2bB1dB3aCAa22A854",
                   help="reviewed public contract (default Poa Gnosis registry; verify current release)")
    p.add_argument("--call-json", help="complete reviewed unsigned public transaction")
    p.add_argument("--revert-json", help="independent known-revert unsigned public transaction")
    p.add_argument("--probe-unready-genesis", action="store_true",
                   help="attempt numeric block zero and earliest separately even before readiness")
    args = p.parse_args()
    if not 0 < args.timeout <= 90 or not ADDRESS.fullmatch(args.code_address):
        p.error("invalid timeout or contract address")
    try:
        tx, revert = txfile(args.call_json), txfile(args.revert_json)
        probe = Probe(args.endpoint, args.timeout)
    except (ValueError, OSError, TypeError) as exc:
        p.error(str(exc))
    sr, state = probe.show("status", keep=True)
    _, chain = probe.show("chain", "eth_chainId", keep=True)
    _, version = probe.show("version", "web3_clientVersion", keep=True)
    _, peers = probe.show("execution_peers", "net_peerCount", keep=True)
    probe.show("syncing", "eth_syncing", keep=True)
    try:
        h = state[args.head]
        ready = (sr["status"] == "success" and chain == "0x64" and isinstance(version, str)
                 and version.startswith(VERSION) and integer(peers) > 0
                 and state.get("startupStage") == "running" and state.get("rpcInitialized") is True
                 and isinstance(h, dict) and h.get("fresh") is True
                 and type(h.get("blockNumber")) is int and h["blockNumber"] >= 0
                 and isinstance(h.get("blockHash"), str) and HASH.fullmatch(h["blockHash"]))
    except (ValueError, TypeError, KeyError):
        ready = False
    if not ready:
        print('{"status":"not-ready","nothing_signed_or_sent":true}')
        if args.probe_unready_genesis:
            genesis(probe)
        return 2
    _, header = probe.show("authenticated_header", "eth_getHeaderByHash", [h["blockHash"]], keep=True)
    max_age = 120 if args.head == "latest" else 3600
    try:
        age = time.time() - integer(header["timestamp"])
        valid = (-10 <= age <= max_age and header["hash"].lower() == h["blockHash"].lower()
                 and integer(header["number"]) == h["blockNumber"])
    except (ValueError, TypeError, KeyError, AttributeError):
        valid = False
    if not valid:
        print('{"status":"authenticated-header-unavailable-or-stale","nothing_signed_or_sent":true}')
        return 2
    selector = {"blockHash": h["blockHash"], "requireCanonical": True}
    r, code = probe.show("contract_code_at_hash", "eth_getCode", [args.code_address, selector])
    success = r["status"] == "success" and isinstance(code, str) and code != "0x" and DATA.fullmatch(code)
    if tx:
        for label in ("cold_call", "warm_call"):
            r, val = probe.show(label, "eth_call", [tx, selector])
            success = success and r["status"] == "success" and isinstance(val, str) and DATA.fullmatch(val)
        r, estimate = probe.show("same_hash_estimate", "eth_estimateGas", [tx, selector], keep=True)
        try:
            success = success and r["status"] == "success" and 0 < integer(estimate) <= 10_000_000
        except ValueError:
            success = False
        with ThreadPoolExecutor(max_workers=3) as ex:
            results = list(ex.map(lambda i: probe.show("parallel_call_" + str(i), "eth_call", [tx, selector]), range(3)))
            success = success and all(r["status"] == "success" and isinstance(v, str) and DATA.fullmatch(v) for r, v in results)
    if revert:
        r, _ = probe.show("expected_revert_at_hash", "eth_call", [revert, selector])
        success = success and r["status"] == "rpc-error" and r["revert_indicated"] is True
    _, after = probe.show("canonical_recheck", "eth_getHeaderByNumber", [header["number"]], keep=True)
    success = bool(success and isinstance(after, dict) and after.get("hash") == header["hash"])
    # Genesis evidence is separate; it must not turn a successful routine read into permission to deploy.
    genesis(probe)
    print(json.dumps({"status": "bounded-read-probes-pass" if success else "probe-failed",
                      "head_number": h["blockNumber"], "head_hash": h["blockHash"],
                      "head_age_seconds_at_start": round(age, 2), "call_tested": tx is not None,
                      "expected_revert_tested": revert is not None, "nothing_signed_or_sent": True}))
    return 0 if success else 2


if __name__ == "__main__":
    sys.exit(main())
