#!/bin/sh
# Make a private certificate for a clinic server that has no internet name.
#   npm run make-cert -- 192.168.1.10 [other names or addresses]
# Install certs/clinic-ca.crt ONCE on each phone and computer. Never copy the .key files anywhere.
set -eu
[ $# -ge 1 ] || { echo "Usage: npm run make-cert -- <server address> [more names]"; exit 1; }
umask 077
mkdir -p certs && cd certs
names="DNS:localhost"
for n in "$@"; do
  case "$n" in *[!0-9.]*) names="$names,DNS:$n" ;; *) names="$names,IP:$n" ;; esac
done
if [ -f clinic-ca.crt ] && [ ! -f clinic-ca.key ]; then
  echo "Put clinic-ca.key back in $(pwd) first (it is on the USB drive in the safe)."; exit 1
fi
if [ ! -f clinic-ca.key ]; then
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 -keyout clinic-ca.key -out clinic-ca.crt \
    -subj "/CN=Clinic Health Records" -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign"
fi
openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout server.key -out server.csr -subj "/CN=$1"
printf 'subjectAltName=%s\nbasicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\n' "$names" > server.ext
openssl x509 -req -in server.csr -CA clinic-ca.crt -CAkey clinic-ca.key -CAcreateserial -days 800 -extfile server.ext -out server.crt
rm -f server.csr server.ext
chmod 644 clinic-ca.crt server.crt
echo "
Done. Start the server with:
  DHR_TLS_CERT=certs/server.crt DHR_TLS_KEY=certs/server.key npm start
Then install certs/clinic-ca.crt on each device (docs/DEPLOYMENT.md, step 4).
Move certs/clinic-ca.key to a USB drive kept in a safe: whoever has it can imitate any website to these devices."
