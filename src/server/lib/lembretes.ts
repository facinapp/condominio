/**
 * Fila de WhatsApp MANUAL — padrão de nascimento do facin.
 *
 * Tipos:
 *   - lembrete: janela antes da reserva
 *   - chamado_resolvido: aviso quando o chamado é resolvido
 *   - reserva_aprovada: confirmação de aprovação
 */
import { get, query, run } from "../db.ts";
import {
  waMeLink, chamadoResolvidoMessage, reservaAprovadaMessage, reservaLembreteMessage,
} from "../../shared/mensagens.ts";
import { CATEGORIA_LABELS, type Categoria } from "./chamados.ts";

export type TipoFila = "lembrete" | "chamado_resolvido" | "reserva_aprovada";

export interface FilaItem {
  id: number;
  reserva_id: number;
  chamado_id: number;
  identifier: string;
  morador_id: number;
  morador_name: string;
  morador_phone: string;
  tipo: TipoFila;
  janela_min: number | null;
  mensagem: string;
  enviar_apos: string;
  status: string;
  whatsapp_link: string;
}

export function dueISO(dateISO: string, startTime: string, minutos: number): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  const [hh, mm] = startTime.split(":").map(Number);
  const dt = new Date(y, m - 1, d, hh, mm - minutos, 0, 0);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}T${p(dt.getHours())}:${p(dt.getMinutes())}`;
}

export function parseLocalISO(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value ?? "");
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
}

export function janelaVencida(enviarApos: string, agora: Date): boolean {
  const p = (n: number) => String(n).padStart(2, "0");
  const agoraISO = `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}T${p(agora.getHours())}:${p(agora.getMinutes())}`;
  return enviarApos <= agoraISO;
}

export async function gerarFilaReserva(
  tenant: string,
  shopName: string,
  reserva: {
    id: number;
    identifier: string;
    morador_name: string;
    morador_phone: string;
    area_name: string;
    scheduled_date: string;
    start_time: string;
    status: string;
    nao_receber_whatsapp: number;
  },
  janelasMin: number[],
): Promise<number> {
  if (reserva.nao_receber_whatsapp === 1) return 0;
  if (reserva.status === "cancelada" || reserva.status === "recusada" || reserva.status === "concluida") return 0;
  const base = {
    shopName,
    clientName: reserva.morador_name,
    areaName: reserva.area_name || "área comum",
    date: reserva.scheduled_date,
    startTime: reserva.start_time,
  };
  if (reserva.status === "aprovada") {
    await run(
      `INSERT OR IGNORE INTO lembretes_fila (tenant_id, reserva_id, chamado_id, tipo, janela_min, mensagem, enviar_apos)
       VALUES (?, ?, NULL, 'reserva_aprovada', 0, ?, datetime('now'))`,
      [tenant, reserva.id, reservaAprovadaMessage(base)],
    );
  }
  for (const janela of janelasMin) {
    await run(
      `INSERT OR IGNORE INTO lembretes_fila (tenant_id, reserva_id, chamado_id, tipo, janela_min, mensagem, enviar_apos)
       VALUES (?, ?, NULL, 'lembrete', ?, ?, ?)`,
      [tenant, reserva.id, janela, reservaLembreteMessage(base), dueISO(reserva.scheduled_date, reserva.start_time, janela)],
    );
  }
  const count = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM lembretes_fila WHERE tenant_id = ? AND reserva_id = ?",
    [tenant, reserva.id],
  );
  return count?.count ?? 0;
}

export async function gerarFilaChamadoResolvido(
  tenant: string,
  shopName: string,
  chamado: {
    id: number;
    identifier: string;
    categoria: string;
    morador_name: string;
    morador_phone: string;
    nao_receber_whatsapp: number;
  },
): Promise<boolean> {
  if (chamado.nao_receber_whatsapp === 1) return false;
  const label = CATEGORIA_LABELS[chamado.categoria as Categoria] ?? chamado.categoria;
  const mensagem = chamadoResolvidoMessage({
    shopName,
    clientName: chamado.morador_name,
    identifier: chamado.identifier,
    categoria: label,
  });
  await run(
    `INSERT OR IGNORE INTO lembretes_fila (tenant_id, reserva_id, chamado_id, tipo, janela_min, mensagem, enviar_apos)
     VALUES (?, NULL, ?, 'chamado_resolvido', 0, ?, datetime('now'))`,
    [tenant, chamado.id, mensagem],
  );
  return true;
}

export async function cancelarFilaReserva(tenant: string, reservaId: number): Promise<void> {
  await run(
    "UPDATE lembretes_fila SET status = 'cancelado' WHERE tenant_id = ? AND reserva_id = ? AND status = 'pendente'",
    [tenant, reservaId],
  );
}

export async function listarFila(tenant: string): Promise<FilaItem[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT f.id, f.reserva_id, f.chamado_id, f.tipo, f.janela_min, f.mensagem, f.enviar_apos, f.status,
            COALESCE(r.identifier, c.identifier, '') as identifier,
            COALESCE(r.morador_id, c.morador_id, 0) as morador_id,
            COALESCE(mr.name, mc.name, '') as morador_name,
            COALESCE(mr.phone, mc.phone, '') as morador_phone
     FROM lembretes_fila f
     LEFT JOIN reservas r ON r.id = f.reserva_id AND r.tenant_id = f.tenant_id
     LEFT JOIN chamados c ON c.id = f.chamado_id AND c.tenant_id = f.tenant_id
     LEFT JOIN moradores mr ON mr.id = r.morador_id AND mr.tenant_id = f.tenant_id
     LEFT JOIN moradores mc ON mc.id = c.morador_id AND mc.tenant_id = f.tenant_id
     WHERE f.tenant_id = ? AND f.status IN ('pendente', 'enviado')
     ORDER BY f.enviar_apos ASC, f.id ASC`,
    [tenant],
  );
  return rows.map((r) => {
    const mensagem = (r.mensagem as string) || "";
    return {
      id: r.id as number,
      reserva_id: (r.reserva_id as number) ?? 0,
      chamado_id: (r.chamado_id as number) ?? 0,
      identifier: (r.identifier as string) || "",
      morador_id: (r.morador_id as number) ?? 0,
      morador_name: (r.morador_name as string) || "",
      morador_phone: (r.morador_phone as string) || "",
      tipo: (r.tipo as TipoFila) || "lembrete",
      janela_min: (r.janela_min as number | null) ?? null,
      mensagem,
      enviar_apos: (r.enviar_apos as string) || "",
      status: (r.status as string) || "pendente",
      whatsapp_link: waMeLink((r.morador_phone as string) || "", mensagem),
    };
  });
}

export async function marcarFilaEnviada(tenant: string, filaId: number): Promise<boolean> {
  const row = await get<{ id: number }>(
    "SELECT id FROM lembretes_fila WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  if (!row) return false;
  await run(
    "UPDATE lembretes_fila SET status = 'enviado', enviado_em = datetime('now') WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  return true;
}

export async function carregarReservaFila(tenant: string, reservaId: number) {
  return get<{
    id: number; identifier: string; morador_name: string; morador_phone: string;
    area_name: string; scheduled_date: string; start_time: string; status: string;
    nao_receber_whatsapp: number;
  }>(
    `SELECT r.id, r.identifier, r.scheduled_date, r.start_time, r.status,
            COALESCE(m.name, '') as morador_name, COALESCE(m.phone, '') as morador_phone,
            COALESCE(m.nao_receber_whatsapp, 0) as nao_receber_whatsapp,
            COALESCE(a.name, '') as area_name
     FROM reservas r
     LEFT JOIN moradores m ON m.id = r.morador_id AND m.tenant_id = r.tenant_id
     LEFT JOIN areas_comuns a ON a.id = r.area_id AND a.tenant_id = r.tenant_id
     WHERE r.id = ? AND r.tenant_id = ?`,
    [reservaId, tenant],
  );
}
