#!/bin/sh
# The watchdog may change the server (= the exit IP, = a dropped game) only when the
# mode allows it, the internet itself works and the new server has just answered.
set -eu
. "$(dirname -- "$0")/sandbox.sh"
sb_copy etc/meownetvpn/watchdog.sh etc/meownetvpn/watchdog.sh
echo x > "$SB/tmp/dnsmasq.d/meownetvpn-domains.conf"

mock bin/nft </dev/null
mock bin/ntpd </dev/null
mock bin/netstat </dev/null
mock bin/ip <<'M'
case "$*" in "rule show") echo "1: from all fwmark 0x1042 lookup 1042" ;; route*) echo "default dev mtun0" ;; esac
M
mock bin/ping <<'M'
[ -e "$SB/uplink" ]
M
mock bin/curl <<'M'
case "$*" in
	*socks5-hostname*) echo x >> "$SB/probes"; n=$(wc -l < "$SB/probes")
		[ "$n" -ge "$(cat "$SB/tunnel_ok_from")" ] && echo 204 || { echo 000; exit 7; } ;;
	*) [ -e "$SB/uplink" ] && echo 200 || { echo 000; exit 7; } ;;
esac
M
mock usr/bin/meownetvpn <<'M'
echo "$*" >> "$SB/cli"; case " $(cat "$SB/alive") " in *" $2 "*) echo 90 ;; *) exit 1 ;; esac
M
mock etc/init.d/meownetvpn <<'M'
echo "$1" >> "$SB/svc"
M

setup() {  # <mode> <live servers> <probe number the tunnel starts answering at>
	cat > "$SB/uci.db" <<DB
meownetvpn.settings=meownetvpn
meownetvpn.settings.enabled=1
meownetvpn.settings.watchdog=1
meownetvpn.settings.active_server=a
meownetvpn.settings.server_mode=$1
meownetvpn.a=server
meownetvpn.b=server
meownetvpn.c=server
meownetvpn.d=server
meownetvpn.d.failover=0
DB
	echo "$2" > "$SB/alive"; echo "$3" > "$SB/tunnel_ok_from"; : > "$SB/uplink"
	rm -rf "$SB/tmp/meownetvpn.wd"; rm -f "$SB/log" "$SB/svc" "$SB/cli" "$SB/probes"
}
run() { sh "$SB/etc/meownetvpn/watchdog.sh" >/dev/null 2>&1 || true; }
active() { uci get meownetvpn.settings.active_server; }
svc() { [ -f "$SB/svc" ] && tr '\n' ' ' < "$SB/svc" || true; }
NEVER=999

setup stable "b c" 2; run; run
[ -z "$(svc)" ] && [ ! -e "$SB/tmp/meownetvpn.wd/default" ] || fail "one lost request counted as a dead tunnel"

setup stable "c d" $NEVER; run
[ "$(active)" = a ] || fail "the server changed on the first failed run"
run
[ "$(active)" = c ] || fail "expected the first LIVE server c, got $(active)"
[ "$(svc)" = "reload " ] || fail "failover must reload, not restart: $(svc)"
[ "$(cat "$SB/tmp/meownetvpn/failover.to")" = c ] || fail "failover.to was not written"

setup stable "d" $NEVER; run; run
[ "$(active)" = d ] || fail "the last-resort server was not used when nothing else lives"

setup stable "" $NEVER; run; run
[ "$(active)" = a ] || fail "moved to a server that does not answer"
[ "$(svc)" = "restart " ] || fail "expected one recovery restart: $(svc)"
run; run
[ "$(svc)" = "restart " ] || fail "restarts are not limited to one an hour: $(svc)"

setup fixed "b c" $NEVER; run; run
[ "$(active)" = a ] || fail "mode fixed changed the server"
[ "$(svc)" = "restart " ] || fail "mode fixed must restart the tunnel: $(svc)"
[ ! -e "$SB/cli" ] || fail "mode fixed probed other servers"

setup stable "b c" $NEVER; rm -f "$SB/uplink"; run; run; run
[ "$(active)" = a ] && [ -z "$(svc)" ] || fail "acted while the provider itself was down"

# routers without the option: the two old switches decide
setup "" "b c" $NEVER; uci set meownetvpn.settings.failover=0; run; run
[ "$(active)" = a ] || fail "failover=0 no longer keeps the server"
setup "" "b c" $NEVER; uci set meownetvpn.settings.failover=1; run; run
[ "$(active)" = b ] || fail "failover=1 no longer leaves a dead server"

echo 'PASS: the watchdog changes the server only when allowed, needed and to a live one.'
