#!/bin/sh
# Install or update the clinic server (Ubuntu, Debian or Raspberry Pi OS).
#   sudo sh deploy/install-clinic.sh 192.168.1.10
# Safe to run again: records, key and certificate are kept.
set -eu
die() { echo "STOPPED: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "run this with sudo"
[ $# -ge 1 ] || die "give this computer's fixed address, for example: sudo sh deploy/install-clinic.sh 192.168.1.10"
case "$1" in *[!0-9.]*) die "$1 is not an address like 192.168.1.10" ;; esac
SRC=$(cd "$(dirname "$0")/.." && pwd); APP=/opt/dhr; DATA=/var/lib/dhr; ETC=/etc/dhr
for c in openssl curl systemctl runuser; do command -v $c >/dev/null || die "$c is missing"; done
NODE=$(command -v node) || die "install Node.js 22.16 or newer first (https://nodejs.org)"
"$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=16)?0:1)' || die "Node.js is too old: version 22.16 or newer is needed"
case "$NODE" in /home/*|/root/*) die "Node.js is installed for one user only ($NODE). Install it for the whole computer." ;; esac
[ "$SRC" != "$APP" ] || die "run this from the downloaded folder, not from $APP"

id dhr >/dev/null 2>&1 || useradd --system --home-dir $DATA --shell /usr/sbin/nologin dhr
install -d -m 700 -o dhr -g dhr $DATA
install -d -m 750 -o root -g dhr $ETC

if [ ! -f $ETC/certs/server.crt ] || ! openssl x509 -in $ETC/certs/server.crt -noout -checkip "$1" | grep -q "does match" \
   || ! openssl x509 -in $ETC/certs/server.crt -noout -checkend 7776000 >/dev/null; then
  (cd $ETC && sh "$SRC/deploy/make-cert.sh" "$@" >/dev/null 2>&1) || die "could not make the certificate. If $ETC/certs/clinic-ca.key was moved to a USB drive, put it back first."
fi
chown -R root:dhr $ETC/certs; chmod 750 $ETC/certs; chmod 640 $ETC/certs/server.key
[ ! -f $ETC/certs/clinic-ca.key ] || { chown root:root $ETC/certs/clinic-ca.key; chmod 600 $ETC/certs/clinic-ca.key; }

if [ -f $DATA/dhr.db ] && [ -x /usr/local/bin/dhr ]; then
  echo "Updating. Making a backup first..."
  /usr/local/bin/dhr backup || echo "WARNING: no backup was made. Set a recovery passphrase on the Backup page."
  systemctl stop dhr || true
fi

rm -rf $APP.new; mkdir -m 755 $APP.new
cp -R "$SRC/package.json" "$SRC/server" "$SRC/shared" "$SRC/web" $APP.new/
chown -R root:root $APP.new; chmod -R u=rwX,go=rX $APP.new
rm -rf $APP.old; [ ! -d $APP ] || mv $APP $APP.old; mv $APP.new $APP

cat > $ETC/dhr.env <<X
DHR_DATA=$DATA
DHR_TLS_CERT=$ETC/certs/server.crt
DHR_TLS_KEY=$ETC/certs/server.key
PORT=443
X
[ -z "${DHR_BACKUP_DIR:-}" ] || echo "DHR_BACKUP_DIR=$DHR_BACKUP_DIR" >> $ETC/dhr.env
sed "s#^ExecStart=/usr/bin/node#ExecStart=$NODE#" "$SRC/deploy/dhr.service" > /etc/systemd/system/dhr.service
sed "s#@NODE@#$NODE#" "$SRC/deploy/dhr-command.sh" > /usr/local/bin/dhr; chmod 755 /usr/local/bin/dhr
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow 443/tcp >/dev/null; fi

systemctl daemon-reload; systemctl enable dhr >/dev/null 2>&1 || true; systemctl restart dhr
i=0; until [ "$(curl -s --noproxy '*' --cacert $ETC/certs/clinic-ca.crt -o /dev/null -w '%{http_code}' https://localhost/api/status 2>/dev/null)" = 200 ]; do
  i=$((i+1)); [ $i -lt 20 ] || die "the server did not start. See: sudo journalctl -u dhr -n 30"; sleep 1
done
echo "
The server is running at  https://$1
$(journalctl -u dhr -n 30 -o cat 2>/dev/null | grep 'setup code' | tail -1)

Next:
 1. Copy $ETC/certs/clinic-ca.crt to each phone and computer and install it there.
 2. Move $ETC/certs/clinic-ca.key to a USB drive kept in a safe.
 3. Open https://$1 and enter the setup code.
See docs/CLINIC-SERVER.md."
