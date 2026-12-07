# Banco Meridian — Painel de nós e testes

O menu **Nós e testes** aparece exclusivamente para o **ADMIN**. Os clientes não vêem a rede, as bases de dados, os estados dos serviços nem os comandos de Docker.

## Instalação no Windows

1. Extrair esta versão em `BancoMeridian_Final` e entrar na pasta.
2. Parar a versão anterior sem apagar volumes: `docker compose -f docker-compose.lab.yml down`.
3. Manter o `.env` com a mesma palavra-passe da base de dados e os mesmos segredos JWT/HMAC. Nunca publicar o `.env`.
4. Executar `INICIAR_WINDOWS.bat`, ou no PowerShell:

   ```powershell
   $env:MSYS_NO_PATHCONV = '1'
   $env:MSYS2_ARG_CONV_EXCL = '*'
   & 'C:\Program Files\Git\bin\bash.exe' './scripts/start-lab.sh'
   ```

5. Confirmar os serviços: `docker compose -f docker-compose.lab.yml ps`.
6. Abrir `https://localhost:8443` e entrar como administrador.
7. Abrir **Nós e testes** no menu lateral.

## Roteiro visual para a defesa

1. Na secção **Replicação e consistência**, carregar em **Sincronizar cópias**. Confirmar que África, Europa e América têm uma cópia na Ásia e verificar data, contas e movimentos. Se aparecer parcial, **não avançar**.
2. Em **Dados por região e nó físico**, seleccionar região África, país Moçambique e nó África. Consultar as contas e saldos; depois seleccionar nó Ásia e consultar as mesmas contas para confirmar as cópias. Pode repetir para Portugal e Estados Unidos.
3. Em **Estado dos nós PostgreSQL**, carregar em **Desligar nó** para África. O comando utiliza a API interna do Docker e pára o container real, não apenas uma indicação visual. A interface mostra `OFFLINE`.
4. Ainda com África desligada, em **Testes de operações**, seleccionar a conta de origem moçambicana, uma conta parceira noutro país, montante e moeda. Carregar em **Transferir e verificar saldos**.
5. Confirmar **COMPLETED** e a comparação de débito/crédito. Se aparecer **PENDING**, o sistema não concluiu a operação; consultar o estado/erro e usar **Verificar resultado** após a recuperação, sem afirmar que a transferência foi concluída durante a falha.
6. Executar o teste **Criar conta e verificar** em Moçambique (indicar e-mail de um utilizador existente). Confirmar **COMPLETED** e conta activa apesar de África desligada.
7. Em **Dados por região e nó físico**, escolher região África, nó Ásia e consultar contas/movimentos produzidos durante a falha.
8. Carregar em **Ligar nó** para África. Confirmar ONLINE, aguardar recuperação e consultar os saldos/movimentos na própria base África.
9. Abrir **Administração → Transferências 2PC** e **Replicação e interoperabilidade**. Confirmar o percurso utilizado, as cópias actualizadas e o estado do parceiro Python.
10. Usar **Exportar evidências** para guardar o resultado da sessão de testes em JSON. Guardar também capturas de ecrã dos estados `OFFLINE` e `COMPLETED`.

## Diferenças importantes

- **Desligar nó / Ligar nó** no menu Nós e testes: comando real para parar/iniciar o container PostgreSQL regional via Docker Engine.
- **Simular falha / Cancelar simulação** no menu Administração: controlo de manutenção lógica. Não pára o container.
- **Região dos dados**: origem lógica do registo (África, Europa ou América).
- **Nó a consultar**: base PostgreSQL física onde os dados ou a cópia estão armazenados (África, Europa, América ou Ásia).
- **Processamento**: nó que executou a operação, que pode diferir da região original durante a falha.

## Restrições de segurança e resultados honestos

A API de administração protege as operações com JWT e autorização ADMIN. O controlador de Docker recebe pedidos assinados com HMAC e aceita apenas `africa`, `europe`, `america`, `asia`. A sua porta não é publicada para fora da rede Docker. **Ainda assim, o socket do Docker é uma interface de elevado privilégio: este perfil é apenas para um laboratório isolado, nunca para produção nem numa máquina partilhada ou não confiável.**

A implementação mantém cópias pela aplicação com PostgreSQL; **não é replicação nativa síncrona com consenso ou garantia formal de zero perda de dados**. Falhas a meio de operações 2PC podem produzir estados PENDING até à recuperação. O coordenador ainda é ponto único de falha, e todos os containers na mesma máquina partilham o risco da falha do anfitrião. O NFS/DFS real não está ligado ao perfil Windows, pelo que deve ser demonstrado separadamente se o docente o exigir.

As verificações automatizadas de sintaxe, API de controlo e regras monetárias não substituem uma execução de ponta a ponta no Docker do Windows. Não afirmar que um cenário passou sem ver os saldos e os resultados no ambiente real.
