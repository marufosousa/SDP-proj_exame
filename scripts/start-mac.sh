#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if ! command -v brew >/dev/null 2>&1;then echo 'Homebrew não encontrado.';exit 1;fi
export PATH="$(brew --prefix postgresql@16)/bin:$PATH"
PG="$(brew --prefix postgresql@16)/bin";BASE="$HOME/.global-scale-postgres";mkdir -p "$ROOT/.run"
for spec in control:5540 africa:5541 europe:5542 america:5543 china:5544;do IFS=: read -r name port <<< "$spec";[ -f "$BASE/$name/PG_VERSION" ] || { echo 'Executa ./scripts/setup-mac.sh primeiro.';exit 1;}; "$PG/pg_ctl" -D "$BASE/$name" status >/dev/null 2>&1 || "$PG/pg_ctl" -D "$BASE/$name" -l "$BASE/$name.log" -o "-h 127.0.0.1 -p $port -c max_prepared_transactions=30 -c shared_buffers=32MB -c max_connections=25" start;done
[ -d "$ROOT/backend/node_modules" ] && [ -d "$ROOT/frontend/node_modules" ] || { echo 'Faltam dependências. Executa setup-mac.sh';exit 1;}
(cd "$ROOT/backend";nohup node src/server.js > "$ROOT/.run/api.log" 2>&1 < /dev/null & echo $! > "$ROOT/.run/api.pid")
(cd "$ROOT/frontend";nohup ./node_modules/.bin/vite --host 127.0.0.1 > "$ROOT/.run/web.log" 2>&1 < /dev/null & echo $! > "$ROOT/.run/web.pid")
echo 'Interface: http://127.0.0.1:5173';echo 'API: http://127.0.0.1:3000/api/health';echo 'Logs: .run/api.log e .run/web.log'
