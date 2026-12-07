#!/usr/bin/env bash
set -euo pipefail
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL="*"
ROOT="$(cd "$(dirname "$0")/.." && pwd)";DIR="$ROOT/infra/certs";mkdir -p "$DIR";cd "$DIR"
{ [ -s ca.key ] && [ -s ca.crt ]; } || openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 3650 -keyout ca.key -out ca.crt -subj '/CN=BancoMeridian-LocalCA'
cat > bridge.ext << EOX
subjectAltName=DNS:localhost,DNS:legacy-bridge,DNS:partner-python,DNS:gss_api,DNS:api1,DNS:api2,IP:127.0.0.1
extendedKeyUsage=serverAuth
EOX
openssl req -newkey rsa:2048 -nodes -keyout bridge.key -out bridge.csr -subj '/CN=localhost'
openssl x509 -req -in bridge.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out bridge.crt -days 800 -sha256 -extfile bridge.ext
openssl pkcs12 -export -inkey bridge.key -in bridge.crt -certfile ca.crt -out bridge.p12 -passout pass:changeit
chmod 600 *.key *.p12
echo "Certificados demonstrativos em $DIR"
cat > db.ext << EOX
subjectAltName=DNS:coordinator,DNS:africa,DNS:europe,DNS:america,DNS:asia,DNS:china,DNS:localhost,IP:127.0.0.1
extendedKeyUsage=serverAuth
EOX
openssl req -newkey rsa:2048 -nodes -keyout db-server.key -out db-server.csr -subj '/CN=coordinator'
openssl x509 -req -in db-server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out db-server.crt -days 800 -sha256 -extfile db.ext
chmod 600 db-server.key
