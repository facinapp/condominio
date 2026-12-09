/**
 * Rotas do síndico — painel, PIN, chamados, avisos, reservas, moradores e caixa.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner, requireOwnerStrict, setupOwnerPin, loginOwnerPin, ownerHasPin, accessConfigured } from "../lib/auth.ts";
import { getSettings } from "../lib/settings.ts";
import { createReserva } from "../lib/create-booking.ts";
import {
  getReserva, listReservasForDate, caixaDoDia, resumoDoDia,
  canTransition, confirmarTaxa, hasConflict,
} from "../lib/bookings.ts";
import {
  createChamado, getChamado, listChamados, canTransitionChamado, CATEGORIA_LABELS, type Categoria,
} from "../lib/chamados.ts";
import {
  carregarReservaFila, gerarFilaReserva, gerarFilaChamadoResolvido, cancelarFilaReserva,
} from "../lib/lembretes.ts";
import { ensureSeeded } from "../seed.ts";

export const ownerRoutes = new Hono();

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

ownerRoutes.post("/api/owner/setup", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const result = await setupOwnerPin(c, tenant, String(body?.pin ?? ""));
  if (!result.ok) {
    const status = result.error?.includes("já criado") ? 409 : 400;
    return c.json({ error: result.error }, status);
  }
  return c.json({ ok: true });
});

ownerRoutes.post("/api/owner/login", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const result = await loginOwnerPin(c, tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, 401);
  return c.json({ ok: true, token: result.token, tenant });
});

ownerRoutes.get("/api/owner/status", async (c) => {
  const tenant = tenantId(c);
  const hasPin = await ownerHasPin(c, tenant);
  return c.json({ tenant, hasPin, accessConfigured: accessConfigured(c) });
});

ownerRoutes.get("/api/owner/me", async (c) => {
  const owner = await requireOwnerStrict(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  return c.json({ tenant: owner.tenant, email: owner.email ?? null, iss: owner.iss ?? null });
});

ownerRoutes.get("/api/owner/resumo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const resumo = await resumoDoDia(tenant, data);
  const settings = await getSettings(tenant);
  return c.json({ ...resumo, shopName: settings.nome || (c.env?.FACIN_SHOP_NAME as string) || "Condomínio Piloto" });
});

ownerRoutes.get("/api/owner/caixa", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  return c.json(await caixaDoDia(tenant, data));
});

ownerRoutes.post("/api/owner/caixa", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    data?: string; tipo?: string; valor?: number; forma_pagamento?: string; descricao?: string;
  } | null;
  const tipo = String(body?.tipo ?? "");
  const valor = Number(body?.valor ?? 0);
  const forma = String(body?.forma_pagamento ?? "").trim();
  const descricao = String(body?.descricao ?? "").trim();
  const data = String(body?.data ?? todayISO());
  if (tipo !== "entrada" && tipo !== "saida") return c.json({ error: "Tipo inválido." }, 400);
  if (!(valor > 0)) return c.json({ error: "Informe o valor." }, 400);
  if (!forma) return c.json({ error: "Informe a forma de pagamento." }, 400);
  if (!descricao) return c.json({ error: "Descreva o movimento." }, 400);
  const res = await run(
    `INSERT INTO caixa_movimentos (tenant_id, data, tipo, valor, forma_pagamento, descricao)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [tenant, data, tipo, valor, forma, descricao],
  );
  return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
});

/* ---------- Reservas ---------- */

ownerRoutes.get("/api/owner/reservas", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data");
  const status = c.req.query("status");
  let rows = data
    ? await listReservasForDate(tenant, data)
    : await query(
      `SELECT r.*, m.name as morador_name, m.phone as morador_phone,
              m.bloco as morador_bloco, m.apartamento as morador_apartamento,
              a.name as area_name
       FROM reservas r
       LEFT JOIN moradores m ON m.id = r.morador_id
       LEFT JOIN areas_comuns a ON a.id = r.area_id
       WHERE r.tenant_id = ? ORDER BY r.scheduled_date DESC, r.start_time DESC LIMIT 200`,
      [tenant],
    );
  if (status) rows = rows.filter((r: { status: string }) => r.status === status);
  return c.json({ reservas: rows });
});

ownerRoutes.get("/api/owner/reservas/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const reserva = await getReserva(tenantId(c), Number(c.req.param("id")));
  if (!reserva) return c.json({ error: "Reserva não encontrada." }, 404);
  return c.json(reserva);
});

