/**
 * Criação de reserva de área comum — regra de negócio central.
 *
 * Valida: nome, telefone com DDD, bloco, apartamento, área, data e hora.
 * Resolve o morador pelo telefone (cria quando não existe). Bloqueia
 * horário duplicado na mesma área. Taxa via Pix quando a área tem taxa e o
 * condomínio cadastrou a própria chave Pix em Ajustes (FACIN_PIX_* do Worker
 * só vale para o tenant piloto `default`).
 *
 * Pela página pública, o telefone de um morador já cadastrado NÃO muda o
 * nome nem a unidade dele: só o síndico altera o cadastro.
 *
 * Unidade nova (bloco + apartamento que ainda não existe) passa pelo limite
 * de unidades do plano (`podeNovaUnidade`), igual ao cadastro de morador e
 * ao chamado: nem a página pública nem o "Nova reserva" do painel criam
 * unidade além do teto.
 */
import { get, run } from "../db.ts";
import { digitsOnly, isValidDateBR, isValidTimeBR, isValidPhoneBR, minutesToTime } from "../../shared/format.ts";
import { nextReservaIdentifier } from "./identifiers.ts";
import { getSettings, horarioDoDia, nomeDaLoja, pixDaLoja } from "./settings.ts";
import { hasConflict } from "./bookings.ts";
import { buildPixPayload } from "../core/pix.ts";
import { podeNovaUnidade, tetoUnidadesPublicas, MSG_UNIDADE_PUBLICA } from "./plg.ts";

export interface CreateReservaInput {
  tenant: string;
  nome: string;
  telefone: string;
  bloco: string;
  apartamento: string;
  areaId: number;
  data: string;
  hora: string;
  observacoes?: string;
  origem?: string;
  /**
   * Limite da página pública, chamado depois de validar tudo e antes de
   * gravar (erro de formulário não gasta a vez). Devolve os segundos de
   * espera (0 = segue).
   */
  limite?: () => Promise<number>;
}

export interface CreateReservaResult {
  ok: boolean;
  error?: string;
  /** Status HTTP do erro: 400 dado inválido, 403 limite do plano, 409 horário ocupado, 429 limite público. */
  status?: 400 | 403 | 409 | 429;
  /** Segundos de espera quando `status` é 429. */
  espera?: number;
  reservaId?: number;
  identifier?: string;
  moradorId?: number;
  taxa?: number;
  taxaStatus?: string;
  pixPayload?: string;
}

interface AreaRow {
  id: number;
  name: string;
  taxa: number;
  duration_min: number;
  ativo: number;
}

export function isPastDateTime(dateISO: string, timeHHMM: string, now: Date): boolean {
  const [y, m, d] = dateISO.split("-").map(Number);
  const [hh, mm] = timeHHMM.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  return slot.getTime() < now.getTime();
}

/**
 * Acha o morador pelo telefone ou cria. `tetoUnidades` (página pública):
 * a criação de morador numa unidade NOVA só acontece se o condomínio ainda
 * está abaixo do teto, conferido na mesma instrução do INSERT (pedidos em
 * paralelo não passam). Devolve null quando o teto barrou.
 */
export async function findOrCreateMorador(
  tenant: string,
  nome: string,
  telefone: string,
  bloco: string,
  apartamento: string,
  atualizar = true,
  tetoUnidades: number | null = null,
): Promise<number | null> {
  const existing = await get<{ id: number }>(
    "SELECT id FROM moradores WHERE tenant_id = ? AND phone = ?",
    [tenant, telefone],
  );
  if (existing && !atualizar) return existing.id;
  if (existing) {
    await run(
      "UPDATE moradores SET name = ?, bloco = ?, apartamento = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [nome, bloco, apartamento, existing.id, tenant],
    );
    return existing.id;
  }
  if (tetoUnidades !== null) {
    const res = await run(
      `INSERT INTO moradores (tenant_id, name, bloco, apartamento, phone)
       SELECT ?, ?, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM moradores WHERE tenant_id = ? AND lower(trim(bloco)) = lower(trim(?)) AND lower(trim(apartamento)) = lower(trim(?))
       ) OR (
         SELECT COUNT(*) FROM (
           SELECT 1 FROM moradores WHERE tenant_id = ? GROUP BY lower(trim(bloco)), lower(trim(apartamento))
         )
       ) < ?`,
      [tenant, nome, bloco, apartamento, telefone, tenant, bloco, apartamento, tenant, tetoUnidades],
    );
    return res.changes ? Number(res.lastInsertRowid) : null;
  }
  const res = await run(
    "INSERT INTO moradores (tenant_id, name, bloco, apartamento, phone) VALUES (?, ?, ?, ?, ?)",
    [tenant, nome, bloco, apartamento, telefone],
  );
  return Number(res.lastInsertRowid);
}

/** Apaga o morador criado por um pedido que não foi gravado (horário tomado na corrida). */
export async function desfazerMoradorNovo(tenant: string, moradorId: number): Promise<void> {
  await run(
    `DELETE FROM moradores WHERE id = ? AND tenant_id = ?
       AND NOT EXISTS (SELECT 1 FROM reservas WHERE tenant_id = ? AND morador_id = ?)
       AND NOT EXISTS (SELECT 1 FROM chamados WHERE tenant_id = ? AND morador_id = ?)`,
    [moradorId, tenant, tenant, moradorId, tenant, moradorId],
  );
}

