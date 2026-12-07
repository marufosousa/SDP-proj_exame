# Continuidade de operações — Nó ASIA

## Comportamento esperado

- O directório central mantém a região lógica original de cada conta.
- Cada nó regional conserva cópias das contas, saldos, ledger e cartões das restantes regiões.
- Quando o nó principal de uma região falha, a API escolhe um nó alternativo disponível. ASIA é o primeiro candidato; se não estiver disponível, tenta outro nó saudável.
- Abertura de conta, depósitos, levantamentos e alterações de estado são executados no nó alternativo.
- Se uma transferência inter-regional encontrar uma região indisponível, o débito e o crédito são executados atomicamente no mesmo nó alternativo.
- Quando o nó original regressa, os dados do nó activo são sincronizados de volta.
- Se nenhum nó alternativo estiver disponível, a operação permanece PENDING.

## Teste no Windows

1. Iniciar todos os serviços e confirmar `docker compose -f docker-compose.lab.yml ps`.
2. Entrar como ADMIN.
3. Executar `docker compose -f docker-compose.lab.yml stop africa`.
4. Criar uma conta para Moçambique e confirmar que fica ACTIVE.
5. Fazer uma transferência que envolva uma conta de Moçambique; confirmar COMPLETED e o nó de processamento em Operações.
6. Executar `docker compose -f docker-compose.lab.yml start africa`.
7. Actualizar Contas/Operações. O resolver sincroniza os dados de volta para África.
8. Consultar o saldo e o ledger em África e confirmar que coincidem com o nó alternativo.

## Limite explícito

Esta versão tolera a falha de um nó de dados regional desde que exista outro nó com cópia actualizada. O coordenador central continua a ser necessário para autenticação, directório, idempotência e fila. A alta disponibilidade do próprio coordenador não está implementada. Os nós são processos/containers lógicos no mesmo computador, não máquinas físicas independentes.
