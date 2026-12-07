#!/usr/bin/env bash
set -euo pipefail
PG="$(brew --prefix postgresql@16)/bin";for name in africa europe america china control;do "$PG/pg_ctl" -D "$HOME/.global-scale-postgres/$name" stop -m fast 2>/dev/null || true;done
echo 'Cinco clusters PostgreSQL parados.'
