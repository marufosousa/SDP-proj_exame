> **Windows · actualização 24/11/2026:** África pode ser parada isoladamente pelo painel. A quarta base chama-se Ásia (`asia`). Transferências aprovadas com África offline procuram um executor alternativo entre os nós com cópias de ambas as regiões. O administrador pode reprocessar operações pendentes. Consultar `docs/CORRECOES_FAILOVER_ASIA_WINDOWS.md` e `scripts/TESTAR-APROVACAO-FAILOVER.ps1`. **Não utilizar `docker compose down -v`.**

# Perfis, pedidos e aprovações

Nesta versão, o cliente pode **solicitar abertura de conta, depósitos, levantamentos, transferências e pagamentos**. Os pedidos ficam `PENDING_APPROVAL` e **não movimentam saldo** até que o **operador (TELLER)** ou **administrador (ADMIN)** aprove. Uma operação aprovada pode depois ficar `PENDING` caso um nó esteja indisponível, ou chegar a `COMPLETED` quando for processada. O cliente acompanha os seus pedidos em **Pedidos** e não tem acesso aos controlos dos nós. Os cartões também exigem aprovação do operador ou administrador.

**Guia de testes:** [docs/PERFIS_PEDIDOS_E_APROVACOES.md](docs/PERFIS_PEDIDOS_E_APROVACOES.md).

---

# Banco Meridian — Painel de nós e testes (Windows)

A opção **Nós e testes** do administrador permite parar e iniciar os containers PostgreSQL regionais através do Docker, consultar os dados de cada região por país e banco em qualquer cópia, sincronizar as cópias e executar provas de transferências com moedas diferentes e conferência dos saldos. O controlo de Docker é exclusivo de um laboratório local.

**Guia:** [docs/GUIA_PAINEL_NOS_E_TESTES.md](docs/GUIA_PAINEL_NOS_E_TESTES.md). Os testes automatizados não substituem a validação completa no Windows.

---

# Banco Meridian — plataforma bancária distribuída

Versão de demonstração para Windows com Docker Desktop, Node.js, Vue 3 e PostgreSQL. Interface em português, com navegação simples e apresentação em branco e verde-petróleo.

## O que inclui

- **Três regiões:** África, Europa e América. O nó AMERICA é uma base PostgreSQL independente; o coordenador continua separado para preservar a consistência das operações.
- **Sete países:** os seis anteriores (Moçambique, África do Sul, Portugal, Reino Unido, Alemanha e França) e apenas **Estados Unidos (América)** para permitir o novo nó.
- **Dois bancos parceiros simulados por país:** 14 bancos, cada um com duas contas de demonstração (28 contas parceiras).
- **Banco Meridian:** contas próprias, criação de contas por operadores, depósitos, levantamentos, transferências, cartões com aprovação administrativa e autenticação.
- **Transferências interbancárias simuladas:** crédito da conta parceira e débito da conta Meridian, com registos nos dois lados. Transferências dentro da mesma região usam transacção local; entre regiões usam **2PC**.
- **Continuidade regional:** cada nó de dados mantém cópias dos dados das outras regiões. Se África, Europa ou América ficar indisponível, a operação é encaminhada para um nó alternativo disponível — Ásia é o primeiro candidato — e executada nesse nó. Quando o nó original regressa, os saldos, contas e movimentos são sincronizados de volta. Se nenhum nó alternativo estiver disponível, a operação permanece **PENDING**.
- **Filtros:** região, país, banco, nó regional, estado e pesquisa por conta/titular/referência, nas páginas correspondentes.
- **Duas APIs com balanceamento Nginx**, HTTPS de laboratório, PostgreSQL em cinco serviços (controlo, África, Europa, América e Ásia como nó de continuidade) e integridade SHA-256/HMAC.

**Importante:** os 14 bancos são **entidades simuladas com contas alojadas nas bases regionais**, e não 14 servidores bancários independentes nem instituições financeiras reais. As moedas e os saldos são demonstrativos.

## Iniciar no Windows

Requisitos: Docker Desktop em execução (Linux containers), PowerShell e Git for Windows.

1. Abre o PowerShell na pasta `BancoMeridian_Final` extraída do ZIP.
2. Cria uma vez o ficheiro de ambiente e edita os valores:

```powershell
Copy-Item .env.example .env
notepad .env
```

Substitui `GSS_DB_PASSWORD`, `JWT_SECRET` e `HMAC_SECRET` por valores fortes. **Se estiveres a reutilizar os volumes da versão anterior, conserva o mesmo `GSS_DB_PASSWORD` que usavas nessa instalação**, caso contrário a aplicação não conseguirá entrar nas bases de dados existentes. Não publiques `.env`.

3. Inicia a aplicação (ou utiliza `INICIAR_WINDOWS.bat`, que abre o `.env` na primeira execução):

```powershell
& "C:\Program Files\Git\bin\bash.exe" "./scripts/start-lab.sh"
```

