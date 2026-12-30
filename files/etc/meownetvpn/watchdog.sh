#!/bin/sh
# meownetvpn watchdog — keep tunnels passing traffic.
# Runs from cron (every 5 min). Every tunnel (default + each group) is checked
# twice: its DATA PATH (nft set, mtunN, fwmark rule, routing table) and its
# TRANSPORT (an HTTP probe through that tunnel's local SOCKS5).
#
# Escalation is PER-TUNNEL, not global. A failing GROUP only gets its own xray
# killed — procd respawns it in ~5 s (init.d: procd_set_param respawn 3600 5 0).
# One flaky group no longer tears down all tunnels, reloads fw4, deletes the
# nft table and SIGTERMs dnsmasq. Only the DEFAULT tunnel, which carries every
# routed list, still escalates to failover + full restart, and only on its own
# second consecutive strike.
#
# uci knobs read here beyond settings.enabled/watchdog/socks_port/failover:
#   meownetvpn.<group>.probe_url    what to fetch through that group's tunnel
#   meownetvpn.settings.probe_url   the same for the default tunnel, and the
#                                 fallback for a group that names none
#   meownetvpn.<server>.failover    '0' keeps that server out of automatic
#                                 rotation (see failover_pool below)
#   meownetvpn.settings.server_mode stable | fixed | fast, see server_mode()

CONF="meownetvpn"
[ "$(uci -q get $CONF.settings.enabled)" = "1" ] || exit 0
[ "$(uci -q get $CONF.settings.watchdog)" = "1" ] || exit 0

# One run at a time: confirming a failure and testing candidates can outlast the
# five minutes to the next cron tick, and two runs would each move the server.
if command -v flock >/dev/null 2>&1; then
	exec 9>/tmp/meownetvpn.wd.lock
	flock -n 9 || exit 0
fi

BASE=$(uci -q get $CONF.settings.socks_port || echo 1180)
NFT_TABLE="inet meownetvpn"
RUN_DIR="/var/run/meownetvpn"
STATE_DIR="/tmp/meownetvpn.wd"
mkdir -p "$STATE_DIR"
rm -f /tmp/meownetvpn.wdfail   # legacy single global strike file

# Per-index derived names. These must stay identical to init.d's t_* helpers,
# ARGUMENT ORDER INCLUDED (update-lists.sh carries the same copies): they address
# the very objects init.d created for that tunnel, so a divergence here reports a
# healthy tunnel as broken (or the reverse) for ever, and a signature that only
# looks the same is the easiest way to introduce one.
t_tun()   { echo "mtun$1"; }
t_mark()  { printf '0x%x' $(( 0x1042 + $1 )); }
t_table() { echo $(( 1042 + $1 )); }
t_set()   { [ "$2" = default ] && echo "meownetvpn_subnets" || echo "meownetvpn_$(printf '%s' "$3" | tr -c 'a-zA-Z0-9_' '_')"; }

# Self-heal the domain drop-in: dnsmasq is what puts resolved addresses into the
# sets, so once the drop-in is gone every domain-only list stops being routed.
# An element-count threshold instead of an existence test false-triggers on small
# configs and would flush/reapply every 5 minutes. A missing SET is deliberately
# not handled here — `apply` flushes and refills sets, it never creates them, so
# re-applying could never have repaired that; path_fault() below catches it.
DCONF=$(ls /tmp/dnsmasq.*.d/meownetvpn-domains.conf /tmp/dnsmasq.d/meownetvpn-domains.conf 2>/dev/null | head -1)
if [ ! -s "$DCONF" ]; then
	logger -t meownetvpn-wd "domain drop-in missing — reapplying lists"
	/etc/meownetvpn/update-lists.sh apply >/dev/null 2>&1 9>&-
fi

