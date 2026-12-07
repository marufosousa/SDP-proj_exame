#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)";cd "$ROOT";mkdir -p .run
command -v java >/dev/null 2>&1 && command -v mvn >/dev/null 2>&1 || { echo 'Necessário Java 17 e Maven.';exit 1;}
[ -f infra/certs/bridge.p12 ] || ./scripts/generate-certs.sh
mvn -f legacy-java/pom.xml -q -DskipTests package
JAR="$ROOT/legacy-java/target/meridian-legacy-1.0.0.jar"
rm -f .run/BankPartner.ior
(IOR_FILE="$ROOT/.run/BankPartner.ior" CORBA_HOST=127.0.0.1 CORBA_PORT=40000 nohup java -Xms16m -Xmx96m -jar "$JAR" server > .run/corba.log 2>&1 < /dev/null & echo $! > .run/corba.pid)
for i in $(seq 1 15);do [ -s .run/BankPartner.ior ] && break;sleep 1;done
[ -s .run/BankPartner.ior ] || { echo 'Falha CORBA: consulta .run/corba.log';exit 1;}
(IOR_FILE="$ROOT/.run/BankPartner.ior" KEYSTORE_PATH="$ROOT/infra/certs/bridge.p12" KEYSTORE_PASSWORD=changeit nohup java -Xms16m -Xmx96m -jar "$JAR" bridge > .run/bridge.log 2>&1 < /dev/null & echo $! > .run/bridge.pid)
echo 'Java/CORBA iniciado. Para exigir validação nas transferências: define LEGACY_REQUIRED=true no backend/.env e reinicia a API.'