O script já corrige a conversão de caminhos do OpenSSL no Git Bash e repara a situação em que `ca.key` existe mas `ca.crt` ainda não foi criado.

4. Verifica os serviços:

```powershell
docker compose -f docker-compose.lab.yml ps
curl.exe -k https://localhost:8443/api/health
```

5. Abre **https://localhost:8443** e aceita o aviso do certificado de laboratório, caso apareça.

Se o sistema anterior já estiver a correr, pára-o primeiro com `docker compose -f docker-compose.lab.yml down` na pasta antiga. **Não uses `down -v`: essa opção apaga os volumes das bases de dados.** Este projecto mantém o mesmo nome interno do Compose para permitir reaproveitar os volumes de uma instalação anterior. O `db-init` aplica as colunas novas e cria os bancos parceiros sem repor os saldos existentes.

### Acesso de demonstração

| Perfil | E-mail | Palavra-passe |
| --- | --- | --- |
| Administrador | `admin@globalscale.test` | `Admin123!` |
| Operador | `teller@globalscale.test` | `Teller123!` |
| Cliente | `customer@globalscale.test` | `Customer123!` |

Os e-mails existentes foram preservados para compatibilidade. Muda as credenciais antes de uma exposição pública.

## Novo nó América

O nó **AMERICA** é um serviço PostgreSQL independente, não uma renomeação do coordenador. Guarda as contas dos **Estados Unidos**, incluindo o banco Meridian e os dois bancos parceiros fictícios **Atlantic Union Bank** e **Liberty Capital Bank**. A página **Rede bancária** mostra país e região. A página **Administração** permite colocar o nó América em manutenção lógica, testar o encaminhamento alternativo e restaurá-lo.

Para simular paragem real (sem apagar dados):

```powershell
docker compose -f docker-compose.lab.yml stop america
# Faz uma transferência para um banco dos EUA: nó alternativo processa a operação
docker compose -f docker-compose.lab.yml start america
# A região recuperada sincroniza os dados do nó alternativo
```

## Nó de continuidade ASIA

O serviço PostgreSQL **ASIA** (`gss_asia`) é um nó técnico de continuidade, não um novo país nem uma quarta região bancária. Cada nó de dados conserva cópias das contas, saldos, movimentos e cartões das restantes regiões. A Ásia é o primeiro nó alternativo escolhido quando África, Europa ou América fica indisponível; se Ásia também estiver indisponível, o resolver tenta outro nó regional saudável.

Quando uma região falha, a operação é processada no nó alternativo. Numa transferência com uma região indisponível, o débito e o crédito são executados atomicamente no mesmo nó alternativo. Quando a região original regressa, os dados são sincronizados de volta. Se não houver nenhum nó alternativo disponível, o pedido permanece `PENDING`.

## Testar transferências e falhas

1. Entra como administrador e abre **Rede bancária**. Deverão aparecer 14 bancos e 28 contas parceiras.
2. Vai a **Transferências → Outro banco** e escolhe uma conta Meridian como origem.
3. Escolhe **Portugal** e **Banco Douro**, selecciona uma conta parceira, introduz um valor e confirma.
4. Abre **Operações**: o estado deve chegar a **COMPLETED** com a rede saudável. Em **Movimentos**, o administrador consegue ver tanto a saída como a entrada, com filtros por banco e nó.
5. Em **Administração → Disponibilidade regional**, desliga logicamente **África**.
6. Cria uma conta em Moçambique ou faz uma transferência de Moçambique para Portugal.
7. A operação deve concluir no nó alternativo (Ásia, se disponível). Em **Operações**, o administrador vê o nó de processamento.
8. Restaura África. A próxima consulta sincroniza os dados de Ásia para África. Confirma o mesmo saldo e os mesmos movimentos.
9. Repete desligando Europa ou América para demonstrar que outro nó disponível assume o processamento.

Para simular uma falha real do container:

```powershell
docker compose -f docker-compose.lab.yml stop africa
# Cria uma conta de Moçambique ou transfere durante a falha
# Confirma COMPLETED e nó de processamento ASIA
docker compose -f docker-compose.lab.yml start africa
# Actualiza Contas/Operações; a cópia de Ásia é sincronizada para África
```

## Consultar dados por região, país e banco

Em **Contas**, **Rede bancária**, **Movimentos** e **Operações**, utiliza os filtros no topo. O selector de **nó** identifica o nó lógico da região e o nó alternativo ASIA. As instâncias `api1` e `api2` são réplicas da API, não bancos com dados diferentes.

Para verificar directamente os registos PostgreSQL:

