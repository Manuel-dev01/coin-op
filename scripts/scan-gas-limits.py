"""Read-only: max tx gas LIMIT in random recent X Layer blocks (EIP-7825 caps the limit field at 2^24)."""
import json, random, sys, time, urllib.request

R = "https://rpc.xlayer.tech"
CAP = 2 ** 24


def rpc(method, params):
    for attempt in range(5):
        try:
            req = urllib.request.Request(R, json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
                                         {"content-type": "application/json", "user-agent": "rpc-client"})
            r = json.load(urllib.request.urlopen(req, timeout=30))
            if "result" in r:
                return r["result"]
        except Exception:
            pass
        time.sleep(1 + attempt)
    raise RuntimeError(method)


N = int(sys.argv[1]) if len(sys.argv) > 1 else 300
span = int(sys.argv[2]) if len(sys.argv) > 2 else 200_000
head = int(rpc("eth_blockNumber", []), 16)
best = (0, "", 0)
over = []
ntx = 0
for i in range(N):
    n = head - 5 - random.randrange(span)
    b = rpc("eth_getBlockByNumber", [hex(n), True])
    for t in b["transactions"]:
        if t.get("type") == "0x7e":
            continue
        ntx += 1
        g = int(t["gas"], 16)
        if g > best[0]:
            best = (g, t["hash"], n)
        if g > CAP:
            over.append((g, t["hash"], n))
    time.sleep(0.2)
print(json.dumps({"head": head, "blocks": N, "spanBlocks": span, "userTxs": ntx, "maxGasLimit": best[0],
                  "maxTx": best[1], "maxBlock": best[2], "aboveCap": len(over), "examples": over[:5]}))
