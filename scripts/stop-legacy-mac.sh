#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)";for x in corba bridge;do file="$ROOT/.run/$x.pid";if [ -f "$file" ];then kill "$(cat "$file")" 2>/dev/null || true;rm -f "$file";fi;done
