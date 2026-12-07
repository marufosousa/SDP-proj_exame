# Correção — Vista 2PC e demora no failover

## Alterações

- O painel agora distingue explicitamente **2PC** (regiões distintas disponíveis) e **failover atómico** (um executor alternativo com duas contas replicadas). Transferências locais **não** usam 2PC.
- **Causa principal encontrada:** o coordinator tinha pool máximo de 2 conexões, mas o caminho de failover retém simultaneamente sessão de transacção + advisory locks + consultas auxiliares; isso cria espera circular. Coordinator agora tem pool mínimo 8 em cada API.
- A confirmação do COMMIT da transferência já não aguarda cópias para nós offline. Replicação posterior corre num worker separado.
- O sincronizador só é executado por uma instância API de cada vez, usando advisory lock não bloqueante no coordenador, e a cada 30 s.
- O executor de uma operação de failover é escolhido antes da escrita e mantido durante recuperações para evitar débitos duplicados. Se o destino está ONLINE, prefere-se o seu nó primário, para evitar conflitos de saldo.
- O nó que confirma um movimento em failover passa a ser o dono lógico de todas as regiões afectadas até as réplicas originais serem restauradas; isso evita sobrescrever um crédito com dados antigos.
- Erros temporários recebem *backoff* progressivo com limite de 60 segundos em vez de serem tentados incessantemente de três em três segundos. Reprocessar manualmente mantém a mesma referência idempotente.
- Falhas definitivas como saldo insuficiente deixam de ficar presas em FAILOVER_PROCESSING.

## Demonstração

1. Inicia todos os serviços: `docker compose -f docker-compose.lab.yml up -d --build`.
2. Entra como Admin; faz uma transferência **entre África e América**, com ambos ONLINE. Abre Administração → Transferências inter-regionais: modo 2PC e decisão COMMIT.
3. Sincroniza as cópias em Nós e testes. Desliga África **pelo painel** e confirma que Europa, América, Ásia continuam ONLINE.
4. Faz nova transferência entre África e América. Se és Cliente, o administrador aprova. Verifica `COMPLETED`, `FAILOVER_COMMIT`, executor e saldos.
5. Liga África e sincroniza. Consulta o histórico e as réplicas. Não uses `docker compose down -v`.

## Limites

Este modo de failover usa uma transacção atómica num único PostgreSQL que tem ambas as contas. **Não é 2PC entre dois nós físicos**. A disponibilidade depende de existir um executor com dados suficientes; o coordenador permanece ponto único de falha. Uma falha do executor depois de COMMIT mas antes da confirmação no coordenador exige reconciliação; por segurança não trocamos cegamente de executor nessa situação. Compilação Vue e testes de integração Docker devem ser validados no Windows.
