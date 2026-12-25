/**
 * Rotas públicas — avisos, áreas, reservas e chamados, sem login.
 * O tenant vem de `?tenant=` (vitrine /p/<slug>) ou do host.
 *
 * Nada aqui devolve dado de morador (nome, telefone, unidade, observações)
 * nem a lista de moradores: a resposta da reserva traz só área, data, hora,
 * status e taxa. O telefone de quem já é morador não altera o cadastro dele.
 *
 * Condomínio que não existe (sem linha em `tenants`, fora o piloto
 * `default`) responde 404 antes de qualquer coisa: não cria linha de plano
 * nem morador. Reserva e chamado têm limite por IP e condomínio
 * (LIMITE_PUBLICO, 30 por hora), contado depois de validar e antes de gravar.
 * Unidade nova pela página pública só entra abaixo do teto do plano.
 * Não existe consulta, cancelamento nem remarcação pública por código ou
 * telefone.
 */
import { Hono } from "hono";
import { get, query } from "../db.ts";
import { tenantId, DEFAULT_TENANT } from "../lib/tenancy.ts";
import { LIMITE_PUBLICO, ipDoPedido, tentar, mensagemBloqueio } from "../core/limite.ts";

/** Só condomínio cadastrado (ou o piloto) tem página pública. */
async function condominioExiste(tenant: string): Promise<boolean> {
  if (tenant === DEFAULT_TENANT) return true;
  const row = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null);
  return row !== null;
}

const NAO_ENCONTRADO = { error: "Condomínio não encontrado." };

/**
 * Limite das criações públicas (reserva e chamado), por condomínio e IP:
 * LIMITE_PUBLICO (30 por hora, sem dobrar). Contado só depois de o pedido
 * passar na validação, então erro de formulário e JSON quebrado não gastam
 * a vez de quem divide o Wi-Fi do prédio. Não há teto do condomínio inteiro
 * (um estranho trancaria a página para todos os moradores).
 */
function limitePublico(c: { req?: { header?: (name: string) => string | undefined } }, tenant: string): Promise<number> {
  return tentar([[`pub:${tenant}:${ipDoPedido(c)}`, LIMITE_PUBLICO]]);
}
import { getSettings, horarioDoDia, nomeDaLoja, pixDaLoja } from "../lib/settings.ts";
import { createReserva } from "../lib/create-booking.ts";
import { getReservaByIdentifier, hasConflict } from "../lib/bookings.ts";
import { createChamado, CATEGORIAS, CATEGORIA_LABELS } from "../lib/chamados.ts";
import { carregarReservaFila, gerarFilaReserva } from "../lib/lembretes.ts";
import { isValidDateBR, minutesToTime } from "../../shared/format.ts";
import { ensureSeeded } from "../seed.ts";
import { avisoAindaFixado, mostrarMarca } from "../lib/plg.ts";

export const publicRoutes = new Hono();

publicRoutes.get("/api/public/loja", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  if (!(await condominioExiste(tenant))) return c.json(NAO_ENCONTRADO, 404);
  const settings = await getSettings(tenant);
  const env = c.env as Record<string, unknown> | undefined;
  const shopName = await nomeDaLoja(tenant, settings, env);
  return c.json({
    tenant,
    nome: shopName,
    whatsapp: settings.whatsapp,
    endereco: settings.endereco,
    horarios: settings.horarios,
    pix: {
      configurado: pixDaLoja(settings, tenant, env, shopName) !== null,
    },
    marca: await mostrarMarca(tenant),
  });
});

publicRoutes.get("/api/public/areas", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  if (!(await condominioExiste(tenant))) return c.json(NAO_ENCONTRADO, 404);
  const rows = await query(
    "SELECT id, name, description, taxa, duration_min FROM areas_comuns WHERE tenant_id = ? AND ativo = 1 ORDER BY name",
    [tenant],
  );
  return c.json({ areas: rows });
});

publicRoutes.get("/api/public/avisos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  if (!(await condominioExiste(tenant))) return c.json(NAO_ENCONTRADO, 404);
  const rows = await query<{ id: number; titulo: string; texto: string; data: string; fixado: number; created_at?: string }>(
    `SELECT id, titulo, texto, data, fixado, created_at FROM avisos
     WHERE tenant_id = ? ORDER BY fixado DESC, data DESC, id DESC`,
    [tenant],
  );
  const agora = new Date();
  const avisos = [];
  for (const aviso of rows) {
    const fixado = await avisoAindaFixado(tenant, aviso.created_at || "", aviso.fixado, agora) ? 1 : 0;
    avisos.push({ id: aviso.id, titulo: aviso.titulo, texto: aviso.texto, data: aviso.data, fixado });
  }
  avisos.sort((a, b) => {
    if (b.fixado !== a.fixado) return b.fixado - a.fixado;
    if (a.data === b.data) return b.id - a.id;
    return a.data < b.data ? 1 : -1;
  });
  return c.json({ avisos });
});

publicRoutes.get("/api/public/categorias", async (c) => {
  return c.json({
    categorias: CATEGORIAS.map((id) => ({ id, label: CATEGORIA_LABELS[id] })),
  });
});

