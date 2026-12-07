import crypto from 'node:crypto';import https from 'node:https';import fs from 'node:fs';
import {coordinator,regions,resolveRegion,replicateRegionData,ensureRegionReplica,isTemporary} from './db.js';
import {convert,cents,rate} from './money.js';import {stable,sign,audit} from './audit.js';import {fail} from './operations.js';import {authorizePartner} from './interoperability.js';import {executionCandidates} from './failover-policy.js';import {retryDelayMs,isDefinitiveFailure} from './transfer-recovery.js';
const digest=x=>crypto.createHash('sha256').update(stable(x)).digest('hex');
const read=id=>coordinator.query('SELECT * FROM distributed_transactions WHERE id=$1',[id]).then(r=>r.rows[0]);
async function upd(id,fields){const entries=Object.entries(fields);const keys=new Set(['status','decision','fail_status','gid_source','gid_destination','prepared_source','prepared_destination','committed_source','committed_destination','attempts','last_error','next_at','payload','source_node','destination_node']);for(const [k] of entries)if(!keys.has(k))throw Error('INVALID_FIELD');await coordinator.query('UPDATE distributed_transactions SET '+entries.map(([k],i)=>`${k}=$${i+2}`).join(',')+',updated_at=NOW() WHERE id=$1',[id,...entries.map(([,v])=>v)]);}
async function partnerValidate(tx){
 if(tx.payload.partner_bank_id){
  await authorizePartner({reference:tx.id,from:tx.payload.from,to:tx.payload.to,
   bankId:tx.payload.partner_bank_id,country:tx.payload.partner_country,
   region:tx.destination_region,amount:tx.payload.amount,currency:tx.payload.currency,
   targetCurrency:tx.payload.target_currency});
 }
 if(process.env.LEGACY_REQUIRED!=='true')return;
 const endpoint=new URL((process.env.LEGACY_BRIDGE_URL||'https://127.0.0.1:8090')+'/validate-transfer');
 const caPath=process.env.LEGACY_CA_FILE;
 if(endpoint.protocol!=='https:'||!caPath||!fs.existsSync(caPath))throw fail('PARTNER_CA_MISSING',503,true);
 const data=JSON.stringify({reference:tx.id,sourceAccount:tx.payload.from,destinationAccount:tx.payload.to,
  sourceRegion:tx.source_region,destinationRegion:tx.destination_region,amount:tx.payload.amount,currency:tx.payload.currency});
 try{
  const result=await new Promise((resolve,reject)=>{
   const req=https.request(endpoint,{method:'POST',ca:fs.readFileSync(caPath),rejectUnauthorized:true,timeout:Number(process.env.LEGACY_TIMEOUT_MS||3000),headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}},res=>{
    let chunks='';res.on('data',chunk=>{chunks+=chunk;if(chunks.length>8192)res.destroy(Error('RESPONSE_TOO_LARGE'));});
    res.on('end',()=>resolve({status:res.statusCode,body:chunks}));
   });req.on('timeout',()=>req.destroy(Error('TIMEOUT')));req.on('error',reject);req.end(data);
  });
  if(result.status!==200)throw fail('PARTNER_UNAVAILABLE',503,true);
  const body=JSON.parse(result.body);if(body.accepted!==true)throw fail('PARTNER_REJECTED',409);
 }catch(e){if(e.status===409)throw e;throw fail('PARTNER_UNAVAILABLE',503,true);}
}
async function prepared(node,gid){if(!gid)return false;const r=await regions[node].query('SELECT 1 FROM pg_prepared_xacts WHERE gid=$1',[gid]);return r.rowCount>0;}
async function ledgerExists(node,ref){const r=await regions[node].query('SELECT 1 FROM ledger WHERE reference=$1',[ref]);return r.rowCount>0;}
async function prepare(node,gid,tx,side,amount,sourceAmount,sourceCurrency){
 const client=await regions[node].connect();let done=false;
 try{
  await client.query('BEGIN');const accountId=side==='OUT'?tx.payload.from:tx.payload.to;
  const r=await client.query('SELECT * FROM accounts WHERE id=$1 FOR UPDATE',[accountId]);if(!r.rowCount)throw fail('ACCOUNT_NOT_FOUND',404);
  const a=r.rows[0];if(a.status!=='ACTIVE')throw fail('ACCOUNT_BLOCKED',409);
  if(side==='OUT'&&cents(a.balance)<cents(amount))throw fail('INSUFFICIENT_FUNDS',409);
  await client.query(`UPDATE accounts SET balance=balance${side==='OUT'?'-':'+'}$1 WHERE id=$2`,[amount,a.id]);
  const kind=side==='OUT'?'TRANSFER_OUT':'TRANSFER_IN',reference=tx.id+':'+side;
  const payload={operation:tx.id,account:accountId,kind,amount,currency:a.currency.trim(),source_amount:sourceAmount,source_currency:sourceCurrency};
  await client.query('INSERT INTO ledger(id,operation_id,account_id,kind,amount,currency,source_amount,source_currency,fx_rate,reference,integrity_payload,integrity_hash,description) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',[crypto.randomUUID(),tx.id,accountId,kind,amount,a.currency.trim(),sourceAmount,sourceCurrency,rate(sourceCurrency,a.currency.trim(),tx.payload.rates),reference,payload,sign(payload),tx.payload.description||'Transferência inter-regional']);
  await client.query(`PREPARE TRANSACTION '${gid}'`);done=true;
 }catch(e){if(!done)await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
async function applyFallbackTransfer(tx,node) {
 const client=await regions[node].connect();let begun=false;
 try {
  await client.query('BEGIN');begun=true;
  const p=tx.payload;
  const prior=await client.query("SELECT reference FROM ledger WHERE reference=ANY($1::text[])",[[tx.id+':OUT',tx.id+':IN']]);
  if(prior.rowCount===2){await client.query('COMMIT');return {replayed:true,execution_node:node};}
  if(prior.rowCount!==0)throw Error('FALLBACK_TRANSFER_PARTIAL_LEDGER');
  const q=await client.query('SELECT * FROM accounts WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[[p.from,p.to]]);
  const a=q.rows.find(x=>x.id===p.from),b=q.rows.find(x=>x.id===p.to);
  if(!a||!b)throw fail('ACCOUNT_NOT_FOUND',404);
  if(a.status!=='ACTIVE'||b.status!=='ACTIVE')throw fail('ACCOUNT_BLOCKED',409);
  const sourceAmount=convert(p.amount,p.currency,p.source_currency,p.rates);
  const targetAmount=convert(sourceAmount,p.source_currency,p.target_currency,p.rates);
  if(cents(sourceAmount)===0n||cents(targetAmount)===0n)throw fail('AMOUNT_TOO_SMALL');
  if(cents(a.balance)<cents(sourceAmount))throw fail('INSUFFICIENT_FUNDS',409);
  await client.query('UPDATE accounts SET balance=balance-$1 WHERE id=$2',[sourceAmount,a.id]);
  await client.query('UPDATE accounts SET balance=balance+$1 WHERE id=$2',[targetAmount,b.id]);
  for(const [account,kind,amount,source,sourceCurrency,reference] of [
   [a,'TRANSFER_OUT',sourceAmount,p.amount,p.currency,tx.id+':OUT'],
   [b,'TRANSFER_IN',targetAmount,sourceAmount,p.source_currency,tx.id+':IN']
  ]) {
   const payload={operation:tx.id,account:account.id,kind,amount,currency:account.currency.trim(),source_amount:source,source_currency:sourceCurrency,description:p.description||'Transferência processada pelo nó alternativo'};
   await client.query(
    'INSERT INTO ledger(id,operation_id,account_id,kind,amount,currency,source_amount,source_currency,fx_rate,reference,integrity_payload,integrity_hash,description) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
    [crypto.randomUUID(),tx.id,account.id,kind,amount,account.currency.trim(),source,sourceCurrency,rate(sourceCurrency,account.currency.trim(),p.rates),reference,payload,sign(payload),p.description||'Transferência via nó alternativo']
   );
  }
  await client.query('COMMIT');
  return {source_amount:sourceAmount,target_amount:targetAmount,execution_node:node};
 } catch(e) { if(begun) await client.query('ROLLBACK').catch(()=>{}); throw e; }
 finally { client.release(); }
}
async function selectFallbackNode(tx,previousNode=null) {
 const sourceRoute=await resolveRegion(tx.source_region);
 const destinationRoute=await resolveRegion(tx.destination_region);
 const errors=[];
 for(const node of executionCandidates(sourceRoute,destinationRoute,Object.keys(regions),previousNode)) {
  try {
   await regions[node].query('SELECT 1');
   // Exigir duas contas presentes no mesmo executor, usando cópias ACTUAIS das
   // duas regiões. Não se assume que a ASIA esteja ligada ou seja a única escolha.
   await ensureRegionReplica(tx.source_region,sourceRoute.node,node);
   if(tx.destination_region!==tx.source_region)
    await ensureRegionReplica(tx.destination_region,destinationRoute.node,node);
   const data=await regions[node].query('SELECT id FROM accounts WHERE id=ANY($1::uuid[])',[[tx.payload.from,tx.payload.to]]);
   if(data.rowCount!==2)throw Error('REPLICA_ACCOUNTS_MISSING');
   return node;
  } catch(e) {errors.push(`${node}:${e.code||e.message}`);}
 }
 const error=fail('FAILOVER_NO_COMMON_DATA_NODE',503,true);
 error.message=`FAILOVER_NO_COMMON_DATA_NODE ${errors.join(' | ').slice(0,550)}`;
 throw error;
}
async function finalizeFallback(tx) {
  // O executor fica PINNED antes da primeira tentativa de COMMIT.
  // Após resposta incerta não se pode mudar de executor: isso duplicaria débitos.
  const node=tx.source_node===tx.destination_node ? tx.source_node : null;
  if(!node || !regions[node])throw fail('FAILOVER_EXECUTOR_NOT_PINNED',503,true);
  await partnerValidate(tx);
  const result=await applyFallbackTransfer(tx,node);
  // O COMMIT local já aconteceu. Confirmar primeiro no coordenador.
  // NÃO aguardar replicação em nós OFFLINE para mostrar COMPLETED.
  // O executor que efectuou o COMMIT torna-se fonte da verdade para TODAS
  // as regiões cujas contas foram alteradas. Sem isto, o sincronizador podia
  // copiar o saldo antigo do destino saudável e desfazer o crédito.
  for(const region of new Set([tx.source_region,tx.destination_region])){
    if(region!==node)await coordinator.query(`INSERT INTO failover_state(region,active,active_node,last_error,updated_at)
      VALUES($1,TRUE,$2,'TRANSFER_EXECUTED_ON_ALTERNATE',NOW())
      ON CONFLICT(region) DO UPDATE SET active=TRUE,active_node=EXCLUDED.active_node,
        last_error=EXCLUDED.last_error,updated_at=NOW()`,[region,node]);
  }
  await upd(tx.id,{status:'COMPLETED',decision:'FAILOVER_COMMIT',committed_source:true,
   committed_destination:true,last_error:null,payload:{...tx.payload,...result,replication_pending:true}});
  await audit('TRANSFER_FAILOVER_COMMITTED',tx.actor_id,{id:tx.id,node,from:tx.payload.from,to:tx.payload.to}).catch(()=>{});
  // Worker de replicação restaura as cópias sem bloquear o pagamento.
}

async function rollbackParticipant(node,gid,ref){
 if(!gid)return;
 if(await prepared(node,gid)){await regions[node].query(`ROLLBACK PREPARED '${gid}'`);return;}
 if(await ledgerExists(node,ref))throw Error('INCONSISTENT_ROLLBACK_DECISION');
}
async function commitParticipant(node,gid,ref){
 if(await prepared(node,gid)){await regions[node].query(`COMMIT PREPARED '${gid}'`);return;}
 if(!await ledgerExists(node,ref))throw Error('COMMIT_STATUS_UNCERTAIN');
}
async function rollback(tx){
 await rollbackParticipant(tx.source_node||tx.source_region,tx.gid_source,tx.id+':OUT');
 await rollbackParticipant(tx.destination_node||tx.destination_region,tx.gid_destination,tx.id+':IN');
 const status=tx.fail_status||'REJECTED';
 await upd(tx.id,{status,decision:status==='PENDING'?null:'ROLLBACK',prepared_source:false,prepared_destination:false,gid_source:null,gid_destination:null,next_at:new Date(Date.now()+retryDelayMs(tx.attempts||1))});
}
async function commit(tx){
 await upd(tx.id,{status:'COMMITTING'});
 await commitParticipant(tx.source_node||tx.source_region,tx.gid_source,tx.id+':OUT');
 await upd(tx.id,{committed_source:true});
 await commitParticipant(tx.destination_node||tx.destination_region,tx.gid_destination,tx.id+':IN');
 await upd(tx.id,{committed_destination:true});
 // Os dois COMMIT PREPARED foram confirmados; a disponibilidade das réplicas
 // não faz parte da decisão 2PC e não deve atrasar o estado COMPLETED.
 await upd(tx.id,{status:'COMPLETED',last_error:null});
 await audit('TRANSFER_COMMITTED',tx.actor_id,{id:tx.id,from:tx.payload.from,to:tx.payload.to}).catch(e=>console.error('audit:',e.message));
}
export async function processTransfer(id){
 const lock=await coordinator.connect();
 try{
  await lock.query('SELECT pg_advisory_lock(hashtext($1))',[id]);let tx=await read(id);if(!tx)return null;
  if(['COMPLETED','REJECTED'].includes(tx.status))return tx;
  if(tx.status==='FAILOVER_PROCESSING'){
   try{
    await finalizeFallback(tx);
   }catch(e){
    const attempts=tx.attempts+1;
    const definitive=isDefinitiveFailure(e);
    await upd(id,{attempts,status:definitive?'REJECTED':'FAILOVER_PROCESSING',
     decision:definitive?'ROLLBACK':null,last_error:e.message,
     next_at:new Date(Date.now()+retryDelayMs(attempts))});
   }
   return read(id);
  }
  if(['COMMIT_DECIDED','COMMITTING'].includes(tx.status)){
   try{await commit(tx);}catch(e){await upd(id,{status:'COMMITTING',last_error:e.message,next_at:new Date(Date.now()+retryDelayMs(tx.attempts))});}return read(id);
  }
  if(tx.status==='PREPARING'){
   // Após reinício, uma preparação incompleta é anulada antes de uma nova tentativa.
   await upd(id,{status:'ROLLBACK_DECIDED',decision:'ROLLBACK',fail_status:'PENDING',last_error:'PREPARATION_INTERRUPTED'});tx=await read(id);
  }
  if(tx.status==='ROLLBACK_DECIDED'){
   try{await rollback(tx);}catch(e){await upd(id,{last_error:e.message,next_at:new Date(Date.now()+retryDelayMs(tx.attempts))});}return read(id);
  }
  try{
   const sourceRoute=await resolveRegion(tx.source_region);
   const destinationRoute=await resolveRegion(tx.destination_region);
   const sourceNode=sourceRoute.node,destinationNode=destinationRoute.node;
   await upd(id,{source_node:sourceNode,destination_node:destinationNode});
   tx=await read(id);
   if(sourceRoute.fallback||destinationRoute.fallback) {
    // Elege um executor uma única vez, copia as contas ANTES de permitir a escrita
    // e fixa-o na transacção para recuperação idempotente.
    const failoverNode=await selectFallbackNode(tx);
    await upd(id,{status:'FAILOVER_PROCESSING',source_node:failoverNode,destination_node:failoverNode,attempts:tx.attempts+1,last_error:null});
    tx=await read(id);
    try{await finalizeFallback(tx);}catch(e){
      const definitive=isDefinitiveFailure(e);
      await upd(id,{status:definitive?'REJECTED':'FAILOVER_PROCESSING',
       decision:definitive?'ROLLBACK':null,last_error:e.message,
       next_at:new Date(Date.now()+retryDelayMs(tx.attempts))});
    }
    return read(id);
   }
   await partnerValidate(tx);
   const p=tx.payload,sourceAmount=convert(p.amount,p.currency,p.source_currency,p.rates),targetAmount=convert(sourceAmount,p.source_currency,p.target_currency,p.rates);
   if(cents(sourceAmount)===0n||cents(targetAmount)===0n)throw fail('AMOUNT_TOO_SMALL');
   const attempt=tx.attempts+1,gidSuffix=tx.id.replaceAll('-','');const a=`gss_${gidSuffix}_s_${attempt}`,b=`gss_${gidSuffix}_d_${attempt}`;
   await upd(id,{status:'PREPARING',decision:null,attempts:attempt,gid_source:a,gid_destination:b,prepared_source:false,prepared_destination:false,committed_source:false,committed_destination:false,last_error:null,payload:{...p,source_amount:sourceAmount,target_amount:targetAmount}});
   tx=await read(id);
   await prepare(sourceNode,a,tx,'OUT',sourceAmount,p.amount,p.currency);await upd(id,{prepared_source:true});
   await prepare(destinationNode,b,tx,'IN',targetAmount,sourceAmount,p.source_currency);await upd(id,{prepared_destination:true});
   await upd(id,{status:'COMMIT_DECIDED',decision:'COMMIT'});tx=await read(id);
   try{await commit(tx);}catch(e){await upd(id,{status:'COMMITTING',last_error:e.message,next_at:new Date(Date.now()+retryDelayMs(tx.attempts||1))});}
  }catch(e){
   const fresh=await read(id);const temporary=isTemporary(e);
   if(fresh.status==='PREPARING'){
    await upd(id,{status:'ROLLBACK_DECIDED',decision:'ROLLBACK',fail_status:temporary?'PENDING':'REJECTED',last_error:e.message,next_at:new Date(Date.now()+retryDelayMs(tx.attempts||1))});
    try{await rollback(await read(id));}catch(rollbackError){await upd(id,{last_error:rollbackError.message,next_at:new Date(Date.now()+retryDelayMs(tx.attempts||1))});}
   }else {
    const attempts=Math.max(fresh.attempts||0,tx.attempts||0)+1;
    await upd(id,{attempts,status:temporary?'PENDING':'REJECTED',decision:temporary?null:'ROLLBACK',
      last_error:e.message,next_at:new Date(Date.now()+retryDelayMs(attempts))});
   }
  }
  return read(id);
 }finally{await lock.query('SELECT pg_advisory_unlock(hashtext($1))',[id]).catch(()=>{});lock.release();}
}
export async function enqueueTransfer({from,to,sourceRegion,destinationRegion,amount,currency,sourceCurrency,targetCurrency,rates,description,actor,key,partnerBankId=null,partnerCountry=null}){
 if(!key)throw fail('IDEMPOTENCY_KEY_REQUIRED');
 const payload={from,to,amount,currency,source_currency:sourceCurrency,target_currency:targetCurrency,rates,description,
  partner_bank_id:partnerBankId,partner_country:partnerCountry};
 const hash=digest({payload,actor,sourceRegion,destinationRegion}),id=crypto.randomUUID();
 const r=await coordinator.query("INSERT INTO distributed_transactions(id,idem_key,payload_hash,actor_id,source_region,destination_region,payload,status) VALUES($1,$2,$3,$4,$5,$6,$7,'PENDING') ON CONFLICT(idem_key) DO NOTHING RETURNING *",[id,key,hash,actor,sourceRegion,destinationRegion,payload]);
 let tx=r.rows[0];
 if(!tx){tx=(await coordinator.query('SELECT * FROM distributed_transactions WHERE idem_key=$1',[key])).rows[0];if(tx.payload_hash!==hash)throw fail('IDEMPOTENCY_CONFLICT',409);}
 else await processTransfer(id);
 return read(tx.id);
}
export async function pendingTransfers(){const r=await coordinator.query("SELECT id FROM distributed_transactions WHERE (status IN('PENDING','PREPARING','ROLLBACK_DECIDED','COMMIT_DECIDED','COMMITTING','FAILOVER_PROCESSING') AND next_at<=NOW()) ORDER BY created_at LIMIT 10");for(const x of r.rows)await processTransfer(x.id).catch(e=>console.error('2pc-worker:',e.message));}
