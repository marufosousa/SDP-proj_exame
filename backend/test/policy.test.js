import test from 'node:test';import assert from 'node:assert/strict';import {approvalPolicy} from '../src/policy.js';
test('transferência dentro da mesma região é automática',()=>assert.equal(approvalPolicy('TRANSFER','AFRICA','AFRICA'),'AUTO'));
test('transferência internacional/inter-regional exige aprovação',()=>assert.equal(approvalPolicy('TRANSFER','AFRICA','EUROPE'),'MANUAL'));
test('pagamento é automático mesmo com destinatário noutra região',()=>assert.equal(approvalPolicy('PAYMENT','AFRICA','EUROPE'),'AUTO'));
test('abertura de conta e operações de balcão exigem autorização',()=>{
 for(const kind of ['OPEN','DEPOSIT','WITHDRAW'])assert.equal(approvalPolicy(kind),'MANUAL');
});
