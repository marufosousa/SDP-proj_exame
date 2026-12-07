import test from 'node:test';
import assert from 'node:assert/strict';
import {retryDelayMs,transferMode,isDefinitiveFailure} from '../src/transfer-recovery.js';
import {coordinatorPoolSize} from '../src/pool-policy.js';
test('pool do coordenador suporta transação, 2 locks e queries aninhadas',()=>{
 assert.equal(coordinatorPoolSize('2'),8);
 assert.equal(coordinatorPoolSize('8'),8);
 assert.equal(coordinatorPoolSize('20'),12);
});
test('falha de nó tem backoff e não gera 68 tentativas imediatas',()=>{
 assert.equal(retryDelayMs(0),3000);
 assert.equal(retryDelayMs(1),6000);
 assert.equal(retryDelayMs(3),24000);
 assert.equal(retryDelayMs(68),60000);
});
test('painel distingue 2PC entre nós e failover atómico',()=>{
 assert.equal(transferMode({source_region:'AFRICA',destination_region:'AMERICA',decision:'COMMIT'}),'2PC');
 assert.equal(transferMode({source_region:'AFRICA',destination_region:'AMERICA',decision:'FAILOVER_COMMIT'}),'FAILOVER_ATOMICO');
 assert.equal(transferMode({source_region:'AFRICA',destination_region:'AFRICA'}),'LOCAL_ATOMICO');
});
test('saldo insuficiente é definitivo, falha de rede não',()=>{
 assert.ok(isDefinitiveFailure({code:'INSUFFICIENT_FUNDS'}));
 assert.equal(isDefinitiveFailure({code:'ECONNREFUSED'}),false);
});
