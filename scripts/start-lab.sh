#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)";cd "$ROOT"
[ -f .env ] || cp .env.example .env
./scripts/generate-certs.sh
mkdir -p data/audit
docker compose -f docker-compose.lab.yml up --build -d
echo 'Interface: https://localhost:8443 (certificado autoassinado de laboratório)'
