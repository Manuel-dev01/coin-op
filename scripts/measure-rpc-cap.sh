#!/usr/bin/env bash
# Measures an RPC's eth_call gas cap without any contract or key: a state-override account whose code is
# GAS PUSH0 MSTORE PUSH1 0x20 PUSH0 RETURN returns gasleft() at entry. cap ≈ result + 21000 (intrinsic) + 2.
# Usage: scripts/measure-rpc-cap.sh [rpc-url]
set -eu
RPC="${1:-${XLAYER_RPC:-https://rpc.xlayer.tech}}"
A=0x00000000000000000000000000000000c0FFee01
for g in "" 0x1C9C380 0x3B9ACA00 0x2540BE400; do
  body=$(jq -nc --arg g "$g" --arg a $A \
    '{jsonrpc:"2.0",id:1,method:"eth_call",params:[({to:$a,data:"0x"}+(if $g=="" then {} else {gas:$g} end)),"latest",{($a):{code:"0x5a5f5260205ff3"}}]}')
  res=$(curl -s -m 30 -H 'content-type: application/json' -d "$body" "$RPC")
  left=$(echo "$res" | jq -r '.result // empty')
  if [ -n "$left" ]; then
    printf "requested gas=%-14s gasleft=%s\n" "${g:-<omitted>}" "$(cast to-dec "$left")"
  else
    printf "requested gas=%-14s error=%s\n" "${g:-<omitted>}" "$(echo "$res" | jq -c .error)"
  fi
done
