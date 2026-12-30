#!/bin/sh
# An apply that removes nothing must not flush the sets: the flush also drops every
# address dnsmasq has learned, and live sites and games fall out of the tunnel.
set -eu
. "$(dirname -- "$0")/sandbox.sh"
sb_copy etc/meownetvpn/update-lists.sh
DROPIN="$SB/tmp/dnsmasq.d/meownetvpn-domains.conf"
LISTS="$SB/etc/meownetvpn/lists"

cat > "$SB/lib/functions.sh" <<'M'
config_load() { :; }
config_foreach() { :; }
M
mock bin/nft <<'M'
[ "$1" = -f ] && cp "$2" "$SB/batch" || true
M
mock bin/dnsmasq <<'M'
[ "$1" = --version ] && echo "Compile time options: IPv6 nftset" || true
M
mock bin/pgrep <<'M'
echo $$
M
mock bin/ip </dev/null
mock bin/curl <<'M'
exit 7
M
mock etc/init.d/dnsmasq <<'M'
echo "$1" >> "$SB/dnsmasq.log"
M

cat > "$SB/uci.db" <<'DB'
meownetvpn.settings=meownetvpn
meownetvpn.settings.community_lists=discord
meownetvpn.settings.filter_aaaa=0
DB
printf '66.22.192.0/18\n' > "$LISTS/discord.subnet.lst"
printf 'discord.com\ndiscord.gg\n' > "$LISTS/discord.domain.lst"

apply() { rm -f "$SB/batch" "$SB/dnsmasq.log"; sh "$SB/etc/meownetvpn/update-lists.sh" "${1:-apply}" >/dev/null 2>&1 || fail "update-lists ${1:-apply} failed"; }
full()  { grep -q '^flush set inet meownetvpn meownetvpn_subnets$' "$SB/batch"; }

apply; full || fail "the first apply must build the sets from scratch"
grep -q 'discord.gg' "$DROPIN" || fail "no domain rules were written"

apply; ! full || fail "an unchanged apply flushed the sets"
grep -q '66.22.192.0/18' "$SB/batch" || fail "a light apply must still add the static nets"
[ ! -e "$SB/dnsmasq.log" ] || fail "an unchanged apply restarted dnsmasq"

echo 'discordapp.com' >> "$LISTS/discord.domain.lst"
apply; ! full || fail "adding a domain flushed the sets"
[ -e "$SB/dnsmasq.log" ] || fail "a new domain was not handed to dnsmasq"

sed -i '/discord.gg/d' "$LISTS/discord.domain.lst"
apply; full || fail "removing a domain left its addresses in the sets"

printf '66.22.0.0/16\n' > "$LISTS/discord.subnet.lst"
apply; full || fail "a changed subnet did not rebuild the sets"

apply download; full || fail "the nightly download must rebuild the sets"

rm -f "$SB/tmp/meownetvpn/applied.sum"   # what init.d does when it recreates the table
apply; full || fail "recreated sets were not filled from scratch"

rm "$LISTS/discord.domain.lst"
apply; full || fail "removing the last domain list left its addresses in the sets"

echo 'PASS: the sets are flushed only when something has to leave them.'
