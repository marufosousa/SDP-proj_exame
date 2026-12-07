#!/usr/bin/env bash
set -euo pipefail
curl -fsS http://127.0.0.1:3000/api/health || true
echo
PG="$(brew --prefix postgresql@16)/bin"
for name in control africa europe america china;do if "$PG/pg_ctl" -D "$HOME/.global-scale-postgres/$name" status >/dev/null 2>&1;then echo "$name ONLINE";else echo "$name OFFLINE";fi;done