publicRoutes.get("/api/public/disponibilidade", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  if (!(await condominioExiste(tenant))) return c.json(NAO_ENCONTRADO, 404);
  const areaId = Number(c.req.query("area_id") ?? 0);
  const data = c.req.query("data") ?? "";
  if (!Number.isInteger(areaId) || areaId <= 0) return c.json({ error: "Escolha a área comum." }, 400);
  if (!isValidDateBR(data)) return c.json({ error: "Data inválida." }, 400);
  const area = await get<{ id: number; name: string; taxa: number; duration_min: number }>(
    "SELECT id, name, taxa, duration_min FROM areas_comuns WHERE id = ? AND tenant_id = ? AND ativo = 1",
    [areaId, tenant],
  );
  if (!area) return c.json({ error: "Área comum não encontrada." }, 404);
  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, data);
  if (!dia) return c.json({ area, data, horarios: [] });
  const now = new Date();
  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const inicioMin = Number(dia.inicio.slice(0, 2)) * 60 + Number(dia.inicio.slice(3, 5));
  const fimMin = Number(dia.fim.slice(0, 2)) * 60 + Number(dia.fim.slice(3, 5));
  const passo = Math.max(30, settings.intervalo_min);
  const horarios: Array<{ hora: string; livre: boolean }> = [];
  for (let start = inicioMin; start + area.duration_min <= fimMin; start += passo) {
    const hora = minutesToTime(start);
    const end = minutesToTime(start + area.duration_min);
    const [y, m, d] = data.split("-").map(Number);
    const [hh, mm] = hora.split(":").map(Number);
    const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
    if (slot.getTime() - now.getTime() < antecedenciaMs) continue;
    const conflito = await hasConflict(tenant, area.id, data, hora, end);
    if (!conflito) horarios.push({ hora, livre: true });
  }
  return c.json({ area, data, horarios });
});

publicRoutes.post("/api/public/reservas", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  if (!(await condominioExiste(tenant))) return c.json(NAO_ENCONTRADO, 404);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; bloco?: string; apartamento?: string;
    area_id?: number; data?: string; hora?: string; observacoes?: string;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const result = await createReserva(
    {
      tenant,
      nome: body.nome ?? "",
      telefone: body.telefone ?? "",
      bloco: body.bloco ?? "",
      apartamento: body.apartamento ?? "",
      areaId: Number(body.area_id ?? 0),
      data: String(body.data ?? ""),
      hora: String(body.hora ?? ""),
      observacoes: body.observacoes ?? "",
      origem: "publico",
      limite: () => limitePublico(c, tenant),
    },
    (c.env ?? {}) as Record<string, unknown>,
  );
  if (!result.ok) {
    if (result.status === 429) return c.json({ error: mensagemBloqueio(result.espera ?? 60) }, 429);
    return c.json({ error: result.error }, result.status ?? 400);
  }
  const settings = await getSettings(tenant);
  const shopName = await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const apt = await carregarReservaFila(tenant, result.reservaId!);
  if (apt) await gerarFilaReserva(tenant, shopName, apt, settings.lembrete_janelas);
  const reserva = await getReservaByIdentifier(tenant, result.identifier!);
  return c.json({
    ok: true,
    identifier: result.identifier,
    taxa: result.taxa,
    taxa_status: result.taxaStatus,
    pix_payload: result.pixPayload ?? "",
    // Só o que o morador precisa ver da própria reserva: nada de nome,
    // telefone, unidade ou observações.
    reserva: reserva ? {
      id: reserva.id,
      identifier: reserva.identifier,
      area_name: reserva.area_name,
      scheduled_date: reserva.scheduled_date,
      start_time: reserva.start_time,
      end_time: reserva.end_time,
      status: reserva.status,
      taxa: reserva.taxa,
      taxa_status: reserva.taxa_status,
    } : null,
  }, 201);
});

publicRoutes.post("/api/public/chamados", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  if (!(await condominioExiste(tenant))) return c.json(NAO_ENCONTRADO, 404);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; bloco?: string; apartamento?: string;
    categoria?: string; descricao?: string;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const result = await createChamado({
    tenant,
    nome: body.nome ?? "",
    telefone: body.telefone ?? "",
    bloco: body.bloco ?? "",
    apartamento: body.apartamento ?? "",
    categoria: body.categoria ?? "",
    descricao: body.descricao ?? "",
    origem: "publico",
    limite: () => limitePublico(c, tenant),
  });
  if (!result.ok) {
    if (result.status === 429) return c.json({ error: mensagemBloqueio(result.espera ?? 60) }, 429);
    return c.json({ error: result.error }, (result.status ?? 400) as 400);
  }
  return c.json({ ok: true, identifier: result.identifier, chamadoId: result.chamadoId }, 201);
});

publicRoutes.get("/api/public/auth-config", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({
    tenant,
    google: Boolean((c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID),
    emailSenha: true,
    pin: true,
    shopName: await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined),
  });
});

publicRoutes.get("/api/public/tenant", async (c) => {
  const tenant = tenantId(c);
  const row = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  return c.json({ tenant, nome: row?.nome ?? "", whatsapp: row?.whatsapp ?? "" });
});
