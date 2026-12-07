#!/usr/bin/env bash
set -euo pipefail
case "${1:-}" in AFRICA)name=africa;port=5541;;EUROPE)name=europe;port=5542;;AMERICA)name=america;port=5543;;CHINA)name=china;port=5544;;*)echo 'Uso: ./scripts/start-region-mac.sh AFRICA|EUROPE|AMERICA|CHINA';exit 2;;esac
PG="$(brew --prefix postgresql@16)/bin";"$PG/pg_ctl" -D "$HOME/.global-scale-postgres/$name" -l "$HOME/.global-scale-postgres/$name.log" -o "-h 127.0.0.1 -p $port -c max_prepared_transactions=30 -c shared_buffers=32MB -c max_connections=25" start
echo "Nó $name recuperado. O worker verifica pedidos PENDING."
