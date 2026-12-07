# Banco Meridian — System flows e roteiro de avaliação

## Fluxos produzidos

Os quatro diagramas encontram-se em `docs/system-flows/`, cada um em PNG (visualização), SVG (vectorial) e DOT (editável):

1. **01_fluxo_operacao_e_aprovacao** — pagamentos automáticos, transferências na mesma região automáticas, transferências inter-regionais e pedidos de balcão com aprovação.
2. **02_fluxo_failover_asia** — falha em África, execução no nó Ásia ou noutro nó que possua uma cópia e reposição após a recuperação.
3. **03_fluxo_transferencia_moedas** — conversão MZN→USD e integração Python/HTTPS/JSON com JWT e HMAC.
4. **04_fluxo_replicacao_recuperacao** — cópia de dados e recuperação com alerta quando só resta um nó de dados.

## Regras efectivamente presentes nesta versão

- CLIENTE: pagamentos com beneficiário registado são processados automaticamente, sem aprovação humana; transferências entre contas de uma mesma região são automáticas; transferências entre regiões são submetidas ao Teller/ADMIN para decisão.
- Abertura de conta, depósito e levantamento solicitados pelo CLIENTE precisam de aprovação; o CLIENTE não pode efectuar operações directamente pelos endpoints exclusivos do pessoal.
- TELLER e ADMIN podem executar operações e decidir pedidos.
- A operação é encaminhada pela região lógica da conta; o nó executor pode ser ASIA ou outro nó com cópia disponível.
- `PENDING_APPROVAL` designa aprovação humana; `PENDING` designa operação financeira não concluída.
- A camada de API conserva duas instâncias atrás do Nginx; **o coordenador PostgreSQL não possui réplica**.
- A replicação actual é **cópia coordenada pela aplicação**, não replicação PostgreSQL síncrona. No último nó disponível pode ser registada uma operação concluída com redundância degradada. Se esse nó cair antes de outra cópia ser feita, pode haver perda de dados. Portanto, esta versão **não garante alta disponibilidade de qualquer combinação arbitrária de nós**.

## Roteiro na interface do ADMIN

1. Confirmar em **Nós e testes** os nós AFRICA, EUROPE, AMERICA, ASIA e as cópias.
2. Efectuar uma operação normal com África online e verificar o saldo e o movimento.
3. Desligar **AFRICA** no painel; conferir OFFLINE e a cópia de dados na ASIA.
4. Abrir conta de Moçambique como ADMIN/TELLER, ou como CLIENTE criar pedido e aprová-lo como TELLER. Conferir conta ACTIVE sem AFRICA.
5. Fazer pagamento ou transferência na mesma região como CLIENTE; não deve exigir aprovação, e a operação deve alcançar COMPLETED se houver dados válidos num nó disponível.
6. Fazer transferência da África para a Europa como CLIENTE; confirmar PENDING_APPROVAL, aprovar no perfil TELLER e verificar COMPLETED.
7. Consultar o nó executor, os saldos debitado/creditado e o recibo no histórico.
8. Ligar AFRICA e verificar cópia/recuperação no painel e a consistência dos movimentos.
9. Repetir falha de outros nós regionais, mantendo sempre um nó com cópia actualizada.
10. Exportar evidências do painel e guardar imagens e logs.

## Limites e validação

Os testes locais validam lógica de regras, conversão monetária e controlo de nós. A validação integrada com bases PostgreSQL e Docker tem de ser feita no Windows. Desligar coordenador ou todos os nós de dados não é um cenário suportado por esta topologia. O controlador de containers é somente para laboratório e não deve ser exposto à Internet. O NFS e o TLS de todos os percursos devem ser comprovados separadamente na defesa: o pacote não transforma uma cópia PostgreSQL em DFS/NFS.
