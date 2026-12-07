#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
INSTALL="$ROOT/install.sh"
CLI="$ROOT/files/usr/bin/meownetvpn"

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

version_line=$(grep -n 'mn_install_file.*VER_FILE' "$CLI" | head -1 | cut -d: -f1)
guard_line=$(grep -n '\[ "\$ok" = 1 \].*VERSION left unchanged' "$CLI" | head -1 | cut -d: -f1)
[ -n "$version_line" ] || fail 'VERSION installation was not found.'
[ -n "$guard_line" ] || fail 'no failure guard protects VERSION installation.'
[ "$guard_line" -lt "$version_line" ] || fail 'VERSION is still installed before earlier payload failures are checked.'

grep -q 'MN_ALLOW_DOWNGRADE' "$INSTALL" || fail 'installer has no replay/downgrade policy.'
grep -q 'MN_ALLOW_DOWNGRADE' "$CLI" || fail 'install-xray has no replay/downgrade policy.'
grep -q 'repo_dl_short release/manifest' "$CLI" || fail 'manifest checks can exceed the LuCI RPC timeout.'

[ -f "$ROOT/release/install.sh.sig" ] || fail 'installer has no detached signature.'
grep -q 'usign -V' "$ROOT/README.md" || fail 'fresh-install instructions do not verify the detached installer signature.'

printf '%s\n' 'PASS: update installation, downgrade policy, bootstrap, and timeouts are guarded.'
