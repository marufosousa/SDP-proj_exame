import pg from 'pg';
import fs from 'node:fs';
import dotenv from 'dotenv';import {coordinatorPoolSize} from './pool-policy.js';
dotenv.config();

const ssl=process.env.PG_SSL==='true'
  ? {ca:fs.readFileSync(process.env.PG_CA_FILE,'utf8'),rejectUnauthorized:true}
  : false;
const pool=(url,max=Number(process.env.PG_POOL_MAX||3))=>new pg.Pool({
  connectionString:url,
  max,
  connectionTimeoutMillis:2000,
  idleTimeoutMillis:15000,
  ssl
});

export const coordinator=pool(process.env.DATABASE_URL,coordinatorPoolSize(process.env.PG_COORD_POOL_MAX));
export const regions={
  AFRICA:pool(process.env.AFRICA_DATABASE_URL),
  EUROPE:pool(process.env.EUROPE_DATABASE_URL),
  AMERICA:pool(process.env.AMERICA_DATABASE_URL),
  ASIA:pool(process.env.ASIA_DATABASE_URL)
};
for(const p of [coordinator,...Object.values(regions)]) p.on('error',e=>console.error('PostgreSQL idle pool:',e.message));

export const isTemporary=e=>Boolean(e?.temporary)||
  ['ECONNREFUSED','ECONNRESET','ETIMEDOUT','EHOSTUNREACH','57P01','57P02','57P03','08001','08006','REGION_MAINTENANCE','PARTNER_UNAVAILABLE','REGION_REPLICA_UNAVAILABLE'].includes(e?.code)||
  /connection terminated|timeout expired|no pg_hba/i.test(e?.message||'');

const offlineUntil = new Map();
export async function regionAvailable(region) {
  // Um nó físico parado não necessita de um novo timeout TCP em cada consulta.
  // Cache curta; ao religar volta a ser testado automaticamente.
  if ((offlineUntil.get(region)||0)>Date.now()) {
    const err=Error(`REGION_RECENTLY_OFFLINE:${region}`);err.code='REGION_REPLICA_UNAVAILABLE';throw err;
  }
  if(region!=='ASIA') {
    const m=await coordinator.query('SELECT enabled FROM maintenance WHERE region=$1',[region]);
    if(m.rows[0]?.enabled) {
      const err=Error(`${region} em manutenção`);
      err.code='REGION_MAINTENANCE';
      throw err;
    }
  }
  try { await regions[region].query('SELECT 1');offlineUntil.delete(region); }
  catch(e) { offlineUntil.set(region,Date.now()+4000);throw e; }
}

async function copyRegionData(from,to,region) {
  if(from===to) return {accounts:0,ledger:0};
  const ids=(await coordinator.query('SELECT id FROM account_directory WHERE region=$1',[region])).rows.map(x=>x.id);
  if(!ids.length) return {accounts:0,ledger:0};
  const source=await regions[from].connect();let accounts,ledger,cards;
  // Snapshot único e coerente: contas e movimentos são capturados na mesma versão.
  try {
    await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    accounts=(await source.query('SELECT * FROM accounts WHERE id=ANY($1::uuid[])',[ids])).rows;
    ledger=(await source.query('SELECT * FROM ledger WHERE account_id=ANY($1::uuid[])',[ids])).rows;
    cards=(await source.query('SELECT * FROM cards WHERE account_id=ANY($1::uuid[])',[ids])).rows;
    await source.query('COMMIT');
  }catch(e){await source.query('ROLLBACK').catch(()=>{});throw e;}
  finally{source.release();}
  // A réplica nunca recebe uma actualização parcial por erro a meio da cópia.
  const target=await regions[to].connect();
  try {
    await target.query('BEGIN');
    for(const a of accounts) await target.query(
      `INSERT INTO accounts(id,account_number,owner_id,owner_email,holder_name,country,currency,balance,status,bank_id,created_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT(id) DO UPDATE SET account_number=EXCLUDED.account_number,owner_id=EXCLUDED.owner_id,
       owner_email=EXCLUDED.owner_email,holder_name=EXCLUDED.holder_name,country=EXCLUDED.country,
       currency=EXCLUDED.currency,balance=EXCLUDED.balance,status=EXCLUDED.status,bank_id=EXCLUDED.bank_id`,
      [a.id,a.account_number,a.owner_id,a.owner_email,a.holder_name,a.country,a.currency,a.balance,a.status,a.bank_id,a.created_at]
    );
    for(const x of ledger) await target.query(
      `INSERT INTO ledger(id,operation_id,account_id,kind,amount,currency,source_amount,source_currency,fx_rate,reference,integrity_payload,integrity_hash,description,created_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT(reference) DO NOTHING`,
      [x.id,x.operation_id,x.account_id,x.kind,x.amount,x.currency,x.source_amount,x.source_currency,x.fx_rate,x.reference,x.integrity_payload,x.integrity_hash,x.description,x.created_at]
    );
    for(const c of cards) await target.query(
      `INSERT INTO cards(id,account_id,last_four,status,created_at) VALUES($1,$2,$3,$4,$5)
       ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,last_four=EXCLUDED.last_four`,
      [c.id,c.account_id,c.last_four,c.status,c.created_at]
    );
    await target.query('COMMIT');
    return {accounts:accounts.length,ledger:ledger.length};
  }catch(e){await target.query('ROLLBACK').catch(()=>{});throw e;}
  finally{target.release();}
}

