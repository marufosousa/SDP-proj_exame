# Integração Java / CORBA

O contrato `src/main/idl/BankPartner.idl` define `TransferRequest`, `TransferDecision` e a interface `BankPartner` com `ping()` e `validateTransfer()`. O Maven invoca o plugin IDL do JacORB; `PartnerServer` regista um servant no POA e publica uma referência IOR. `BridgeServer` disponibiliza HTTPS/JSON e invoca o objecto remoto através do ORB/IIOP.

**Compilação e execução Java não foram testadas neste pacote.** Em ambientes com Java 17 e Maven, a integração pode ser iniciada com `./scripts/start-legacy-mac.sh`. A API só exige a ponte Java para as transferências inter-regionais quando `LEGACY_REQUIRED=true` no ficheiro `backend/.env`. Reinicia a API depois da alteração. Esta integração é estritamente demonstrativa.
