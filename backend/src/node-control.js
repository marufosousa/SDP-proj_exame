import crypto from 'node:crypto';

const base=process.env.NODE_CONTROL_URL||'';
const secret=process.env.NODE_CONTROL_SECRET||process.env.HMAC_SECRET||'';
export const nodeControlEnabled=Boolean(base&&secret);

async function request(path,body){
 if(!nodeControlEnabled) throw Object.assign(Error('NODE_CONTROL_UNAVAILABLE'),{status:503,code:'NODE_CONTROL_UNAVAILABLE'});
 const raw=body===undefined?'':JSON.stringify(body),timestamp=String(Math.floor(Date.now()/1000));
 const signature=crypto.createHmac('sha256',secret).update(timestamp+'\n'+raw).digest('hex');
 let response;
 try{response=await fetch(base+path,{method:body===undefined?'GET':'POST',body:body===undefined?undefined:raw,
  headers:{'X-Timestamp':timestamp,'X-Signature':signature,'Content-Type':'application/json'},signal:AbortSignal.timeout(20000)});}
 catch {throw Object.assign(Error('NODE_CONTROL_UNREACHABLE'),{status:503,code:'NODE_CONTROL_UNREACHABLE'});}
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw Object.assign(Error(data.error||'NODE_CONTROL_FAILED'),{status:response.status===403?503:response.status,code:'NODE_CONTROL_FAILED'});
 return data;
}
export const physicalNodes=()=>request('/status');
export const setPhysicalNode=(node,running)=>request('/power',{node,running});
