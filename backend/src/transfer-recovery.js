// Regras puras: uma falha temporária não deve provocar tentativas sem limite
// de três em três segundos, nem ser apresentada como uma nova transferência.
export function retryDelayMs(attempts) {
  const n = Math.max(0, Number(attempts) || 0);
  return Math.min(60000, 3000 * (2 ** Math.min(n, 5)));
}
export function transferMode(tx) {
  if (tx?.decision === 'FAILOVER_COMMIT' || tx?.status === 'FAILOVER_PROCESSING') return 'FAILOVER_ATOMICO';
  if (tx?.source_region === tx?.destination_region) return 'LOCAL_ATOMICO';
  return '2PC';
}
export function isDefinitiveFailure(error) {
  return ['INSUFFICIENT_FUNDS','ACCOUNT_BLOCKED','AMOUNT_TOO_SMALL','PARTNER_REJECTED','INVALID_CURRENCY'].includes(error?.code);
}
