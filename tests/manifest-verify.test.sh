#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TMP=${TMPDIR:-/tmp}/meownetvpn-manifest-test.$$
rm -rf "$TMP"
mkdir -p "$TMP/bin" "$TMP/valid" "$TMP/tampered"
trap 'rm -rf "$TMP"' EXIT INT TERM

if [ -n "${MEOWNETVPN_USIGN:-}" ]; then
  VERIFIER=$MEOWNETVPN_USIGN
elif command -v usign >/dev/null 2>&1; then
  VERIFIER=$(command -v usign)
elif command -v signify-openbsd >/dev/null 2>&1; then
  VERIFIER=$(command -v signify-openbsd)
else
  printf '%s\n' 'FAIL: set MEOWNETVPN_USIGN or install usign/signify-openbsd for release verification tests.' >&2
  exit 1
fi
printf '#!/bin/sh\nexec "%s" "$@"\n' "$VERIFIER" > "$TMP/bin/usign"
chmod +x "$TMP/bin/usign"
PATH="$TMP/bin:$PATH"
export PATH

awk '/^case "\$1" in/{exit} {print}' "$ROOT/files/usr/bin/meownetvpn" > "$TMP/prefix.sh"
uci() { return 1; }
. "$TMP/prefix.sh"

cp "$ROOT/release/manifest" "$ROOT/release/manifest.sig" "$TMP/valid/"
mn_manifest_verify "$TMP/valid"

expected=$(tr -d ' \r\n' < "$ROOT/VERSION")
[ "$(mn_manifest_version "$TMP/valid")" = "$expected" ]

count=0
while IFS= read -r line; do
  [ -n "$line" ] || continue
  case "$line" in version\ *) continue ;; esac
  payload=${line#*  }
  mn_verify_payload "$TMP/valid" "$payload" "$ROOT/$payload"
  count=$((count+1))
done < "$TMP/valid/manifest"
[ "$count" -eq 20 ] || {
  printf 'FAIL: expected 20 signed payloads, got %s\n' "$count" >&2
  exit 1
}

cp "$TMP/valid/manifest" "$TMP/tampered/manifest"
cp "$TMP/valid/manifest.sig" "$TMP/tampered/manifest.sig"
printf '\n' >> "$TMP/tampered/manifest"
if mn_manifest_verify "$TMP/tampered" >/dev/null 2>&1; then
  printf '%s\n' 'FAIL: modified manifest passed signature verification.' >&2
  exit 1
fi

cp "$ROOT/files/usr/bin/meownetvpn" "$TMP/payload"
printf 'tampered\n' >> "$TMP/payload"
if mn_verify_payload "$TMP/valid" files/usr/bin/meownetvpn "$TMP/payload" >/dev/null 2>&1; then
  printf '%s\n' 'FAIL: modified CLI payload passed hash verification.' >&2
  exit 1
fi

if mn_verify_payload "$TMP/valid" bin/xray-mipsle "$TMP/payload" >/dev/null 2>&1; then
  printf '%s\n' 'FAIL: architecture without a signed binary was accepted.' >&2
  exit 1
fi

printf '%s\n' 'PASS: signed manifest and all payload hashes verify; tampering fails closed.'
