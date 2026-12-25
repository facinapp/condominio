/**
 * Plano do condomínio.
 *
 * Duas medidas, sempre do condomínio inteiro, nunca por morador:
 * chamados resolvidos no mês (America/Sao_Paulo) e unidades cadastradas.
 * O contador de chamados sobe só quando o chamado é resolvido, uma vez.
 * Ao passar do teto do grátis abre um aviso de 72 horas. Durante o aviso
 * tudo segue. Depois, só criação nova da medida que estourou pausa.
 */
import { get, query, run } from "../db.ts";
import { PLG, textosProposta } from "./plg-config.ts";

export const MSG_CHAMADO_PAUSADO =
  "Chamado novo está pausado neste condomínio. O aviso de 72 horas terminou. Chamado que já existe, reserva, caixa e histórico seguem normais.";
export const MSG_UNIDADE_PAUSADA =
  "Unidade nova está pausada neste condomínio. O aviso de 72 horas terminou. Unidade que já existe segue normal.";
export const MSG_UNIDADE_PUBLICA =
  "Esta unidade ainda não está cadastrada e o condomínio chegou ao limite de unidades. Fale com a administração para cadastrar.";
export const MSG_AREA_PAGA =
  `No grátis o condomínio cadastra até ${PLG.tetoAreasGratis} áreas comuns. O plano pago tira esse limite.`;
export const MSG_RECURSO_PAGO =
  "Isso faz parte do plano pago. No grátis o dia a dia do condomínio segue inteiro.";
export const MSG_EQUIPE_CHEIA =
  "O painel já está com todas as pessoas deste plano. Dá para registrar uma pessoa a mais ou o plano pago, sem cobrança por aqui.";

const FUSO = "America/Sao_Paulo";

export interface PlanoRow {
  tenant_id: string;
  plano: string;
  ativado_em: string;
  origem: string;
  carencia_ate: string;
  carencia_motivo: string;
  faixas_unidades: number;
  usuarios_extras: number;
}

export function mesSaoPaulo(agora: Date = new Date()): string {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(agora);
  const ano = partes.find((p) => p.type === "year")?.value ?? "0000";
  const mes = partes.find((p) => p.type === "month")?.value ?? "01";
  return `${ano}-${mes}`;
}

export function rotuloQuando(iso: string): string {
  if (!iso) return "";
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(data);
}

function chaveUnidade(bloco: string, apartamento: string): string {
  return `${bloco.trim().toLowerCase()}|${apartamento.trim().toLowerCase()}`;
}

async function garantirPlano(tenant: string): Promise<PlanoRow> {
  const atual = await get<PlanoRow>(
    `SELECT tenant_id, plano, ativado_em, origem, carencia_ate, carencia_motivo,
            faixas_unidades, usuarios_extras
     FROM tenant_plano WHERE tenant_id = ?`,
    [tenant],
  );
  if (atual) return atual;
  await run(
    "INSERT OR IGNORE INTO tenant_plano (tenant_id, plano, origem) VALUES (?, 'gratis', 'manual')",
    [tenant],
  );
  return (await get<PlanoRow>(
    `SELECT tenant_id, plano, ativado_em, origem, carencia_ate, carencia_motivo,
            faixas_unidades, usuarios_extras
     FROM tenant_plano WHERE tenant_id = ?`,
    [tenant],
  ))!;
}

export async function contarUnidades(tenant: string): Promise<number> {
  const row = await get<{ total: number }>(
    `SELECT COUNT(*) as total FROM (
       SELECT lower(trim(bloco)) as bloco, lower(trim(apartamento)) as apartamento
       FROM moradores WHERE tenant_id = ?
       GROUP BY lower(trim(bloco)), lower(trim(apartamento))
     )`,
    [tenant],
  );
  return Number(row?.total ?? 0);
}

export async function chamadosDoMes(tenant: string, agora: Date = new Date()): Promise<number> {
  const row = await get<{ chamados: number }>(
    "SELECT chamados FROM uso_mensal WHERE tenant_id = ? AND mes = ?",
    [tenant, mesSaoPaulo(agora)],
  );
  return Number(row?.chamados ?? 0);
}

