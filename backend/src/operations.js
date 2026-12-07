import crypto from 'node:crypto';import {coordinator,regions,resolveRegion,replicateRegionData,isTemporary} from './db.js';
import {convert,cents,rate} from './money.js';import {stable,sign,audit} from './audit.js';import {authorizePartner} from './interoperability.js';
export const fail=(code,status=400,temporary=false)=>Object.assign(Error(code),{code,status,temporary});
const digest=x=>crypto.createHash('sha256').update(stable(x)).digest('hex');
export async function enqueue({kind,region,actor,payload,key}){
 if(!key||String(key).length>160)throw fail('IDEMPOTENCY_KEY_REQUIRED');
 const hash=digest({kind,region,actor,payload}),id=crypto.randomUUID();
 const inserted=await coordinator.query("INSERT INTO operations(id,idem_key,payload_hash,actor_id,region,kind,payload,status) VALUES($1,$2,$3,$4,$5,$6,$7,'PENDING') ON CONFLICT(idem_key) DO NOTHING RETURNING *",[id,key,hash,actor,region,kind,payload]);
 let operation=inserted.rows[0];
 if(!operation){operation=(await coordinator.query('SELECT * FROM operations WHERE idem_key=$1',[key])).rows[0];if(operation.payload_hash!==hash)throw fail('IDEMPOTENCY_CONFLICT',409);}
 else await processOperation(id);
 return (await coordinator.query('SELECT * FROM operations WHERE id=$1',[operation.id])).rows[0];
}
async function appendLedger(c,{id,account,kind,amount,sourceAmount,sourceCurrency,fxRate,reference,description}){
 const payload={operation:id,account:account.id,kind,amount,currency:account.currency.trim(),source_amount:sourceAmount,source_currency:sourceCurrency,fx_rate:fxRate,description:description||''};
 await c.query('INSERT INTO ledger(id,operation_id,account_id,kind,amount,currency,source_amount,source_currency,fx_rate,reference,integrity_payload,integrity_hash,description) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',[crypto.randomUUID(),id,account.id,kind,amount,account.currency.trim(),sourceAmount,sourceCurrency,fxRate,reference,payload,sign(payload),description||'']);
}
async function apply(op){
 const p=op.payload;
 if(op.kind==='PAYMENT')throw fail('PAYMENT_DESTINATION_REQUIRED',422);
 if(op.kind==='LOCAL_TRANSFER' && p.partner_bank_id){
  await authorizePartner({reference:op.id,from:p.from,to:p.to,bankId:p.partner_bank_id,
   country:p.partner_country,region:op.region,amount:p.amount,currency:p.currency,targetCurrency:p.target_currency});
 }
 const route=await resolveRegion(op.region);
 const c=await route.pool.connect();let begun=false;
 try{
  await c.query('BEGIN');begun=true;
  if(op.kind==='OPEN'){
   const exists=await c.query('SELECT id FROM accounts WHERE id=$1',[p.id]);
   if(!exists.rowCount){
    await c.query("INSERT INTO accounts(id,account_number,owner_id,owner_email,holder_name,country,currency,balance) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[p.id,p.account_number,p.owner_id,p.owner_email,p.holder_name,p.country,p.currency,p.opening_balance]);
    if(cents(p.opening_balance)>0n)await appendLedger(c,{id:op.id,account:{id:p.id,currency:p.currency},kind:'OPENING',amount:p.opening_balance,sourceAmount:p.opening_balance,sourceCurrency:p.currency,fxRate:'1.00000000',reference:op.id+':OPEN',description:'Saldo inicial'});
   }
   await c.query('COMMIT');return {account_number:p.account_number,region:op.region,execution_node:route.node};
  }
  if(op.kind==='STATUS'){
   await c.query('UPDATE accounts SET status=$1 WHERE id=$2',[p.status,p.account]);
   await c.query('COMMIT');return {account:p.account,status:p.status,execution_node:route.node};
  }
  if(op.kind==='LOCAL_TRANSFER'){
   const found=await c.query('SELECT * FROM ledger WHERE reference=$1',[op.id+':OUT']);
   if(found.rowCount){await c.query('COMMIT');return {replayed:true};}
   const q=await c.query('SELECT * FROM accounts WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[[p.from,p.to]]);
   const a=q.rows.find(x=>x.id===p.from),b=q.rows.find(x=>x.id===p.to);
   if(!a||!b)throw fail('ACCOUNT_NOT_FOUND',404);
   if(a.status!=='ACTIVE'||b.status!=='ACTIVE')throw fail('ACCOUNT_BLOCKED',409);
   const fromAmount=convert(p.amount,p.currency,a.currency.trim(),p.rates),toAmount=convert(fromAmount,a.currency.trim(),b.currency.trim(),p.rates);
   if(cents(fromAmount)===0n||cents(toAmount)===0n)throw fail('AMOUNT_TOO_SMALL');
   if(cents(a.balance)<cents(fromAmount))throw fail('INSUFFICIENT_FUNDS',409);
   await c.query('UPDATE accounts SET balance=balance-$1 WHERE id=$2',[fromAmount,a.id]);
   await c.query('UPDATE accounts SET balance=balance+$1 WHERE id=$2',[toAmount,b.id]);
   await appendLedger(c,{id:op.id,account:a,kind:'TRANSFER_OUT',amount:fromAmount,sourceAmount:p.amount,sourceCurrency:p.currency,fxRate:rate(p.currency,a.currency.trim(),p.rates),reference:op.id+':OUT',description:p.description});
   await appendLedger(c,{id:op.id,account:b,kind:'TRANSFER_IN',amount:toAmount,sourceAmount:fromAmount,sourceCurrency:a.currency.trim(),fxRate:rate(a.currency.trim(),b.currency.trim(),p.rates),reference:op.id+':IN',description:p.description});
   await c.query('COMMIT');return {debit:fromAmount,credit:toAmount,execution_node:route.node};
  }
  const exists=await c.query('SELECT * FROM ledger WHERE reference=$1',[op.id]);
  if(exists.rowCount){await c.query('COMMIT');return {replayed:true,amount:exists.rows[0].amount};}
  const found=await c.query('SELECT * FROM accounts WHERE id=$1 FOR UPDATE',[p.account]);
  if(!found.rowCount)throw fail('ACCOUNT_NOT_FOUND',404);
  const a=found.rows[0];if(a.status!=='ACTIVE')throw fail('ACCOUNT_BLOCKED',409);
  const amount=convert(p.amount,p.currency,a.currency.trim(),p.rates);
  if(cents(amount)===0n)throw fail('AMOUNT_TOO_SMALL');
  const debit=op.kind==='WITHDRAW'||op.kind==='PAYMENT';
  if(debit&&cents(a.balance)<cents(amount))throw fail('INSUFFICIENT_FUNDS',409);
  await c.query(`UPDATE accounts SET balance=balance${debit?'-':'+'}$1 WHERE id=$2`,[amount,a.id]);
  await appendLedger(c,{id:op.id,account:a,kind:op.kind,amount,sourceAmount:p.amount,sourceCurrency:p.currency,fxRate:rate(p.currency,a.currency.trim(),p.rates),reference:op.id,description:p.description});
  await c.query('COMMIT');return {amount,currency:a.currency.trim(),source_amount:p.amount,source_currency:p.currency,execution_node:route.node};
 }catch(e){if(begun)await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
export async function processOperation(id){
 const claim=await coordinator.query("UPDATE operations SET status='PROCESSING',attempts=attempts+1,updated_at=NOW() WHERE id=$1 AND (status='PENDING' OR (status='PROCESSING' AND updated_at<NOW()-INTERVAL '60 seconds')) RETURNING *",[id]);
 if(!claim.rowCount)return (await coordinator.query('SELECT * FROM operations WHERE id=$1',[id])).rows[0];
 const op=claim.rows[0];
 try{
  const result=await apply(op);
  // O COMMIT PostgreSQL já terminou. O sincronizador em background replica os
  // movimentos posteriormente; não bloquear COMPLETED por nós indisponíveis.
  await coordinator.query("UPDATE operations SET status='COMPLETED',response=$2,last_error=NULL,updated_at=NOW() WHERE id=$1",[id,result]);
  if(op.kind==='OPEN')await coordinator.query("UPDATE account_directory SET status='ACTIVE' WHERE id=$1",[op.payload.id]);
  if(op.kind==='STATUS')await coordinator.query('UPDATE account_directory SET status=$1 WHERE id=$2',[op.payload.status,op.payload.account]);
  await audit(op.kind+'_COMPLETED',op.actor_id,{operation:id,result}).catch(e=>console.error('audit:',e.message));
 }catch(e){const temp=isTemporary(e);
  await coordinator.query("UPDATE operations SET status=$2,last_error=$3,next_at=NOW()+INTERVAL '3 seconds',updated_at=NOW() WHERE id=$1",[id,temp?'PENDING':'REJECTED',e.message]);
  if(op.kind==='OPEN'&&!temp)await coordinator.query("UPDATE account_directory SET status='REJECTED' WHERE id=$1",[op.payload.id]);
  await audit(op.kind+(temp?'_PENDING':'_REJECTED'),op.actor_id,{operation:id,error:e.message}).catch(()=>{});
 }
 return (await coordinator.query('SELECT * FROM operations WHERE id=$1',[id])).rows[0];
}
export async function pendingOperations(){
 const r=await coordinator.query("SELECT id FROM operations WHERE ((status='PENDING' AND next_at<=NOW()) OR (status='PROCESSING' AND updated_at<NOW()-INTERVAL '60 seconds')) ORDER BY created_at LIMIT 10");
 for(const row of r.rows)await processOperation(row.id).catch(e=>console.error('op-worker',e.message));
}
