/**
 * Reservas de áreas comuns — máquina de status, conflito de horário e caixa.
 *
 * Status: pendente -> aprovada -> concluida
 *          pendente -> recusada | cancelada
 *          aprovada -> cancelada
 * Conflito: mesma área, mesmo dia, horários que se sobrepõem.
 */
import { get, query, run } from "../db.ts";

export interface ReservaRow {
  id: number;
  identifier: string;
  morador_id: number;
  area_id: number;
  scheduled_date: string;
  start_time: string;
  end_time: string;
  status: string;
  origem: string;
  observacoes: string;
  taxa: number;
  taxa_status: string;
  taxa_pix: string;
  forma_pagamento: string;
  morador_name: string;
  morador_phone: string;
  morador_bloco: string;
  morador_apartamento: string;
  area_name: string;
}

export const RESERVA_STATUSES = [
  "pendente", "aprovada", "recusada", "cancelada", "concluida",
] as const;

export type ReservaStatus = (typeof RESERVA_STATUSES)[number];

export const ALLOWED_TRANSITIONS: Record<ReservaStatus, ReservaStatus[]> = {
  pendente: ["aprovada", "recusada", "cancelada"],
  aprovada: ["concluida", "cancelada"],
  recusada: [],
  cancelada: [],
  concluida: [],
};

export function canTransition(from: string, to: string): boolean {
  const allowed = ALLOWED_TRANSITIONS[from as ReservaStatus];
  return allowed ? (allowed as string[]).includes(to) : false;
}

const RESERVA_SELECT = `
  SELECT r.*, m.name as morador_name, m.phone as morador_phone,
         m.bloco as morador_bloco, m.apartamento as morador_apartamento,
         a.name as area_name
  FROM reservas r
  LEFT JOIN moradores m ON m.id = r.morador_id AND m.tenant_id = r.tenant_id
  LEFT JOIN areas_comuns a ON a.id = r.area_id AND a.tenant_id = r.tenant_id
`;

export async function getReserva(tenant: string, id: number): Promise<ReservaRow | null> {
  return (await get<ReservaRow>(`${RESERVA_SELECT} WHERE r.id = ? AND r.tenant_id = ?`, [id, tenant])) ?? null;
}

export async function getReservaByIdentifier(tenant: string, identifier: string): Promise<ReservaRow | null> {
  return (await get<ReservaRow>(`${RESERVA_SELECT} WHERE r.identifier = ? AND r.tenant_id = ?`, [identifier, tenant])) ?? null;
}

export async function listReservasForDate(tenant: string, dateISO: string): Promise<ReservaRow[]> {
  return query<ReservaRow>(
    `${RESERVA_SELECT} WHERE r.tenant_id = ? AND r.scheduled_date = ? ORDER BY r.start_time, r.id`,
    [tenant, dateISO],
  );
}

/** Há conflito de horário na mesma área (pendente ou aprovada)? */
export async function hasConflict(
  tenant: string,
  areaId: number,
  dateISO: string,
  start: string,
  end: string,
  excludeId = 0,
): Promise<boolean> {
  const rows = await query<{ id: number; start_time: string; end_time: string }>(
    `SELECT id, start_time, end_time FROM reservas
     WHERE tenant_id = ? AND area_id = ? AND scheduled_date = ?
       AND status IN ('pendente', 'aprovada')
       AND id != ?`,
    [tenant, areaId, dateISO, excludeId],
  );
  return rows.some((r) => start < r.end_time && end > r.start_time);
}

export interface CaixaRow {
  date: string;
  total: number;
  entradas: number;
  saidas: number;
  por_forma: Record<string, number>;
  movimentos: Array<{
    id: number;
    tipo: string;
    valor: number;
    forma_pagamento: string;
    descricao: string;
    reserva_id: number;
  }>;
}

/** Caixa do dia: movimentos avulsos + taxas de reserva confirmadas no dia. */
export async function caixaDoDia(tenant: string, dateISO: string): Promise<CaixaRow> {
  const movimentos = await query<{
    id: number; tipo: string; valor: number; forma_pagamento: string; descricao: string; reserva_id: number;
  }>(
    `SELECT id, tipo, valor, forma_pagamento, descricao, reserva_id
     FROM caixa_movimentos WHERE tenant_id = ? AND data = ? ORDER BY id`,
    [tenant, dateISO],
  );
  const por_forma: Record<string, number> = {};
  let entradas = 0;
  let saidas = 0;
  for (const m of movimentos) {
    if (m.tipo === "saida") {
      saidas += m.valor;
    } else {
      entradas += m.valor;
      const forma = m.forma_pagamento || "outro";
      por_forma[forma] = (por_forma[forma] ?? 0) + m.valor;
    }
  }
  return {
    date: dateISO,
    total: entradas - saidas,
    entradas,
    saidas,
    por_forma,
    movimentos,
  };
}

export async function resumoDoDia(tenant: string, dateISO: string): Promise<{
  data: string;
  chamados_abertos: number;
  reservas_do_dia: number;
  por_status_reserva: Record<string, number>;
  por_status_chamado: Record<string, number>;
  caixa: number;
  proximas_reservas: ReservaRow[];
}> {
  const reservas = await listReservasForDate(tenant, dateISO);
  const chamados = await query<{ status: string; count: number }>(
    `SELECT status, COUNT(*) as count FROM chamados
     WHERE tenant_id = ? AND status IN ('aberto', 'em_andamento') GROUP BY status`,
    [tenant],
  );
  const por_status_chamado: Record<string, number> = {};
  let chamados_abertos = 0;
  for (const c of chamados) {
    por_status_chamado[c.status] = c.count;
    chamados_abertos += c.count;
  }
  const por_status_reserva: Record<string, number> = {};
  for (const r of reservas) {
    por_status_reserva[r.status] = (por_status_reserva[r.status] ?? 0) + 1;
  }
  const caixa = await caixaDoDia(tenant, dateISO);
  return {
    data: dateISO,
    chamados_abertos,
    reservas_do_dia: reservas.length,
    por_status_reserva,
    por_status_chamado,
    caixa: caixa.total,
    proximas_reservas: reservas.filter((r) => r.status === "pendente" || r.status === "aprovada"),
  };
}

/** Confirma taxa de reserva e lança no caixa do dia. */
export async function confirmarTaxa(
  tenant: string,
  reservaId: number,
  formaPagamento: string,
  dataCaixa: string,
): Promise<{ ok: boolean; error?: string }> {
  const reserva = await getReserva(tenant, reservaId);
  if (!reserva) return { ok: false, error: "Reserva não encontrada." };
  if (reserva.taxa <= 0) return { ok: false, error: "Esta reserva não tem taxa." };
  if (reserva.taxa_status === "confirmado") return { ok: false, error: "Taxa já confirmada." };
  const forma = formaPagamento.trim() || "pix";
  // Só um pedido muda a taxa para confirmada (toque duplo ou duas abas não
  // lançam a entrada duas vezes no caixa).
  const mudou = await run(
    "UPDATE reservas SET taxa_status = 'confirmado', forma_pagamento = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND taxa_status <> 'confirmado'",
    [forma, reservaId, tenant],
  );
  if (!mudou.changes) return { ok: false, error: "Taxa já confirmada." };
  await run(
    `INSERT INTO caixa_movimentos (tenant_id, data, tipo, valor, forma_pagamento, descricao, reserva_id)
     VALUES (?, ?, 'entrada', ?, ?, ?, ?)`,
    [tenant, dataCaixa, reserva.taxa, forma, `Taxa da reserva ${reserva.identifier}, ${reserva.area_name}`, reservaId],
  );
  return { ok: true };
}
