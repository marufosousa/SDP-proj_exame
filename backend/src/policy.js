// Regras para pedidos de clientes do Banco Meridian.
// Para transferências, a região é a região lógica da conta, não o nó físico disponível.
export function approvalPolicy(kind,sourceRegion=null,destinationRegion=null){
 const type=String(kind||'').toUpperCase();
 if(type==='PAYMENT')return 'AUTO';
 if(type==='TRANSFER'){
  if(!sourceRegion||!destinationRegion)throw Error('REGION_REQUIRED');
  return sourceRegion===destinationRegion?'AUTO':'MANUAL';
 }
 if(['OPEN','DEPOSIT','WITHDRAW'].includes(type))return 'MANUAL';
 throw Error('REQUEST_KIND_INVALID');
}
