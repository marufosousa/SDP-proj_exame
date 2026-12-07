// Ordem para failover: preferir o nó que já detém dados actuais de uma região,
// depois os outros nós saudáveis. A verificação da disponibilidade e dos dados
// é feita pelo motor da transferência, nunca por esta função pura.
export function executionCandidates(sourceRoute, destinationRoute, allNodes, previousNode=null) {
  const candidates=[previousNode,
    // Se só um participante perdeu o primário, usar o primário SAUDÁVEL
    // do outro participante. Evita crédito num nó secundário que possa ser
    // sobrescrito pela sincronização do destino original.
    sourceRoute?.fallback&&!destinationRoute?.fallback?destinationRoute?.node:null,
    destinationRoute?.fallback&&!sourceRoute?.fallback?sourceRoute?.node:null,
    sourceRoute?.fallback?sourceRoute.node:null,
    destinationRoute?.fallback?destinationRoute.node:null,
    sourceRoute?.node,destinationRoute?.node,...allNodes];
  return [...new Set(candidates.filter(Boolean))];
}
