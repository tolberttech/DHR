#!/bin/sh
# sudo dhr backup | backups | restore <file> | reset-password <username> | verify-audit | status
set -eu
[ "$(id -u)" = 0 ] || { echo "Run this with sudo"; exit 1; }
set -a; . /etc/dhr/dhr.env; set +a
cli() { cd /opt/dhr; runuser -u dhr -- @NODE@ --disable-warning=ExperimentalWarning server/cli.js "$@"; }
case "${1:-}" in
  status) systemctl status dhr --no-pager ;;
  restore)
    [ -f "${2:-}" ] || { echo "Give the backup file"; exit 1; }
    tmp=/var/lib/dhr/restore-from-usb
    trap 'rm -f "$tmp"; systemctl start dhr' EXIT
    install -m 600 -o dhr -g dhr "$2" "$tmp"
    systemctl stop dhr; cli restore "$tmp" ;;
  *) cli "$@" ;;
esac
