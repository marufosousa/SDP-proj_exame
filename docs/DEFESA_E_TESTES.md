# Demonstração operacional — Banco Meridian

## 1. Preparação

Iniciar o projecto no Windows com `scripts/start-lab.sh` e confirmar:

```powershell
docker compose -f docker-compose.lab.yml ps
curl.exe -k https://localhost:8443/api/health
```

Entrar como administrador para consultar a rede, as contas, a disponibilidade dos nós e a auditoria. O cliente só vê as próprias contas, movimentos e funções necessárias para transferir.

## 2. Operação normal

1. Abrir **Contas** e filtrar por região, país e banco.
2. Fazer um depósito numa conta.
3. Fazer uma transferência de Moçambique para Portugal.
4. Confirmar `COMPLETED`, débito na origem e crédito no destino.
5. Em Administração, mostrar o nó de processamento e a fila.

## 3. Falha de África: criar conta e continuar operações

1. Em Administração, desligar logicamente África ou executar `docker compose -f docker-compose.lab.yml stop africa`.
2. Como operador, criar uma conta para um cliente de Moçambique.
3. A conta deve ser criada e ficar `ACTIVE`, sendo processada pelo nó alternativo disponível (preferencialmente Ásia).
4. Fazer um depósito ou transferência envolvendo essa conta.
5. Em Operações, mostrar o estado `COMPLETED` e o nó alternativo que processou o movimento.
6. Restaurar África com o botão Restaurar ou `docker compose -f docker-compose.lab.yml start africa`.
7. Consultar novamente a conta. O resolver sincroniza os dados do nó alternativo para África; confirmar saldo e ledger.

## 4. Falha durante uma transferência para Moçambique

1. Desligar África.
2. Iniciar uma transferência entre uma conta de Portugal e uma conta de Moçambique.
3. O sistema detecta a indisponibilidade e encaminha o movimento inteiro para o mesmo nó alternativo.
4. Confirmar que débito e crédito foram registados atomicamente e que o estado é `COMPLETED`.
5. Restaurar África e confirmar que a conta moçambicana recebe a sincronização.

## 5. Falha de outros nós

Repetir os ensaios desligando Europa ou América. O sistema escolhe outro nó disponível que possua a cópia dos dados. Se todos os nós alternativos estiverem indisponíveis, a operação permanece `PENDING`.

## 6. Cartões e permissões

1. Entrar como cliente e solicitar um cartão.
2. Confirmar que o cartão fica `PENDING`.
3. Entrar como administrador e abrir **Administração → Pedidos de cartão**.
4. Aprovar o pedido. Só então o cartão passa para `ACTIVE`.
5. Confirmar que o cliente não consegue activar o cartão por conta própria nem consultar a rede de administração.

## 7. Perguntas frequentes

**O que acontece se África estiver desligada?** O sistema escolhe um nó alternativo com cópia dos dados. A criação de conta, depósitos, levantamentos e transferências continuam nesse nó. Quando África regressa, os dados são sincronizados.

**A transferência inteira vai para Ásia?** Quando Ásia é o nó alternativo escolhido, o débito e o crédito são executados na mesma transacção local em Ásia. Depois os dados da conta moçambicana são sincronizados para África.

**A operação fica sempre PENDING?** Não. Fica `COMPLETED` quando o nó alternativo confirma a transacção. Só fica `PENDING` se não existir nó alternativo disponível ou se a execução não puder ser confirmada.

**E se o coordenador central falhar?** Esta versão ainda depende do coordenador para autenticação, directório e idempotência. A alta disponibilidade do coordenador exige replicação e eleição próprias, não incluídas aqui.

**Os bancos parceiros são reais?** Não. São bancos simulados com contas, saldos e movimentos próprios para demonstrar interoperabilidade.