export async function replicateRegionData(region,sourceNode=region) {
  if(region==='ASIA') return;
  const lock=await coordinator.connect();
  try {
    await lock.query('SELECT pg_advisory_lock(hashtext($1))',[`mirror:${region}`]);
    await regions[sourceNode].query('SELECT 1');
    const success=[];
    for(const target of Object.keys(regions)) {
      if(target===sourceNode) continue;
      try {
        const copied=await copyRegionData(sourceNode,target,region);
        await lock.query(
          `INSERT INTO replication_status(region,target_node,source_node,accounts,ledger,updated_at)
           VALUES($1,$2,$3,$4,$5,NOW())
           ON CONFLICT(region,target_node) DO UPDATE SET source_node=EXCLUDED.source_node,
           accounts=EXCLUDED.accounts,ledger=EXCLUDED.ledger,updated_at=NOW()`,
          [region,target,sourceNode,copied.accounts,copied.ledger]
        );
        success.push(target);
      } catch(e) { console.error(`replicação ${region}: ${sourceNode} -> ${target}:`,e.message); }
    }
    // Uma transacção já confirmada não pode ficar artificialmente PENDING
    // apenas porque não há uma segunda réplica para copiar. O estado é degradado
    // e o administrador deve ser alertado do risco de perda ao falhar o último nó.
    if(!success.length) console.error(`ALERTA: ${region} sem réplicas disponíveis; dados confirmados apenas em ${sourceNode}`);
    return {region,sourceNode,replicas:success,degraded:success.length===0};
  } finally {
    await lock.query('SELECT pg_advisory_unlock(hashtext($1))',[`mirror:${region}`]).catch(()=>{});
    lock.release();
  }
}

// Cópia dirigida a um executor escolhido. Não utiliza um nó de reserva fixo.
// A mesma exclusão consultiva usada na replicação completa impede cópias concorrentes
// e conserva o estado por região no coordenador.
export async function ensureRegionReplica(region, sourceNode, targetNode) {
  if(sourceNode===targetNode) {
    await regions[targetNode].query('SELECT 1');
    return {region,sourceNode,targetNode,current:true};
  }
  const lock=await coordinator.connect();
  try {
    await lock.query('SELECT pg_advisory_lock(hashtext($1))',[`mirror:${region}`]);
    const copied=await copyRegionData(sourceNode,targetNode,region);
    await lock.query(
      `INSERT INTO replication_status(region,target_node,source_node,accounts,ledger,updated_at)
       VALUES($1,$2,$3,$4,$5,NOW())
       ON CONFLICT(region,target_node) DO UPDATE SET source_node=EXCLUDED.source_node,
       accounts=EXCLUDED.accounts,ledger=EXCLUDED.ledger,updated_at=NOW()`,
      [region,targetNode,sourceNode,copied.accounts,copied.ledger]
    );
    return {region,sourceNode,targetNode,current:true,...copied};
  } finally {
    await lock.query('SELECT pg_advisory_unlock(hashtext($1))',[`mirror:${region}`]).catch(()=>{});
    lock.release();
  }
}