# How the server may change without a person asking (same rule in init.d and the CLI):
#   stable  stay on the chosen server, leave it only when it is confirmed dead
#   fixed   never leave it
#   fast    stable + auto-best moving to a faster server
# A changed server is a changed exit IP, and games and calls drop the session on
# that. Unset = derived from the two switches this option replaced.
server_mode() {
	local m; m=$(uci -q get $CONF.settings.server_mode)
	case "$m" in stable|fixed|fast) echo "$m"; return ;; esac
	if [ "$(uci -q get $CONF.settings.auto_best)" = "1" ]; then echo fast
	elif [ "$(uci -q get $CONF.settings.failover)" = "0" ]; then echo fixed
	else echo stable; fi
}

# Probe target, most specific first. A group exists to carry ONE service, and
# gstatic answering through its SOCKS port says nothing about whether that
# service is reachable over it — point the group at something it actually routes:
#   uci set meownetvpn.gYouTube.probe_url='https://www.youtube.com/generate_204'
DEFAULT_PROBE="http://www.gstatic.com/generate_204"
probe_url() {  # $1 = group section ("" for the default tunnel)
	local u=""
	[ -n "$1" ] && u=$(uci -q get "$CONF.$1.probe_url")
	[ -n "$u" ] || u=$(uci -q get "$CONF.settings.probe_url")
	[ -n "$u" ] || u="$DEFAULT_PROBE"
	echo "$u"
}

probe() {  # $1 = socks port, $2 = url
	curl -fs --socks5-hostname "127.0.0.1:$1" --max-time 8 -o /dev/null \
		-w '%{http_code}' "$2" 2>/dev/null
}
# Any 2xx/3xx means the request came back THROUGH the tunnel, which is all this
# proves. Not a fixed 204/200/30x list any more: a user-supplied probe_url may
# legitimately answer 206 or 307, and a false failure here costs a bounce.
ok() { case "$1" in 2??|3??) return 0 ;; *) return 1 ;; esac; }

# One lost request is not a dead tunnel. Every "failure" here kills xray, and with
# it every game and call in progress, so ask three times over ~20 s first. When
# nobody named a probe_url, the second try asks another service: gstatic being
# unreachable from one exit says nothing about the exit.
tunnel_alive() {  # $1 = socks port, $2 = group section ("" = default tunnel)
	local url alt try
	url=$(probe_url "$2"); alt="$url"
	[ "$url" = "$DEFAULT_PROBE" ] && alt="http://cp.cloudflare.com/generate_204"
	for try in "$url" "$alt" "$url"; do
		ok "$(probe "$1" "$try")" && return 0
		sleep 3
	done
	return 1
}

# Is there internet at all without the VPN? With the provider down every server
# looks dead, and neither killing xray nor moving to another exit helps.
uplink_ok() {
	local ip
	for ip in 77.88.8.8 1.1.1.1 9.9.9.9; do
		ping -c 1 -W 2 "$ip" >/dev/null 2>&1 && return 0
	done
	# some providers drop ICMP
	ok "$(curl -s -m 6 -o /dev/null -w '%{http_code}' http://ya.ru/ 2>/dev/null)"
}

NTP_FALLBACK_IPS="89.109.251.21 194.190.168.1 162.159.200.1"
CLOCK_TOLERANCE=60
clock_resync() {
	local ip pid waited before after drift
	for ip in $NTP_FALLBACK_IPS; do
		before=$(date +%s)
		# busybox ntpd -q keeps retrying a silent server instead of giving up, so it
		# gets an explicit deadline rather than a trusted exit.
		ntpd -q -n -p "$ip" >/dev/null 2>&1 &
		pid=$!
		waited=0
		while [ "$waited" -lt 12 ] && kill -0 "$pid" 2>/dev/null; do
			sleep 1; waited=$((waited+1))
		done
		kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
		after=$(date +%s)
		# Whatever is left after subtracting the seconds this loop itself burned is
		# the step ntpd made.
		drift=$(( after - before - waited ))
		[ "$drift" -lt 0 ] && drift=$(( 0 - drift ))
		if [ "$drift" -gt "$CLOCK_TOLERANCE" ]; then
			logger -t meownetvpn-wd "clock was ${drift}s out — corrected from $ip, restarting tunnels"
			return 0
		fi
		# A server that answered and still left the clock alone settles the question:
		# the time is right, so the tunnel is down for some other reason. Only a
		# server that never answered (hit the deadline) justifies trying the next.
		[ "$waited" -lt 12 ] && return 1
	done
	return 1
}

