#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
CLI="$ROOT/files/usr/bin/meownetvpn"
TMP=${TMPDIR:-/tmp}/meownetvpn-report-test.$$
rm -rf "$TMP"
mkdir -p "$TMP"
trap 'rm -rf "$TMP"' EXIT INT TERM

mask_command=$(grep 'uci show \$CONF.*sed -E' "$CLI")
[ -n "$mask_command" ] || {
  printf '%s\n' 'FAIL: support report masking command was not found.' >&2
  exit 1
}

cat > "$TMP/test.sh" <<'TEST'
#!/bin/sh
set -eu
CONF=meownetvpn
uci() {
  cat <<'SAMPLE'
meownetvpn.settings.sub_url='https://example.invalid/secret-subscription'
meownetvpn.settings.report_token='secret-report-token'
meownetvpn.srv1.username='secret-username'
meownetvpn.srv1.password='secret-password'
meownetvpn.srv1.uuid='secret-vless-uuid'
meownetvpn.srv1.address='vpn.example.com'
SAMPLE
}
TEST
printf '%s\n' "$mask_command" >> "$TMP/test.sh"
sh "$TMP/test.sh" > "$TMP/output"

for secret in secret-subscription secret-report-token secret-username secret-password secret-vless-uuid; do
  if grep -q "$secret" "$TMP/output"; then
    printf 'FAIL: support report leaked %s\n' "$secret" >&2
    cat "$TMP/output" >&2
    exit 1
  fi
done

for field in sub_url report_token username password uuid; do
  grep -q "\.$field='\*\*\*'" "$TMP/output" || {
    printf 'FAIL: %s was not explicitly masked\n' "$field" >&2
    exit 1
  }
done

grep -q "address='vpn.example.com'" "$TMP/output"
printf '%s\n' 'PASS: support report masks all credential fields and retains diagnostics.'
