import crypto from 'node:crypto';
import https from 'node:https';
import fs from 'node:fs';
import jwt from 'jsonwebtoken';

// Validação do banco parceiro efectivamente executada por um serviço Python HTTPS.
// A moeda é convertida pelo core; o parceiro autoriza uma referência idempotente.
function serviceJwt() {
  return jwt.sign({role:'SERVICE', sub:'meridian-core'}, process.env.JWT_SECRET,
    {algorithm:'HS256', issuer:'meridian-core', audience:'meridian-partner', expiresIn:'60s'});
}
function requestPartner(path, method='GET', body=null) {
  const base=process.env.PARTNER_URL||'https://partner-python:8444';
  const url=new URL(path,base);
  if(url.protocol!=='https:') throw Object.assign(Error('PARTNER_HTTPS_REQUIRED'),{temporary:true});
  const caPath=process.env.PARTNER_CA_FILE||'/certs/ca.crt';
  const data=body===null?null:Buffer.from(JSON.stringify(body),'utf8');
  const headers={Authorization:`Bearer ${serviceJwt()}`};
  if(data) {
    headers['Content-Type']='application/json';headers['Content-Length']=data.length;
    headers['X-Meridian-Signature']='sha256='+crypto.createHmac('sha256',process.env.HMAC_SECRET).update(data).digest('hex');
  }
  return new Promise((resolve,reject)=>{
    const req=https.request(url,{method,ca:fs.readFileSync(caPath),rejectUnauthorized:true,timeout:3500,headers},res=>{
      let result='';
      res.on('data',chunk=>{result+=chunk;if(result.length>65536)res.destroy(Error('PARTNER_RESPONSE_TOO_LARGE'));});
      res.on('end',()=>{
        try{resolve({status:res.statusCode,body:JSON.parse(result)});}catch{reject(Error('PARTNER_INVALID_JSON'));}
      });
    });
    req.on('timeout',()=>req.destroy(Error('PARTNER_TIMEOUT')));
    req.on('error',reject);
    req.end(data||undefined);
  });
}
export async function authorizePartner({reference,from,to,bankId,country,region,amount,currency,targetCurrency}) {
  if(!bankId) return null;
  try {
    const response=await requestPartner('/validate-transfer','POST',{
      reference,source_account:from,destination_account:to,bank_id:bankId,
      destination_country:country,destination_region:region,
      amount:String(amount),currency,target_currency:targetCurrency
    });
    if(response.status===200 && response.body.accepted===true) return response.body;
    if([400,409,422].includes(response.status)) {
      const err=Error(response.body.reason||'PARTNER_REJECTED');err.code='PARTNER_REJECTED';err.status=422;throw err;
    }
    throw Error('PARTNER_NOT_AVAILABLE');
  } catch(e) {
    if(e.code==='PARTNER_REJECTED')throw e;
    const err=Error('PARTNER_UNAVAILABLE');err.code='PARTNER_UNAVAILABLE';err.temporary=true;throw err;
  }
}
export async function partnerReceipts(){
  const r=await requestPartner('/receipts');if(r.status!==200)throw Error('PARTNER_UNAVAILABLE');return r.body.receipts;
}
export async function partnerHealth(){
  const r=await requestPartner('/health');return r.body;
}
