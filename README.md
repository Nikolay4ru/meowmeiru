# meownetvpn

**Policy routing over a [xray](https://github.com/enfein/xray) SOCKS5 transport for OpenWrt** — a podkop-style module, but built around xray instead of sing-box.

Route only the traffic you choose (e.g. Telegram, Meta, your own domains/subnets) through a DPI‑resistant xray tunnel, while everything else goes out directly. Designed for OpenWrt routers where ISP DPI resets Telegram/blocked services.

## How it works

```
LAN client
   │  (dst ∈ routed subnets/domains)
   ▼
nftables set  ──fwmark──►  ip rule ──►  table ──►  tun (mtun0)
                                                     │
                                          hev-socks5-tunnel (tun2socks)
                                                     │  SOCKS5 127.0.0.1:1180
                                                     ▼
                                                  xray client
                                                     │  obfuscated TCP/UDP
                                                     ▼
                                              xray server → internet
```

- **xray** — the transport. Exposes a local SOCKS5 proxy; obfuscated, DPI‑resistant.
- **hev-socks5-tunnel** — tun2socks. Turns a `tun` device into traffic for the SOCKS5 (TCP + UDP).
- **nftables + fwmark + ip rule** — marks only selected destinations and policy‑routes them into the tun.
- **dnsmasq `nftset=`** — domain‑based routing: resolved IPs of configured domains are auto‑added to the set.
- **list updater** — downloads subnet lists (Telegram, etc.) **through the tunnel**, so it works even when `raw.githubusercontent.com` is DPI‑blocked directly.

## Install (signed)

Verify the detached installer signature before executing anything. Compare the fingerprint printed by `usign -F` with the independently published release fingerprint `56f9d8905d7e3cd1`.

```sh
BASE="https://raw.githubusercontent.com/Nikolay4ru/meowmeiru/v3.3.1"
cat > /tmp/meownetvpn-public.key <<'EOF'
untrusted comment: meownetvpn release signing 2026
RWRW+diQXX480SeQ4RIK+GseCDuSLFyBJ/AkFvSMLGBrXsDKVvvmmMc+
EOF
wget -qO /tmp/meownetvpn-install.sh "$BASE/install.sh"
wget -qO /tmp/meownetvpn-install.sig "$BASE/release/install.sh.sig"
usign -F -p /tmp/meownetvpn-public.key
usign -V -m /tmp/meownetvpn-install.sh -x /tmp/meownetvpn-install.sig -p /tmp/meownetvpn-public.key && \
  MEOWNETVPN_REPO="$BASE" sh /tmp/meownetvpn-install.sh
rm -f /tmp/meownetvpn-install.sh /tmp/meownetvpn-install.sig /tmp/meownetvpn-public.key
```

If GitHub is blocked, serve byte-identical payloads from your own host and add `MEOWNETVPN_MIRROR="https://your-mirror.example/meownetvpn"` to the final command. Keep the signature check: a mirror is only an untrusted transport.

## Configure & start

```sh
meownetvpn set-server <host> <port> <uuid>
meownetvpn restart
meownetvpn status      # service + tunnel health
meownetvpn test        # exit IP + Telegram reachability through the tunnel
```

## Route more traffic

```sh
meownetvpn add-domain instagram.com
meownetvpn add-subnet 31.13.24.0/21
meownetvpn update          # refresh community subnet lists (via the tunnel)
```

Or edit `/etc/config/meownetvpn` (uci) and `meownetvpn restart`.

## Requirements

OpenWrt 22.03+ (nftables/fw4), `dnsmasq-full`, `kmod-tun`, `usign`, `sha256sum`, `flock`, and `mktemp`. The installer pulls the networking dependencies automatically.

The signed 3.3.1 release includes reviewed Xray and hev-socks5-tunnel binaries for **arm64**, including Cudy WR3000S v1. Other architectures fail closed until reviewed binaries and signed hashes are added; verification is never skipped.

## Release security

Module updates and binary downloads are authenticated against `release/manifest` using an embedded usign public key (fingerprint `56f9d8905d7e3cd1`). The manifest pins the release version and every payload SHA-256. Downloads are verified before execution or installation, updates are serialized with `flock`, and downgrades are rejected.

The private signing key is not part of this repository. For a new release, update `VERSION`, freeze and review the tree, regenerate `release/manifest` with entries for every installer/self-update payload and supported binary, sign both the manifest and `install.sh` with `usign -S`, verify each signature with `usign -V`, run `tests/run.sh`, and only then publish the tag and Release. Upload payloads before replacing the manifest and its signature.

## Files

| Path | Purpose |
|---|---|
| `/etc/config/meownetvpn` | uci configuration |
| `/etc/init.d/meownetvpn` | service (procd): runs xray + tun2socks, sets up routing |
| `/etc/meownetvpn/update-lists.sh` | downloads + loads subnet lists |
| `/usr/bin/meownetvpn` | CLI |
| LuCI app | basic web UI (enable, server, lists, status) |

## Tests

Run the shell and JavaScript syntax checks together with the LuCI regression suite:

```sh
tests/run.sh
```

The suite requires Node.js 18 or newer and otherwise uses only the files in this repository. The same checks run in GitHub Actions for every push and pull request.

## License

MIT — see `LICENSE`.

> Not affiliated with podkop or xray; inspired by podkop's UX, built on xray's transport.