export function tetoUnidades(plano: PlanoRow): number {
  return PLG.tetoUnidadesGratis + Number(plano.faixas_unidades || 0) * PLG.unidadesPorFaixa;
}

export function tetoUsuarios(plano: PlanoRow): number {
  const base = plano.plano === "pago" ? PLG.usuariosPainelPago : PLG.usuariosPainelGratis;
  return base + Number(plano.usuarios_extras || 0);
}

export async function contarUsuarios(tenant: string): Promise<number> {
  const row = await get<{ total: number }>(
    "SELECT COUNT(*) as total FROM tenant_contas WHERE tenant_id = ?",
    [tenant],
  );
  return Number(row?.total ?? 0);
}

/**
 * Sobe o contador do mês uma única vez por chamado resolvido.
 * Criar o chamado não conta. Fechar sem resolver não conta.
 */
export async function contarChamadoResolvido(
  tenant: string,
  chamadoId: number,
  agora: Date = new Date(),
): Promise<{ contou: boolean; chamados: number; mes: string }> {
  const mes = mesSaoPaulo(agora);
  const ja = await get<{ chamado_id: number }>(
    "SELECT chamado_id FROM uso_chamado_contado WHERE tenant_id = ? AND chamado_id = ?",
    [tenant, chamadoId],
  );
  if (ja) return { contou: false, chamados: await chamadosDoMes(tenant, agora), mes };
  await run(
    "INSERT INTO uso_chamado_contado (tenant_id, chamado_id, mes) VALUES (?, ?, ?)",
    [tenant, chamadoId, mes],
  );
  await run(
    `INSERT INTO uso_mensal (tenant_id, mes, chamados) VALUES (?, ?, 1)
     ON CONFLICT(tenant_id, mes) DO UPDATE SET chamados = chamados + 1`,
    [tenant, mes],
  );
  return { contou: true, chamados: await chamadosDoMes(tenant, agora), mes };
}

export interface Trava {
  pago: boolean;
  chamadosMes: number;
  tetoChamados: number;
  unidades: number;
  tetoUnidades: number;
  carencia: boolean;
  carenciaAte: string;
  bloqueiaChamados: boolean;
  bloqueiaUnidades: boolean;
  motivo: string;
}

export async function sincronizarCarencia(tenant: string, agora: Date = new Date()): Promise<Trava> {
  const plano = await garantirPlano(tenant);
  const chamadosMes = await chamadosDoMes(tenant, agora);
  const unidades = await contarUnidades(tenant);
  const limiteUnidades = tetoUnidades(plano);
  if (plano.plano === "pago") {
    return {
      pago: true,
      chamadosMes,
      tetoChamados: PLG.tetoChamadosMesGratis,
      unidades,
      tetoUnidades: limiteUnidades,
      carencia: false,
      carenciaAte: "",
      bloqueiaChamados: false,
      bloqueiaUnidades: false,
      motivo: "",
    };
  }
  const estourouChamados = chamadosMes >= PLG.tetoChamadosMesGratis;
  const estourouUnidades = unidades >= limiteUnidades;
  if (!estourouChamados && !estourouUnidades) {
    if (plano.carencia_ate) {
      await run(
        "UPDATE tenant_plano SET carencia_ate = '', carencia_motivo = '', updated_at = datetime('now') WHERE tenant_id = ?",
        [tenant],
      );
    }
    return {
      pago: false,
      chamadosMes,
      tetoChamados: PLG.tetoChamadosMesGratis,
      unidades,
      tetoUnidades: limiteUnidades,
      carencia: false,
      carenciaAte: "",
      bloqueiaChamados: false,
      bloqueiaUnidades: false,
      motivo: "",
    };
  }
  const motivos = [
    estourouChamados ? "chamados" : "",
    estourouUnidades ? "unidades" : "",
  ].filter(Boolean).join(",");
  let ate = plano.carencia_ate;
  if (!ate) {
    ate = new Date(agora.getTime() + PLG.carenciaHoras * 60 * 60 * 1000).toISOString();
    await run(
      `UPDATE tenant_plano SET carencia_ate = ?, carencia_motivo = ?, updated_at = datetime('now') WHERE tenant_id = ?`,
      [ate, motivos, tenant],
    );
  } else if (plano.carencia_motivo !== motivos) {
    await run(
      "UPDATE tenant_plano SET carencia_motivo = ?, updated_at = datetime('now') WHERE tenant_id = ?",
      [motivos, tenant],
    );
  }
  const dentro = new Date(ate).getTime() > agora.getTime();
  return {
    pago: false,
    chamadosMes,
    tetoChamados: PLG.tetoChamadosMesGratis,
    unidades,
    tetoUnidades: limiteUnidades,
    carencia: dentro,
    carenciaAte: ate,
    bloqueiaChamados: !dentro && estourouChamados,
    bloqueiaUnidades: !dentro && estourouUnidades,
    motivo: motivos,
  };
}

