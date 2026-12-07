#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if ! command -v brew >/dev/null 2>&1;then echo 'Instala o Homebrew em https://brew.sh (ver suporte à tua versão do macOS).';exit 1;fi
# Usa o Node.js ja instalado; no macOS 12, brew install node@22 pode compilar durante horas.
if ! command -v node >/dev/null 2>&1;then echo 'Node.js em falta. Instala uma versao compativel de Node.js 22.'; exit 1; fi
brew list postgresql@16 >/dev/null 2>&1 || brew install postgresql@16
# Evita "initdb: invalid locale settings" em configuracoes regionais deste Mac.
export LANG=C
export LC_ALL=C
export PATH="$(brew --prefix postgresql@16)/bin:$PATH"
PG="$(brew --prefix postgresql@16)/bin";BASE="$HOME/.global-scale-postgres";mkdir -p "$BASE" "$ROOT/.run" "$ROOT/data/audit"
for spec in control:5540:gss_control africa:5541:gss_africa europe:5542:gss_europe america:5543:gss_america china:5544:gss_china;do
 IFS=: read -r name port db <<< "$spec"
 dir="$BASE/$name"
 if [ ! -f "$dir/PG_VERSION" ];then "$PG/initdb" -D "$dir" -U gss --auth-host=trust --auth-local=trust >/dev/null;fi
 "$PG/pg_ctl" -D "$dir" status >/dev/null 2>&1 || "$PG/pg_ctl" -D "$dir" -l "$BASE/$name.log" -o "-h 127.0.0.1 -p $port -c max_prepared_transactions=30 -c shared_buffers=32MB -c max_connections=25" start
 "$PG/psql" -h 127.0.0.1 -p "$port" -U gss -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1 || "$PG/createdb" -h 127.0.0.1 -p "$port" -U gss "$db"
done
[ -f "$ROOT/backend/.env" ] || cp "$ROOT/backend/.env.mac.example" "$ROOT/backend/.env"
(cd "$ROOT/backend" && npm install && npm run db:init)
(cd "$ROOT/frontend" && npm install)
echo 'Pronto: executa ./scripts/start-mac.sh'
echo 'AVISO: PostgreSQL usa autenticação trust apenas em 127.0.0.1 para esta prática local.'
