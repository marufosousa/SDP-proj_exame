<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';

const token = ref(localStorage.getItem('gss_token') || '');
const user = ref(JSON.parse(localStorage.getItem('gss_user') || 'null'));
const authMode = ref('login');
const tab = ref('dashboard');
const loading = ref(false);
const notice = ref('');
const noticeError = ref(false);
const creds = ref({ email: '', password: '' });
const registration = ref({ full_name: '', email: '', password: '', country: 'MZ' });

const countries = ref([]);
const banks = ref([]);
const accounts = ref([]);
const partnerAccounts = ref([]);
const history = ref([]);
const transactions = ref([]);
const beneficiaries = ref([]);
const cards = ref([]);
const cardPending = ref([]);
const clientRequests = ref([]);
const rates = ref([]);
const pending = ref([]);
const distributed = ref([]);
const distributedError = ref('');
const replication = ref([]);
const interoperability = ref(null);
const physical = ref({enabled:false,nodes:{}});
const labFilter = ref({region:'AFRICA',node:'AFRICA',country:'',bank:'',table:'accounts',search:''});
const labData = ref({region:'AFRICA',node:'AFRICA',table:'accounts',online:true,count:0,rows:[]});
const labTransfer = ref({from:'',to:'',amount:'25.00',currency:'MZN'});
const labOpening = ref({owner_email:'',country:'MZ',currency:'MZN',opening_balance:'0.00'});
const testEvents = ref([]);
const labProof = ref(null);
const labOpeningProof = ref(null);
const syncing = ref(false);
const fxQuote = ref(null);
const health = ref(null);
const stats = ref(null);

const filter = ref({ region: '', country: '', bank: '', node: '', status: '', search: '' });
const transferMode = ref('partner');
const transferBank = ref('');
const transferCountry = ref('');
const transfer = ref({ from: '', to: '', amount: '', currency: 'MZN', description: '' });
const opening = ref({ owner_email: '', holder_name: '', country: 'MZ', region: 'AFRICA', currency: 'MZN', opening_balance: '0.00' });
const operation = ref({ account_id: '', amount: '', currency: 'MZN', description: '' });
const beneficiary = ref({ display_name: '', bank_name: '', account_reference: '', region: 'AFRICA', currency: 'MZN' });
const payment = ref({ account_id: '', beneficiary_id: '', amount: '', currency: 'MZN' });
const rateForm = ref({ currency: 'USD', mzn_per_unit: '63.50000000' });
const cardAccount = ref('');

const isAdmin = computed(() => user.value?.role === 'ADMIN');
const isStaff = computed(() => ['ADMIN', 'TELLER'].includes(user.value?.role));
const firstName = computed(() => (user.value?.name || 'Cliente').split(' ')[0]);
const ownAccounts = computed(() => accounts.value.filter(a => !a.bank_id));
const nav = [
  ['dashboard', 'Visão geral'], ['accounts', 'Contas'], ['transfer', 'Transferências'], ['payments', 'Pagamentos'], ['beneficiaries', 'Beneficiários'],
  ['banks', 'Rede bancária'], ['history', 'Movimentos'], ['transactions', 'Operações'], ['requests', 'Pedidos'],
  ['deposit', 'Depósitos'], ['withdraw', 'Levantamentos'], ['cards', 'Cartões'], ['admin', 'Administração'], ['lab', 'Nós e testes']
];
const title = computed(() => nav.find(x => x[0] === tab.value)?.[1] || 'Visão geral');
const currencies = ['MZN', 'USD', 'EUR', 'ZAR', 'GBP'];
const labCountries = computed(() => countries.value.filter(c => c.region === labFilter.value.region));
const labBanks = computed(() => banks.value.filter(b => b.region === labFilter.value.region && (!labFilter.value.country || b.country === labFilter.value.country)));
const regionLabel = r => ({ AFRICA: 'África', EUROPE: 'Europa', AMERICA: 'América' }[r] || r || '—');
const countryLabel = code => countries.value.find(c => c.code === code)?.name || code || '—';
const bankLabel = id => banks.value.find(b => b.id === id)?.name || 'Banco Meridian';
const nodeLabel = region => region === 'AFRICA' ? 'Nó África' : region === 'EUROPE' ? 'Nó Europa' : region === 'AMERICA' ? 'Nó América' : region === 'ASIA' ? 'Nó Ásia' : 'Serviço central';
const executionLabel = value => String(value||'—').split(' → ').map(nodeLabel).join(' → ');
const physicalState = key => {
 const value=physical.value?.nodes?.[key]?.running;
 return value===true?'ONLINE':value===false?'OFFLINE':'DESCONHECIDO';
};

const requestKindLabel = kind => ({OPEN:'Abertura de conta',DEPOSIT:'Depósito',WITHDRAW:'Levantamento',TRANSFER:'Transferência',PAYMENT:'Pagamento'}[kind] || kind);
const badgeClass = value => String(value || '').toLowerCase().replaceAll('_', '-');
const money = (amount, currency) => {
  if (amount === null || amount === undefined) return 'Indisponível';
  try { return new Intl.NumberFormat('pt-MZ', { style: 'currency', currency: String(currency || 'MZN').trim(), maximumFractionDigits: 2 }).format(Number(amount)); }
  catch { return `${amount} ${currency}`; }
};
const dateTime = value => value ? new Date(value).toLocaleString('pt-MZ') : '—';
const idem = () => crypto.randomUUID();
let toastTimeout, refreshTimer;

function notify(text, error = false) {
  notice.value = String(text); noticeError.value = error;
  clearTimeout(toastTimeout); toastTimeout = setTimeout(() => notice.value = '', 8500);
}
async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...options.headers };
  if (token.value) headers.Authorization = `Bearer ${token.value}`;
  const response = await fetch(`/api${path}`, { ...options, headers });
  const content = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(content.message || content.error || `Erro ${response.status}`);
  return content;
}
async function action(callback) {
  if (loading.value) return;
  loading.value = true;
  try { await callback(); }
  catch (error) { notify(error.message, true); }
  finally { loading.value = false; }
}
function setSession(data) {
  token.value = data.token; user.value = data.user;
  localStorage.setItem('gss_token', data.token);
  localStorage.setItem('gss_user', JSON.stringify(data.user));
  tab.value = 'dashboard';
}
async function login() {
  await action(async () => { setSession(await api('/auth/login', { method: 'POST', body: JSON.stringify(creds.value) })); await reload(); notify('Sessão iniciada com sucesso.'); });
}
async function register() {
  await action(async () => { setSession(await api('/auth/register', { method: 'POST', body: JSON.stringify(registration.value) })); await reload(); notify('Registo concluído.'); });
}
function logout() {
  token.value = ''; user.value = null; accounts.value = [];
  localStorage.removeItem('gss_token'); localStorage.removeItem('gss_user'); tab.value = 'dashboard';
}
async function reload(silent = false) {
  if (!token.value) return;
  const jobs = [
    ['accounts', '/accounts', accounts], ['history', '/history', history],
    ['transactions', '/transactions', transactions], ['beneficiaries', '/beneficiaries', beneficiaries],
    ['cards', '/cards', cards], ['requests', '/requests', clientRequests], ['rates', '/rates', rates], ['health', '/health', health]
  ];
  if (isStaff.value) jobs.push(['partnerAccounts', '/partner/accounts', partnerAccounts], ['banks', '/banks', banks]);
  else jobs.push(['partnerAccounts', '/transfer/recipients', partnerAccounts], ['banks', '/transfer/banks', banks]);
  if (isStaff.value) jobs.push(['cardPending', '/admin/cards/pending', cardPending]);
  if (isAdmin.value) jobs.push(['pending', '/admin/pending', pending], ['distributed', '/admin/transfers', distributed], ['stats', '/admin/overview', stats], ['replication', '/admin/replication', replication], ['interoperability', '/admin/interoperability', interoperability], ['physical', '/admin/nodes', physical]);
  const results = await Promise.allSettled(jobs.map(async ([, path, target]) => { target.value = await api(path); }));
  const transferJob=jobs.findIndex(([,path])=>path==='/admin/transfers');
  if(transferJob>=0)distributedError.value=results[transferJob].status==='rejected'
    ? String(results[transferJob].reason?.message||'Falha na consulta das transferências') : '';
  if (!silent && results.some(r => r.status === 'rejected')) notify('Alguns dados estão temporariamente indisponíveis.', true);
  const first = ownAccounts.value[0];
  if (first) {
    if (!operation.value.account_id) operation.value.account_id = first.id;
    if (!transfer.value.from) transfer.value.from = first.id;
    if (!payment.value.account_id) payment.value.account_id = first.id;
    if (!cardAccount.value) cardAccount.value = first.id;
    if (!labTransfer.value.from) labTransfer.value.from = ownAccounts.value.find(a => a.region === 'AFRICA')?.id || first.id;
    if (!labOpening.value.owner_email) labOpening.value.owner_email = first.owner_email || '';
    if (!labTransfer.value.to) labTransfer.value.to = partnerAccounts.value.find(a => a.region === 'AMERICA')?.id || partnerAccounts.value[0]?.id || '';
  }
}
const match = (x, includeStatus = true) => {
  if (filter.value.region && x.region !== filter.value.region) return false;
  if (filter.value.country && x.country !== filter.value.country) return false;
  if (filter.value.bank && String(x.bank_id || 'MERIDIAN') !== filter.value.bank) return false;
  if (filter.value.node && (x.execution_node || x.region) !== filter.value.node) return false;
  if (includeStatus && filter.value.status && ![x.status, x.local_status].includes(filter.value.status)) return false;
  const phrase = filter.value.search.trim().toLowerCase();
  if (phrase && ![x.account_number, x.holder_name, x.bank_name, x.description, x.kind, x.reference].some(v => String(v || '').toLowerCase().includes(phrase))) return false;
  return true;
};
const shownAccounts = computed(() => accounts.value.filter(a => match(a)));
const shownPartners = computed(() => partnerAccounts.value.filter(a => match(a)));
const shownBanks = computed(() => banks.value.filter(b =>
  (!filter.value.region || b.region === filter.value.region) &&
  (!filter.value.country || b.country === filter.value.country) &&
  (!filter.value.bank || b.id === filter.value.bank) &&
  (!filter.value.node || b.region === filter.value.node) &&
  (!filter.value.search || b.name.toLowerCase().includes(filter.value.search.toLowerCase()))
));
const shownHistory = computed(() => history.value.filter(h => match(h, false)));
const shownTransactions = computed(() => transactions.value.filter(t => {
  const r = t.source?.region || t.region;
  if (filter.value.region && r !== filter.value.region) return false;
  if (filter.value.node && !String(t.execution_node || r).split(' → ').includes(filter.value.node)) return false;
  if (filter.value.country && t.source?.country !== filter.value.country && t.destination?.country !== filter.value.country) return false;
  if (filter.value.bank && (t.source?.bank_id || 'MERIDIAN') !== filter.value.bank && (t.destination?.bank_id || 'MERIDIAN') !== filter.value.bank) return false;
  if (filter.value.status && t.status !== filter.value.status) return false;
  if (filter.value.search && ![t.id, t.kind, t.source?.account_number, t.destination?.account_number].some(x => String(x || '').toLowerCase().includes(filter.value.search.toLowerCase()))) return false;
  return true;
}));
const transferTargets = computed(() => transferMode.value === 'internal'
  ? ownAccounts.value.filter(a => a.id !== transfer.value.from)
  : partnerAccounts.value.filter(a => (!transferCountry.value || a.country === transferCountry.value) && (!transferBank.value || a.bank_id === transferBank.value)));