async function restoreRegionFromNode(region,sourceNode) {
  await regions[sourceNode].query('SELECT 1');
  await copyRegionData(sourceNode,region,region);
}

export async function resolveRegion(region) {
  if(!regions[region]) throw Error(`REGION_UNKNOWN:${region}`);
  if(region==='ASIA') {
    await regions.ASIA.query('SELECT 1');
    return {pool:regions.ASIA,node:'ASIA',fallback:false};
  }
  try {
    await regionAvailable(region);
    const state=(await coordinator.query('SELECT active,active_node FROM failover_state WHERE region=$1',[region])).rows[0];
    if(state?.active && state.active_node && state.active_node!==region) {
      await restoreRegionFromNode(region,state.active_node);
      await coordinator.query('UPDATE failover_state SET active=FALSE,active_node=NULL,updated_at=NOW() WHERE region=$1',[region]);
    }
    return {pool:regions[region],node:region,fallback:false};
  } catch(primaryError) {
    const state=(await coordinator.query('SELECT active,active_node FROM failover_state WHERE region=$1',[region])).rows[0];
    // Preferências distintas por região para não concentrar o failover na Ásia.
    // O destino só é escolhido se existir réplica registada e estiver acessível.
    const preference={AFRICA:['EUROPE','ASIA','AMERICA'],
      EUROPE:['AMERICA','ASIA','AFRICA'],AMERICA:['ASIA','AFRICA','EUROPE']};
    const candidates=[state?.active_node,...(preference[region]||Object.keys(regions))]
      .filter((x,i,a)=>x&&x!==region&&a.indexOf(x)===i);
    for(const candidate of candidates) {
      try {
        await regionAvailable(candidate);
        const replicated=(await coordinator.query('SELECT 1 FROM replication_status WHERE region=$1 AND target_node=$2',[region,candidate])).rowCount>0;
        if(!replicated && candidate!==state?.active_node)continue;
        if(!state?.active) {
          // Último snapshot possível se a falha for uma manutenção lógica.
          try { await copyRegionData(region,candidate,region); } catch {}
        }
        await coordinator.query(
          `INSERT INTO failover_state(region,active,active_node,last_error,updated_at)
           VALUES($1,TRUE,$2,$3,NOW())
           ON CONFLICT(region) DO UPDATE SET active=TRUE,active_node=EXCLUDED.active_node,last_error=EXCLUDED.last_error,updated_at=NOW()`,
          [region,candidate,String(primaryError.message||primaryError).slice(0,500)]
        );
        return {pool:regions[candidate],node:candidate,fallback:true};
      } catch {}
    }
    throw primaryError;
  }
}

export async function synchronizeAllRegions() {
  // Só um dos dois processos API efectua a ronda de replicação.
  // try_lock não bloqueia pagamentos e transacções à espera de um worker rival.
  const holder=await coordinator.connect();let taken=false;
  try {
    taken=Boolean((await holder.query("SELECT pg_try_advisory_lock(hashtext('meridian:background-sync')) AS acquired")).rows[0]?.acquired);
    if(!taken)return {skipped:true};
    for(const region of ['AFRICA','EUROPE','AMERICA']) {
      try {
        const route=await resolveRegion(region);
        await replicateRegionData(region,route.node);
      } catch(e) { console.error(`sincronização ${region}:`,e.message); }
    }
    return {skipped:false};
  } finally {
    if(taken)await holder.query("SELECT pg_advisory_unlock(hashtext('meridian:background-sync'))").catch(()=>{});
    holder.release();
  }
}

export async function rates() {
  const r=await coordinator.query('SELECT currency,mzn_per_unit FROM fx_rates');
  return Object.fromEntries(r.rows.map(x=>[x.currency.trim(),String(x.mzn_per_unit)]));
}