ownerRoutes.post("/api/owner/reservas", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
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
      origem: "painel",
    },
    (c.env ?? {}) as Record<string, unknown>,
  );
  if (!result.ok) return c.json({ error: result.error }, result.error?.includes("já está reservado") ? 409 : 400);
  return c.json({ ok: true, identifier: result.identifier, reservaId: result.reservaId }, 201);
});

ownerRoutes.patch("/api/owner/reservas/:id/status", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { status?: string } | null;
  const to = String(body?.status ?? "");
  const reserva = await getReserva(tenant, id);
  if (!reserva) return c.json({ error: "Reserva não encontrada." }, 404);
  if (!canTransition(reserva.status, to)) {
    return c.json({ error: `Não dá para mudar de ${reserva.status} para ${to}.` }, 400);
  }
  if (to === "aprovada") {
    if (await hasConflict(tenant, reserva.area_id, reserva.scheduled_date, reserva.start_time, reserva.end_time, id)) {
      return c.json({ error: "Este horário já está reservado nesta área." }, 409);
    }
  }
  await run(
    "UPDATE reservas SET status = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [to, id, tenant],
  );
  const settings = await getSettings(tenant);
  const shopName = (c.env?.FACIN_SHOP_NAME as string) || settings.nome || "Condomínio Piloto";
  if (to === "aprovada") {
    const apt = await carregarReservaFila(tenant, id);
    if (apt) await gerarFilaReserva(tenant, shopName, { ...apt, status: "aprovada" }, settings.lembrete_janelas);
  }
  if (to === "cancelada" || to === "recusada" || to === "concluida") {
    await cancelarFilaReserva(tenant, id);
  }
  const updated = await getReserva(tenant, id);
  return c.json({ ok: true, reserva: updated });
});

ownerRoutes.post("/api/owner/reservas/:id/taxa-confirmada", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { forma_pagamento?: string; data?: string } | null;
  const result = await confirmarTaxa(
    tenant,
    Number(c.req.param("id")),
    String(body?.forma_pagamento ?? "pix"),
    String(body?.data ?? todayISO()),
  );
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ ok: true });
});

/* ---------- Chamados ---------- */

ownerRoutes.get("/api/owner/chamados", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const status = c.req.query("status") ?? undefined;
  return c.json({ chamados: await listChamados(tenant, status) });
});

ownerRoutes.get("/api/owner/chamados/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const chamado = await getChamado(tenantId(c), Number(c.req.param("id")));
  if (!chamado) return c.json({ error: "Chamado não encontrado." }, 404);
  return c.json(chamado);
});

ownerRoutes.post("/api/owner/chamados", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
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
    origem: "painel",
  });
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ ok: true, identifier: result.identifier, chamadoId: result.chamadoId }, 201);
});

ownerRoutes.patch("/api/owner/chamados/:id/status", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { status?: string; resposta?: string } | null;
  const to = String(body?.status ?? "");
  const chamado = await getChamado(tenant, id);
  if (!chamado) return c.json({ error: "Chamado não encontrado." }, 404);
  if (!canTransitionChamado(chamado.status, to)) {
    return c.json({ error: `Não dá para mudar de ${chamado.status} para ${to}.` }, 400);
  }
  const resposta = body?.resposta !== undefined ? String(body.resposta) : chamado.resposta;
  await run(
    "UPDATE chamados SET status = ?, resposta = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [to, resposta, id, tenant],
  );
  if (to === "resolvido") {
    const settings = await getSettings(tenant);
    const shopName = (c.env?.FACIN_SHOP_NAME as string) || settings.nome || "Condomínio Piloto";
    const morador = await get<{ name: string; phone: string; nao_receber_whatsapp: number }>(
      "SELECT name, phone, COALESCE(nao_receber_whatsapp, 0) as nao_receber_whatsapp FROM moradores WHERE id = ? AND tenant_id = ?",
      [chamado.morador_id, tenant],
    );
    if (morador) {
      await gerarFilaChamadoResolvido(tenant, shopName, {
        id: chamado.id,
        identifier: chamado.identifier,
        categoria: chamado.categoria,
        morador_name: morador.name,
        morador_phone: morador.phone,
        nao_receber_whatsapp: morador.nao_receber_whatsapp,
      });
    }
  }
  const updated = await getChamado(tenant, id);
  return c.json({
    ok: true,
    chamado: updated,
    categoria_label: CATEGORIA_LABELS[updated!.categoria as Categoria] ?? updated!.categoria,
  });
});

/* ---------- Avisos ---------- */

