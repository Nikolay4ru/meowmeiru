#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"

command -v node >/dev/null 2>&1 || {
  printf '%s\n' 'Node.js 18 or newer is required to run the LuCI regression tests.' >&2
  exit 1
}

for script in \
  install.sh \
  files/etc/init.d/meownetvpn \
  files/etc/meownetvpn/update-lists.sh \
  files/etc/meownetvpn/watchdog.sh \
  files/usr/bin/meownetvpn
do
  sh -n "$script"
done

for file in \
  luci/htdocs/luci-static/resources/meownetvpn/lib.js \
  luci/htdocs/luci-static/resources/view/meownetvpn/overview.js \
  luci/htdocs/luci-static/resources/view/meownetvpn/servers.js \
  luci/htdocs/luci-static/resources/view/meownetvpn/routing.js \
  luci/htdocs/luci-static/resources/view/meownetvpn/diagnostics.js \
  luci/htdocs/luci-static/resources/view/meownetvpn/settings.js
do
  node --check "$file"
done

for test_script in tests/*.test.sh; do
  "$test_script"
done

node --test tests/*.test.js
