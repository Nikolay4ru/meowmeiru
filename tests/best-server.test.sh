#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
CLI=${MEOWNETVPN_CLI:-$ROOT/files/usr/bin/meownetvpn}
TMP=${TMPDIR:-/tmp}/meownetvpn-best-test.$$
rm -rf "$TMP"
mkdir -p "$TMP/state"
trap 'rm -rf "$TMP"' EXIT INT TERM

now=$(date +%s)
printf 'current\n' > "$TMP/state/best.active"
printf 'current|Current|entry|100\n' > "$TMP/state/ping.cache"
{
  printf '#ts=%s|state=done|done=2|total=2\n' "$now"
  printf 'current|Current|100|active\n'
  printf 'candidate|Candidate|200|\n'
} > "$TMP/state/urltest.cache"

cat > "$TMP/test.sh" <<'MOCKS'
#!/bin/sh
set -u
STATE_DIR="$TEST_STATE"
CONF=meownetvpn
MN_AUTO=1
active_server() { printf 'current\n'; }
server_list() { printf 'current\ncandidate\n'; }
srv_get() {
  case "$1:$2" in
    current:label) printf 'Current\n' ;;
    candidate:label) printf 'Candidate\n' ;;
    *:failover) printf '1\n' ;;
    *) printf '\n' ;;
  esac
}
srv_probe() {
  printf '%s\n' "$1" >> "$TEST_STATE/probes.log"
  [ "$1" = current ] && return 0
  printf '190\n'
}
uci() { printf '%s\n' "$*" >> "$TEST_STATE/uci.log"; }
logger() { :; }
MOCKS

awk '
  /^[[:space:]]*best-server\)/ { copy=1; next }
  copy && /^[[:space:]]*;;[[:space:]]*$/ { exit }
  copy { print }
' "$CLI" >> "$TMP/test.sh"

TEST_STATE="$TMP/state" sh "$TMP/test.sh" > "$TMP/output" 2>&1 || true

if ! grep -q 'set meownetvpn.settings.active_server=candidate' "$TMP/state/uci.log" 2>/dev/null; then
  printf '%s\n' 'FAIL: auto-best kept a cached-best server whose live probe failed.' >&2
  cat "$TMP/output" >&2
  exit 1
fi

grep -qx 'current' "$TMP/state/probes.log"
grep -qx 'candidate' "$TMP/state/probes.log"
printf '%s\n' 'PASS: auto-best probes the current server and switches away when it fails.'
