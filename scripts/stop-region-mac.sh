#!/usr/bin/env bash
set -euo pipefail
case "${1:-}" in AFRICA)name=africa;;EUROPE)name=europe;;AMERICA)name=america;;CHINA)name=china;;*)echo 'Uso: ./scripts/stop-region-mac.sh AFRICA|EUROPE|AMERICA|CHINA';exit 2;;esac
PG="$(brew --prefix postgresql@16)/bin";"$PG/pg_ctl" -D "$HOME/.global-scale-postgres/$name" stop -m immediate
echo "Nó $name parado. A API e o coordenador continuam activos."
