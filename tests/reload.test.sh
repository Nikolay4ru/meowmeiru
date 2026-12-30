#!/bin/sh
# "Save & Apply" must not drop tunnels it did not change: reload rewrites the configs
# and procd restarts only the instances whose files differ (procd_set_param file).
set -eu
. "$(dirname -- "$0")/sandbox.sh"
sb_copy etc/init.d/meownetvpn
RUN="$SB/var/run/meownetvpn"

mock bin/nft </dev/null
mock bin/conntrack </dev/null
mock bin/fw4 </dev/null
mock bin/ip <<'M'
case "$*" in
	"rule show") cat "$SB/rules" ;;
	"-o link show") echo "9: mtun0: <UP>" ;;
	*) echo "$*" >> "$SB/ip.log" ;;
esac
M
# DNS round robin: another order on every lookup
mock bin/nslookup <<'M'
echo x >> "$SB/lookups"
if [ $(( $(wc -l < "$SB/lookups") % 2 )) = 1 ]; then set -- 192.0.2.1 192.0.2.2; else set -- 192.0.2.2 192.0.2.1; fi
printf 'Name: x\nAddress: %s\nAddress: %s\n' "$1" "$2"
M
mock usr/bin/xray <<'M'
echo "$*" >> "$SB/xray.log"
M
mock etc/meownetvpn/update-lists.sh </dev/null
mock etc/init.d/cron <<'M'
echo "$1" >> "$SB/cron.log"
M
: > "$SB/etc/meownetvpn/lists/discord.subnet.lst"
echo '1: from all fwmark 0x1042 lookup 1042' > "$SB/rules"

cat > "$SB/uci.db" <<'DB'
meownetvpn.settings=meownetvpn
meownetvpn.settings.enabled=1
meownetvpn.settings.watchdog=1
meownetvpn.settings.active_server=a
meownetvpn.settings.community_lists=discord
meownetvpn.a=server
meownetvpn.a.address=entry.example
meownetvpn.a.port=443
meownetvpn.a.uuid=u
meownetvpn.a.path=/nl
meownetvpn.b=server
meownetvpn.b.address=entry.example
meownetvpn.b.port=443
meownetvpn.b.uuid=u
meownetvpn.b.path=/fi
meownetvpn.games=group
meownetvpn.games.enabled=1
meownetvpn.games.server=b
DB

# the part of /etc/rc.common and procd.sh the script relies on
cat > "$SB/rc" <<'M'
procd_open_instance() { echo "$1" >> "$SB/instances"; }
procd_set_param() { [ "$1" = file ] && { shift; echo "$*" >> "$SB/watched"; }; return 0; }
procd_close_instance() { :; }
start() { start_service; }
stop() { echo stop >> "$SB/stops"; stop_service; }
. "$SB/etc/init.d/meownetvpn"
"$@"
wait
M
rc() { rm -f "$SB/lookups" "$SB/instances" "$SB/watched" "$SB/xray.log" "$SB/stops" "$SB/cron.log" "$SB/ip.log"
	sh "$SB/rc" "$@" >/dev/null 2>&1 || fail "$* failed"; }
sums() { (cd "$RUN" && md5sum xray.json xray-games.json hev.yml hev-games.yml up0.sh up-games.sh); }

rc start_service
[ "$(tr '\n' ' ' < "$SB/instances")" = "xray tun2socks xray-games tun2socks-games " ] || fail "unexpected instances"
grep -q 'xray.json' "$SB/watched" || fail "procd is not told to watch xray.json"
before=$(sums)

uci set meownetvpn.settings.community_lists="discord youtube"
: > "$SB/etc/meownetvpn/lists/youtube.domain.lst"
for i in 1 2 3; do
	: > "$SB/tmp/meownetvpn/exit.1180"
	rc reload_service
	[ "$(sums)" = "$before" ] || fail "reload $i changed a config nobody edited"
	[ ! -e "$SB/stops" ] || fail "reload stopped the tunnels"
	[ ! -e "$SB/xray.log" ] || fail "an unchanged config was tested again"
	[ ! -e "$SB/cron.log" ] || fail "an unchanged crontab was rewritten"
	[ -e "$SB/tmp/meownetvpn/exit.1180" ] || fail "the exit IP was forgotten for nothing"
done

uci set meownetvpn.settings.active_server=b
games=$(sums | grep games)
rc reload_service
grep -q '"path": "/fi"' "$RUN/xray.json" || fail "the new server is not in the config"
[ "$(sums | grep games)" = "$games" ] || fail "switching the default server touched the group tunnel"
[ "$(wc -l < "$SB/xray.log")" = 1 ] || fail "only the changed config should be tested"
[ ! -e "$SB/tmp/meownetvpn/exit.1180" ] || fail "LuCI would show the previous exit IP"

echo '2: from all fwmark 0x1043 lookup 1043' >> "$SB/rules"
uci set meownetvpn.games.enabled=0
rc reload_service
grep -q 'rule del fwmark 0x1043 lookup 1043' "$SB/ip.log" || fail "the routing of a disabled group stayed behind"
! grep -q 'rule del fwmark 0x1042' "$SB/ip.log" || fail "the default tunnel's routing was removed"

grep -q auto-best "$SB/etc/crontabs/root" && fail "auto-best is scheduled in mode stable"
uci set meownetvpn.settings.server_mode=fast
rc reload_service
grep -q auto-best "$SB/etc/crontabs/root" || fail "auto-best is not scheduled in mode fast"

# procd holds its per-service lock on fd 1000 and a background child inherits it: the
# list download retries must not keep every later stop, reload and status waiting
# (bash: the test shell may be dash, which has no four-digit descriptors)
mock etc/meownetvpn/update-lists.sh <<'M'
[ -e /proc/$$/fd/1000 ] && echo "$1" >> "$SB/held"
echo "$1" >> "$SB/lists.log"
M
uci set meownetvpn.settings.community_lists="discord unreachable"
bash -c 'exec 1000>"$SB/lock"; . "$SB/rc"' rc start_service >/dev/null 2>&1 || fail "start with an unreachable list failed"
grep -q download "$SB/lists.log" || fail "a missing list is not fetched after start"
[ ! -e "$SB/held" ] || fail "the background list download keeps the procd lock"

echo 'PASS: reload leaves unchanged tunnels running.'