const bankOptions = computed(() => banks.value.filter(b => !transferCountry.value || b.country === transferCountry.value));
watch([() => transfer.value.from, () => transfer.value.to, () => transfer.value.amount, () => transfer.value.currency], () => { fxQuote.value=null; });
const accountCount = computed(() => ownAccounts.value.length);
const pendingCount = computed(() => transactions.value.filter(t => !['COMPLETED', 'REJECTED'].includes(t.status)).length + clientRequests.value.filter(r => r.status==='PENDING_APPROVAL').length);
const totalRegions = computed(() => Object.keys(health.value?.nodes || {}).filter(k => !['coordinator','ASIA'].includes(k)).length);

async function previewTransfer() {
  await action(async () => {
    if (!transfer.value.from || !transfer.value.to || !transfer.value.amount) throw new Error('Selecciona as contas e o montante.');
    const params = new URLSearchParams({
      from_account: transfer.value.from, to_account: transfer.value.to,
      amount: String(transfer.value.amount), currency: transfer.value.currency
    });
    fxQuote.value = await api(`/fx/quote?${params}`);
  });
}
async function submitCustomerRequest(kind,payload){
  const result=await api('/requests',{method:'POST',headers:{'Idempotency-Key':idem()},body:JSON.stringify({kind,payload})});
  notify(result.approval_required ? 'Pedido registado. Aguarda aprovação.' : `Operação enviada · ${result.execution_status || result.status}.`);
  await reload(true);tab.value='requests';
  return result;
}
async function decideRequest(request,decision){
  await action(async()=>{
    const result=await api(`/requests/${request.id}/decision`,{method:'POST',body:JSON.stringify({decision})});
    notify(decision==='REJECT'?'Pedido recusado.':`Pedido aprovado · ${result.execution_status||'PROCESSING'}.`);
    await reload(true);
  });
}
async function sendTransfer() {
  await action(async () => {
    if (!isStaff.value){ await submitCustomerRequest('TRANSFER',{...transfer.value});transfer.value.amount='';return; }
    const result = await api('/transfers', { method: 'POST', headers: { 'Idempotency-Key': idem() }, body: JSON.stringify(transfer.value) });
    notify(result.status === 'PENDING' ? 'Transferência recebida. Aguardará a recuperação do serviço necessário.' : `Transferência: ${result.status}.`);
    transfer.value.amount = ''; await reload(true); tab.value = 'transactions';
  });
}
async function sendAccount() {
  await action(async () => {
    const country = countries.value.find(c => c.code === opening.value.country);
    const payload = { ...opening.value, region: country?.region || opening.value.region };
    if (!isStaff.value){await submitCustomerRequest('OPEN',{country:payload.country,currency:payload.currency,opening_balance:'0.00'});return;}
    const result = await api('/accounts', { method: 'POST', headers: { 'Idempotency-Key': idem() }, body: JSON.stringify(payload) });
    notify(`Conta ${result.account_number}: ${result.status}`); await reload(true); tab.value = 'accounts';
  });
}
async function sendOperation(kind) {
  await action(async () => {
    if (!isStaff.value){await submitCustomerRequest(kind,{...operation.value});operation.value.amount='';return;}
    const route = kind === 'DEPOSIT' ? '/deposits' : '/withdrawals';
    const result = await api(route, { method: 'POST', headers: { 'Idempotency-Key': idem() }, body: JSON.stringify(operation.value) });
    notify(`${kind === 'DEPOSIT' ? 'Depósito' : 'Levantamento'}: ${result.status}`);
    operation.value.amount = ''; await reload(true);
  });
}
async function sendPayment() {
  await action(async () => {
    if (!isStaff.value){await submitCustomerRequest('PAYMENT',{...payment.value});payment.value.amount='';return;}
    const result = await api('/payments', { method: 'POST', headers: { 'Idempotency-Key': idem() }, body: JSON.stringify(payment.value) });
    notify(`Pagamento: ${result.status}`); payment.value.amount = ''; await reload(true);
  });
}
async function addBeneficiary() {
  await action(async () => { await api('/beneficiaries', { method: 'POST', body: JSON.stringify(beneficiary.value) }); notify('Beneficiário registado.'); await reload(true); });
}
async function addCard() {
  await action(async () => { await api('/cards', { method: 'POST', body: JSON.stringify({ account_id: cardAccount.value }) }); notify('Pedido de cartão enviado para aprovação.'); await reload(true); });
}
async function approveCard(card) {
  await action(async () => { await api(`/cards/${card.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'ACTIVE' }) }); notify('Cartão aprovado e activado.'); await reload(true); });
}
async function changeCard(c) {
  await action(async () => { await api(`/cards/${c.id}`, { method: 'PATCH', body: JSON.stringify({ status: c.status === 'ACTIVE' ? 'BLOCKED' : 'ACTIVE' }) }); await reload(true); });
}
async function maintenance(region, enabled) {
  await action(async () => { await api(`/admin/regions/${region}/maintenance`, { method: 'POST', body: JSON.stringify({ enabled }) }); notify(`${region}: ${enabled ? 'indisponível' : 'reposto'}.`); await reload(true); });
}
async function changeRate() {
  await action(async () => { await api(`/admin/rates/${rateForm.value.currency}`, { method: 'PUT', body: JSON.stringify({ mzn_per_unit: rateForm.value.mzn_per_unit }) }); notify('Taxa de câmbio actualizada.'); await reload(true); });
}
async function accountStatus(account, status) {
  await action(async () => { await api(`/admin/accounts/${account.id}`, { method: 'PATCH', headers: { 'Idempotency-Key': idem() }, body: JSON.stringify({ status }) }); notify('Alteração registada.'); await reload(true); });
}
async function checkAudit() {
  await action(async () => { const result = await api('/admin/audit/verify'); notify(`Integridade: ${result.valid ? 'válida' : 'inconsistente'} · ${result.count} eventos.`, !result.valid); });
}
function resetFilters() { filter.value = { region: '', country: '', bank: '', node: '', status: '', search: '' }; }
function addTestEvent(name, state, detail = '') {
 testEvents.value.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),name,state,detail});
 testEvents.value = testEvents.value.slice(0,15);
}
async function loadLabData() {
 if (!isAdmin.value) return;
 try {
  const params = new URLSearchParams(labFilter.value);
  labData.value = await api(`/admin/node-data?${params}`);
 } catch (error) { labData.value = {node:labFilter.value.node,region:labFilter.value.region,online:false,rows:[],error:error.message};notify(error.message,true); }
}
async function refreshLab() {
 if (!isAdmin.value) return;
 await reload(true);
 await loadLabData();
}
async function changePhysicalNode(region, running) {
 if (!isAdmin.value || !physical.value.enabled) return;
 await action(async () => {
  const result = await api(`/admin/nodes/${region}/power`, {method:'POST',body:JSON.stringify({running})});
  addTestEvent(`${nodeLabel(region)} · ${running?'Ligar':'Desligar'}`, result.running === running?'OK':'PENDENTE',result.message);
  notify(result.message);
  // Consultar o sucessor, não a base que acabámos de parar.
  if(!running && labFilter.value.node===region){
   const available=Object.keys(result.nodes||{}).find(n=>n!==region&&result.nodes[n]?.running===true);
   if(available)labFilter.value.node=available;
  }
  await refreshLab();
 });
}
async function retryPendingTransfer(tx){
 await action(async()=>{
  const result=await api(`/admin/transfers/${tx.id}/retry`,{method:'POST',body:'{}'});
  addTestEvent('Reprocessar transferência '+tx.id.slice(0,8),result.status,
   result.last_error||`Executor: ${nodeLabel(result.source_node)}`);
  notify(result.status==='COMPLETED'?'Transferência concluída.':
   `Transferência ${result.status}: ${result.last_error||'A verificar os nós.'}`,
   result.status!=='COMPLETED');
  await refreshLab();
 });
}
async function syncReplicas() {
 await action(async () => {
  syncing.value = true;
  try {
   const result = await api('/admin/replication/sync', {method:'POST',body:'{}'});
   const detail = result.results.map(x=>`${regionLabel(x.region)}: ${x.error || x.replicas.join(', ')}`).join(' | ');
   addTestEvent('Sincronização das cópias',result.complete?'OK':'PARCIAL',detail);
   notify(result.complete?'Cópias actualizadas nos nós disponíveis.':'A replicação é parcial; consultar o estado de cada nó.',!result.complete);
   await refreshLab();
  } finally { syncing.value = false; }
 });
}
async function runLabTransfer() {
 await action(async () => {
  const p=labTransfer.value;
  if(!p.from||!p.to||p.from===p.to||!(Number(p.amount)>0)) throw Error('Selecciona contas diferentes e um montante positivo.');
  const params=new URLSearchParams({from_account:p.from,to_account:p.to,amount:String(p.amount),currency:p.currency});
  const [beforeSource,beforeTarget,quote]=await Promise.all([
   api(`/accounts/${p.from}/balance`),api(`/accounts/${p.to}/balance`),api(`/fx/quote?${params}`)]);
  const payload={from:p.from,to:p.to,amount:String(p.amount),currency:p.currency,description:'Verificação de continuidade bancária'};
  const result=await api('/transfers',{method:'POST',headers:{'Idempotency-Key':idem()},body:JSON.stringify(payload)});
  const evidence={id:result.id,status:result.status,from_id:p.from,to_id:p.to,before_source:beforeSource.balance,before_target:beforeTarget.balance,from:beforeSource.execution_node,
   to:beforeTarget.execution_node,route:[result.source_node,result.destination_node].filter(Boolean).join(' → '),
   source_account:quote.source_account,destination_account:quote.destination_account,
   expected_debit:quote.debit,debit_currency:quote.debit_currency,
   expected_credit:quote.credit,credit_currency:quote.credit_currency,verified:false};
  if(result.status==='COMPLETED'){
   const [afterSource,afterTarget]=await Promise.all([api(`/accounts/${p.from}/balance`),api(`/accounts/${p.to}/balance`)]);
   evidence.actual_debit=(Number(beforeSource.balance)-Number(afterSource.balance)).toFixed(2);
   evidence.actual_credit=(Number(afterTarget.balance)-Number(beforeTarget.balance)).toFixed(2);
   evidence.verified=Math.abs(Number(evidence.actual_debit)-Number(quote.debit))<0.011 && Math.abs(Number(evidence.actual_credit)-Number(quote.credit))<0.011;
  }
  labProof.value=evidence;
  const verdict=result.status==='COMPLETED'?(evidence.verified?'CONFIRMADO':'INCONSISTENTE'):result.status;
  addTestEvent('Transferência e câmbio',verdict,`${quote.source_account} → ${quote.destination_account} · ${result.status} · ${evidence.route||'—'}`);
  notify(`Transferência: ${verdict}.`,verdict==='INCONSISTENTE');
  await reload(true);
 });
}
async function verifyLabTransfer() {
 if (!labProof.value) return;
 await action(async () => {
  const item=labProof.value;
  const current=await api(`/operations/${item.id}`);
  item.status=current.status;
  if(current.source_node && current.destination_node)item.route=`${current.source_node} → ${current.destination_node}`;
  else if(current.response?.execution_node)item.route=current.response.execution_node;
  if(current.status==='COMPLETED') {
   const [s,t]=await Promise.all([api(`/accounts/${item.from_id}/balance`),api(`/accounts/${item.to_id}/balance`)]);
   item.actual_debit=(Number(item.before_source)-Number(s.balance)).toFixed(2);
   item.actual_credit=(Number(t.balance)-Number(item.before_target)).toFixed(2);
   item.verified=Math.abs(Number(item.actual_debit)-Number(item.expected_debit))<0.011 && Math.abs(Number(item.actual_credit)-Number(item.expected_credit))<0.011;
  }
  addTestEvent('Verificação da transferência',item.status==='COMPLETED'?(item.verified?'CONFIRMADO':'INCONSISTENTE'):item.status,`${item.id.slice(0,8)} · ${item.route}`);
  await reload(true);
 });
}
async function verifyLabOpening() {
 if(!labOpeningProof.value)return;
 await action(async () => {
  const op=await api(`/operations/${labOpeningProof.value.id}`);
  labOpeningProof.value.status=op.status;
  addTestEvent('Verificação da conta',op.status,labOpeningProof.value.account_number);
  await reload(true);
 });
}
function exportTestResults() {
 const data={bank:'Banco Meridian',at:new Date().toISOString(),operations:testEvents.value,transfer:labProof.value,account:labOpeningProof.value};
 const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
 const url=URL.createObjectURL(blob);
 try{const link=document.createElement('a');link.href=url;link.download='meridian-evidencias.json';document.body.append(link);link.click();link.remove();}
 finally{setTimeout(()=>URL.revokeObjectURL(url),3000);}
}
async function runLabOpening() {
 await action(async () => {
  const p=labOpening.value;
  if(!p.owner_email)throw Error('Indica o e-mail do titular.');
  const country=countries.value.find(x=>x.code===p.country);
  if(!country)throw Error('País inválido.');
  const payload={owner_email:p.owner_email,country:p.country,region:country.region,currency:p.currency,opening_balance:p.opening_balance};
  const result=await api('/accounts',{method:'POST',headers:{'Idempotency-Key':idem()},body:JSON.stringify(payload)});
  labOpeningProof.value={id:result.id,account_number:result.account_number,status:result.status};
  addTestEvent('Abertura de conta',result.status,`${result.account_number} · ${country.name} · ${nodeLabel(country.region)}`);
  notify(`Conta ${result.account_number}: ${result.status}`);
  await refreshLab();
 });
}
watch(() => labFilter.value.region,(value) => {
 labFilter.value.country='';labFilter.value.bank='';labFilter.value.node=value;
});
watch(() => labFilter.value.country,() => {labFilter.value.bank='';});
watch(tab,(value) => {if(value==='lab'&&isAdmin.value) loadLabData();});
onMounted(async () => {
  try { countries.value = await api('/countries'); } catch { /* ligação ainda não disponível */ }
  if (token.value) await reload(true);
  refreshTimer = setInterval(() => { if (token.value && !loading.value) reload(true).catch(() => {}); }, 10000);
});
onUnmounted(() => { clearInterval(refreshTimer); clearTimeout(toastTimeout); });
</script>

<template>
  <div v-if="!token" class="auth-page">
    <div class="auth-intro">
      <div class="wordmark"><span class="brand-mark">M</span><span>meridian<small>BANCO</small></span></div>
      <div class="auth-pitch"><p class="kicker">BANCA DIGITAL</p><h1>O seu banco,<br><em>sem fronteiras.</em></h1></div>
      
    </div>
    <div class="auth-form-area"><div class="auth-box">
      <h2>{{ authMode === 'login' ? 'Bem-vindo ao Meridian' : 'Criar acesso' }}</h2>
      <p class="subtle">{{ authMode === 'login' ? 'Aceda à sua área bancária.' : 'Preencha os dados para se registar.' }}</p>
      <div class="switch-tabs"><button :class="{selected:authMode==='login'}" @click="authMode='login'">Iniciar sessão</button><button :class="{selected:authMode==='register'}" @click="authMode='register'">Registar</button></div>
      <form v-if="authMode==='login'" @submit.prevent="login" class="stack-form">
        <label>E-mail<input v-model="creds.email" type="email" autocomplete="username" required></label>
        <label>Palavra-passe<input v-model="creds.password" type="password" autocomplete="current-password" required></label>
        <button class="btn btn-primary btn-wide" :disabled="loading">Entrar na minha conta</button>
      </form>
      <form v-else @submit.prevent="register" class="stack-form">
        <label>Nome completo<input v-model="registration.full_name" required minlength="3"></label>
        <label>E-mail<input v-model="registration.email" type="email" required></label>
        <label>Palavra-passe<input v-model="registration.password" type="password" required minlength="8"></label>
        <label>País<select v-model="registration.country"><option v-for="c in countries" :key="c.code" :value="c.code">{{ c.name }}</option></select></label>
        <button class="btn btn-primary btn-wide" :disabled="loading">Criar acesso</button>
      </form>

    </div></div>
  </div>

  <div v-else class="app-shell">
    <aside class="sidebar">
      <div class="sidebar-brand"><span class="brand-mark">M</span><span>meridian<small>BANCO</small></span></div>
      <div class="sidebar-heading">MENU PRINCIPAL</div>
      <nav class="navigation"><button v-for="[id,label] in nav.filter(x => (!['admin','lab'].includes(x[0]) || isAdmin) && (x[0]!=='banks' || isStaff))" :key="id" :class="['nav-link', {active:tab===id}]" @click="tab=id">{{ label }}</button></nav>
      <div class="sidebar-profile"><span class="profile-avatar">{{ firstName[0] }}</span><div><strong>{{ user?.name }}</strong><small>{{ user?.role === 'ADMIN' ? 'Administrador' : user?.role === 'TELLER' ? 'Operador' : 'Cliente' }}</small></div><button title="Terminar sessão" @click="logout">Sair</button></div>
    </aside>
    <main class="main-area">
      <header class="page-header"><div><div class="section-label">BANCO MERIDIAN</div><h1>{{ title }}</h1></div><div class="header-actions"><span v-if="isAdmin" :class="['system-status', {offline:health?.status==='DEGRADED'}]">{{ health?.status==='DEGRADED' ? 'Serviços limitados' : 'Serviços disponíveis' }}</span><button class="btn btn-outline" @click="reload(false)">Actualizar</button></div></header>

      <template v-if="tab==='dashboard'">
        <section class="greeting"><div><span class="kicker">{{isAdmin?"ADMINISTRAÇÃO":isStaff?"OPERAÇÕES BANCÁRIAS":"ÁREA DO CLIENTE"}}</span><h2>Olá, {{ firstName }}.</h2><p>Consulte as suas contas e operações.</p></div><button class="btn btn-primary" @click="tab='transfer'">Nova transferência</button></section>
        <div class="stats-row"><div class="stat-card"><span>{{isStaff?"Contas bancárias":"Minhas contas"}}</span><strong>{{ accountCount }}</strong><small>Banco Meridian</small></div><div class="stat-card"><span>Movimentos</span><strong>{{ history.length }}</strong><small>Confirmados</small></div><div class="stat-card"><span>Pedidos em curso</span><strong>{{ pendingCount }}</strong><small>Inclui operações pendentes</small></div><div v-if="isStaff" class="stat-card"><span>Bancos parceiros</span><strong>{{ banks.length }}</strong><small>{{ totalRegions }} regiões</small></div></div>
        <div class="two-col"><section class="panel"><div class="panel-title"><h3>{{isStaff?"Contas bancárias":"As minhas contas"}}</h3><button class="text-link" @click="tab='accounts'">Ver contas</button></div><div v-if="!ownAccounts.length" class="empty">Ainda não existem contas associadas.</div><div v-for="a in ownAccounts.slice(0,5)" :key="a.id" class="balance-item"><div><strong>{{ a.account_number }}</strong><small>{{ countryLabel(a.country) }} · {{ regionLabel(a.region) }}</small></div><div class="align-right"><strong>{{ money(a.balance,a.currency) }}</strong><span :class="['status-pill',badgeClass(a.local_status)]">{{ a.local_status }}</span></div></div></section>
          <section v-if="isAdmin" class="panel"><div class="panel-title"><h3>Estado da rede</h3><span class="muted-small">Actualização automática</span></div><div v-for="(state,node) in health?.nodes || {}" :key="node" class="node-item"><div><strong>{{ node === 'coordinator' ? 'Serviço central' : nodeLabel(node) }}</strong><small>{{ node === 'coordinator' ? 'Controlo de operações' : 'Base de dados regional' }}</small></div><span :class="['status-pill',badgeClass(state)]">{{ state }}</span></div><p class="subtle small-copy">Durante uma indisponibilidade, outro nó disponível assume o processamento e sincroniza os dados quando o nó principal regressa.</p></section></div>
        <section class="panel"><div class="panel-title"><h3>Operações recentes</h3><button class="text-link" @click="tab='transactions'">Ver todas</button></div><div class="table-wrap"><table><thead><tr><th>Data</th><th>Tipo</th><th>Origem</th><th>Destino</th><th>Estado</th></tr></thead><tbody><tr v-for="t in transactions.slice(0,6)" :key="t.id"><td>{{dateTime(t.created_at)}}</td><td>{{t.kind}}</td><td>{{t.source?.account_number||'—'}}</td><td>{{t.destination?.account_number||'—'}}</td><td><span :class="['status-pill',badgeClass(t.status)]">{{t.status}}</span></td></tr></tbody></table></div><div v-if="!transactions.length" class="empty">Sem operações registadas.</div></section>
      </template>

      <template v-if="['accounts','banks','history','transactions'].includes(tab)">
        <section class="panel filters-panel"><div class="panel-title"><h3>Filtrar resultados</h3><button class="text-link" @click="resetFilters">Limpar filtros</button></div><div class="filters-grid">
          <label>Região<select v-model="filter.region"><option value="">Todas as regiões</option><option value="AFRICA">África</option><option value="EUROPE">Europa</option><option value="AMERICA">América</option></select></label>
          <label>País<select v-model="filter.country"><option value="">Todos os países</option><option v-for="c in countries" :key="c.code" :value="c.code">{{ c.name }}</option></select></label>
          <label>Banco<select v-model="filter.bank"><option value="">Todos os bancos</option><option value="MERIDIAN">Banco Meridian</option><option v-for="b in banks" :key="b.id" :value="b.id">{{ b.name }}</option></select></label>
          <label v-if="isAdmin">Nó de dados<select v-model="filter.node"><option value="">Todos os nós</option><option value="AFRICA">Nó África</option><option value="EUROPE">Nó Europa</option><option value="AMERICA">Nó América</option><option value="ASIA">Nó Ásia</option></select></label>
          <label v-if="tab==='accounts'||tab==='transactions'">Estado<select v-model="filter.status"><option value="">Todos os estados</option><option>ACTIVE</option><option>ONLINE</option><option>OFFLINE</option><option>COMPLETED</option><option>PENDING</option><option>REJECTED</option></select></label>
          <label class="filter-search">Pesquisar<input v-model="filter.search" placeholder="Conta, titular, banco ou referência"></label>
        </div></section>
      </template>

      <template v-if="tab==='accounts'"><section class="panel"><div class="panel-title"><h3>Contas bancárias</h3><span class="muted-small">{{ shownAccounts.length }} resultados</span></div><div class="table-wrap"><table><thead><tr><th>Conta</th><th>Banco</th><th>Cliente</th><th>País</th><th>Região</th><th v-if="isAdmin">Nó</th><th>Saldo</th><th>Estado</th><th v-if="isAdmin">Acção</th></tr></thead><tbody><tr v-for="a in shownAccounts" :key="a.id"><td class="strong-cell">{{a.account_number}}</td><td>{{a.bank_name||'Banco Meridian'}}</td><td>{{a.holder_name}}</td><td>{{countryLabel(a.country)}}</td><td>{{regionLabel(a.region)}}</td><td v-if="isAdmin">{{nodeLabel(a.execution_node || a.region)}}</td><td class="strong-cell">{{money(a.balance,a.currency)}}</td><td><span :class="['status-pill',badgeClass(a.local_status)]">{{a.local_status}}</span></td><td v-if="isAdmin"><button class="text-link" @click="accountStatus(a,a.status==='ACTIVE'?'BLOCKED':'ACTIVE')">{{a.status==='ACTIVE'?'Bloquear':'Activar'}}</button></td></tr></tbody></table></div><p v-if="!shownAccounts.length" class="empty">Nenhuma conta corresponde aos filtros.</p></section>
        <section class="panel form-panel"><h3>{{isStaff?"Abrir conta no Banco Meridian":"Solicitar abertura de conta"}}</h3><form class="form-grid" @submit.prevent="sendAccount"><label v-if="isStaff">E-mail do titular<input v-model="opening.owner_email" type="email" required></label><label v-if="isStaff">Nome do titular<input v-model="opening.holder_name"></label><label>País<select v-model="opening.country" @change="opening.region=countries.find(c=>c.code===opening.country)?.region||'AFRICA'"><option v-for="c in countries" :key="c.code" :value="c.code">{{c.name}}</option></select></label><label>Moeda<select v-model="opening.currency"><option v-for="c in currencies" :key="c">{{c}}</option></select></label><label v-if="isStaff">Saldo inicial<input v-model="opening.opening_balance" type="number" min="0" step="0.01"></label><div class="align-end"><button class="btn btn-primary" :disabled="loading">{{isStaff?"Abrir conta":"Enviar pedido"}}</button></div></form></section>
      </template>

      <template v-if="tab==='banks'&&isStaff"><div class="stats-row"><div class="stat-card"><span>Regiões</span><strong>3</strong><small>África · Europa · América</small></div><div class="stat-card"><span>Países</span><strong>{{ countries.length }}</strong><small>País e região identificados</small></div><div class="stat-card"><span>Bancos parceiros</span><strong>{{ banks.length }}</strong><small>Dois por país</small></div><div class="stat-card"><span>Contas parceiras</span><strong>{{ partnerAccounts.length }}</strong><small>Contas registadas</small></div></div>
        <section class="panel"><div class="panel-title"><h3>Bancos por país</h3><span class="muted-small">{{ shownBanks.length }} bancos</span></div><div class="bank-grid"><article v-for="b in shownBanks" :key="b.id" class="bank-card"><div class="bank-emblem">{{b.name[0]}}</div><div><strong>{{b.name}}</strong><span>{{countryLabel(b.country)}} · {{regionLabel(b.region)}}</span><small>{{b.currency}}<span v-if="isAdmin"> · {{nodeLabel(b.region)}}</span></small></div></article></div><p v-if="!shownBanks.length" class="empty">Nenhum banco corresponde aos filtros.</p></section>
        <section class="panel"><div class="panel-title"><h3>Contas dos bancos parceiros</h3><span class="muted-small">{{ shownPartners.length }} contas</span></div><div class="table-wrap"><table><thead><tr><th>Banco</th><th>Conta</th><th>Titular</th><th>País</th><th>Região</th><th v-if="isAdmin">Nó</th><th>Moeda</th><th v-if="isStaff">Saldo</th></tr></thead><tbody><tr v-for="a in shownPartners" :key="a.id"><td>{{a.bank_name}}</td><td class="strong-cell">{{a.account_number}}</td><td>{{a.holder_name}}</td><td>{{countryLabel(a.country)}}</td><td>{{regionLabel(a.region)}}</td><td v-if="isAdmin">{{nodeLabel(a.region)}}</td><td>{{a.currency}}</td><td v-if="isStaff">{{money(accounts.find(x=>x.id===a.id)?.balance,a.currency)}}</td></tr></tbody></table></div><p v-if="!shownPartners.length" class="empty">Sem contas para os filtros seleccionados.</p></section>
      </template>

      <template v-if="tab==='transfer'"><div class="two-col transfer-layout"><section class="panel"><div class="panel-title"><h3>Enviar transferência</h3><span class="status-pill online">Operação segura</span></div><div class="switch-tabs compact"><button :class="{selected:transferMode==='partner'}" @click="transferMode='partner';transfer.to=''">Outro banco</button><button :class="{selected:transferMode==='internal'}" @click="transferMode='internal';transfer.to=''">Banco Meridian</button></div><form class="stack-form" @submit.prevent="sendTransfer">
          <label>Conta de origem<select v-model="transfer.from" required><option value="" disabled>Seleccionar conta</option><option v-for="a in ownAccounts" :key="a.id" :value="a.id">{{a.account_number}} · {{money(a.balance,a.currency)}}</option></select></label>
          <template v-if="transferMode==='partner'"><div class="form-grid"><label>País de destino<select v-model="transferCountry" @change="transferBank='';transfer.to='' "><option value="">Todos os países</option><option v-for="c in countries" :key="c.code" :value="c.code">{{c.name}}</option></select></label><label>Banco de destino<select v-model="transferBank" @change="transfer.to='' "><option value="">Todos os bancos</option><option v-for="b in bankOptions" :key="b.id" :value="b.id">{{b.name}}</option></select></label></div></template>
          <label>Conta de destino<select v-model="transfer.to" required><option value="" disabled>Seleccionar conta de destino</option><option v-for="a in transferTargets" :key="a.id" :value="a.id">{{a.bank_name||'Banco Meridian'}} · {{countryLabel(a.country)}} / {{regionLabel(a.region)}} · {{a.account_number}} · {{a.currency}}</option></select></label>
          <div class="form-grid"><label>Montante<input v-model="transfer.amount" type="number" min="0.01" step="0.01" required></label><label>Moeda<select v-model="transfer.currency"><option v-for="c in currencies" :key="c">{{c}}</option></select></label></div>
          <label>Descrição (opcional)<input v-model="transfer.description" maxlength="120" placeholder="Motivo da transferência"></label>
          <button type="button" class="btn btn-outline btn-wide" :disabled="loading || !transfer.from || !transfer.to || !transfer.amount" @click="previewTransfer">Consultar câmbio</button>
          <div v-if="fxQuote" class="panel" style="padding:12px"><strong>Débito: {{money(fxQuote.debit,fxQuote.debit_currency)}}</strong><div>Crédito: {{money(fxQuote.credit,fxQuote.credit_currency)}}</div><small>Taxa aplicável confirmada na operação.</small></div>
          <button class="btn btn-primary btn-wide" :disabled="loading||!ownAccounts.length">{{isStaff?"Confirmar transferência":"Enviar transferência"}}</button>
        </form></section><aside class="panel aside-help"><h3>Pagamento</h3><p>O débito e o crédito são registados na mesma operação.</p><button class="btn btn-outline btn-wide" @click="tab='transactions'">Consultar operações</button></aside></div></template>

      <template v-if="tab==='history'"><section class="panel"><div class="panel-title"><h3>Livro de movimentos</h3><span class="muted-small">{{shownHistory.length}} movimentos</span></div><div class="table-wrap"><table><thead><tr><th>Data</th><th>Conta</th><th>Banco</th><th>Operação</th><th>Montante</th><th>País</th><th>Região</th><th v-if="isAdmin">Nó</th><th>Descrição</th></tr></thead><tbody><tr v-for="h in shownHistory" :key="h.id"><td>{{dateTime(h.created_at)}}</td><td>{{h.account_number}}</td><td>{{h.bank_name}}</td><td>{{h.kind}}</td><td class="strong-cell">{{money(h.amount,h.currency)}}</td><td>{{countryLabel(h.country)}}</td><td>{{regionLabel(h.region)}}</td><td v-if="isAdmin">{{nodeLabel(h.execution_node || h.region)}}</td><td>{{h.description||'—'}}</td></tr></tbody></table></div><p v-if="!shownHistory.length" class="empty">Sem movimentos confirmados para estes filtros.</p></section></template>
      <template v-if="tab==='transactions'"><section class="panel"><div class="panel-title"><h3>Acompanhamento de operações</h3><span class="muted-small">{{shownTransactions.length}} operações</span></div><div class="table-wrap"><table><thead><tr><th>Data</th><th>Operação</th><th>Origem</th><th>Banco de destino</th><th>Conta de destino</th><th v-if="isAdmin">Processamento</th><th>Estado</th><th v-if="isStaff">Tentativas</th></tr></thead><tbody><tr v-for="t in shownTransactions" :key="t.id"><td>{{dateTime(t.created_at)}}</td><td>{{t.kind}}</td><td>{{t.source?.account_number||'—'}}</td><td>{{t.destination?.bank_name||'—'}}</td><td>{{t.destination?.account_number||'—'}}</td><td v-if="isAdmin">{{executionLabel(t.execution_node)}}</td><td><span :class="['status-pill',badgeClass(t.status)]">{{t.status}}</span></td><td v-if="isStaff">{{t.attempts}}</td></tr></tbody></table></div><p v-if="!shownTransactions.length" class="empty">Ainda não existem operações para os filtros seleccionados.</p></section></template>

      <template v-if="tab==='deposit'||tab==='withdraw'"><section class="panel form-panel"><h3>{{tab==='deposit'?'Registar depósito':'Registar levantamento'}}</h3><form class="stack-form" @submit.prevent="sendOperation(tab==='deposit'?'DEPOSIT':'WITHDRAW')"><label>Conta<select v-model="operation.account_id" required><option v-for="a in ownAccounts" :key="a.id" :value="a.id">{{a.account_number}} · {{a.currency}}</option></select></label><div class="form-grid"><label>Montante<input v-model="operation.amount" type="number" min="0.01" step="0.01" required></label><label>Moeda<select v-model="operation.currency"><option v-for="c in currencies" :key="c">{{c}}</option></select></label></div><label>Descrição<input v-model="operation.description"></label><button class="btn btn-primary btn-wide" :disabled="loading">{{isStaff?"Confirmar":"Solicitar"}} {{tab==='deposit'?'depósito':'levantamento'}}</button></form></section></template>
      <template v-if="tab==='payments'"><section class="panel form-panel"><h3>Efectuar pagamento</h3><p class="subtle">O pagamento só é concluído quando a conta beneficiária registada é creditada.</p><form class="stack-form" @submit.prevent="sendPayment"><label>Conta<select v-model="payment.account_id" required><option v-for="a in ownAccounts" :key="a.id" :value="a.id">{{a.account_number}}</option></select></label><label>Beneficiário<select v-model="payment.beneficiary_id" required><option value="" disabled>Seleccionar beneficiário</option><option v-for="b in beneficiaries" :key="b.id" :value="b.id">{{b.display_name}} · {{b.bank_name}}</option></select></label><div class="form-grid"><label>Montante<input v-model="payment.amount" type="number" min="0.01" step="0.01" required></label><label>Moeda<select v-model="payment.currency"><option v-for="c in currencies" :key="c">{{c}}</option></select></label></div><button class="btn btn-primary btn-wide" :disabled="loading">{{isStaff?"Registar pagamento":"Pagar agora"}}</button></form></section></template>
      <template v-if="tab==='beneficiaries'"><section class="panel"><h3>Beneficiários registados</h3><div class="table-wrap"><table><thead><tr><th>Nome</th><th>Banco</th><th>Referência</th><th>Região</th><th>Moeda</th></tr></thead><tbody><tr v-for="b in beneficiaries" :key="b.id"><td>{{b.display_name}}</td><td>{{b.bank_name}}</td><td>{{b.account_reference}}</td><td>{{regionLabel(b.region)}}</td><td>{{b.currency}}</td></tr></tbody></table></div><p v-if="!beneficiaries.length" class="empty">Não há beneficiários guardados.</p></section><section class="panel form-panel"><h3>Adicionar beneficiário</h3><form class="stack-form" @submit.prevent="addBeneficiary"><label>Nome<input v-model="beneficiary.display_name" required></label><label>Banco<select v-model="beneficiary.bank_name" required><option value="">Seleccionar banco</option><option v-for="b in banks" :key="b.id">{{b.name}}</option></select></label><label>Referência da conta<input v-model="beneficiary.account_reference" required></label><div class="form-grid"><label>Região<select v-model="beneficiary.region"><option>AFRICA</option><option>EUROPE</option><option>AMERICA</option></select></label><label>Moeda<select v-model="beneficiary.currency"><option v-for="c in currencies" :key="c">{{c}}</option></select></label></div><button class="btn btn-primary btn-wide" :disabled="loading">Guardar beneficiário</button></form></section></template>
      <template v-if="tab==='requests'">
        <section class="panel">
          <div class="panel-title"><h3>{{isStaff?'Pedidos de clientes':'Meus pedidos'}}</h3><span class="muted-small">{{clientRequests.length}} pedidos</span></div>
          <div class="table-wrap"><table><thead><tr><th>Data</th><th>Tipo</th><th v-if="isStaff">Cliente</th><th>Valor / destino</th><th>Estado</th><th v-if="isStaff">Decisão</th></tr></thead>
          <tbody><tr v-for="r in clientRequests" :key="r.id"><td>{{dateTime(r.created_at)}}</td><td>{{ requestKindLabel(r.kind) }}</td><td v-if="isStaff">{{r.requester_name}}<small>{{r.requester_email}}</small></td><td>{{r.payload?.amount?money(r.payload.amount,r.payload.currency):countryLabel(r.payload?.country)}}<small v-if="r.payload?.description">{{r.payload.description}}</small></td><td><span :class="['status-pill',badgeClass(r.status)]">{{r.status==='PENDING_APPROVAL'?'Por aprovar':r.status==='APPROVED'?'Aprovado':r.status==='REJECTED'?'Recusado':'Em processamento'}}</span><small v-if="r.execution_status">Operação: {{r.execution_status}}</small><small v-if="r.review_note">{{r.review_note}}</small></td><td v-if="isStaff"><div v-if="r.status==='PENDING_APPROVAL'" class="lab-inline-actions"><button class="btn btn-primary btn-small" :disabled="loading" @click="decideRequest(r,'APPROVE')">Aprovar</button><button class="btn btn-outline btn-small" :disabled="loading" @click="decideRequest(r,'REJECT')">Recusar</button></div><span v-else>—</span></td></tr></tbody></table></div>
          <p v-if="!clientRequests.length" class="empty">{{isStaff?'Sem pedidos recebidos.':'Ainda não tens pedidos.'}}</p>
        </section>
        <section v-if="isStaff" class="panel"><h3>Pedidos de cartões</h3><div v-if="!cardPending.length" class="empty">Não existem cartões por aprovar.</div><div v-for="card in cardPending" :key="card.id" class="balance-item"><div><strong>{{card.account_number}} · {{card.holder_name}}</strong><small>•••• {{card.last_four}}</small></div><button class="btn btn-primary btn-small" :disabled="loading" @click="approveCard(card)">Aprovar cartão</button></div></section>
      </template>

      <template v-if="tab==='cards'"><section class="panel"><h3>Os meus cartões</h3><div class="cards-grid"><article v-for="card in cards" :key="card.id" class="bank-card-visual"><span>meridian · BANCO</span><strong>•••• •••• •••• {{card.last_four}}</strong><small>{{card.account_number}}</small><div class="card-visual-bottom"><span>{{card.status==='PENDING'?'A aguardar aprovação':card.status==='ACTIVE'?'Activo':'Bloqueado'}}</span><button v-if="card.status!=='PENDING'" :disabled="card.status==='BLOCKED'&&!isAdmin" @click="changeCard(card)">{{card.status==='ACTIVE'?'Bloquear':'Activar'}}</button></div></article></div><div v-if="!cards.length" class="empty">Ainda não existem cartões.</div><div class="issue-card"><select v-model="cardAccount"><option v-for="a in ownAccounts" :key="a.id" :value="a.id">{{a.account_number}}</option></select><button class="btn btn-primary" :disabled="loading||!ownAccounts.length" @click="addCard">Solicitar cartão</button></div></section></template>

      <template v-if="tab==='admin'&&isAdmin"><div class="stats-row"><div class="stat-card"><span>Utilizadores</span><strong>{{stats?.users ?? '—'}}</strong></div><div class="stat-card"><span>Contas</span><strong>{{stats?.accounts ?? '—'}}</strong></div><div class="stat-card"><span>Bancos parceiros</span><strong>{{stats?.partner_banks ?? '—'}}</strong></div><div class="stat-card"><span>Pendentes</span><strong>{{pending.length}}</strong></div></div>
        <section class="panel"><div class="panel-title"><h3>Pedidos de cartão</h3><span class="muted-small">{{cardPending.length}} por aprovar</span></div><div v-if="!cardPending.length" class="empty">Não existem pedidos pendentes.</div><div v-for="card in cardPending" :key="card.id" class="balance-item"><div><strong>{{card.account_number}} · {{card.holder_name}}</strong><small>{{nodeLabel(card.region)}} · •••• {{card.last_four}}</small></div><button class="btn btn-primary btn-small" @click="approveCard(card)">Aprovar e activar</button></div></section><div class="two-col"><section class="panel"><h3>Disponibilidade regional</h3><button class="btn btn-outline btn-small" @click="tab='lab'">Controlar nós físicos</button><p v-if="health?.fallback?.length" class="status-pill online">Em continuidade: <span v-for="f in health.fallback" :key="f.region">{{regionLabel(f.region)}} → {{nodeLabel(f.active_node)}} </span></p><div v-for="region in ['AFRICA','EUROPE','AMERICA']" :key="region" class="maintenance-row"><div><strong>{{nodeLabel(region)}}</strong><small>{{health?.nodes?.[region]}}</small></div><div><button class="btn btn-outline btn-small" @click="maintenance(region,true)">Simular falha</button><button class="btn btn-primary btn-small" @click="maintenance(region,false)">Cancelar simulação</button></div></div></section>
          <section class="panel"><h3>Taxas de câmbio</h3><div class="rate-pills"><span v-for="r in rates" :key="r.currency"><b>{{r.currency}}</b> {{r.mzn_per_unit}}</span></div><form class="form-grid" @submit.prevent="changeRate"><label>Moeda<select v-model="rateForm.currency"><option v-for="c in currencies" :key="c">{{c}}</option></select></label><label>Taxa (MZN)<input v-model="rateForm.mzn_per_unit" type="number" min="0.00000001" step="0.00000001" required></label><button class="btn btn-primary" :disabled="loading">Guardar taxa</button></form></section></div>
        <section class="panel"><div class="panel-title"><h3>Fila de recuperação</h3><span class="muted-small">{{pending.length}} operações</span></div><div class="table-wrap"><table><thead><tr><th>Operação</th><th>Tipo</th><th>Nó</th><th>Estado</th><th v-if="isStaff">Tentativas</th><th>Detalhe</th></tr></thead><tbody><tr v-for="p in pending" :key="p.id"><td>{{p.id.slice(0,8)}}</td><td>{{p.kind}}</td><td>{{nodeLabel(p.region)}}</td><td><span :class="['status-pill',badgeClass(p.status)]">{{p.status}}</span></td><td>{{p.attempts}}</td><td>{{p.last_error||'—'}}</td></tr></tbody></table></div></section>
        <section class="panel"><h3>Replicação e interoperabilidade</h3>
          <div v-for="r in replication" :key="r.region" class="node-item"><div><strong>{{regionLabel(r.region)}} · {{nodeLabel(r.owner)}}</strong><small v-for="rep in r.replicas" :key="rep.node">{{nodeLabel(rep.node)}}: {{rep.state}} · {{rep.accounts}} contas · {{rep.ledger}} movimentos</small></div><span class="status-pill online">{{r.primary}}</span></div>
          <div class="node-item"><div><strong>Banco parceiro Python</strong><small>HTTPS · JSON · JWT · HMAC</small><small>{{interoperability?.receipts?.length||0}} autorizações registadas</small></div><span :class="['status-pill',badgeClass(interoperability?.health?.status)]">{{interoperability?.health?.status||'Indisponível'}}</span></div>
        </section>
        <section class="panel"><div class="panel-title"><h3>Transferências inter-regionais — 2PC e failover</h3><span class="muted-small">{{distributed.length}} registos <button class="btn btn-outline btn-small" :disabled="loading" @click="reload(true)">Actualizar</button></span></div><p v-if="distributedError" class="lab-error-detail">Erro ao consultar transferências: {{distributedError}}</p><p class="muted-small">Entre regiões ONLINE: preparação e confirmação 2PC. Se uma região falhar: débito e crédito atómicos no nó alternativo. Transferências dentro da mesma região aparecem em Operações e não usam 2PC.</p><div class="table-wrap"><table><thead><tr><th>ID</th><th>Origem</th><th>Destino</th><th>Modo</th><th>Nó executor</th><th>Estado</th><th>Decisão / fase</th><th>Tentativas</th></tr></thead><tbody><tr v-for="t in distributed" :key="t.id"><td>{{t.id.slice(0,8)}}<small>{{dateTime(t.created_at)}}</small></td><td>{{nodeLabel(t.source_region)}}</td><td>{{nodeLabel(t.destination_region)}}</td><td>{{t.mode==='FAILOVER_ATOMICO'?'Failover atómico':'2PC'}}</td><td>{{executionLabel([t.source_node,t.destination_node].filter(Boolean).join(' → '))}}</td><td><span :class="['status-pill',badgeClass(t.status)]">{{t.status}}</span><small v-if="t.last_error" class="lab-error-detail" :title="t.last_error">{{t.last_error}}</small></td><td>{{t.decision||'A decidir'}}<small v-if="t.mode==='2PC'">PREPARE {{t.prepared_source?'✓':'—'}}/{{t.prepared_destination?'✓':'—'}} · COMMIT {{t.committed_source?'✓':'—'}}/{{t.committed_destination?'✓':'—'}}</small><button v-if="['PENDING','FAILOVER_PROCESSING','ROLLBACK_DECIDED'].includes(t.status)" class="btn btn-outline btn-small" :disabled="loading" @click="retryPendingTransfer(t)">Reprocessar</button></td><td>{{t.attempts}}</td></tr></tbody></table></div><p v-if="!distributed.length" class="empty">Ainda não há transferências entre regiões. Para demonstrar 2PC, mantém África e América ONLINE e transfere de uma conta de Moçambique para uma conta dos Estados Unidos. Para demonstrar failover, desliga apenas África antes da operação.</p></section><section class="panel"><div class="panel-title"><h3>Integridade dos registos</h3><button class="btn btn-outline" @click="checkAudit">Verificar auditoria SHA-256</button></div></section>
      </template>
      <template v-if="tab==='lab'&&isAdmin">
        <section class="panel">
          <div class="panel-title"><h3>Estado dos nós PostgreSQL</h3><button class="btn btn-outline btn-small" :disabled="loading" @click="refreshLab">Actualizar estados</button></div>
          <div v-if="!physical.enabled" class="node-warning">{{physical.message||'Controlador Docker indisponível. Confirma os containers e o ficheiro Compose.'}}</div>
          <div class="lab-node-grid">
            <article v-for="node in ['AFRICA','EUROPE','AMERICA','ASIA']" :key="node" class="lab-node-card">
              <div class="lab-node-header"><div><strong>{{nodeLabel(node)}}</strong><small>{{node==='ASIA'?'Continuidade e cópias':'Dados da região'}}</small></div><span :class="['status-pill',badgeClass(physicalState(node))]">{{physicalState(node)}}</span></div>
              <div class="lab-node-meta">Docker: {{physical.nodes?.[node]?.state||'Desconhecido'}}<span v-if="physical.nodes?.[node]?.error"> · {{physical.nodes[node].error}}</span><span v-if="health?.fallback?.some(f=>f.region===node)"> · Em continuidade</span></div>
              <div class="lab-node-actions">
                <button class="btn btn-outline btn-small" :disabled="loading||!physical.enabled||physicalState(node)!=='ONLINE'" @click="changePhysicalNode(node,false)">Desligar nó</button>
                <button class="btn btn-primary btn-small" :disabled="loading||!physical.enabled||physicalState(node)!=='OFFLINE'" @click="changePhysicalNode(node,true)">Ligar nó</button>
              </div>
            </article>
          </div>
          <div v-if="health?.fallback?.length" class="lab-routes"><strong>Encaminhamento activo</strong><span v-for="f in health.fallback" :key="f.region">{{regionLabel(f.region)}} → {{nodeLabel(f.active_node)}}</span></div>
        </section>
        <section class="panel">
          <div class="panel-title"><h3>Dados por região e nó físico</h3><span class="muted-small">{{labData.count||0}} registos</span></div>
          <form class="filters-grid" @submit.prevent="loadLabData">
            <label>Região dos dados<select v-model="labFilter.region"><option value="AFRICA">África</option><option value="EUROPE">Europa</option><option value="AMERICA">América</option></select></label>
            <label>País<select v-model="labFilter.country"><option value="">Todos</option><option v-for="c in labCountries" :key="c.code" :value="c.code">{{c.name}}</option></select></label>
            <label>Banco<select v-model="labFilter.bank"><option value="">Todos os bancos</option><option value="MERIDIAN">Banco Meridian</option><option v-for="b in labBanks" :key="b.id" :value="b.id">{{b.name}}</option></select></label>
            <label>Nó a consultar<select v-model="labFilter.node"><option v-for="node in ['AFRICA','EUROPE','AMERICA','ASIA']" :key="node" :value="node">{{nodeLabel(node)}}</option></select></label>
            <label>Dados<select v-model="labFilter.table"><option value="accounts">Contas e saldos</option><option value="ledger">Movimentos</option><option value="cards">Cartões</option></select></label>
            <label>Pesquisar<input v-model="labFilter.search" placeholder="Conta, titular ou referência"></label>
            <button class="btn btn-primary lab-submit" :disabled="loading" type="submit">Consultar dados</button>
          </form>
          <p v-if="labData.online===false" class="node-warning">{{labData.error||'Este nó físico encontra-se desligado.'}}</p>
          <div v-else class="table-wrap"><table><thead><tr v-if="labData.table==='accounts'"><th>Conta</th><th>Titular</th><th>Banco</th><th>País</th><th>Região</th><th>Nó físico</th><th>Saldo</th><th>Estado</th></tr><tr v-else-if="labData.table==='ledger'"><th>Data</th><th>Conta</th><th>Banco</th><th>Tipo</th><th>Montante</th><th>Referência</th><th>Nó físico</th></tr><tr v-else><th>Conta</th><th>Titular</th><th>Cartão</th><th>Estado</th><th>Nó físico</th></tr></thead>
          <tbody v-if="labData.table==='accounts'">
            <tr v-for="d in labData.rows||[]" :key="d.id"><td class="strong-cell">{{d.account_number}}</td><td>{{d.holder_name}}</td><td>{{d.bank_name}}</td><td>{{countryLabel(d.country)}}</td><td>{{regionLabel(d.region)}}</td><td>{{nodeLabel(d.physical_node)}}</td><td>{{money(d.balance,d.currency)}}</td><td><span :class="['status-pill',badgeClass(d.status)]">{{d.status}}</span></td></tr>
          </tbody><tbody v-else-if="labData.table==='ledger'">
            <tr v-for="d in labData.rows||[]" :key="d.id"><td>{{dateTime(d.created_at)}}</td><td>{{d.account_number}}</td><td>{{d.bank_name}}</td><td>{{d.kind}}</td><td>{{money(d.amount,d.currency)}}</td><td>{{d.reference}}</td><td>{{nodeLabel(d.physical_node)}}</td></tr>
          </tbody><tbody v-else>
            <tr v-for="d in labData.rows||[]" :key="d.id"><td>{{d.account_number}}</td><td>{{d.holder_name}}</td><td>•••• {{d.last_four}}</td><td>{{d.status}}</td><td>{{nodeLabel(d.physical_node)}}</td></tr>
          </tbody></table></div>
          <p v-if="labData.online!==false && !labData.rows?.length" class="empty">Sem registos para os filtros seleccionados.</p>
        </section>
        <section class="panel">
          <div class="panel-title"><h3>Replicação e consistência</h3><button class="btn btn-primary btn-small" :disabled="loading||syncing" @click="syncReplicas">Sincronizar cópias</button></div>
          <div class="lab-replica-grid"><article v-for="r in replication" :key="r.region" class="lab-replica-card"><strong>{{regionLabel(r.region)}}</strong><small>Processamento: {{nodeLabel(r.owner)}} · {{r.primary}}</small><div v-for="x in r.replicas" :key="x.node" class="lab-replica-line"><span>{{nodeLabel(x.node)}}</span><span :class="['status-pill',badgeClass(x.state)]">{{x.state}}</span><small>{{x.accounts}} contas · {{x.ledger}} movimentos</small><small v-if="x.last_sync">{{dateTime(x.last_sync)}}</small></div></article></div>
          <div class="lab-inline"><strong>Interoperabilidade</strong><span :class="['status-pill',badgeClass(interoperability?.health?.status)]">{{interoperability?.health?.status||'OFFLINE'}}</span><span>Python · HTTPS/JSON · JWT/HMAC</span><span>{{interoperability?.receipts?.length||0}} autorizações</span></div>
        </section>
        <section class="panel">
          <div class="panel-title"><h3>Testes de operações</h3></div>
          <form class="filters-grid" @submit.prevent="runLabTransfer">
            <label>Conta de origem<select v-model="labTransfer.from" required><option value="">Seleccionar conta</option><option v-for="a in ownAccounts" :key="a.id" :value="a.id">{{a.account_number}} · {{a.currency}} · {{regionLabel(a.region)}}</option></select></label>
            <label>Conta de destino<select v-model="labTransfer.to" required><option value="">Seleccionar conta</option><option v-for="a in partnerAccounts" :key="a.id" :value="a.id">{{a.account_number}} · {{a.currency}} · {{a.bank_name}}</option></select></label>
            <label>Montante<input v-model="labTransfer.amount" type="number" min="0.01" step="0.01" required></label>
            <label>Moeda<select v-model="labTransfer.currency"><option v-for="c in currencies" :key="c">{{c}}</option></select></label>
            <button class="btn btn-primary lab-submit" :disabled="loading" type="submit">Transferir e verificar saldos</button>
          </form>
          <div v-if="labProof" class="lab-proof"><div class="lab-proof-title"><strong>Resultado da transferência</strong><button class="btn btn-outline btn-small" :disabled="loading" @click="verifyLabTransfer">Verificar resultado</button><span :class="['status-pill',badgeClass(labProof.status)]">{{labProof.status}}</span></div><div class="lab-proof-items"><span>Origem: <b>{{labProof.source_account}}</b></span><span>Destino: <b>{{labProof.destination_account}}</b></span><span>Rota: <b>{{executionLabel(labProof.route)}}</b></span><span>Débito: <b>{{money(labProof.actual_debit??labProof.expected_debit,labProof.debit_currency)}}</b></span><span>Crédito: <b>{{money(labProof.actual_credit??labProof.expected_credit,labProof.credit_currency)}}</b></span><span>Conferência de saldos: <b>{{labProof.status==='COMPLETED'?(labProof.verified?'CONFIRMADA':'DIVERGENTE'):'A aguardar conclusão'}}</b></span></div></div>
          <div class="lab-divider"></div>
          <h4>Abertura de conta com região indisponível</h4>
          <form class="filters-grid" @submit.prevent="runLabOpening">
            <label>E-mail do titular<input v-model="labOpening.owner_email" type="email" required></label>
            <label>País<select v-model="labOpening.country"><option v-for="c in countries" :key="c.code" :value="c.code">{{c.name}}</option></select></label>
            <label>Moeda<select v-model="labOpening.currency"><option v-for="c in currencies" :key="c">{{c}}</option></select></label>
            <label>Saldo inicial<input v-model="labOpening.opening_balance" type="number" min="0" step="0.01"></label>
            <button class="btn btn-primary lab-submit" :disabled="loading" type="submit">Criar conta e verificar</button>
          </form>
          <div v-if="labOpeningProof" class="lab-inline"><strong>{{labOpeningProof.account_number}}</strong><span :class="['status-pill',badgeClass(labOpeningProof.status)]">{{labOpeningProof.status}}</span><button class="btn btn-outline btn-small" :disabled="loading" @click="verifyLabOpening">Verificar conta</button></div>
        </section>
        <section class="panel"><div class="panel-title"><h3>Resultados dos testes</h3><div class="lab-inline-actions"><button class="btn btn-outline btn-small" :disabled="!testEvents.length" @click="exportTestResults">Exportar evidências</button><button class="text-link" @click="testEvents=[]">Limpar</button></div></div>
          <div v-if="!testEvents.length" class="empty">Executa uma operação para consultar o resultado.</div>
          <div v-for="event in testEvents" :key="event.id" class="lab-event"><small>{{dateTime(event.at)}}</small><strong>{{event.name}}</strong><span :class="['status-pill',badgeClass(event.state)]">{{event.state}}</span><div>{{event.detail}}</div></div>
        </section>
      </template>
      <footer>© Banco Meridian</footer>
    </main>
  </div>
  <div v-if="notice" :class="['toast', {danger:noticeError}]" role="status">{{ notice }}</div>
</template>
