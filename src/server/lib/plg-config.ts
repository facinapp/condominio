/**
 * Um único lugar para teto e preço proposto do condomínio.
 * Trocar um número aqui muda o grátis inteiro. Preço é proposta,
 * não cobrança: nada neste arquivo dispara pagamento.
 */
export const PLG = {
  tetoUnidadesGratis: 20,
  tetoChamadosMesGratis: 40,
  unidadesPorFaixa: 40,
  carenciaHoras: 72,
  usuariosPainelGratis: 2,
  usuariosPainelPago: 5,
  tetoAreasGratis: 8,
  avisoFixadoDiasGratis: 30,
  propostaCentavos: {
    planoMensal: 4990,
    planoAnualPorMes: 3990,
    faixaUnidades: 1990,
    usuarioExtra: 990,
  },
} as const;

export function reaisDeCentavos(centavos: number): string {
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function textosProposta() {
  const p = PLG.propostaCentavos;
  return {
    planoMensal: `${reaisDeCentavos(p.planoMensal)} por mês por condomínio`,
    planoAnual: `${reaisDeCentavos(p.planoAnualPorMes)} por mês no plano de 12 meses`,
    faixaUnidades: `${reaisDeCentavos(p.faixaUnidades)} por mês a faixa de ${PLG.unidadesPorFaixa} unidades`,
    usuarioExtra: `${reaisDeCentavos(p.usuarioExtra)} por mês cada pessoa a mais no painel`,
    aviso: "Valores em estudo. Nada é cobrado por aqui.",
  };
}
