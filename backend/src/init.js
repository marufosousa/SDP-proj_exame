import dotenv from 'dotenv';dotenv.config();
import bcrypt from 'bcryptjs';import {coordinator,regions,replicateRegionData} from './db.js';import {coordinatorSql,regionSql} from './schema.js';import {defaultRates} from './money.js';import {sign} from './audit.js';import crypto from 'node:crypto';import {PARTNER_BANKS} from './partners.js';
await coordinator.query(coordinatorSql);for(const pool of Object.values(regions))await pool.query(regionSql);
// Actualização sem apagar volumes nem transacções anteriores ao nome ASIA.
await coordinator.query("UPDATE failover_state SET active_node='ASIA' WHERE active_node='CHINA'");
await coordinator.query("UPDATE replication_status SET target_node='ASIA' WHERE target_node='CHINA'");
await coordinator.query("UPDATE replication_status SET source_node='ASIA' WHERE source_node='CHINA'");
await coordinator.query("UPDATE distributed_transactions SET source_node='ASIA' WHERE source_node='CHINA'");
await coordinator.query("UPDATE distributed_transactions SET destination_node='ASIA' WHERE destination_node='CHINA'");
// Actualiza apenas o prefixo das contas próprias existentes, sem alterar UUID, saldo ou lançamentos.
await coordinator.query("UPDATE account_directory SET account_number='BMR-'||substring(account_number from 5) WHERE account_number LIKE 'GSS-%' AND bank_id IS NULL");
for(const pool of Object.values(regions))await pool.query("UPDATE accounts SET account_number='BMR-'||substring(account_number from 5) WHERE account_number LIKE 'GSS-%' AND bank_id IS NULL");
const users=[['00000000-0000-4000-8000-000000000101','admin@globalscale.test','Administrador Meridian','Admin123!','ADMIN'],['00000000-0000-4000-8000-000000000102','teller@globalscale.test','Operador Balcão','Teller123!','TELLER'],['00000000-0000-4000-8000-000000000103','customer@globalscale.test','Cliente Meridian','Customer123!','CUSTOMER']];
for(const [id,email,name,pwd,role] of users)await coordinator.query('INSERT INTO app_users(id,email,full_name,password_hash,role) VALUES($1,$2,$3,$4,$5) ON CONFLICT(email) DO NOTHING',[id,email,name,await bcrypt.hash(pwd,10),role]);
for(const [currency,v] of Object.entries(defaultRates))await coordinator.query('INSERT INTO fx_rates(currency,mzn_per_unit) VALUES($1,$2) ON CONFLICT(currency) DO NOTHING',[currency,v]);
const samples=[['10000000-0000-4000-8000-000000000001','BMR-MZ-0001','AFRICA','MZN','50000.00','MZ'],['10000000-0000-4000-8000-000000000002','BMR-ZA-0002','AFRICA','ZAR','2500.00','ZA'],['10000000-0000-4000-8000-000000000003','BMR-PT-0003','EUROPE','EUR','1200.00','PT'],['10000000-0000-4000-8000-000000000004','BMR-GB-0004','EUROPE','GBP','500.00','GB'],['10000000-0000-4000-8000-000000000005','BMR-MZ-0005','AFRICA','USD','300.00','MZ'],['10000000-0000-4000-8000-000000000006','BMR-US-0006','AMERICA','USD','1800.00','US']];
for(const [id,number,region,currency,balance,country] of samples){
 await coordinator.query("INSERT INTO account_directory(id,account_number,owner_id,owner_email,holder_name,country,region,currency,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'ACTIVE') ON CONFLICT(id) DO NOTHING",[id,number,users[2][0],users[2][1],users[2][2],country,region,currency]);
 await regions[region].query('INSERT INTO accounts(id,account_number,owner_id,owner_email,holder_name,country,currency,balance) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING',[id,number,users[2][0],users[2][1],users[2][2],country,currency,balance]);
 const payload={account:id,kind:'OPENING',amount:balance,currency};await regions[region].query("INSERT INTO ledger(id,operation_id,account_id,kind,amount,currency,source_amount,source_currency,fx_rate,reference,integrity_payload,integrity_hash,description) VALUES($1,$2,$3,'OPENING',$4,$5,$4,$5,1,$6,$7,$8,'Saldo de demonstração') ON CONFLICT(reference) DO NOTHING",[crypto.randomUUID(),id,id,balance,currency,`seed:${id}`,payload,sign(payload)]);
}

// Cada banco parceiro tem duas contas simuladas alojadas no nó da sua região.
// Não são bancos reais nem novos servidores; usam os mesmos mecanismos LOCAL_TRANSFER/2PC.
function stableUuid(text){const h=crypto.createHash('sha256').update(text).digest('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;}
for(const bank of PARTNER_BANKS){
 await coordinator.query('INSERT INTO partner_banks(id,name,country,region,currency) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name',[bank.id,bank.name,bank.country,bank.region,bank.currency]);
 for(let i=1;i<=2;i++){
  const id=stableUuid(`meridian:bank:${bank.id}:account:${i}`);
  const number=`BP-${bank.id}-${String(i).padStart(4,'0')}`;
  const name=i===1?'Cliente Empresarial':'Cliente Particular';
  const email=`partner-${bank.id.toLowerCase()}-${i}@meridian.invalid`;
  const balance=i===1?'35000.00':'12500.00';
  await coordinator.query("INSERT INTO account_directory(id,account_number,owner_id,owner_email,holder_name,country,region,currency,status,bank_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'ACTIVE',$9) ON CONFLICT(id) DO UPDATE SET bank_id=EXCLUDED.bank_id",[id,number,users[0][0],email,name,bank.country,bank.region,bank.currency,bank.id]);
  await regions[bank.region].query("INSERT INTO accounts(id,account_number,owner_id,owner_email,holder_name,country,currency,balance,bank_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(id) DO UPDATE SET bank_id=EXCLUDED.bank_id",[id,number,users[0][0],email,name,bank.country,bank.currency,balance,bank.id]);
  const payload={account:id,kind:'OPENING',amount:balance,currency:bank.currency};
  await regions[bank.region].query("INSERT INTO ledger(id,operation_id,account_id,kind,amount,currency,source_amount,source_currency,fx_rate,reference,integrity_payload,integrity_hash,description) VALUES($1,$2,$3,'OPENING',$4,$5,$4,$5,1,$6,$7,$8,'Saldo inicial de banco parceiro') ON CONFLICT(reference) DO NOTHING",[crypto.randomUUID(),id,id,balance,bank.currency,`seed:${id}`,payload,sign(payload)]);
 }
}

// Mantém cópia de continuidade no nó ASIA para os dados das regiões de negócio.
for(const region of ['AFRICA','EUROPE','AMERICA']) await replicateRegionData(region);
console.log('Banco Meridian: bases, bancos parceiros e cópias de continuidade inicializados.');await Promise.all([coordinator.end(),...Object.values(regions).map(p=>p.end())]);
