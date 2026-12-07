import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

test('controlo físico não é activado sem endereço interno',async()=>{
 const old=process.env.NODE_CONTROL_URL;
 delete process.env.NODE_CONTROL_URL;
 const module=await import('../src/node-control.js?not-configured');
 assert.equal(module.nodeControlEnabled,false);
 if(old===undefined)delete process.env.NODE_CONTROL_URL;else process.env.NODE_CONTROL_URL=old;
});

test('controlo dos nós exige HMAC e aceita estado físico',async()=>{
 const original={url:process.env.NODE_CONTROL_URL,secret:process.env.NODE_CONTROL_SECRET,fetch:global.fetch};
 process.env.NODE_CONTROL_URL='http://node-control:8787';
 process.env.NODE_CONTROL_SECRET='node-test-local-secret';
 const calls=[];
 global.fetch=async (url,options)=>{
  const raw=options.body||'';
  const expected=crypto.createHmac('sha256',process.env.NODE_CONTROL_SECRET)
   .update(options.headers['X-Timestamp']+'\n'+raw).digest('hex');
  assert.equal(options.headers['X-Signature'],expected);
  calls.push({url,method:options.method,raw});
  return {ok:true,json:async()=>url.endsWith('/status')?{nodes:{AFRICA:{running:true}}}:{node:'AFRICA',running:false}};
 };
 try{
  const control=await import('../src/node-control.js?configured');
  assert.equal(control.nodeControlEnabled,true);
  assert.equal((await control.physicalNodes()).nodes.AFRICA.running,true);
  assert.equal((await control.setPhysicalNode('AFRICA',false)).running,false);
  assert.equal(calls[0].method,'GET');
  assert.equal(calls[1].method,'POST');
  assert.deepEqual(JSON.parse(calls[1].raw),{node:'AFRICA',running:false});
 }finally{
  global.fetch=original.fetch;
  if(original.url===undefined)delete process.env.NODE_CONTROL_URL;else process.env.NODE_CONTROL_URL=original.url;
  if(original.secret===undefined)delete process.env.NODE_CONTROL_SECRET;else process.env.NODE_CONTROL_SECRET=original.secret;
 }
});