# The probe above only ever talks to xray on 127.0.0.1, so it proves the
# transport and the exit — and nothing else. It never touches the nft set, the
# fwmark rule or mtunN, so a tunnel whose routing plane collapsed probes
# perfectly healthy while every packet it was supposed to carry falls through to
# the main table and leaves over the WAN. Check the plane itself: local, cheap,
# and without putting a single packet on the wire.
path_fault() {  # $1 = idx, $2 = kind, $3 = group -> what is missing ("" = intact)
	local tun table mark sn
	tun=$(t_tun "$1"); table=$(t_table "$1"); mark=$(t_mark "$1"); sn=$(t_set "$1" "$2" "$3")
	nft list set $NFT_TABLE "$sn" >/dev/null 2>&1 || { echo "nft set $sn is gone"; return; }
	[ -d "/sys/class/net/$tun" ] || { echo "$tun does not exist"; return; }
	ip rule show 2>/dev/null | grep -qE "fwmark $mark lookup $table([[:space:]]|\$)" \
		|| { echo "no ip rule fwmark $mark -> table $table"; return; }
	ip route show table "$table" 2>/dev/null | grep -qE "^default dev $tun([[:space:]]|\$)" \
		|| { echo "table $table has no default via $tun"; return; }
}

# A reload stops and starts every tunnel, so it must not turn into a 5-minute
# loop when the ruleset simply refuses to load (init.d then aborts the start on
# purpose). Once an hour recovers from a one-off; anything more stubborn needs a
# human, and the log says so.
RELOAD_STAMP="$STATE_DIR/reloaded"
reload_throttled() {
	local last=0 now
	now=$(date +%s)
	[ -r "$RELOAD_STAMP" ] && read -r last < "$RELOAD_STAMP"
	case "$last" in ''|*[!0-9]*) last=0 ;; esac
	[ $(( now - last )) -ge 3600 ] || return 1
	echo "$now" > "$RELOAD_STAMP"
}

# Whoever is answering on this tunnel's SOCKS port. Matched on the PORT and not
# on a binary name: the port is the contract hev depends on, a name is an
# implementation detail that has already changed once, and a watchdog that misses
# the process keeps logging strikes while never restarting what is actually stuck.
engine_pid() {  # $1 = socks port -> pid listening on it, and its name
	netstat -lntp 2>/dev/null | awk -v p="127.0.0.1:$1" '
		$4 == p && $NF ~ /\// { n = split($NF, a, "/"); print a[1]" "a[2]; exit }'
}
hev_pid() {  # $1 = hev config file -> pid of the tun2socks instance holding it
	# Matched on the exact "<binary> <config>" tail. `pgrep -f` looked simpler but
	# searches whole command lines, so it also returns the shell that happens to
	# carry the pattern as an argument — and this pid gets a SIGTERM.
	ps w 2>/dev/null | awk -v c="$1" 'NF > 2 && $(NF-1) ~ /hev-socks5-tunnel$/ && $NF == c { print $1; exit }'
}

