import dotenv from 'dotenv';dotenv.config();
import express from 'express';import https from 'node:https';import fs from 'node:fs';import cors from 'cors';import helmet from 'helmet';import bcrypt from 'bcryptjs';import crypto from 'node:crypto';
import {coordinator,regions,regionAvailable,resolveRegion,replicateRegionData,synchronizeAllRegions,rates} from './db.js';import {auth,allow,tokenFor} from './auth.js';import {audit,verifyAudit,sign,stable} from './audit.js';
import {convert,CURRENCIES,cents} from './money.js';import {enqueue,processOperation,pendingOperations,fail} from './operations.js';import {enqueueTransfer,processTransfer,pendingTransfers} from './transfers.js';import {PARTNER_BANKS} from './partners.js';import {partnerReceipts,partnerHealth} from './interoperability.js';import {approvalPolicy} from './policy.js';import jwt from 'jsonwebtoken';import {nodeControlEnabled,physicalNodes,setPhysicalNode} from './node-control.js';
const app=express();app.disable('x-powered-by');app.use(helmet({contentSecurityPolicy:false}));app.use(cors({origin:true}));app.use(express.json({limit:'64kb'}));
const asyncRoute=f=>(req,res,next)=>Promise.resolve(f(req,res,next)).catch(next);
const node=process.env.NODE_ID||'api-mac',port=Number(process.env.PORT||3000);
const regionsList=['AFRICA','EUROPE','AMERICA'];
const countries=[{code:'MZ',name:'Moçambique',region:'AFRICA',currency:'MZN'},{code:'ZA',name:'África do Sul',region:'AFRICA',currency:'ZAR'},{code:'PT',name:'Portugal',region:'EUROPE',currency:'EUR'},{code:'GB',name:'Reino Unido',region:'EUROPE',currency:'GBP'},{code:'DE',name:'Alemanha',region:'EUROPE',currency:'EUR'},{code:'FR',name:'França',region:'EUROPE',currency:'EUR'},{code:'US',name:'Estados Unidos',region:'AMERICA',currency:'USD'}];
const validAmount=x=>{try{return cents(x)>0n;}catch{return false;}};
const idem=req=>req.get('Idempotency-Key')||req.body?.idempotency_key;
const statusPayload=op=>({id:op.id,status:op.status,region:op.region,kind:op.kind,result:op.response,error:op.last_error});
// A validação por account_number é feita separadamente (UUID inválidos são texto).
async function account(ref){const r=await coordinator.query('SELECT * FROM account_directory WHERE id::text=$1 OR account_number=$1',[String(ref)]);if(!r.rowCount)throw fail('ACCOUNT_NOT_FOUND',404);return r.rows[0];}
function mayAccess(a,user){if(!['ADMIN','TELLER'].includes(user.role)&&a.owner_id!==user.sub)throw fail('FORBIDDEN',403);}
function ensureAccount(a){if(a.status!=='ACTIVE')throw fail('ACCOUNT_UNAVAILABLE',409);}
async function snapshot(){
 const nodes={coordinator:'ONLINE'};
 try{await coordinator.query('SELECT 1');}catch{nodes.coordinator='OFFLINE';}
 for(const k of [...regionsList,'ASIA']){try{await regionAvailable(k);nodes[k]='ONLINE';}catch{nodes[k]='OFFLINE';}}
 const fallback=(await coordinator.query('SELECT region,active_node FROM failover_state WHERE active=TRUE')).rows;
 const continuity=regionsList.every(k=>nodes[k]==='ONLINE'||fallback.some(x=>x.region===k&&nodes[x.active_node]==='ONLINE'));
 return {node,nodes,fallback,status:nodes.coordinator==='ONLINE'&&continuity?'ONLINE':'DEGRADED'};
}
app.get('/api/health',asyncRoute(async(req,res)=>{
 const state=await snapshot();
 // Não revelar topologia, endereços ou nós ao cliente final.
 let staff=false;
 try{const bearer=(req.get('Authorization')||'').replace(/^Bearer /,'');
  const payload=jwt.verify(bearer,process.env.JWT_SECRET,{issuer:'global-scale',algorithms:['HS256']});
  staff=payload.role==='ADMIN';
 }catch{}
 res.json(staff?state:{status:state.status});
}));
app.get('/api/instance',auth,allow('ADMIN'),(req,res)=>res.json({node}));
app.get('/api/countries',(req,res)=>res.json(countries));
app.get('/api/banks',auth,allow('ADMIN','TELLER'),(req,res)=>res.json(PARTNER_BANKS));
app.get('/api/transfer/banks',auth,(req,res)=>res.json(PARTNER_BANKS.map(({id,name,country,region,currency})=>({id,name,country,region,currency}))));
app.get('/api/transfer/recipients',auth,asyncRoute(async(req,res)=>{
 const r=await coordinator.query("SELECT d.id,d.account_number,d.holder_name,d.country,d.region,d.currency,d.bank_id,b.name AS bank_name FROM account_directory d JOIN partner_banks b ON b.id=d.bank_id WHERE d.status='ACTIVE' ORDER BY b.country,b.name,d.account_number");
 res.json(r.rows);
}));
app.get('/api/partner/accounts',auth,allow('ADMIN','TELLER'),asyncRoute(async(req,res)=>{
 const r=await coordinator.query("SELECT d.id,d.account_number,d.holder_name,d.country,d.region,d.currency,d.status,d.bank_id,b.name AS bank_name FROM account_directory d JOIN partner_banks b ON b.id=d.bank_id WHERE d.status='ACTIVE' ORDER BY b.country,b.name,d.account_number");
 res.json(r.rows);
}));
app.post('/api/auth/login',asyncRoute(async(req,res)=>{
 const {email,password}=req.body||{};const q=await coordinator.query('SELECT * FROM app_users WHERE email=$1',[String(email||'').toLowerCase()]);
 if(!q.rowCount||!await bcrypt.compare(String(password||''),q.rows[0].password_hash))throw fail('INVALID_CREDENTIALS',401);
 const u=q.rows[0];await audit('USER_LOGIN',u.id,{email:u.email}).catch(()=>{});
 res.json({token:tokenFor(u),user:{id:u.id,email:u.email,name:u.full_name,role:u.role,country:u.country}});
}));
app.post('/api/auth/register',asyncRoute(async(req,res)=>{
 const {full_name,email,password,country='MZ'}=req.body||{};
 if(!full_name||String(full_name).length<3||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email||''))||String(password||'').length<8)throw fail('INVALID_REGISTRATION');
 if(!countries.some(x=>x.code===country))throw fail('COUNTRY_INVALID');
 const id=crypto.randomUUID();const r=await coordinator.query('INSERT INTO app_users(id,email,full_name,password_hash,role,country) VALUES($1,$2,$3,$4,\'CUSTOMER\',$5) ON CONFLICT(email) DO NOTHING RETURNING *',[id,String(email).toLowerCase(),full_name,await bcrypt.hash(password,10),country]);
 if(!r.rowCount)throw fail('EMAIL_EXISTS',409);const u=r.rows[0];await audit('USER_REGISTERED',u.id,{email:u.email}).catch(()=>{});
 res.status(201).json({token:tokenFor(u),user:{id:u.id,email:u.email,name:u.full_name,role:u.role,country:u.country}});
}));
app.get('/api/me',auth,(req,res)=>res.json(req.user));
app.get('/api/rates',auth,asyncRoute(async(req,res)=>res.json((await coordinator.query('SELECT * FROM fx_rates ORDER BY currency')).rows)));
app.get('/api/fx/quote',auth,asyncRoute(async(req,res)=>{
 const from=await account(req.query.from_account),to=await account(req.query.to_account);
 mayAccess(from,req.user);ensureAccount(from);ensureAccount(to);
 const amount=String(req.query.amount||''),currency=String(req.query.currency||from.currency).trim().toUpperCase();
 if(!validAmount(amount)||!CURRENCIES.includes(currency))throw fail('INVALID_FX_QUOTE');
 const fx=await rates(),debit=convert(amount,currency,from.currency.trim(),fx),credit=convert(debit,from.currency.trim(),to.currency.trim(),fx);
 if(cents(debit)===0n||cents(credit)===0n)throw fail('AMOUNT_TOO_SMALL');
 res.json({amount,currency,debit,debit_currency:from.currency.trim(),credit,credit_currency:to.currency.trim(),
  source_account:from.account_number,destination_account:to.account_number,rate_snapshot:fx,
  note:'Cotação indicativa; a taxa é fixada no registo da transferência.'});
}));
app.put('/api/admin/rates/:currency',auth,allow('ADMIN'),asyncRoute(async(req,res)=>{
 const c=req.params.currency.toUpperCase(),v=String(req.body?.mzn_per_unit||'');if(!CURRENCIES.includes(c)||!/^(0|[1-9]\d{0,10})(\.\d{1,8})?$/.test(v)||Number(v)<=0||(c==='MZN'&&Number(v)!==1))throw fail('INVALID_RATE');
 await coordinator.query('INSERT INTO fx_rates(currency,mzn_per_unit) VALUES($1,$2) ON CONFLICT(currency) DO UPDATE SET mzn_per_unit=EXCLUDED.mzn_per_unit,updated_at=NOW()',[c,v]);await audit('RATE_UPDATED',req.user.sub,{currency:c,value:v}).catch(()=>{});res.json({currency:c,mzn_per_unit:v});
}));
app.get('/api/accounts',auth,asyncRoute(async(req,res)=>{
 const staff=req.user.role!=='CUSTOMER';const dir=(await coordinator.query(staff?"SELECT d.*,COALESCE(b.name,'Banco Meridian') AS bank_name FROM account_directory d LEFT JOIN partner_banks b ON b.id=d.bank_id ORDER BY d.created_at DESC LIMIT 250":"SELECT d.*,COALESCE(b.name,'Banco Meridian') AS bank_name FROM account_directory d LEFT JOIN partner_banks b ON b.id=d.bank_id WHERE d.owner_id=$1 AND d.bank_id IS NULL ORDER BY d.created_at DESC LIMIT 200",staff?[]:[req.user.sub])).rows;
 const fx=await rates(),result=[];
 for(const a of dir){let balance=null,local_status='OFFLINE';const display_currency=a.region==='AFRICA'?'MZN':a.region==='AMERICA'?'USD':'EUR';let display_balance=null;
  let execution_node=null;
  try{const route=await resolveRegion(a.region);execution_node=route.node;const r=await route.pool.query('SELECT balance,status FROM accounts WHERE id=$1',[a.id]);if(r.rowCount){balance=String(r.rows[0].balance);local_status=r.rows[0].status;display_balance=convert(balance,a.currency.trim(),display_currency,fx);}else local_status='NOT_CREATED';}catch{}
  result.push({...a,balance,local_status,execution_node:req.user.role==='ADMIN'?execution_node:null,display_currency,display_balance});
 }
 res.json(result);
}));
async function createAccount(req,res){
 const {owner_email,holder_name,country,region,currency,opening_balance='0.00'}=req.body||{},key=idem(req);
 if(!key)throw fail('IDEMPOTENCY_KEY_REQUIRED');
 if(!countries.some(x=>x.code===country&&x.region===region)||!regionsList.includes(region)||!CURRENCIES.includes(currency)||!/^\d+(\.\d{1,2})?$/.test(String(opening_balance)))throw fail('INVALID_ACCOUNT');
 const q=await coordinator.query('SELECT * FROM app_users WHERE email=$1',[String(owner_email||'').toLowerCase()]);if(!q.rowCount)throw fail('OWNER_NOT_FOUND',404);
 const owner=q.rows[0],h=crypto.createHash('sha256').update('open:'+key).digest('hex').slice(0,24);
 const id=`${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20).padEnd(12,'0')}`;
 const account_number=`BMR-${country}-${h.slice(0,10).toUpperCase()}`;
 const payload={id,account_number,owner_id:owner.id,owner_email:owner.email,holder_name:holder_name||owner.full_name,country,currency,opening_balance:String(opening_balance)};
 await coordinator.query("INSERT INTO account_directory(id,account_number,owner_id,owner_email,holder_name,country,region,currency,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'PENDING') ON CONFLICT(id) DO NOTHING",[id,account_number,owner.id,owner.email,payload.holder_name,country,region,currency]);
 const op=await enqueue({kind:'OPEN',region,actor:req.user.sub,payload,key});
 res.status(op.status==='COMPLETED'?201:202).json({...statusPayload(op),account_id:id,account_number});
}
app.post('/api/accounts',auth,allow('ADMIN','TELLER'),asyncRoute(createAccount));
app.get('/api/accounts/:id/balance',auth,asyncRoute(async(req,res)=>{
 const a=await account(req.params.id);mayAccess(a,req.user);const route=await resolveRegion(a.region);const r=await route.pool.query('SELECT balance,status FROM accounts WHERE id=$1',[a.id]);if(!r.rowCount)throw fail('ACCOUNT_NOT_CREATED',409);
 const fx=await rates(),display_currency=String(req.query.currency|| (a.region==='AFRICA'?'MZN':a.region==='AMERICA'?'USD':'EUR')).toUpperCase();if(!CURRENCIES.includes(display_currency))throw fail('CURRENCY_INVALID');
 res.json({account_id:a.id,balance:String(r.rows[0].balance),currency:a.currency.trim(),display_balance:convert(String(r.rows[0].balance),a.currency.trim(),display_currency,fx),display_currency,status:r.rows[0].status,execution_node:route.node});
}));
async function financial(req,res,kind){
 const a=await account(req.body?.account_id);if(a.bank_id)throw fail('PARTNER_ACCOUNT_READ_ONLY',403);mayAccess(a,req.user);ensureAccount(a);
 const {amount,currency=a.currency.trim(),description=''}=req.body||{},code=String(currency).toUpperCase();
 if(!validAmount(amount)||!CURRENCIES.includes(code))throw fail('INVALID_AMOUNT');
 const fx=await rates();const p={account:a.id,amount:String(amount),currency:code,rates:fx,description};
 if(kind==='PAYMENT'){
  const b=await coordinator.query('SELECT * FROM beneficiaries WHERE id=$1 AND owner_id=$2',[req.body?.beneficiary_id,req.user.sub]);if(!b.rowCount)throw fail('BENEFICIARY_NOT_FOUND',404);
  p.description='Pagamento demonstrativo — '+b.rows[0].display_name;
 }
 const op=await enqueue({kind,region:a.region,actor:req.user.sub,payload:p,key:idem(req)});
 res.status(op.status==='COMPLETED'?200:202).json(statusPayload(op));
}
app.post('/api/deposits',auth,allow('ADMIN','TELLER'),asyncRoute(async(req,res)=>financial(req,res,'DEPOSIT')));
app.post('/api/withdrawals',auth,allow('ADMIN','TELLER'),asyncRoute(async(req,res)=>financial(req,res,'WITHDRAW')));
async function transferFunds(req,res,{from,to,amount,currency,description=''}){
 if(!from||!to||String(from)===String(to)||!validAmount(amount))throw fail('INVALID_TRANSFER');
 const a=await account(from),b=await account(to);
 if(a.bank_id)throw fail('PARTNER_SOURCE_NOT_ALLOWED',403);
 mayAccess(a,req.user);ensureAccount(a);ensureAccount(b);
 const code=String(currency||a.currency).trim().toUpperCase();
 if(!CURRENCIES.includes(code))throw fail('INVALID_CURRENCY');
 const fx=await rates();
 const partner={partner_bank_id:b.bank_id||null,partner_country:b.bank_id?b.country:null,target_currency:b.currency.trim()};
 if(a.region===b.region){
  const op=await enqueue({kind:'LOCAL_TRANSFER',region:a.region,actor:req.user.sub,key:idem(req),
   payload:{from:a.id,to:b.id,amount:String(amount),currency:code,rates:fx,description,...partner}});
  return res.status(op.status==='COMPLETED'?200:202).json(statusPayload(op));
 }
 const tx=await enqueueTransfer({from:a.id,to:b.id,sourceRegion:a.region,destinationRegion:b.region,
  amount:String(amount),currency:code,sourceCurrency:a.currency.trim(),targetCurrency:b.currency.trim(),
  rates:fx,description,actor:req.user.sub,key:idem(req),partnerBankId:partner.partner_bank_id,
  partnerCountry:partner.partner_country});
 res.status(tx.status==='COMPLETED'?200:202).json({id:tx.id,status:tx.status,decision:tx.decision,
  source_region:a.region,destination_region:b.region,source_node:tx.source_node,destination_node:tx.destination_node,
  last_error:tx.last_error,source_amount:tx.payload.source_amount,target_amount:tx.payload.target_amount,
  source_currency:a.currency.trim(),target_currency:b.currency.trim()});
}
app.post('/api/transfers',auth,allow('ADMIN','TELLER'),asyncRoute(async(req,res)=>transferFunds(req,res,req.body||{})));
async function settlePayment(req,res){
 // Um pagamento deve ter conta beneficiária existente e crédito comprovável.
 const b=(await coordinator.query('SELECT * FROM beneficiaries WHERE id=$1 AND owner_id=$2',
  [req.body?.beneficiary_id,req.user.sub])).rows[0];
 if(!b)throw fail('BENEFICIARY_NOT_FOUND',404);
 const destination=(await coordinator.query('SELECT d.*,pb.name AS bank_name FROM account_directory d LEFT JOIN partner_banks pb ON pb.id=d.bank_id WHERE d.account_number=$1',
  [b.account_reference])).rows[0];
 if(!destination||!destination.bank_id||destination.bank_name!==b.bank_name||destination.region!==b.region)
  throw fail('BENEFICIARY_NOT_SETTLEABLE',422);
 return transferFunds(req,res,{from:req.body?.account_id,to:destination.id,
  amount:req.body?.amount,currency:req.body?.currency,description:`Pagamento: ${b.display_name}`});
}
app.post('/api/payments',auth,allow('ADMIN','TELLER'),asyncRoute(settlePayment));
// Pedidos do cliente. Nenhum movimento é executado antes de uma aprovação do pessoal autorizado.
const requestKinds=new Set(['OPEN','DEPOSIT','WITHDRAW','TRANSFER','PAYMENT']);
async function validateClientRequest(req,kind,payload){
 if(!requestKinds.has(kind))throw fail('REQUEST_KIND_INVALID');
 if(kind==='OPEN'){
  const country=String(payload.country||req.user.country||'MZ');
  const found=countries.find(c=>c.code===country);
  if(!found)throw fail('COUNTRY_INVALID');
  const currency=String(payload.currency||found.currency).trim().toUpperCase();
  if(!CURRENCIES.includes(currency))throw fail('INVALID_CURRENCY');
  if(payload.opening_balance!==undefined && Number(payload.opening_balance)!==0)throw fail('OPENING_BALANCE_MUST_BE_ZERO');
  return {owner_email:req.user.email,holder_name:req.user.name,country,region:found.region,currency,opening_balance:'0.00'};
 }
 if(kind==='DEPOSIT'||kind==='WITHDRAW'){
  const a=await account(payload.account_id);mayAccess(a,req.user);ensureAccount(a);
  if(a.bank_id||!validAmount(payload.amount))throw fail('INVALID_AMOUNT');
  const currency=String(payload.currency||a.currency).trim().toUpperCase();
  if(!CURRENCIES.includes(currency))throw fail('INVALID_CURRENCY');
  return {account_id:a.id,amount:String(payload.amount),currency,description:String(payload.description||'').slice(0,120)};
 }
 if(kind==='TRANSFER'){
  if(!validAmount(payload.amount)||!payload.from||!payload.to||payload.from===payload.to)throw fail('INVALID_TRANSFER');
  const from=await account(payload.from),to=await account(payload.to);
  mayAccess(from,req.user);ensureAccount(from);ensureAccount(to);
  if(from.bank_id)throw fail('PARTNER_SOURCE_NOT_ALLOWED',403);
  const currency=String(payload.currency||from.currency).trim().toUpperCase();
  if(!CURRENCIES.includes(currency))throw fail('INVALID_CURRENCY');
  return {from:from.id,to:to.id,amount:String(payload.amount),currency,description:String(payload.description||'').slice(0,120)};
 }
 if(!validAmount(payload.amount))throw fail('INVALID_AMOUNT');
 const from=await account(payload.account_id);mayAccess(from,req.user);ensureAccount(from);
 const ben=(await coordinator.query('SELECT * FROM beneficiaries WHERE id=$1 AND owner_id=$2',[payload.beneficiary_id,req.user.sub])).rows[0];
 if(!ben)throw fail('BENEFICIARY_NOT_FOUND',404);
 const currency=String(payload.currency||from.currency).trim().toUpperCase();
 if(!CURRENCIES.includes(currency))throw fail('INVALID_CURRENCY');
 return {account_id:from.id,beneficiary_id:ben.id,amount:String(payload.amount),currency};
}
app.post('/api/requests',auth,allow('CUSTOMER'),asyncRoute(async(req,res)=>{
 const kind=String(req.body?.kind||'').toUpperCase();
 const payload=await validateClientRequest(req,kind,req.body?.payload||{});
 const key=idem(req);if(!key||String(key).length>160)throw fail('IDEMPOTENCY_KEY_REQUIRED');
 const hash=crypto.createHash('sha256').update(stable({kind,payload,actor:req.user.sub})).digest('hex');
 const r=await coordinator.query("INSERT INTO client_requests(id,idem_key,payload_hash,actor_id,kind,payload) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(idem_key) DO NOTHING RETURNING *",[crypto.randomUUID(),key,hash,req.user.sub,kind,payload]);
 const record=r.rows[0]||(await coordinator.query('SELECT * FROM client_requests WHERE idem_key=$1',[key])).rows[0];
 if(record.payload_hash!==hash||record.actor_id!==req.user.sub)throw fail('IDEMPOTENCY_CONFLICT',409);
 if(r.rowCount)await audit('CLIENT_REQUEST_SUBMITTED',req.user.sub,{id:record.id,kind}).catch(()=>{});
 // Pagamentos e transferências da mesma região não requerem decisão humana.
 // A política é aplicada aqui na API, não apenas no frontend.
 let destinationRegion=null, sourceRegion=null;
 if(kind==='TRANSFER'){
  const [source,destination]=await Promise.all([account(payload.from),account(payload.to)]);
  sourceRegion=source.region;destinationRegion=destination.region;
 }
 const policy=approvalPolicy(kind,sourceRegion,destinationRegion);
 if(policy==='AUTO' && record.status==='PENDING_APPROVAL'){
  const claimed=await coordinator.query("UPDATE client_requests SET status='APPROVING',updated_at=NOW() WHERE id=$1 AND status='PENDING_APPROVAL' RETURNING *",[record.id]);
  if(claimed.rowCount){
   try{
    const execution=await executeApprovedRequest({...claimed.rows[0],requester_email:req.user.email,requester_name:req.user.name});
    await coordinator.query("UPDATE client_requests SET status='APPROVED',operation_id=$2,updated_at=NOW(),last_error=NULL WHERE id=$1",[record.id,execution.id]);
    await audit('CLIENT_REQUEST_AUTO_EXECUTED',req.user.sub,{request:record.id,operation:execution.id}).catch(()=>{});
    return res.status(execution.status==='COMPLETED'?200:202).json({id:record.id,kind,status:'APPROVED',execution_status:execution.status,operation_id:execution.id,approval_required:false});
   }catch(error){
    await coordinator.query("UPDATE client_requests SET status='PENDING_APPROVAL',last_error=$2,updated_at=NOW() WHERE id=$1",[record.id,error.message]);
    throw error;
   }
  }
 }
 const fresh=(await coordinator.query('SELECT * FROM client_requests WHERE id=$1',[record.id])).rows[0];
 res.status(202).json({id:fresh.id,kind:fresh.kind,status:fresh.status,created_at:fresh.created_at,approval_required:policy==='MANUAL'});
}));
app.get('/api/requests',auth,asyncRoute(async(req,res)=>{
 const staff=req.user.role==='ADMIN'||req.user.role==='TELLER';
 const r=await coordinator.query(staff?
  "SELECT r.*,u.full_name AS requester_name,u.email AS requester_email,o.status AS local_status,t.status AS transfer_status FROM client_requests r JOIN app_users u ON u.id=r.actor_id LEFT JOIN operations o ON o.id=r.operation_id LEFT JOIN distributed_transactions t ON t.id=r.operation_id ORDER BY r.created_at DESC LIMIT 250":
  "SELECT r.id,r.kind,r.payload,r.status,r.operation_id,r.review_note,r.created_at,r.reviewed_at,o.status AS local_status,t.status AS transfer_status FROM client_requests r LEFT JOIN operations o ON o.id=r.operation_id LEFT JOIN distributed_transactions t ON t.id=r.operation_id WHERE r.actor_id=$1 ORDER BY r.created_at DESC LIMIT 100",staff?[]:[req.user.sub]);
 res.json(r.rows.map(row=>({...row,execution_status:row.local_status||row.transfer_status||null})));
}));
async function executeApprovedRequest(r){
 const fake={body:r.payload,user:{sub:r.actor_id,role:'CUSTOMER',email:r.requester_email,name:r.requester_name},get(name){return name==='Idempotency-Key'?`approval:${r.id}`:''}};
 let response;
 const fakeResponse={status(){return this;},json(value){response=value;return this;}};
 if(r.kind==='OPEN')await createAccount(fake,fakeResponse);
 else if(r.kind==='DEPOSIT'||r.kind==='WITHDRAW')await financial(fake,fakeResponse,r.kind);
 else if(r.kind==='TRANSFER')await transferFunds(fake,fakeResponse,r.payload);
 else if(r.kind==='PAYMENT')await settlePayment(fake,fakeResponse);
 else throw fail('REQUEST_KIND_INVALID');
 if(!response?.id)throw fail('APPROVAL_EXECUTION_INVALID',500);
 return response;
}
app.post('/api/requests/:id/decision',auth,allow('ADMIN','TELLER'),asyncRoute(async(req,res)=>{
 const decision=String(req.body?.decision||'').toUpperCase();
 if(!['APPROVE','REJECT'].includes(decision))throw fail('DECISION_INVALID');
 const note=String(req.body?.note||'').slice(0,240);
 if(decision==='REJECT'){
  const r=await coordinator.query("UPDATE client_requests SET status='REJECTED',reviewed_by=$2,review_note=$3,reviewed_at=NOW(),updated_at=NOW() WHERE id=$1 AND status='PENDING_APPROVAL' RETURNING *",[req.params.id,req.user.sub,note]);
  if(!r.rowCount)throw fail('REQUEST_ALREADY_REVIEWED',409);
  await audit('CLIENT_REQUEST_REJECTED',req.user.sub,{request:r.rows[0].id}).catch(()=>{});
  return res.json({id:r.rows[0].id,status:'REJECTED'});
 }
 const r=await coordinator.query("UPDATE client_requests SET status='APPROVING',reviewed_by=$2,review_note=$3,reviewed_at=NOW(),updated_at=NOW(),last_error=NULL WHERE id=$1 AND (status='PENDING_APPROVAL' OR (status='APPROVING' AND updated_at<NOW()-INTERVAL '60 seconds')) RETURNING *",[req.params.id,req.user.sub,note]);
 if(!r.rowCount)throw fail('REQUEST_ALREADY_REVIEWED',409);
 const row=r.rows[0];
 try{
  const execution=await executeApprovedRequest(row);
  await coordinator.query("UPDATE client_requests SET status='APPROVED',operation_id=$2,updated_at=NOW(),last_error=NULL WHERE id=$1",[row.id,execution.id]);
  await audit('CLIENT_REQUEST_APPROVED',req.user.sub,{request:row.id,operation:execution.id}).catch(()=>{});
  res.json({id:row.id,status:'APPROVED',operation_id:execution.id,execution_status:execution.status});
 }catch(error){
  await coordinator.query("UPDATE client_requests SET status='PENDING_APPROVAL',last_error=$2,updated_at=NOW() WHERE id=$1 AND status='APPROVING'",[row.id,error.message]);
  throw error;
 }
}));
app.get('/api/operations/:id',auth,asyncRoute(async(req,res)=>{
 let o=(await coordinator.query('SELECT * FROM operations WHERE id=$1',[req.params.id])).rows[0];if(!o)o=(await coordinator.query('SELECT * FROM distributed_transactions WHERE id=$1',[req.params.id])).rows[0];if(!o)throw fail('OPERATION_NOT_FOUND',404);if(req.user.role==='CUSTOMER'&&o.actor_id!==req.user.sub)throw fail('FORBIDDEN',403);res.json(req.user.role==='ADMIN'?o:{id:o.id,status:o.status,kind:o.kind,last_error:o.last_error});
}));
app.get('/api/history',auth,asyncRoute(async(req,res)=>{
 const dir=(await coordinator.query(req.user.role==='CUSTOMER'?"SELECT id,region,bank_id,country,account_number FROM account_directory WHERE owner_id=$1 AND bank_id IS NULL":'SELECT id,region,bank_id,country,account_number FROM account_directory',req.user.role==='CUSTOMER'?[req.user.sub]:[])).rows;
 const ledger=[];for(const a of dir){try{const route=await resolveRegion(a.region);const q=await route.pool.query('SELECT * FROM ledger WHERE account_id=$1 ORDER BY created_at DESC LIMIT 80',[a.id]);ledger.push(...q.rows.map(x=>({...x,region:a.region,country:a.country,bank_id:a.bank_id,account_number:a.account_number,execution_node:req.user.role==='ADMIN'?route.node:null})));}catch{}}
 const bankNames=Object.fromEntries(PARTNER_BANKS.map(b=>[b.id,b.name]));for(const row of ledger)row.bank_name=bankNames[row.bank_id]||'Banco Meridian';
 ledger.sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));res.json(ledger.slice(0,250));
}));
app.get('/api/transactions',auth,asyncRoute(async(req,res)=>{
 const staff=req.user.role!=='CUSTOMER';
 const op=await coordinator.query(staff?
  'SELECT id,kind,region,status,last_error,created_at,attempts,payload,response FROM operations ORDER BY created_at DESC LIMIT 150':
  'SELECT id,kind,region,status,last_error,created_at,attempts,payload,response FROM operations WHERE actor_id=$1 ORDER BY created_at DESC LIMIT 150',staff?[]:[req.user.sub]);
 const tx=await coordinator.query(staff?
  'SELECT id,status,last_error,created_at,attempts,source_region,destination_region,source_node,destination_node,payload,decision FROM distributed_transactions ORDER BY created_at DESC LIMIT 150':
  'SELECT id,status,last_error,created_at,attempts,source_region,destination_region,source_node,destination_node,payload,decision FROM distributed_transactions WHERE actor_id=$1 ORDER BY created_at DESC LIMIT 150',staff?[]:[req.user.sub]);
 const dirs=await coordinator.query('SELECT id,account_number,bank_id,country,region FROM account_directory');
 const directory=Object.fromEntries(dirs.rows.map(a=>[a.id,a]));
 const bankNames=Object.fromEntries(PARTNER_BANKS.map(b=>[b.id,b.name]));
 const fmt=(a)=>a?{account_number:a.account_number,country:a.country,region:a.region,bank_id:a.bank_id,bank_name:bankNames[a.bank_id]||'Banco Meridian'}:null;
 const entries=[...op.rows.map(o=>({...o,execution_node:o.response?.execution_node||o.region,source:fmt(directory[o.payload?.from||o.payload?.account]),destination:fmt(directory[o.payload?.to])})),
  ...tx.rows.map(o=>({...o,kind:'TRANSFER_2PC',region:o.source_region,execution_node:[o.source_node,o.destination_node].filter(Boolean).join(' → ')||`${o.source_region} → ${o.destination_region}`,source:fmt(directory[o.payload?.from]),destination:fmt(directory[o.payload?.to])}))];
 entries.sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));res.json(entries.slice(0,250).map(x=>req.user.role==='ADMIN'?x:{...x,execution_node:null,source_node:undefined,destination_node:undefined}));
}));
app.get('/api/beneficiaries',auth,asyncRoute(async(req,res)=>res.json((await coordinator.query('SELECT * FROM beneficiaries WHERE owner_id=$1 ORDER BY created_at DESC',[req.user.sub])).rows)));
app.post('/api/beneficiaries',auth,asyncRoute(async(req,res)=>{
 const {display_name,bank_name,account_reference,region='AFRICA',currency='MZN'}=req.body||{};if(!display_name||!bank_name||!account_reference||!regionsList.includes(region)||!CURRENCIES.includes(currency))throw fail('INVALID_BENEFICIARY');
 const q=await coordinator.query('INSERT INTO beneficiaries(id,owner_id,display_name,bank_name,account_reference,region,currency) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[crypto.randomUUID(),req.user.sub,display_name,bank_name,account_reference,region,currency]);res.status(201).json(q.rows[0]);
}));
app.get('/api/cards',auth,asyncRoute(async(req,res)=>{
 const dir=(await coordinator.query(req.user.role==='CUSTOMER'?"SELECT id,region,bank_id,country,account_number FROM account_directory WHERE owner_id=$1 AND bank_id IS NULL":'SELECT id,region,bank_id,country,account_number FROM account_directory',req.user.role==='CUSTOMER'?[req.user.sub]:[])).rows;const all=[];
 for(const a of dir){try{const route=await resolveRegion(a.region);const q=await route.pool.query('SELECT c.*,a.account_number FROM cards c JOIN accounts a ON a.id=c.account_id WHERE a.id=$1',[a.id]);all.push(...q.rows);}catch{}}
 res.json(all);
}));
app.post('/api/cards',auth,asyncRoute(async(req,res)=>{
 const a=await account(req.body?.account_id);if(a.bank_id)throw fail('PARTNER_ACCOUNT_READ_ONLY',403);mayAccess(a,req.user);ensureAccount(a);
 const route=await resolveRegion(a.region);
 const r=await route.pool.query("INSERT INTO cards(id,account_id,last_four,status) VALUES($1,$2,$3,'PENDING') RETURNING *",[crypto.randomUUID(),a.id,String(crypto.randomInt(0,10000)).padStart(4,'0')]);
 if(route.node!=='ASIA') await replicateRegionData(a.region,route.node).catch(()=>{});
 res.status(202).json({...r.rows[0],account_number:a.account_number,message:'Pedido de cartão enviado para aprovação.'});
}));
app.patch('/api/cards/:id',auth,asyncRoute(async(req,res)=>{
 const status=req.body?.status;
 if(!['ACTIVE','BLOCKED'].includes(status))throw fail('INVALID_CARD_STATUS');
 if(status==='ACTIVE'&&!['ADMIN','TELLER'].includes(req.user.role))throw fail('CARD_APPROVAL_REQUIRED',403);
 let found;
 for(const k of regionsList){
  try{
   const route=await resolveRegion(k);
   const q=await route.pool.query('UPDATE cards c SET status=$1 FROM accounts a WHERE c.account_id=a.id AND c.id=$2 AND ($3 OR a.owner_id=$4) RETURNING c.id,c.status',[status,req.params.id,['ADMIN','TELLER'].includes(req.user.role),req.user.sub]);
   if(q.rowCount){found=q.rows[0];if(route.node!=='ASIA')await replicateRegionData(k,route.node).catch(()=>{});break;}
  }catch{}
 }
 if(!found)throw fail('CARD_NOT_FOUND',404);
 res.json(found);
}));
app.get('/api/admin/cards/pending',auth,allow('ADMIN','TELLER'),asyncRoute(async(req,res)=>{
 const rows=[];
 const dir=(await coordinator.query("SELECT id,region,account_number,holder_name FROM account_directory WHERE bank_id IS NULL")).rows;
 for(const a of dir){try{const route=await resolveRegion(a.region);const q=await route.pool.query("SELECT c.id,c.last_four,c.status,c.created_at,a.account_number FROM cards c JOIN accounts a ON a.id=c.account_id WHERE c.account_id=$1 AND c.status='PENDING'",[a.id]);rows.push(...q.rows.map(x=>({...x,region:a.region,holder_name:a.holder_name})));}catch{}}
 res.json(rows);
}));
app.get('/api/admin/overview',auth,allow('ADMIN'),asyncRoute(async(req,res)=>{
 const a=await coordinator.query('SELECT COUNT(*)::int AS users FROM app_users'),b=await coordinator.query('SELECT COUNT(*)::int AS accounts FROM account_directory'),c=await coordinator.query("SELECT COUNT(*)::int AS pending FROM operations WHERE status='PENDING'"),d=await coordinator.query("SELECT COUNT(*)::int AS transfers FROM distributed_transactions");res.json({users:a.rows[0].users,accounts:b.rows[0].accounts,pending:c.rows[0].pending,transfers:d.rows[0].transfers,partner_banks:PARTNER_BANKS.length});
}));
app.get('/api/admin/pending',auth,allow('ADMIN'),asyncRoute(async(req,res)=>{
 const q=await coordinator.query("SELECT id,kind,region,status,attempts,last_error,created_at FROM operations WHERE status IN('PENDING','PROCESSING') ORDER BY created_at LIMIT 100");
 const t=await coordinator.query("SELECT id,'TRANSFER_2PC' AS kind,source_region AS region,status,attempts,last_error,created_at FROM distributed_transactions WHERE status NOT IN('COMPLETED','REJECTED') ORDER BY created_at LIMIT 100");res.json([...q.rows,...t.rows]);
}));
// O laboratório pode parar e iniciar containers físicos PostgreSQL pelo painel.
// O controlador NÃO é exposto à LAN e só aceita serviços regionais de uma lista fixa.
app.get('/api/admin/nodes',auth,allow('ADMIN'),asyncRoute(async(req,res)=>{
 if(!nodeControlEnabled)return res.json({enabled:false,nodes:{},message:'Controlo Docker indisponível neste modo.'});
 try{res.json({enabled:true,...await physicalNodes()});}
 catch(e){res.json({enabled:false,nodes:{},message:e.message});}
}));
app.post('/api/admin/nodes/:region/power',auth,allow('ADMIN'),asyncRoute(async(req,res)=>{
 const region=String(req.params.region||'').toUpperCase();
 const physicalNames=[...regionsList,'ASIA'];
 if(!physicalNames.includes(region))throw fail('NODE_INVALID');
 if(typeof req.body?.running!=='boolean')throw fail('RUNNING_REQUIRED');
 if(!nodeControlEnabled)throw fail('NODE_CONTROL_UNAVAILABLE',503);
 if(!req.body.running){
  // Nunca desligar o último nó. O coordenador e as APIs NÃO são afectados.
  const physical=await physicalNodes();
  const alive=physicalNames.filter(k=>physical.nodes[k]?.running===true);
  if(alive.length<=1&&alive.includes(region))throw fail('LAST_DATA_NODE_CANNOT_STOP',409);
  if(!alive.includes(region))throw fail('NODE_NOT_RUNNING',409);
  const other=alive.filter(x=>x!==region);
  // Não cortar uma decisão 2PC em curso neste nó.
  const critical=await coordinator.query("SELECT id FROM distributed_transactions WHERE status IN('PREPARING','COMMIT_DECIDED','COMMITTING') AND (source_region=$1 OR destination_region=$1 OR source_node=$1 OR destination_node=$1) LIMIT 1",[region]);
  if(critical.rowCount)throw fail('TWO_PHASE_COMMIT_IN_PROGRESS',409);
  // Todas as regiões devem ter pelo menos uma cópia actual noutro nó saudável.
  // Não existe uma dependência obrigatória da ASIA.
  const movements=[];
  for(const k of regionsList){
   const route=await resolveRegion(k);
   const mirror=await replicateRegionData(k,route.node);
   const candidates=[route.node,...mirror.replicas].filter(x=>x!==region&&other.includes(x));
   if(!candidates.length)throw fail('NO_CURRENT_REPLICA_FOR_'+k,503);
   movements.push({logical:k,owner:route.node,next:candidates[0]});
  }
  // Se estamos a desligar o executor actualmente eleito, escolher o nó já
  // sincronizado ANTES de o parar, mantendo informação de failover consistente.
  for(const m of movements){
   if(m.owner===region){
    await coordinator.query(
     "UPDATE failover_state SET active=TRUE,active_node=$2,last_error='FAILOVER_BY_ADMIN',updated_at=NOW() WHERE region=$1",
     [m.logical,m.next]
    );
   }
  }
 }
 const state=await setPhysicalNode(region,req.body.running);
 if(!req.body.running){
  try{
   for(const k of regionsList)await resolveRegion(k);
  }catch(e){
   await setPhysicalNode(region,true).catch(()=>{});
   throw fail('FAILOVER_NOT_AVAILABLE',503);
  }
 }
 await audit('DOCKER_NODE_POWER',req.user.sub,{node:region,running:req.body.running}).catch(()=>{});
 const after=await physicalNodes().catch(()=>({nodes:{}}));
 res.json({...state,nodes:after.nodes,kind:'physical',
  message:req.body.running?'Nó iniciado. Sincronização em curso.':'Apenas este nó foi parado. As restantes regiões continuam pelos nós disponíveis.'});
}));
app.post('/api/admin/replication/sync',auth,allow('ADMIN'),asyncRoute(async(req,res)=>{
 const results=[];
 for(const region of regionsList){
  try{const route=await resolveRegion(region);results.push(await replicateRegionData(region,route.node));}
  catch(e){results.push({region,error:e.message});}
 }
 await audit('REPLICATION_SYNC',req.user.sub,{results}).catch(()=>{});
 res.json({results,at:new Date().toISOString(),complete:results.every(x=>!x.error&&x.replicas.length>0)});
}));
// Consulta da base física: região lógica dos dados != nó PostgreSQL onde a cópia reside.
app.get('/api/admin/node-data',auth,allow('ADMIN'),asyncRoute(async(req,res)=>{
 const region=String(req.query.region||'AFRICA').toUpperCase();
 const physical=String(req.query.node||region).toUpperCase();
 const kind=String(req.query.table||'accounts').toLowerCase();
 const country=String(req.query.country||'').toUpperCase();
 const bank=String(req.query.bank||'');
 const search=String(req.query.search||'').slice(0,100).toLowerCase().trim();
 if(!regionsList.includes(region)||!regions[physical]||!['accounts','ledger','cards'].includes(kind))throw fail('DATA_FILTER_INVALID');
 if(country&&!countries.some(x=>x.code===country&&x.region===region))throw fail('COUNTRY_INVALID');
 const dir=(await coordinator.query(
  `SELECT d.id,d.account_number,d.holder_name,d.country,d.region,d.currency,d.bank_id,
          COALESCE(b.name,'Banco Meridian') AS bank_name FROM account_directory d
   LEFT JOIN partner_banks b ON b.id=d.bank_id
   WHERE d.region=$1 AND ($2='' OR d.country=$2)
         AND ($3='' OR COALESCE(d.bank_id,'MERIDIAN')=$3)
   ORDER BY d.account_number LIMIT 500`,[region,country,bank])).rows;
 const ids=dir.map(x=>x.id);
 const sql=kind==='accounts'?'SELECT id,account_number,holder_name,country,currency,balance,status,bank_id,created_at FROM accounts WHERE id=ANY($1::uuid[]) ORDER BY account_number LIMIT 200':
  kind==='ledger'?'SELECT id,account_id,kind,amount,currency,source_amount,source_currency,reference,description,created_at FROM ledger WHERE account_id=ANY($1::uuid[]) ORDER BY created_at DESC LIMIT 200':
  'SELECT id,account_id,last_four,status,created_at FROM cards WHERE account_id=ANY($1::uuid[]) ORDER BY created_at DESC LIMIT 200';
 let rows=[];
 try{rows=(await regions[physical].query(sql,[ids])).rows;}
 catch(e){if(isTemporary(e))return res.json({region,node:physical,table:kind,online:false,rows:[],count:0,error:'Nó físico indisponível'});throw e;}
 const byId=Object.fromEntries(dir.map(x=>[x.id,x]));
 rows=rows.map(x=>({...byId[kind==='accounts'?x.id:x.account_id],...x,region,physical_node:physical}));
 if(search)rows=rows.filter(x=>[x.account_number,x.holder_name,x.bank_name,x.reference,x.kind,x.description].some(v=>String(v||'').toLowerCase().includes(search)));
 res.json({region,node:physical,table:kind,online:true,count:rows.length,rows});
}));
app.post('/api/admin/regions/:region/maintenance',auth,allow('ADMIN'),asyncRoute(async(req,res)=>{
 const k=req.params.region.toUpperCase();if(!regionsList.includes(k))throw fail('REGION_INVALID');await coordinator.query('UPDATE maintenance SET enabled=$1 WHERE region=$2',[Boolean(req.body?.enabled),k]);await audit('MAINTENANCE_CHANGED',req.user.sub,{region:k,enabled:Boolean(req.body?.enabled)}).catch(()=>{});res.json({region:k,maintenance:Boolean(req.body?.enabled),mode:'logical'});
}));
app.patch('/api/admin/accounts/:id',auth,allow('ADMIN'),asyncRoute(async(req,res)=>{
 const a=await account(req.params.id),status=req.body?.status;if(!['ACTIVE','BLOCKED'].includes(status))throw fail('INVALID_ACCOUNT_STATUS');const op=await enqueue({kind:'STATUS',region:a.region,actor:req.user.sub,key:idem(req),payload:{account:a.id,status}});res.status(op.status==='COMPLETED'?200:202).json(statusPayload(op));
}));
app.get('/api/admin/audit/verify',auth,allow('ADMIN'),asyncRoute(async(req,res)=>res.json(await verifyAudit())));
app.get('/api/admin/replication',auth,allow('ADMIN'),asyncRoute(async(req,res)=>{
 const stored=(await coordinator.query('SELECT region,target_node,source_node,accounts,ledger,updated_at FROM replication_status ORDER BY region,target_node')).rows;
 const result=[];
 for(const region of regionsList){
  let primary='OFFLINE',owner=region;
  try{const route=await resolveRegion(region);owner=route.node;primary=route.fallback?'FAILOVER':'ONLINE';}catch{}
  const replicas=[];
  for(const target of Object.keys(regions)){
   if(target===owner)continue;
   const row=stored.find(x=>x.region===region&&x.target_node===target);
   let online=false;
   try{await regions[target].query('SELECT 1');online=true;}catch{}
   replicas.push({node:target,state:!online?'OFFLINE':row?'SYNC_RECORDED':'NOT_SYNCHRONIZED',
    accounts:row?.accounts??0,ledger:row?.ledger??0,last_sync:row?.updated_at??null});
  }
  result.push({region,owner,primary,replicas});
 }
 res.json(result);
}));
app.get('/api/admin/interoperability',auth,allow('ADMIN'),asyncRoute(async(req,res)=>{
 const [health,receipts]=await Promise.all([partnerHealth(),partnerReceipts()]);
 res.json({health,receipts});
}));
app.get('/api/admin/transfers',auth,allow('ADMIN'),asyncRoute(async(req,res)=>{
 const r=await coordinator.query(`SELECT id,source_region,destination_region,source_node,destination_node,
  status,decision,attempts,last_error,created_at,updated_at,next_at,
  prepared_source,prepared_destination,committed_source,committed_destination,
  gid_source,gid_destination,payload->>'amount' AS amount,payload->>'currency' AS currency,
  CASE WHEN decision='FAILOVER_COMMIT' OR status='FAILOVER_PROCESSING' THEN 'FAILOVER_ATOMICO'
       ELSE '2PC' END AS mode
  FROM distributed_transactions ORDER BY created_at DESC LIMIT 150`);
 res.json(r.rows);
}));
// Recuperar uma transferência aprovada sem voltar a debitá-la (idempotência do motor).
app.post('/api/admin/transfers/:id/retry',auth,allow('ADMIN'),asyncRoute(async(req,res)=>{
 const id=String(req.params.id||'');
 if(!/^[0-9a-f-]{36}$/i.test(id))throw fail('TRANSFER_ID_INVALID',400);
 const current=(await coordinator.query('SELECT status FROM distributed_transactions WHERE id=$1',[id])).rows[0];
 if(!current)throw fail('TRANSFER_NOT_FOUND',404);
 if(!['PENDING','FAILOVER_PROCESSING','ROLLBACK_DECIDED'].includes(current.status))
  throw fail('TRANSFER_NOT_RETRIABLE_IN_THIS_STATE',409);
 const tx=await processTransfer(id);
 await audit('TRANSFER_MANUAL_RETRY',req.user.sub,{id,status:tx.status}).catch(()=>{});
 res.status(tx.status==='COMPLETED'?200:202).json({id:tx.id,status:tx.status,
  source_node:tx.source_node,destination_node:tx.destination_node,last_error:tx.last_error});
}));
app.use((err,req,res,next)=>{console.error(node,err);res.status(err.status||500).json({error:err.code||'SERVER_ERROR',message:err.status?err.message:'Erro interno. Consulta os logs.'});});
const server=(process.env.API_TLS==='true'
 ? https.createServer({cert:fs.readFileSync(process.env.API_TLS_CERT),key:fs.readFileSync(process.env.API_TLS_KEY)},app)
 : app).listen(port,()=>console.log(`Banco Meridian ${node} ${process.env.API_TLS==='true'?'https':'http'}://localhost:${port}`));
let busy=false,lastSync=0;
const worker=setInterval(async()=>{
 if(busy)return;busy=true;
 try{
  await pendingOperations();await pendingTransfers();
  if(Date.now()-lastSync>30000){
   lastSync=Date.now();
   // Sincronização não pode bloquear fila de transacções.
   void synchronizeAllRegions().catch(e=>console.error('background-sync:',e.message));
  }
 }catch(e){console.error('worker:',e.message);}
 finally{busy=false;}
},Number(process.env.WORKER_INTERVAL_MS||3000));
const stop=()=>{clearInterval(worker);server.close(()=>Promise.all([coordinator.end(),...Object.values(regions).map(p=>p.end())]).then(()=>process.exit(0)));};
process.on('SIGINT',stop);process.on('SIGTERM',stop);
