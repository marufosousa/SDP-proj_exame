#!/usr/bin/env bash
set -euo pipefail
API="${GSS_API:-http://127.0.0.1:3000/api}"
LOGIN="$(curl -fsS -H 'Content-Type: application/json' -d '{"email":"customer@globalscale.test","password":"Customer123!"}' "$API/auth/login")"
TOKEN="$(node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>console.log(JSON.parse(s).token))' <<< "$LOGIN")"
[ -n "$TOKEN" ] || { echo 'Falha de autenticação';exit 1;}
echo '== Saúde dos nós =='
curl -fsS "$API/health";echo
echo '== Listagem de contas autorizadas =='
curl -fsS -H "Authorization: Bearer $TOKEN" "$API/accounts";echo
echo '== Taxas de câmbio =='
curl -fsS -H "Authorization: Bearer $TOKEN" "$API/rates";echo
echo 'Teste básico de leitura concluído. Não altera saldos.'