```powershell
docker compose -f docker-compose.lab.yml exec africa psql -U gss -d gss_africa -c "SELECT account_number,country,currency,balance,bank_id FROM accounts ORDER BY bank_id NULLS FIRST, account_number LIMIT 40;"
docker compose -f docker-compose.lab.yml exec europe psql -U gss -d gss_europe -c "SELECT account_number,country,currency,balance,bank_id FROM accounts ORDER BY bank_id NULLS FIRST, account_number LIMIT 40;"
docker compose -f docker-compose.lab.yml exec america psql -U gss -d gss_america -c "SELECT account_number,country,currency,balance,bank_id FROM accounts ORDER BY bank_id NULLS FIRST, account_number LIMIT 40;"
docker compose -f docker-compose.lab.yml exec asia psql -U gss -d gss_asia -c "SELECT account_number,country,currency,balance,bank_id FROM accounts ORDER BY bank_id NULLS FIRST, account_number LIMIT 40;" 
docker compose -f docker-compose.lab.yml exec coordinator psql -U gss -d gss_control -c "SELECT country,name FROM partner_banks ORDER BY country,name;"
```

## Parar e reiniciar

```powershell
docker compose -f docker-compose.lab.yml down
& "C:\Program Files\Git\bin\bash.exe" "./scripts/start-lab.sh"
```

Não apagues volumes quando pretendes conservar saldos e histórico.

## Estrutura

- `frontend/` — interface Vue 3 e tema Banco Meridian.
- `backend/src/server.js` — endpoints e autenticação.
- `backend/src/partners.js` — os 14 bancos de sete países nas três regiões.
- `backend/src/init.js` e `schema.js` — actualização das tabelas e contas de demonstração.
- `backend/src/operations.js` — transacções locais, fila e encaminhamento para nó alternativo.
- `backend/src/transfers.js` — transferências inter-regionais em 2PC e liquidação atómica no nó alternativo quando uma região está indisponível.
- `docker-compose.lab.yml` — cinco bases PostgreSQL, inicialização, duas APIs e servidor web HTTPS.
- `docs/` — arquitectura e roteiro de teste.

## Limites assumidos

A fila e o directório precisam do coordenador. A continuidade cobre a falha de um nó regional, desde que pelo menos um nó alternativo com cópia esteja disponível. O coordenador central continua a ser uma dependência e não tem eleição/replicação própria nesta versão. Não há liquidação com instituições financeiras reais. A autenticação usa contas de demonstração. O código Java/CORBA é uma integração opcional de validação, não um sistema externo de liquidação. O ficheiro Compose executa vários nós lógicos num mesmo host Docker e não simula máquinas físicas independentes.

## Interoperabilidade, câmbio e tolerância a falhas (versão actual)

**Core bancário Node.js + serviço parceiro Python**: o serviço `partner-python` usa HTTPS/JSON,
valida JWT e HMAC de forma independente e guarda autorizações idempotentes numa base SQLite.
As contas parceiras e os seus saldos continuam no PostgreSQL regional, onde se confirma o crédito.
Existe também o módulo Java/CORBA opcional para comparação de interoperabilidade.

**Pagamentos em moedas diferentes**: as transferências e pagamentos creditam o destino e debitam a origem, com
conversão em precisão fixa de duas casas. A opção **Consultar câmbio** mostra o débito e crédito previstos;
as taxas são definidas pela administração e o snapshot usado é registado na transacção.

**Replicação e falha de nó**: o núcleo mantém cópias por aplicação de contas, movimentos e cartões nos nós
alternativos, usando snapshots de leitura consistentes e escrita atómica em cada réplica. O nó `ASIA` é a primeira
alternativa quando uma região de negócio está offline. O estado `FAILOVER_PROCESSING` evita reiniciar uma
transferência como se fosse um 2PC normal após interrupção do processador alternativo.

O administrador pode consultar o painel **Replicação e interoperabilidade**, com o último registo de sincronização,
o serviço Python e os recibos. Esse registo **não equivale à confirmação de replicação síncrona nem garante ausência de
atraso**: para alta disponibilidade de produção seriam necessários replicação PostgreSQL síncrona, eleição de líder,
fencing e coordenador redundante. Os testes Docker end-to-end ainda devem ser executados no Windows.

Para demonstrar os três requisitos numa única sequência, executa no PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\TESTAR-INTEROPERABILIDADE-REPLICACAO.ps1
```

Ver também `docs/TESTES-EXAME-INTEROPERABILIDADE.md`.


### Correcção de 2PC e tentativas em failover (24/11/2026)

O painel Administração agora mostra modos **2PC** e **failover atómico**, estados, decisões, fases PREPARE/COMMIT e tentativas. Para uma demonstração de 2PC com os dois nós ONLINE: `powershell -ExecutionPolicy Bypass -File .\scripts\TESTAR-2PC-WINDOWS.ps1`. Para falha de África e aprovação: `powershell -ExecutionPolicy Bypass -File .\scripts\TESTAR-APROVACAO-FAILOVER.ps1`. Consulta `docs/CORRECAO_2PC_68_TENTATIVAS.md`. A actualização não exige limpar volumes.