export async function createReserva(
  input: CreateReservaInput,
  env: Record<string, unknown>,
  now: Date = new Date(),
): Promise<CreateReservaResult> {
  const tenant = input.tenant;
  const nome = (input.nome ?? "").trim();
  const telefone = digitsOnly(input.telefone ?? "");
  const bloco = (input.bloco ?? "").trim();
  const apartamento = (input.apartamento ?? "").trim();
  if (nome.length < 2) return { ok: false, error: "Informe o nome completo." };
  if (!isValidPhoneBR(telefone)) return { ok: false, error: "Informe o telefone com DDD." };
  if (!bloco) return { ok: false, error: "Informe o bloco." };
  if (!apartamento) return { ok: false, error: "Informe o apartamento." };
  if (!Number.isInteger(input.areaId) || input.areaId <= 0) return { ok: false, error: "Escolha a área comum." };
  if (!isValidDateBR(input.data)) return { ok: false, error: "Data inválida." };
  if (!isValidTimeBR(input.hora)) return { ok: false, error: "Hora inválida." };
  if (isPastDateTime(input.data, input.hora, now)) {
    return { ok: false, error: "Escolha um horário futuro." };
  }

  const area = await get<AreaRow>(
    "SELECT id, name, taxa, duration_min, ativo FROM areas_comuns WHERE id = ? AND tenant_id = ?",
    [input.areaId, tenant],
  );
  if (!area || area.ativo !== 1) return { ok: false, error: "Área comum não encontrada." };

  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, input.data);
  if (!dia) return { ok: false, error: "A administração não atende neste dia." };
  if (input.hora < dia.inicio || input.hora >= dia.fim) {
    return { ok: false, error: "Horário fora do expediente." };
  }
  const startMin = Number(input.hora.slice(0, 2)) * 60 + Number(input.hora.slice(3, 5));
  const endTime = minutesToTime(startMin + area.duration_min);
  if (endTime > dia.fim) return { ok: false, error: "A reserva termina depois do expediente." };

  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const [y, m, d] = input.data.split("-").map(Number);
  const [hh, mm] = input.hora.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  if (slot.getTime() - now.getTime() < antecedenciaMs) {
    return { ok: false, error: "Antecedência mínima não atendida." };
  }

  if (await hasConflict(tenant, area.id, input.data, input.hora, endTime)) {
    return { ok: false, error: "Este horário já está reservado nesta área.", status: 409 };
  }

  // Unidade nova conta no limite do plano. Pela página pública, o telefone
  // de um morador já cadastrado não cria unidade (fica a dele).
  const jaMorador = await get<{ id: number }>(
    "SELECT id FROM moradores WHERE tenant_id = ? AND phone = ?", [tenant, telefone],
  );
  if (!jaMorador || input.origem === "painel") {
    const unidade = await podeNovaUnidade(tenant, bloco, apartamento, now);
    if (!unidade.ok) return { ok: false, error: unidade.error, status: 403 };
  }

  if (input.limite) {
    const espera = await input.limite();
    if (espera > 0) return { ok: false, status: 429, espera };
  }

  const publico = input.origem !== "painel";
  const moradorId = await findOrCreateMorador(
    tenant, nome, telefone, bloco, apartamento, !publico,
    publico ? await tetoUnidadesPublicas(tenant) : null,
  );
  if (moradorId === null) return { ok: false, error: MSG_UNIDADE_PUBLICA, status: 403 };
  const moradorNovo = !jaMorador;
  const identifier = await nextReservaIdentifier();
  const taxa = area.taxa;
  let taxaStatus = taxa > 0 ? "pendente" : "isento";
  let pixPayload = "";
  let taxaPix = "";

  const pix = taxa > 0 ? pixDaLoja(settings, tenant, env, await nomeDaLoja(tenant, settings, env)) : null;
  if (pix) {
    pixPayload = buildPixPayload({
      chave: pix.chave,
      nome: pix.nome,
      cidade: pix.cidade,
      valor: taxa,
      txid: identifier,
    });
    taxaPix = pixPayload;
  } else if (taxa > 0) {
    taxaStatus = "pendente";
  }

  // O horário é conferido de novo na própria instrução do INSERT: dois
  // pedidos ao mesmo tempo para o mesmo horário gravam uma reserva só.
  const res = await run(
    `INSERT INTO reservas (
      tenant_id, identifier, morador_id, area_id, scheduled_date, start_time, end_time,
      status, origem, observacoes, taxa, taxa_status, taxa_pix
    ) SELECT ?, ?, ?, ?, ?, ?, ?, 'pendente', ?, ?, ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM reservas
        WHERE tenant_id = ? AND area_id = ? AND scheduled_date = ?
          AND status IN ('pendente', 'aprovada') AND start_time < ? AND end_time > ?
      )`,
    [
      tenant, identifier, moradorId, area.id, input.data, input.hora, endTime,
      input.origem ?? "publico", input.observacoes ?? "", taxa, taxaStatus, taxaPix,
      tenant, area.id, input.data, endTime, input.hora,
    ],
  );
  if (!res.changes) {
    if (moradorNovo) await desfazerMoradorNovo(tenant, moradorId);
    return { ok: false, error: "Este horário já está reservado nesta área.", status: 409 };
  }

  return {
    ok: true,
    reservaId: Number(res.lastInsertRowid),
    identifier,
    moradorId,
    taxa,
    taxaStatus,
    pixPayload,
  };
}
