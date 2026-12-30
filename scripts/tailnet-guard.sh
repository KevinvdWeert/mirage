#!/usr/bin/env bash
# Keep containers and the Tailscale network apart on this computer. Tailscale
# accepts all traffic to and from its network before Docker's own rules are
# asked, so without this the agents could reach your phone, and your phone every
# port of this computer. Afterwards only port 443, Tailscale Serve, is open.
#
#   sudo scripts/tailnet-guard.sh install   Turn it on, also after a restart
#   sudo scripts/tailnet-guard.sh remove    Turn it off and delete its files
#   scripts/tailnet-guard.sh rules          Show the rules
set -euo pipefail

NAME=mirage-tailnet-guard
RULES="/etc/$NAME.nft"
UNIT="/etc/systemd/system/$NAME.service"

rules() {
  # A drop is final in nftables, whatever Tailscale or Docker accept elsewhere.
  cat <<'NFT'
table inet mirage_tailnet_guard
delete table inet mirage_tailnet_guard
table inet mirage_tailnet_guard {
  chain input {
    type filter hook input priority -10; policy accept;
    iifname "tailscale0" tcp dport 443 accept
    iifname "tailscale0" ct state new drop
    iifname != { "lo", "tailscale0" } ip daddr 100.64.0.0/10 ct state new drop
    iifname != { "lo", "tailscale0" } ip6 daddr fd7a:115c:a1e0::/48 ct state new drop
  }
  chain forward {
    type filter hook forward priority -10; policy accept;
    oifname "tailscale0" drop
    iifname "tailscale0" drop
  }
}
NFT
}

need_root() { [[ $EUID -eq 0 ]] || { echo "tailnet-guard: run this with sudo" >&2; exit 1; }; }

case "${1:-}" in
  rules) rules ;;
  install)
    need_root
    nft="$(command -v nft)" || { echo "tailnet-guard: nft is required; run: sudo apt install nftables" >&2; exit 1; }
    rules > "$RULES"
    # Tailscale does not start when the rules cannot be loaded.
    cat > "$UNIT" <<SERVICE
[Unit]
Description=Keep containers and the Tailscale network apart
Before=tailscaled.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=$nft -f $RULES
ExecStop=$nft delete table inet mirage_tailnet_guard

[Install]
WantedBy=multi-user.target
RequiredBy=tailscaled.service
SERVICE
    systemctl daemon-reload
    systemctl enable "$NAME"
    systemctl start "$NAME"
    "$nft" -f "$RULES"
    echo "The guard is on."
    ;;
  remove)
    need_root
    # Disabled first, because stopping it would otherwise stop Tailscale too.
    systemctl disable "$NAME"
    systemctl stop "$NAME"
    rm -f "$RULES" "$UNIT"
    systemctl daemon-reload
    echo "The guard is off."
    ;;
  *) sed -n '2,9s/^# \{0,1\}//p' "$0" >&2; exit 1 ;;
esac
