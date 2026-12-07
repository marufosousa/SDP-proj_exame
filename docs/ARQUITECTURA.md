# Arquitectura — Banco Meridian

```text
                    Navegador / Telemóvel
                             |
                        HTTPS :8443
                             |
                       Nginx (web)
                HTTPS /         \ HTTPS
                    api1         api2
                       \         /
                 PostgreSQL central
            (utilizadores, directório,
             fila, idempotência e 2PC)
                       |
       +---------------+----------------+
       |               |                |
   Nó África       Nó Europa        Nó América
   MZ / ZA         PT / GB / DE / FR  US
       \               |                /
        \--------------+---------------/
                       |
                 Nó ASIA
          (cópias de continuidade
           e processamento alternativo)
```

## Interoperabilidade e segurança de rede

O Core API é implementado em **Node.js**, enquanto a validação de ordens enviadas a bancos parceiros é executada por um **serviço Python independente** (`partner-python`).
A API envia um pedido JSON por HTTPS com JWT de serviço (verificado pelo Python) e HMAC SHA-256 do payload. O Python guarda um recibo idempotente em SQLite e devolve a autorização.
A operação contabilística (débito e crédito) é confirmada pelo Core API nas bases de dados regionais. O serviço Python **não** representa um banco externo real, nem guarda os saldos dos bancos parceiros.

O frontend acede ao Nginx por HTTPS e o Nginx contacta `api1`/`api2` também por HTTPS, validando a autoridade certificadora do laboratório. As APIs utilizam TLS para os PostgreSQL regionais e o coordenador.

Os valores entre MZN, USD, EUR, GBP e ZAR são convertidos no backend com aritmética inteira e arredondamento explícito; a taxa usada fica no payload da transferência.

## Distribuição

As regiões bancárias continuam a ser África, Europa e América, com sete países e dois bancos parceiros simulados por país. Ásia é um nó técnico de continuidade: não acrescenta uma região bancária nem um país à rede de clientes.

Cada banco parceiro é um registo de catálogo com duas contas de demonstração alojadas no nó da sua região. Os nós de dados conservam cópias das contas, saldos, ledger e cartões das restantes regiões.

## Operação normal

1. A API valida a sessão, as permissões, a conta e a chave de idempotência.
2. O directório central identifica a região lógica da conta.
3. A operação é executada no nó principal dessa região.
4. Depois do commit, as alterações são replicadas para os restantes nós.
5. O histórico e o ledger mantêm referências únicas e hashes de integridade.

## Falha de um nó regional

1. A API detecta que o nó principal não está disponível.
2. O resolver escolhe um nó alternativo disponível. Ásia é a primeira escolha; se também estiver indisponível, tenta outro nó regional saudável.
3. Para depósitos, levantamentos e abertura de conta, a operação é executada na cópia do nó alternativo.
4. Para uma transferência inter-regional com uma região indisponível, o débito e o crédito são executados numa única transacção PostgreSQL local no nó alternativo. Assim, não há débito sem crédito.
5. A operação fica `COMPLETED` se a transacção alternativa for confirmada. Se não houver nó alternativo disponível, fica `PENDING`.
6. Quando o nó original regressa, a cópia do nó alternativo é sincronizada de volta para a região original. O processamento volta ao nó principal.

## Transferências inter-regionais

Quando os dois nós principais estão disponíveis, as transferências entre regiões usam **Two-Phase Commit (2PC)** com `PREPARE TRANSACTION`, `COMMIT PREPARED` e decisão persistida no coordenador. Quando uma das regiões já está indisponível antes da transferência, o sistema encaminha o movimento inteiro para um único nó alternativo e usa uma transacção ACID local para garantir atomicidade.

## Cartões

O pedido de cartão é criado com estado `PENDING`. Apenas o administrador pode aprovar e activar o cartão. O cliente pode consultar o pedido e bloquear um cartão próprio, mas não pode aprovar a sua emissão.

## Limites técnicos

- O failover cobre a indisponibilidade de um nó de dados regional, desde que pelo menos um nó alternativo com cópia esteja disponível.
- O coordenador central continua a ser necessário para autenticação, directório, fila e idempotência. A replicação/eleição automática do coordenador não está incluída nesta versão.
- O projecto executa vários nós lógicos no mesmo host Docker; isso demonstra encaminhamento e recuperação entre processos, mas não prova tolerância à falha física do computador.
- As cópias são snapshots sincronizados pela aplicação, não replicação física ou síncrona PostgreSQL; a replicação pode atrasar e a promoção exige validação.
- O módulo Python constitui uma interface heterogénea funcional, mas não um sistema de liquidação bancária externo.
- Os bancos parceiros são simulados. Não existe liquidação com bancos reais.
