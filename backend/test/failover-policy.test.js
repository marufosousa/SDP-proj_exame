import test from 'node:test';
import assert from 'node:assert/strict';
import {executionCandidates} from '../src/failover-policy.js';
const nodes=['AFRICA','EUROPE','AMERICA','ASIA'];
test('África em falha prefere o destino primário saudável e mantém outras opções',()=>{
 const x=executionCandidates({node:'EUROPE',fallback:true},{node:'AMERICA',fallback:false},nodes);
 assert.equal(x[0],'AMERICA');
 assert.deepEqual(new Set(x),new Set(nodes));
});
test('não depende exclusivamente da Ásia',()=>{
 const x=executionCandidates({node:'AMERICA',fallback:true},{node:'EUROPE',fallback:false},['EUROPE','AMERICA']);
 assert.deepEqual(x,['EUROPE','AMERICA']);
});
test('prioriza o executor de uma transacção em recuperação',()=>{
 const x=executionCandidates({node:'AMERICA',fallback:true},{node:'EUROPE',fallback:false},nodes,'EUROPE');
 assert.equal(x[0],'EUROPE');
});

test('quando o destino está em falha, prefere o primário de origem',()=>{
 const x=executionCandidates({node:'AMERICA',fallback:false},{node:'ASIA',fallback:true},nodes);
 assert.equal(x[0],'AMERICA');
});