ownerRoutes.get("/api/owner/avisos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT * FROM avisos WHERE tenant_id = ? ORDER BY fixado DESC, data DESC, id DESC",
    [tenant],
  );
  return c.json({ avisos: rows });
});

ownerRoutes.post("/api/owner/avisos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    titulo?: string; texto?: string; data?: string; fixado?: boolean;
  } | null;
  const titulo = String(body?.titulo ?? "").trim();
  const texto = String(body?.texto ?? "").trim();
  if (!titulo) return c.json({ error: "Informe o título." }, 400);
  if (!texto) return c.json({ error: "Escreva o aviso." }, 400);
  const data = String(body?.data ?? todayISO());
  const res = await run(
    "INSERT INTO avisos (tenant_id, titulo, texto, data, fixado) VALUES (?, ?, ?, ?, ?)",
    [tenant, titulo, texto, data, body?.fixado ? 1 : 0],
  );
  return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
});

ownerRoutes.put("/api/owner/avisos/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    titulo?: string; texto?: string; data?: string; fixado?: boolean;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const sets: string[] = [];
  const values: unknown[] = [];
  if (body.titulo !== undefined) { sets.push("titulo = ?"); values.push(String(body.titulo).trim()); }
  if (body.texto !== undefined) { sets.push("texto = ?"); values.push(String(body.texto).trim()); }
  if (body.data !== undefined) { sets.push("data = ?"); values.push(String(body.data)); }
  if (body.fixado !== undefined) { sets.push("fixado = ?"); values.push(body.fixado ? 1 : 0); }
  if (sets.length === 0) return c.json({ error: "Nada para atualizar." }, 400);
  await run(
    `UPDATE avisos SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
    [...values, Number(c.req.param("id")), tenant],
  );
  return c.json({ ok: true });
});

ownerRoutes.delete("/api/owner/avisos/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await run("DELETE FROM avisos WHERE id = ? AND tenant_id = ?", [Number(c.req.param("id")), tenantId(c)]);
  return c.json({ ok: true });
});

/* ---------- Cadastros ---------- */

function crud(table: string, cols: string[], required: string[], defaults: Record<string, unknown> = {}) {
  const r = new Hono();
  r.get("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    await ensureSeeded();
    const tenant = tenantId(c);
    const rows = await query(`SELECT * FROM ${table} WHERE tenant_id = ? ORDER BY id`, [tenant]);
    return c.json({ [table]: rows });
  });
  r.post("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    for (const col of required) {
      if (body[col] === undefined || body[col] === null || String(body[col]).trim() === "") {
        return c.json({ error: `Informe ${col}.` }, 400);
      }
    }
    const values = cols.map((col) => body[col] ?? defaults[col] ?? null);
    const res = await run(
      `INSERT INTO ${table} (tenant_id, ${cols.join(", ")}) VALUES (?, ${cols.map(() => "?").join(", ")})`,
      [tenant, ...values],
    );
    return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
  });
  r.put("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    const sets = cols.filter((col) => body[col] !== undefined).map((col) => `${col} = ?`);
    if (sets.length === 0) return c.json({ error: "Nada para atualizar." }, 400);
    const values = cols.filter((col) => body[col] !== undefined).map((col) => body[col]);
    await run(
      `UPDATE ${table} SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
      [...values, Number(c.req.param("id")), tenant],
    );
    return c.json({ ok: true });
  });
  r.delete("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    await run(`DELETE FROM ${table} WHERE id = ? AND tenant_id = ?`, [Number(c.req.param("id")), tenantId(c)]);
    return c.json({ ok: true });
  });
  return r;
}

ownerRoutes.route("/api/owner/moradores", crud(
  "moradores",
  ["name", "bloco", "apartamento", "phone", "nao_receber_whatsapp"],
  ["name", "bloco", "apartamento", "phone"],
  { nao_receber_whatsapp: 0 },
));
ownerRoutes.route("/api/owner/areas", crud(
  "areas_comuns",
  ["name", "description", "taxa", "duration_min", "ativo"],
  ["name"],
  { description: "", taxa: 0, duration_min: 120, ativo: 1 },
));

ownerRoutes.post("/api/owner/moradores/:id/opt-out", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { nao_receber_whatsapp?: boolean } | null;
  await run(
    "UPDATE moradores SET nao_receber_whatsapp = ? WHERE id = ? AND tenant_id = ?",
    [body?.nao_receber_whatsapp ? 1 : 0, Number(c.req.param("id")), tenant],
  );
  return c.json({ ok: true });
});
