import fs from 'node:fs/promises';import path from 'node:path';import crypto from 'node:crypto';import {coordinator} from './db.js';
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
export function stable(value){if(Array.isArray(value))return `[${value.map(stable).join(',')}]`;if(value&&typeof value==='object')return `{${Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',')}}`;return JSON.stringify(value);}
export const sign=x=>crypto.createHmac('sha256',process.env.HMAC_SECRET||process.env.JWT_SECRET).update(stable(x)).digest('hex');
export async function audit(kind,actor_id,payload={}){
 const c=await coordinator.connect();
 try{
   await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(20262026)');
   const p=await c.query('SELECT event_hash FROM audit_events ORDER BY at DESC,id DESC LIMIT 1');const previous=p.rows[0]?.event_hash||'GENESIS';
   const event={id:crypto.randomUUID(),at:new Date().toISOString(),actor_id,kind,payload};
   const eventHash=sha(previous+stable(event));
   await c.query('INSERT INTO audit_events(id,at,actor_id,kind,payload,previous_hash,event_hash) VALUES($1,$2,$3,$4,$5,$6,$7)',[event.id,event.at,event.actor_id,kind,payload,previous,eventHash]);
   await c.query('COMMIT');
   try{const dir=process.env.AUDIT_DIR||'./audit';await fs.mkdir(dir,{recursive:true});await fs.appendFile(path.join(dir,'events.jsonl'),JSON.stringify({...event,previous,event_hash:eventHash})+'\n');}catch(e){console.warn('Auditoria em ficheiro não disponível:',e.message);}
   return eventHash;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
export async function verifyAudit(){const r=await coordinator.query('SELECT * FROM audit_events ORDER BY at,id');let previous='GENESIS',valid=true;
 for(const row of r.rows){const event={id:row.id,at:row.at.toISOString(),actor_id:row.actor_id,kind:row.kind,payload:row.payload};const expected=sha(previous+stable(event));if(row.previous_hash!==previous||row.event_hash!==expected)valid=false;previous=row.event_hash;}
 return {valid,count:r.rowCount,last_hash:previous};}
