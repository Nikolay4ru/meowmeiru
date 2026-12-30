# Sourced by the tests that run the real router scripts: a throw-away root with
# mocked uci/nft/ip/curl/… and copies of the scripts whose absolute paths point
# into it. Not a test itself (run.sh takes *.test.sh only).
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
SB=$(mktemp -d "${TMPDIR:-/tmp}/meownetvpn-sb.XXXXXX")
trap 'rm -rf "$SB"' EXIT INT TERM
mkdir -p "$SB/bin" "$SB/usr/bin" "$SB/etc/init.d" "$SB/etc/meownetvpn/lists" "$SB/etc/config" \
	"$SB/etc/crontabs" "$SB/tmp/meownetvpn" "$SB/tmp/dnsmasq.d" "$SB/var/run" \
	"$SB/sys/class/net/mtun0" "$SB/lib" "$SB/proc/net"
export SB
PATH="$SB/bin:$PATH"; export PATH

sb_copy() {  # <file in files/> [destination]: install a script with sandboxed paths
	sed -e "s#\(^\|[^A-Za-z0-9_.]\)/\(usr/bin/\(meownetvpn\|xray\)\|etc/\|tmp/\|var/run\|sys/\|lib/functions\|proc/net\)#\1$SB/\2#g" \
		"$ROOT/files/$1" > "$SB/${2:-$1}"
	chmod +x "$SB/${2:-$1}"
}
mock() { { echo '#!/bin/sh'; cat; } > "$SB/$1"; chmod +x "$SB/$1"; }
fail() { printf 'FAIL: %s\n' "$1" >&2; [ -f "$SB/log" ] && cat "$SB/log" >&2; exit 1; }

# uci over a flat "config.section[.option]=value" file
mock bin/uci <<'M'
[ "$1" = -q ] && shift
db="$SB/uci.db"
case "$1" in
	get) awk -v k="$2=" 'index($0, k) == 1 { print substr($0, length(k) + 1); f = 1; exit } END { exit !f }' "$db" ;;
	show) awk '{ i = index($0, "="); k = substr($0, 1, i - 1); v = substr($0, i + 1)
		if (split(k, p, ".") > 2) v = "\047" v "\047"; print k "=" v }' "$db" ;;
	set) k=${2%%=*}; grep -v "^$k=" "$db" > "$db.n"; echo "$2" >> "$db.n"; mv "$db.n" "$db"; echo "set $2" >> "$SB/uci.log" ;;
esac
M
mock bin/logger <<'M'
[ "$1" = -t ] && shift 2
if [ $# -gt 0 ]; then echo "$*"; else cat; fi >> "$SB/log"
M
mock bin/sleep </dev/null
