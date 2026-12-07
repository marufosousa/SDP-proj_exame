# Banco Meridian — verificação prática para a defesa

## Cenário obrigatório: pagamento mesmo com um nó desligado

A arquitectura utiliza Node.js no Core API, Python num serviço parceiro independente, PostgreSQL nos nós ÁFRICA, EUROPA, AMÉRICA e ASIA (nó alternativo) e PostgreSQL num serviço central de coordenação. Todos são serviços Docker/Linux no mesmo computador. Portanto **não equivalem a máquinas fisicamente independentes**.

### 1. Iniciar o sistema no Windows

```powershell
cd "$HOME\Downloads\BancoMeridian_Final"
Copy-Item .env.example .env # apenas na primeira execução; editar os segredos
$env:MSYS_NO_PATHCONV='1'
$env:MSYS2_ARG_CONV_EXCL='*'
& "C:\Program Files\Git\bin\bash.exe" "./scripts/start-lab.sh"
docker compose -f docker-compose.lab.yml ps
```

**Importante:** se estiveres a usar os volumes anteriores, **não substituas `GSS_DB_PASSWORD`** pelo valor de exemplo. Se o `.env` já existe, não voltes a copiá-lo do exemplo.

### 2. Teste completo com falha real do nó África

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\TESTAR-INTEROPERABILIDADE-REPLICACAO.ps1
```

O script confirma acesso, câmbio MZN→USD, réplica de África na Ásia, disponibilidade Python, desliga `africa`, transfere dinheiro para conta de banco parceiro dos Estados Unidos, cria conta moçambicana, restaura África e consulta as réplicas. Também consulta os recibos da integração Python.

O serviço Python é **validatório**, não possui um ledger bancário independente. O débito e o crédito efectivos são registados nas contas simuladas das bases PostgreSQL regionais. Autorizar o pedido não equivale por si só à sua liquidação: o estado `COMPLETED` vem dos lançamentos contabilísticos do core.

### 3. Observação dos dados por nó

```powershell
docker compose -f docker-compose.lab.yml exec africa psql -U gss -d gss_africa -c "SELECT account_number,currency,balance,status FROM accounts ORDER BY account_number;"
docker compose -f docker-compose.lab.yml exec asia psql -U gss -d gss_asia -c "SELECT account_number,currency,balance,status FROM accounts ORDER BY account_number;"
docker compose -f docker-compose.lab.yml exec america psql -U gss -d gss_america -c "SELECT account_number,currency,balance,status FROM accounts ORDER BY account_number;"
docker compose -f docker-compose.lab.yml logs --tail=50 partner-python
docker compose -f docker-compose.lab.yml exec partner-python python -c "import sqlite3; db=sqlite3.connect('/data/partner.sqlite3'); print(db.execute('SELECT reference,bank_id,status FROM requests ORDER BY created_at DESC LIMIT 20').fetchall())"
```

### 4. Que provas recolher?

- Print de bancos parceiros e destinos por país;
- Print da cotação MZN→USD e dos lançamentos com moedas e taxas;
- Print do recibo `AUTHORIZED` no módulo Python e do `COMPLETED` na Core API;
- Print de `africa` parado e `asia` online;
- Print de `COMPLETED` e conta nova `ACTIVE` enquanto África está desligada;
- Print de contas e saldos após reactivar África;
- Logs do PostgreSQL, serviço Python e APIs;
- Se for exigido, prova NFS real e TLS entre serviços (NFS não está activo no perfil Docker Windows desta versão).

### 5. Limitações que devem ser explicadas com rigor

- As cópias são **replicação por aplicação** com snapshots PostgreSQL, e não replicação física síncrona/WAL. O endpoint `/api/admin/replication` informa a última sincronização conhecida, **não comprova ausência de atraso de replicação**.
- A continuidade permite transferências com a falha de **um nó regional**, desde que uma cópia válida esteja acessível e o serviço central e o banco parceiro estejam online.
- O coordenador não tem failover próprio. A falha simultânea de vários serviços, falha de energia do computador, partições de rede, escritas concorrentes durante a promoção e sincronizações incompletas ainda não têm garantias fortes de disponibilidade/consistência.
- O módulo Python usa HTTPS (certificado de laboratório), JWT de serviço independente e verificação HMAC. O perfil Docker cifra navegador→Nginx, Nginx→API e API→serviço parceiro em HTTPS; as conexões PostgreSQL usam TLS. O certificado do laboratório é autoassinado e precisa de substituição numa instalação de produção.
- As taxas cambiais são configuradas pela administração e são valores de laboratório, não cotações oficiais de mercado.
