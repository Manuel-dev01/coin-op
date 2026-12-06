#!/bin/sh
# Entry point for the hosted services (docs/WATCHTOWER.md, Hosting). One image, two roles:
#   COINOP_ROLE=watchtower  checks every claim, challenges fakes, finalizes and settles (key WATCHTOWER_PK)
#   COINOP_ROLE=relay       delivers TapeSend ghost challenges and payout receipts from the lobby container (key LOBBY_PK)
# COINOP_SEND=1 turns on sending; anything else is a dry run. Addresses and RPCs: COINOP_HUB, COINOP_RELAY, COINOP_RPCS.
set -eu
DATA="${COINOP_DATA:-/data}"
mkdir -p "$DATA"
# One container per service and Railway stops the old one before starting the next (a volume is attached), so a lock
# left on the volume by the previous container is stale.
find "$DATA" -name lock -type f -delete 2>/dev/null || true

SEND=""
[ "${COINOP_SEND:-0}" = "1" ] && SEND="--send"
TSX="/app/watchtower/node_modules/.bin/tsx"
cd /app/watchtower

case "${COINOP_ROLE:-}" in
  watchtower)
    # PORT is set by Railway; the read-only status page (/, /status.json) is the health check.
    set -- run --data "$DATA" --port "${PORT:-8788}" --host 0.0.0.0 --interval "${COINOP_INTERVAL:-5}"
    [ -n "${COINOP_TIDS:-}" ] && set -- "$@" --tids "$COINOP_TIDS"
    [ -n "${COINOP_GUARD_MIN_BOND:-}" ] && set -- "$@" --guard-min-bond "$COINOP_GUARD_MIN_BOND"
    exec "$TSX" --tsconfig tsconfig.json src/cli.ts "$@" $SEND
    ;;
  relay)
    set -- relay --data "$DATA" --interval "${COINOP_INTERVAL:-15}"
    exec "$TSX" --tsconfig tsconfig.json src/cli.ts "$@" $SEND
    ;;
  *)
    echo "set COINOP_ROLE to watchtower or relay" >&2
    exit 64
    ;;
esac
