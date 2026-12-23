#!/bin/sh
set -eu
export XTABLES_LOCKFILE=/tmp/xtables.lock

apply_rules() {
  mode=$1
  case "$mode" in
    true|false|'') ;;
    *) printf '%s\n' 'NOD_WORKSPACE_LAN_ACCESS must be true or false.' >&2; exit 64 ;;
  esac
  ip6tables-restore --wait 10 <<'RULES'
*filter
:INPUT ACCEPT [0:0]
:FORWARD DROP [0:0]
:OUTPUT DROP [0:0]
-A OUTPUT -o lo -j ACCEPT
COMMIT
RULES
  {
    printf '%s\n' '*filter' ':INPUT ACCEPT [0:0]' ':FORWARD DROP [0:0]' ':OUTPUT ACCEPT [0:0]' '-A OUTPUT -o lo -j ACCEPT'
    for range in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/3; do
      if [ "$mode" = true ]; then
        case "$range" in
          10.0.0.0/8|172.16.0.0/12|192.168.0.0/16) continue ;;
        esac
      fi
      printf '%s\n' "-A OUTPUT -d $range -j REJECT"
    done
    printf '%s\n' 'COMMIT'
  } | iptables-restore --wait 10
}

if [ "${1-}" = "--set-lan-access" ]; then
  [ "$#" -eq 2 ] || { printf '%s\n' 'Usage: nod-workspace-network --set-lan-access true|false' >&2; exit 64; }
  case "$2" in
    true|false) ;;
    *) printf '%s\n' 'LAN access must be true or false.' >&2; exit 64 ;;
  esac
  apply_rules "$2"
  exit 0
fi

[ "$#" -eq 0 ] || { printf '%s\n' 'Usage: nod-workspace-network' >&2; exit 64; }
rm -f /tmp/network-ready
apply_rules "${NOD_WORKSPACE_LAN_ACCESS:-false}"
touch /tmp/network-ready
exec sleep infinity