export async function podeCriarChamado(tenant: string, agora: Date = new Date()): Promise<{ ok: boolean; error?: string }> {
  const trava = await sincronizarCarencia(tenant, agora);
  if (trava.bloqueiaChamados) return { ok: false, error: MSG_CHAMADO_PAUSADO };
  return { ok: true };
}

/**
 * Teto de unidades para quem cria pela página pública (anônimo): o teto do
 * grátis mais as faixas, SEM a carência de 72 h, que é do síndico. Plano
 * pago: sem teto (null). Quem grava confere numa instrução só
 * (`findOrCreateMorador`), então pedidos em paralelo não passam do teto.
 */
export async function tetoUnidadesPublicas(tenant: string): Promise<number | null> {
  const plano = await garantirPlano(tenant);
  if (plano.plano === "pago") return null;
  return tetoUnidades(plano);
}

export async function unidadeExiste(tenant: string, bloco: string, apartamento: string): Promise<boolean> {
  const alvo = chaveUnidade(bloco, apartamento);
  const rows = await query<{ bloco: string; apartamento: string }>(
    "SELECT bloco, apartamento FROM moradores WHERE tenant_id = ?",
    [tenant],
  );
  return rows.some((row) => chaveUnidade(row.bloco, row.apartamento) === alvo);
}

export async function podeNovaUnidade(
  tenant: string,
  bloco: string,
  apartamento: string,
  agora: Date = new Date(),
): Promise<{ ok: boolean; error?: string }> {
  if (await unidadeExiste(tenant, bloco, apartamento)) return { ok: true };
  const trava = await sincronizarCarencia(tenant, agora);
  if (trava.bloqueiaUnidades) return { ok: false, error: MSG_UNIDADE_PAUSADA };
  return { ok: true };
}

export async function podeNovaArea(tenant: string): Promise<{ ok: boolean; error?: string }> {
  const plano = await garantirPlano(tenant);
  if (plano.plano === "pago") return { ok: true };
  const row = await get<{ total: number }>(
    "SELECT COUNT(*) as total FROM areas_comuns WHERE tenant_id = ?",
    [tenant],
  );
  if (Number(row?.total ?? 0) >= PLG.tetoAreasGratis) return { ok: false, error: MSG_AREA_PAGA };
  return { ok: true };
}

export async function mostrarMarca(tenant: string): Promise<boolean> {
  return !(await recursoPago(tenant));
}

export async function recursoPago(tenant: string): Promise<boolean> {
  const plano = await garantirPlano(tenant);
  return plano.plano === "pago";
}

export async function podeNovaPessoaPainel(tenant: string): Promise<{ ok: boolean; error?: string; teto: number; atual: number }> {
  const plano = await garantirPlano(tenant);
  const atual = await contarUsuarios(tenant);
  const teto = tetoUsuarios(plano);
  if (atual >= teto) return { ok: false, error: MSG_EQUIPE_CHEIA, teto, atual };
  return { ok: true, teto, atual };
}

