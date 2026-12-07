#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
CLI="$ROOT/files/usr/bin/meownetvpn"

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

if grep -Eq 'tport=11969|tp="\$\{2:-11972\}"' "$CLI"; then
  fail 'temporary Xray probes still use fixed ports.'
fi

grep -q 'mn_free_port' "$CLI" || fail 'no dynamic free-port allocation exists.'
grep -q '/tmp/meownetvpn.best.lock' "$CLI" || fail 'best-server is not serialized.'
grep -q 'kill -0 "\$xp"' "$CLI" || fail 'probe readiness does not check spawned Xray liveness.'

printf '%s\n' 'PASS: temporary probes use isolated ports and best-server is serialized.'
