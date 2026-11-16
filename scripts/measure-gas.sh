#!/usr/bin/env bash
# Reproduces the mainnet measurements in docs/RESEARCH.md §3. All calls are read-only; no keys are needed.
set -u
RPC="${XLAYER_RPC:-https://rpc.xlayer.tech}"
P=0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF   # Cerebr processor (circuits contract), used as a reference
BEACON_SLOT=0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50

echo "== chain =="
cast block latest --rpc-url "$RPC" --field gasLimit
cast base-fee --rpc-url "$RPC"

echo "== processor implementation =="
BEACON=$(cast parse-bytes32-address "$(cast storage $P $BEACON_SLOT --rpc-url "$RPC")")
IMPL=$(cast call "$BEACON" "implementation()(address)" --rpc-url "$RPC")
echo "beacon=$BEACON impl=$IMPL"
cast selectors "$(cast code "$IMPL" --rpc-url "$RPC")" || true

echo "== eval / step gas =="
for id in 16 12; do
  echo -n "#$id eval gas: "; cast estimate $P "eval(uint256,bytes)" $id 0x000000 --rpc-url "$RPC"
done
echo -n "#14 step out: "; cast call $P "step(uint256,bytes,bytes)(bytes,bytes)" 14 0x00 0x01 --rpc-url "$RPC" | tr '\n' ' '; echo
echo -n "#14 step gas: "; cast estimate $P "step(uint256,bytes,bytes)" 14 0x00 0x01 --rpc-url "$RPC"