export async function avisoAindaFixado(tenant: string, criadoEm: string, fixado: number, agora: Date = new Date()): Promise<boolean> {
  if (fixado !== 1) return false;
  const plano = await garantirPlano(tenant);
  if (plano.plano === "pago") return true;
  const criado = Date.parse(criadoEm.includes("T") ? criadoEm : criadoEm.replace(" ", "T") + "Z");
  if (!Number.isFinite(criado)) return true;
  const limite = PLG.avisoFixadoDiasGratis * 24 * 60 * 60 * 1000;
  return agora.getTime() - criado < limite;
}

export async function painelPlano(tenant: string, agora: Date = new Date()) {
  const trava = await sincronizarCarencia(tenant, agora);
  const plano = await garantirPlano(tenant);
  const usuarios = await contarUsuarios(tenant);
  const proposta = textosProposta();
  return {
    plano: plano.plano === "pago" ? "pago" : "gratis",
    origem: "manual",
    ativadoEm: plano.ativado_em || "",
    ativadoEmRotulo: rotuloQuando(plano.ativado_em),
    mes: mesSaoPaulo(agora),
    chamadosMes: trava.chamadosMes,
    tetoChamados: trava.pago ? null : trava.tetoChamados,
    chamadosIlimitados: trava.pago,
    unidades: trava.unidades,
    tetoUnidades: trava.pago ? null : trava.tetoUnidades,
    unidadesIlimitadas: trava.pago,
    carencia: trava.carencia,
    carenciaAte: trava.carencia ? trava.carenciaAte : "",
    carenciaAteRotulo: trava.carencia ? rotuloQuando(trava.carenciaAte) : "",
    bloqueiaChamados: trava.bloqueiaChamados,
    bloqueiaUnidades: trava.bloqueiaUnidades,
    motivo: trava.motivo,
    marca: !trava.pago,
    usuarios,
    tetoUsuarios: tetoUsuarios(plano),
    faixasUnidades: Number(plano.faixas_unidades || 0),
    usuariosExtras: Number(plano.usuarios_extras || 0),
    proposta,
    recursos: [
      { id: "assembleia", nome: "Prestação para a assembleia", incluso: trava.pago },
      { id: "caixa_periodo", nome: "Fechamento do caixa por período", incluso: trava.pago },
      { id: "retorno", nome: "Retorno de chamado no WhatsApp, com 1 toque", incluso: trava.pago },
      { id: "equipe", nome: `Até ${PLG.usuariosPainelPago} pessoas no painel`, incluso: trava.pago },
      { id: "marca", nome: "Página do condomínio sem a assinatura do facin", incluso: trava.pago },
      { id: "areas", nome: "Áreas comuns sem limite prático", incluso: trava.pago },
      { id: "aviso", nome: "Aviso fixado sem prazo", incluso: trava.pago },
    ],
  };
}

/**
 * Ativação manual pelo suporte. Só `pago` e `gratis` mudam a origem para
 * 'manual'; as faixas de unidades e pessoas extras não mexem na origem, para
 * um plano pago pelo thelinkpays continuar voltando ao grátis quando a
 * assinatura for cancelada (lib/thelinkpays.ts só rebaixa origem
 * 'thelinkpays').
 */