bounce() {  # $1 = socks port, $2 = label — restart ONE tunnel, nothing else
	local ep pid name
	ep=$(engine_pid "$1"); pid=${ep%% *}; name=${ep##* }
	if [ -n "$pid" ]; then
		kill "$pid" 2>/dev/null
		logger -t meownetvpn-wd "$2: bounced $name pid $pid (procd respawns in ~5s)"
	else
		logger -t meownetvpn-wd "$2: nothing listening on socks $1 — procd already respawning"
	fi
}

# Repair ONE tunnel's routing plane, in the same per-tunnel spirit as bounce().
# init.d hands hev a post-up script that installs the fwmark rule, the default
# route and the LAN carve-outs, so repair means re-running that very file rather
# than reimplementing the routing here and drifting from it. Two faults it cannot
# fix: mtunN itself (only hev creates it — bounce hev and let its post-up finish
# the job) and a missing nft set (only setup_nft_all declares one, i.e. a reload).
repair_path() {  # $1 = idx, $2 = kind, $3 = group, $4 = label
	local tun up hev sn pid
	tun=$(t_tun "$1"); sn=$(t_set "$1" "$2" "$3")
	if [ "$2" = default ]; then
		up="$RUN_DIR/up0.sh"; hev="$RUN_DIR/hev.yml"
	else
		up="$RUN_DIR/up-$3.sh"; hev="$RUN_DIR/hev-$3.yml"
	fi
	if ! nft list set $NFT_TABLE "$sn" >/dev/null 2>&1; then
		# A reload stops and starts EVERY tunnel, so it is the one repair a group is
		# never allowed to reach — that is the whole point of the per-tunnel rule at
		# the top of this file. Sets are all declared by one setup_nft_all pass, so a
		# missing group set means the ruleset as a whole is gone; the default tunnel
		# sees the same thing and escalates on its own. Letting the group do it also
		# burned the hourly reload token before the default tunnel could use it.
		if [ "$2" != default ]; then
			logger -t meownetvpn-wd "$4: set $sn is gone — so is the ruleset; the default tunnel rebuilds it"
		elif reload_throttled; then
			logger -t meownetvpn-wd "$4: set $sn is gone — reloading to rebuild the ruleset"
			/etc/init.d/meownetvpn reload >/dev/null 2>&1 9>&-
		else
			logger -t meownetvpn-wd "$4: set $sn is gone and a reload was already tried this hour — not retrying"
		fi
		return
	fi
	if [ ! -d "/sys/class/net/$tun" ]; then
		pid=$(hev_pid "$hev")
		if [ -n "$pid" ]; then
			kill "$pid" 2>/dev/null
			logger -t meownetvpn-wd "$4: $tun is gone — bounced hev pid $pid (procd respawns in ~5s)"
		else
			logger -t meownetvpn-wd "$4: $tun is gone and no hev running — procd already respawning"
		fi
		return
	fi
	if [ -s "$up" ]; then
		sh "$up" "$tun" >/dev/null 2>&1
		logger -t meownetvpn-wd "$4: re-ran $up — fwmark rule and routing table restored"
	else
		logger -t meownetvpn-wd "$4: routing broken and $up is missing — reload needed"
	fi
}

strike() {  # $1 = key -> new consecutive-failure count
	local f="$STATE_DIR/$1" n
	n=$(( $(cat "$f" 2>/dev/null || echo 0) + 1 ))
	echo "$n" > "$f"; echo "$n"
}
clear_strike() { rm -f "$STATE_DIR/$1"; }

# A bounce that works erases the strike, so a default tunnel that fails every
# OTHER run is bounced for ever and never reaches strike 2 — failover never
# fires and the operator ends up switching servers by hand. Observed live:
# "probe failed, strike 1/2" at 10:50 and again at 11:00, with a passing probe
# in between resetting the count both times. Consecutive failures are the wrong
# unit here; repeated repair IS the failure. Count bounces in a window instead.
FLAP_WINDOW=1800   # 30 min
FLAP_MAX=3
flaps() {  # record this bounce, return how many happened inside the window
	local f="$STATE_DIR/flaps" now cutoff
	now=$(date +%s); cutoff=$(( now - FLAP_WINDOW ))
	echo "$now" >> "$f"
	awk -v c="$cutoff" '$1+0 > c' "$f" > "$f.$$" 2>/dev/null && mv "$f.$$" "$f" || rm -f "$f.$$"
	wc -l < "$f" 2>/dev/null | tr -d ' '
}

# init.d refuses to start a group whose every `option server` is gone (a deleted
# section, or a subscription refresh that re-derived the section ids from new
# addresses), so that group has no xray, no hev and no mtunN BY DESIGN. Probing
# it anyway only produced a failed probe and a pointless bounce of a daemon that
# was never meant to run, five minutes apart, for ever. Address AND port, because
# that is bring_up_tunnel's real bail-out: tunnel_servers() only proves the
# section exists, and the `[ -n "$sj" ] || return 1` guard behind it drops a
# section that kept its address but lost its port — testing address alone would
# leave exactly the same forever-loop for that half of the cases.
group_has_server() {  # $1 = group section
	local s
	for s in $(uci -q get "$CONF.$1.server"); do
		[ "$(uci -q get "$CONF.$s")" = "server" ] || continue
		[ -n "$(uci -q get "$CONF.$s.address")" ] && [ -n "$(uci -q get "$CONF.$s.port")" ] && return 0
	done
	return 1
}

# Servers eligible for AUTOMATIC rotation. `option failover '0'` on a
# `config server` section takes it out of the pool. Rotation is positional over
# uci order and used to know nothing about where a server actually exits: on this
# deployment the first failover away from Finland landed on a server inside
# Russia, so the tunnel went on reporting "работает" while exiting inside the
# very network it exists to get out of. No country is hardcoded — the operator
# marks the servers that are not usable exits. An excluded server can still be
# selected by hand via settings.active_server; this governs only the automatic
# paths, and `meownetvpn best-server` filters on the same flag.
failover_pool() {
	uci show "$CONF" 2>/dev/null | sed -n "s/^$CONF\.\([^.=]*\)=server\$/\1/p" \
		| while read -r s; do
			[ "$(uci -q get "$CONF.$s.failover")" = "0" ] || echo "$s"
		done
}

# The exits failover='0' opted out of — a Russian exit for a fleet whose whole
# point is leaving Russia, say. "Would rather not" is not "never": when every
# preferred exit is down, rotating between dead servers for ever serves nobody,
# and an unwanted exit is the difference between degraded and no connectivity at
# all. Seen live: seven of eight servers went down together, and the pool walked
# the dead six in a five-minute loop while the one exit that worked sat excluded
# — the routers could not recover on their own and had to be moved by hand.
last_resort_pool() {
	uci show "$CONF" 2>/dev/null | sed -n "s/^$CONF\.\([^.=]*\)=server\$/\1/p" \
		| while read -r s; do
			[ "$(uci -q get "$CONF.$s.failover")" = "0" ] && echo "$s"
		done
}

# The server to move to: the preferred ones after the current in uci order, then
# the opted-out ones, and only one that has just passed a real request (through a
# throw-away xray, see `meownetvpn probe`). Moving blind walked the tunnel from one
# dead server to the next, five minutes and one more exit IP at a time. Prints
# nothing when none passes; the caller then stays where it is.
next_live_server() {  # $1 = current server
	local s
	for s in $(failover_pool | awk -v c="$1" '
			$0 == c { f = 1; next } f { print; next } { head = head $0 "\n" }
			END { printf "%s", head }') $(last_resort_pool); do
		[ "$s" = "$1" ] && continue
		if /usr/bin/meownetvpn probe "$s" >/dev/null 2>&1 9>&-; then echo "$s"; return 0; fi
		logger -t meownetvpn-wd "failover: $s passes no traffic either, trying the next one"
	done
	return 1
}

# ---- default tunnel -------------------------------------------------------
deffail=0
defpath=$(path_fault 0 default "")
if [ -n "$defpath" ]; then
	deffail=$(strike default)
	logger -t meownetvpn-wd "default tunnel data path broken: $defpath, strike $deffail/2"
elif tunnel_alive "$BASE" ""; then
	clear_strike default
elif ! uplink_ok; then
	logger -t meownetvpn-wd "no internet without the VPN either — leaving the tunnels and the server alone"
	exit 0
else
	# Before blaming the exit: a clock that drifted breaks every handshake, and no
	# amount of failover repairs that. It bites both engines for different reasons —
	# a TLS certificate is rejected as not-yet-valid or expired long before any
	# exit is at fault — so the check belongs here, ahead of any server-level
	# escalation.
	if clock_resync; then
		/etc/init.d/meownetvpn restart >/dev/null 2>&1 9>&-
		clear_strike default
		exit 0
	fi
	deffail=$(strike default)
	logger -t meownetvpn-wd "default tunnel (socks $BASE) probe failed, strike $deffail/2"
fi

# ---- group tunnels: isolated, never restart the service -------------------
i=0
for g in $(uci show "$CONF" 2>/dev/null | sed -n "s/^$CONF\.\([^.=]*\)=group\$/\1/p"); do
	[ "$(uci -q get $CONF.$g.enabled)" = "0" ] && continue
	# init.d gives an enabled group its index even when it then refuses to start
	# it, so the numbering has to advance here too or every later group would be
	# probed on another tunnel's port.
	i=$((i+1))
	# clear, not just skip: a group that fails and only then loses its server keeps
	# a strike file no run can ever remove again, and `meownetvpn health` reads that
	# directory — it would show «сбои подряд» for a tunnel that is off by design.
	group_has_server "$g" || { clear_strike "$g"; continue; }
	port=$((BASE+i))
	fault=$(path_fault "$i" group "$g")
	if [ -n "$fault" ]; then
		n=$(strike "$g")
		logger -t meownetvpn-wd "group $g data path broken: $fault, strike $n"
		repair_path "$i" group "$g" "group $g"
	elif tunnel_alive "$port" "$g"; then
		clear_strike "$g"
	else
		n=$(strike "$g")
		logger -t meownetvpn-wd "group $g (socks $port) probe failed, strike $n"
		bounce "$port" "group $g"
	fi
done

# ---- escalation: default tunnel only --------------------------------------
[ "$deffail" = 0 ] && exit 0
if [ "$deffail" -lt 2 ]; then
	# repair what actually broke: the routing plane, or the transport behind it
	if [ -n "$defpath" ]; then
		repair_path 0 default "" "default tunnel"
		exit 0
	fi
	bounce "$BASE" "default tunnel"
	n=$(flaps)
	if [ "${n:-1}" -lt "$FLAP_MAX" ]; then exit 0; fi
	# bounced too often to keep blaming the local daemon — fall through to the
	# failover below and let it move off this exit
	logger -t meownetvpn-wd "default tunnel bounced $n times in ${FLAP_WINDOW}s — escalating to failover"
	rm -f "$STATE_DIR/flaps"
fi

# Move only when the EXIT is what failed. A broken data path is the router's own
# doing: another server would not repair it, the restart below does.
if [ -n "$defpath" ]; then
	logger -t meownetvpn-wd "default tunnel data path still broken — restarting meownetvpn"
elif [ "$(server_mode)" = fixed ]; then
	logger -t meownetvpn-wd "default tunnel down twice — restarting meownetvpn, the server is fixed and stays"
else
	# unset or pointing at a deleted section: init.d then runs the first server
	cur=$(uci -q get $CONF.settings.active_server)
	[ -n "$cur" ] && [ "$(uci -q get "$CONF.$cur")" = "server" ] || \
		cur=$(uci show "$CONF" 2>/dev/null | sed -n "s/^$CONF\.\([^.=]*\)=server\$/\1/p" | head -1)
	next=$(next_live_server "$cur")
	if [ -n "$next" ]; then
		uci set $CONF.settings.active_server="$next"; uci commit $CONF
		# tell best-server this move was ours, not a person's: a hand-picked
		# server pauses auto-best for hours, a failover must not
		mkdir -p /tmp/meownetvpn; echo "$next" > /tmp/meownetvpn/failover.to
		logger -t meownetvpn-wd "failover: $cur -> $next"
		# reload, not restart: only the xray whose server changed is restarted,
		# the group tunnels and their connections stay up
		/etc/init.d/meownetvpn reload 9>&-
		clear_strike default; rm -f "$STATE_DIR/flaps"
		exit 0
	fi
	# No server passes traffic, so a restart is a long shot: once an hour, not
	# every ten minutes.
	if ! reload_throttled; then
		logger -t meownetvpn-wd "no server passes traffic — staying on $cur"
		exit 0
	fi
	logger -t meownetvpn-wd "no server passes traffic — staying on $cur, restarting meownetvpn once"
fi
/etc/init.d/meownetvpn restart 9>&-
clear_strike default
rm -f "$STATE_DIR/flaps"
