// O coordenador é usado com sessões consultivas (advisory locks) e consultas
// aninhadas. Um pool de 2 ligações provoca espera circular no failover.
export function coordinatorPoolSize(value) {
  const requested=Number(value);
  if(!Number.isFinite(requested)||requested<8)return 8;
  return Math.min(12,Math.floor(requested));
}