export async function registrarPlanoManual(
  tenant: string,
  acao: string,
  agora: Date = new Date(),
): Promise<{ ok: boolean; error?: string }> {
  await garantirPlano(tenant);
  if (acao === "pago") {
    await run(
      `UPDATE tenant_plano
       SET plano = 'pago', ativado_em = ?, origem = 'manual', updated_at = datetime('now')
       WHERE tenant_id = ?`,
      [agora.toISOString(), tenant],
    );
    return { ok: true };
  }
  if (acao === "gratis") {
    await run(
      `UPDATE tenant_plano SET plano = 'gratis', origem = 'manual', updated_at = datetime('now') WHERE tenant_id = ?`,
      [tenant],
    );
    return { ok: true };
  }
  if (acao === "faixa_unidades") {
    await run(
      `UPDATE tenant_plano SET faixas_unidades = faixas_unidades + 1, updated_at = datetime('now') WHERE tenant_id = ?`,
      [tenant],
    );
    return { ok: true };
  }
  if (acao === "retirar_faixa") {
    await run(
      `UPDATE tenant_plano
       SET faixas_unidades = CASE WHEN faixas_unidades > 0 THEN faixas_unidades - 1 ELSE 0 END,
           updated_at = datetime('now')
       WHERE tenant_id = ?`,
      [tenant],
    );
    return { ok: true };
  }
  if (acao === "usuario_extra") {
    await run(
      `UPDATE tenant_plano SET usuarios_extras = usuarios_extras + 1, updated_at = datetime('now') WHERE tenant_id = ?`,
      [tenant],
    );
    return { ok: true };
  }
  if (acao === "retirar_usuario") {
    await run(
      `UPDATE tenant_plano
       SET usuarios_extras = CASE WHEN usuarios_extras > 0 THEN usuarios_extras - 1 ELSE 0 END,
           updated_at = datetime('now')
       WHERE tenant_id = ?`,
      [tenant],
    );
    return { ok: true };
  }
  return { ok: false, error: "Ação de plano desconhecida." };
}

export async function relatorioPeriodo(tenant: string, de: string, ate: string) {
  if (!(await recursoPago(tenant))) return { ok: false as const, error: MSG_RECURSO_PAGO };
  const porCategoria = await query<{ categoria: string; total: number }>(
    `SELECT categoria, COUNT(*) as total FROM chamados
     WHERE tenant_id = ? AND substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?
     GROUP BY categoria ORDER BY total DESC`,
    [tenant, de, ate],
  );
  const tempo = await get<{ horas: number | null }>(
    `SELECT AVG((julianday(c.updated_at) - julianday(c.created_at)) * 24) as horas
     FROM chamados c
     INNER JOIN uso_chamado_contado u ON u.chamado_id = c.id AND u.tenant_id = c.tenant_id
     WHERE c.tenant_id = ? AND substr(c.created_at, 1, 10) >= ? AND substr(c.created_at, 1, 10) <= ?`,
    [tenant, de, ate],
  );
  const porArea = await query<{ area: string; total: number }>(
    `SELECT COALESCE(a.name, 'Área') as area, COUNT(*) as total
     FROM reservas r
     LEFT JOIN areas_comuns a ON a.id = r.area_id AND a.tenant_id = r.tenant_id
     WHERE r.tenant_id = ? AND r.scheduled_date >= ? AND r.scheduled_date <= ?
     GROUP BY area ORDER BY total DESC`,
    [tenant, de, ate],
  );
  const taxas = await get<{ total: number }>(
    `SELECT COALESCE(SUM(valor), 0) as total FROM caixa_movimentos
     WHERE tenant_id = ? AND tipo = 'entrada' AND data >= ? AND data <= ?`,
    [tenant, de, ate],
  );
  return {
    ok: true as const,
    de,
    ate,
    chamadosPorCategoria: porCategoria,
    horasMediasAteResolucao: tempo?.horas == null ? null : Math.round(Number(tempo.horas) * 10) / 10,
    reservasPorArea: porArea,
    taxasRecebidas: Number(taxas?.total ?? 0),
  };
}

export async function caixaPeriodo(tenant: string, de: string, ate: string) {
  if (!(await recursoPago(tenant))) return { ok: false as const, error: MSG_RECURSO_PAGO };
  const row = await get<{ entradas: number; saidas: number }>(
    `SELECT
       COALESCE(SUM(CASE WHEN tipo = 'entrada' THEN valor ELSE 0 END), 0) as entradas,
       COALESCE(SUM(CASE WHEN tipo = 'saida' THEN valor ELSE 0 END), 0) as saidas
     FROM caixa_movimentos
     WHERE tenant_id = ? AND data >= ? AND data <= ?`,
    [tenant, de, ate],
  );
  const entradas = Number(row?.entradas ?? 0);
  const saidas = Number(row?.saidas ?? 0);
  return { ok: true as const, de, ate, entradas, saidas, saldo: entradas - saidas };
}
