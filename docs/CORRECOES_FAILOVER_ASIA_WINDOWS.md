# Banco Meridian — correcções de failover e autorização no Windows

## O que foi corrigido

- O botão **Desligar África** actua no container `africa`; o controlador não envia uma ordem para os outros containers. Se o estado de um nó não puder ser consultado, o painel mostra **DESCONHECIDO**, não **OFFLINE**.
- **China passou a Ásia** como nome do serviço (`asia`), da rota lógica (`ASIA`) e na interface; o volume físico anterior `china-data` e o nome de base `gss_china` foram conservados para não apagar dados existentes. As referências no coordenador (`failover_state`, `replication_status`, `distributed_transactions`) são actualizadas automaticamente pelo `db-init`.
- Uma transferência aprovada com a origem offline selecciona **qualquer nó disponível** que tenha cópias completas e actualizadas de ambas as regiões. A escolha não exige a Ásia.
- O administrador pode consultar o erro real e clicar em **Reprocessar** se uma transferência já aprovada ainda não tiver terminado. O motor utiliza referências idempotentes de débito/crédito; não é correcto marcar a operação como `COMPLETED` se não houver confirmação contabilística.
- Ao parar um nó pelo painel, as cópias das regiões são verificadas antes do comando e, se necessário, o executor activo é transferido para um nó saudável. O último nó de dados não pode ser parado pelo painel.
- A sincronização continua a tratar África, Europa e América como regiões lógicas. O nó Ásia pode receber cópias de qualquer uma delas.

## Actualização no Windows sem perder dados

1. **Não usar `docker compose down -v`**. Faz backup se tiveres dados importantes.
2. Parar o projecto antigo na mesma instalação do Docker Desktop: `docker compose -f docker-compose.lab.yml down`.
3. Extrair o ZIP novo para uma pasta e **copiar o `.env` anterior** sem alterar `GSS_DB_PASSWORD`. Não substituir certificados manualmente.
4. Abrir PowerShell nesta pasta e executar `docker compose -f docker-compose.lab.yml up -d --build` (ou `INICIAR_WINDOWS.bat` para gerar certificados e iniciar).
5. Verificar `docker compose -f docker-compose.lab.yml ps` — os serviços regionais são `africa`, `europe`, `america`, `asia`.
6. Abrir `https://localhost:8443`, entrar como Admin e consultar **Nós e testes**.
7. Executar `powershell -ExecutionPolicy Bypass -File .\scripts\TESTAR-APROVACAO-FAILOVER.ps1`. O script pára África, faz um pedido como Cliente, aprova como Admin, verifica saldos e repõe África no final.

**Atenção:** se iniciares os containers manualmente com `docker compose up`, o script `INICIAR_WINDOWS.bat` continua a ser a forma recomendada de gerar os certificados TLS antes da primeira inicialização.

## Limitações a declarar ao docente

A topologia Windows continua a depender de um coordenador PostgreSQL único e de cópias da aplicação, não de consenso com confirmação síncrona. Ao perder todas as cópias ou o coordenador, a disponibilidade e consistência não são garantidas. Em especial, uma transacção 2PC já preparada num nó que desaparece pode exigir que esse nó regresse para resolver a decisão. O script de aprovação/failover e o estado real dos serviços precisam de ser testados no Docker do Windows; testes unitários não substituem a demonstração integrada.
