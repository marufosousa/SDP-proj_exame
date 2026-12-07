#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
for service in api web;do file="$ROOT/.run/$service.pid";if [ -f "$file" ];then kill "$(cat "$file")" 2>/dev/null || true;rm -f "$file";fi;done
echo 'API e Vue parados (PostgreSQL continua activo).'
