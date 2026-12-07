#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
INSTALL="$ROOT/install.sh"
CLI="$ROOT/files/usr/bin/meownetvpn"
INIT="$ROOT/files/etc/init.d/meownetvpn"

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

require_line() {
  file=$1
  pattern=$2
  message=$3
  grep -Eq "$pattern" "$file" || fail "$message"
}

require_line "$INSTALL" 'usign[[:space:]]+-V' 'installer does not verify a usign signature.'
require_line "$CLI" 'usign[[:space:]]+-V' 'CLI update path does not verify a usign signature.'
require_line "$INSTALL" 'flock[[:space:]]+-n' 'installer is not single-flight.'
require_line "$CLI" 'flock[[:space:]]+-n' 'self-update and install-xray are not single-flight.'
require_line "$CLI" 'mktemp[[:space:]]+-d' 'self-update does not use a private staging directory.'
require_line "$INSTALL" 'fetch_file etc/config/meownetvpn /etc/config/meownetvpn 600' 'fresh credential-bearing UCI config is not installed as 0600.'

if grep -q 'skipping verify' "$INSTALL"; then
  fail 'installer still permits checksum verification to be skipped.'
fi

chmod_line=$(grep -n 'chmod +x /tmp/xray.dl' "$INSTALL" | head -1 | cut -d: -f1)
version_line=$(grep -n '/tmp/xray.dl version' "$INSTALL" | head -1 | cut -d: -f1)
verify_line=$(grep -n 'mn_verify_payload.*/tmp/xray.dl' "$INSTALL" | head -1 | cut -d: -f1)
[ -n "$verify_line" ] || fail 'downloaded Xray has no mandatory signed-manifest verification.'
[ "$verify_line" -lt "$chmod_line" ] || fail 'downloaded Xray is made executable before authentication.'
[ "$verify_line" -lt "$version_line" ] || fail 'downloaded Xray is executed before authentication.'

if grep -q 'd=/tmp/mnup;' "$CLI"; then
  fail 'self-update still uses a shared staging directory.'
fi

chmod_start=$(grep -n '^start_service\(\)' "$INIT" | cut -d: -f1)
chmod_config=$(grep -n 'chmod 600 /etc/config/meownetvpn' "$INIT" | head -1 | cut -d: -f1)
first_return=$(awk 'NR>'"$chmod_start"' && /return|exit 0/ {print NR; exit}' "$INIT")
[ -n "$chmod_config" ] || fail 'init does not protect UCI credentials.'
[ "$chmod_config" -lt "$first_return" ] || fail 'UCI permissions are repaired only after an early return.'

printf '%s\n' 'PASS: release downloads are authenticated, single-flight, and fail closed.'
