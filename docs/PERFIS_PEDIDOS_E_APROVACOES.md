# Perfis e aprovação de pedidos — Banco Meridian

## Acesso por perfil

| Função | ADMIN | TELLER | CUSTOMER |
|---|---|---|---|
| Consultar contas e movimentos | Todas as contas | Todas as contas | Apenas contas próprias |
| Consultar e gerir bancos parceiros | Sim | Consulta | Apenas destinatários de transferências |
| Painel técnico, nós, replicação, auditoria e taxas | Sim | Não | Não |
| Ver fila de pedidos de clientes | Sim | Sim | Apenas pedidos próprios |
| Aprovar / recusar pedidos de clientes | Sim | Sim | Não |
| Emitir/activar cartão solicitado | Sim | Sim | Não |
| Solicitar abertura de conta | Pode abrir directamente | Pode abrir directamente | Sim, sujeita a aprovação |
| Depósitos e levantamentos | Execução directa | Execução directa | Requer aprovação prévia |
| Transferência na mesma região | Execução directa | Execução directa | Automática |
| Transferência inter-regional | Execução directa | Execução directa | Requer aprovação prévia |
| Pagamento com beneficiário registado | Execução directa | Execução directa | Automático |
| Rede interna, nó físico e controlos de manutenção | Sim | Não | Não |

## Estados de pedidos versus operações

- `PENDING_APPROVAL`: o pedido foi recebido, **nenhum débito ou crédito foi executado**.
- `APPROVING`: um operador ou administrador assumiu a aprovação; a API executa a operação de forma idempotente.
- `APPROVED`: o pedido foi autorizado. A coluna **Operação** indica o estado bancário: `COMPLETED`, `PENDING`, `REJECTED` ou outro estado de recuperação.
- `REJECTED`: pedido recusado pelo pessoal autorizado, sem movimentação financeira.
- **Nota:** `PENDING_APPROVAL` é diferente de `PENDING`. O primeiro aguarda autorização humana; `PENDING` significa que uma transacção já autorizada aguarda nó ou serviço necessário.

## Teste de perfis na interface

1. Entra como CUSTOMER e acede a **Transferências**. Escolhe uma conta tua, uma conta de banco parceiro, montante e moeda. Clica em **Solicitar transferência**.
2. Em **Pedidos**, confirma `Por aprovar`. Verifica que os saldos não se alteraram.
3. Termina sessão e entra como TELLER. Abre **Pedidos** e aprova o pedido. Se houver saldo suficiente e serviços disponíveis, a operação deverá chegar a `COMPLETED`. Se houver falha regional, poderá ficar `PENDING` até recuperação.
4. Regressa como CUSTOMER, consulta **Pedidos**, **Operações** e **Movimentos**; verifica que o débito só existe após a aprovação.
5. Repete, desta vez recusando outro pedido: deve aparecer **Recusado**, sem movimentação.
6. Como CUSTOMER, selecciona **Cartões → Solicitar cartão**. O cartão aparece `PENDING` e não pode ser usado como activo.
7. Como TELLER, abre **Pedidos → Pedidos de cartões** e aprova. O cliente passa a ver cartão `ACTIVE`.
8. Confirma que o cliente não vê **Rede bancária**, **Administração**, **Nós e testes** nem a coluna de nó de processamento. O TELLER vê pedidos e bancos, mas não controla os nós. O ADMIN tem os painéis de teste.

## Teste de segurança nos endpoints

Com o JWT de CUSTOMER, os endpoints `POST /api/transfers`, `POST /api/payments`, `POST /api/deposits`, `POST /api/withdrawals` e `POST /api/accounts` devem responder `403 FORBIDDEN`. A via válida para cliente é `POST /api/requests` com `Idempotency-Key`. O cliente também deve receber `403` ao tentar aprovar pedidos ou cartões e ao consultar os painéis administrativos.

## Integridade

- Um pedido só pode ser aprovado uma vez; o coordenador usa uma actualização SQL atómica para reservar a decisão.
- O identificador idempotente da operação aprovada deriva do ID do pedido e impede repetições no fluxo financeiro após interrupções ou reenvios.
- O trabalhador de recuperação já existente trata `PENDING` após a aprovação. Ele não executa pedidos que estejam em `PENDING_APPROVAL`.
- Não apagar volumes ao actualizar a versão; o `db-init` cria `client_requests` sem remover saldos existentes.

## Limitações

Aprovação por funções é uma garantia do backend e não apenas a ocultação de botões. Ainda é necessário realizar o teste integrado em Docker/Windows, pois a validação de sintaxe e os testes unitários não substituem esse cenário. A disponibilidade total também depende do coordenador central, que continua sem réplica.
