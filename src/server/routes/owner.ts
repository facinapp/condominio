/**
 * Rotas do síndico — painel, PIN, chamados, avisos, reservas, moradores e caixa.
 *
 * O PIN (setup/login/status) é público por necessidade; o resto passa pela
 * guarda do index.ts e exige o token do síndico do próprio condomínio.
 * O login por PIN tem limite de tentativas por condomínio e por IP, contado
 * antes de conferir (core/limite.ts `tentar`), então uma rajada em paralelo
 * não passa do limite. A equipe só alcança as rotas do papel dela
 * (lib/papeis.ts, aplicado na guarda do index.ts).
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import {
  requireOwner, requireOwnerStrict, criarPinPeloSuporte, loginOwnerPin, ownerHasPin, criarPinDaConta,
  trocarSegredoDoToken, assinarTokenConta,
} from "../lib/auth.ts";
import { nivelDoPapel, PAPEIS } from "../lib/papeis.ts";
import {
  LIMITE_CONTA, LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";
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
import { contarChamadoResolvido, painelPlano, podeNovaUnidade, podeNovaArea, podeNovaPessoaPainel, relatorioPeriodo, caixaPeriodo, recursoPago, MSG_RECURSO_PAGO } from "../lib/plg.ts";
import { hashPin, verifyPin, isValidPinNovo, signOwnerToken } from "../core/cripto.ts";
import { segredoConfere } from "./thelinkpays.ts";
import { waMeLink, chamadoRetornoMessage } from "../../shared/mensagens.ts";

export const ownerRoutes = new Hono();

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

// Criar o PIN do condomínio. Logado: só o síndico, com a senha da conta
// (um token roubado não cria um PIN para ficar com o acesso). Sem login:
// só o suporte, com o segredo FACIN_SUPORTE_TOKEN no header
// `x-facin-suporte` (o piloto `default` numa instalação nova, ou o
// condomínio antigo sem PIN e sem conta). Sem o segredo, 404.
// PIN novo: 6 a 8 dígitos.
ownerRoutes.post("/api/owner/setup", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string; senha?: string } | null;
  const pin = String(body?.pin ?? "");
  const logado = await requireOwner(c as never);
  if (logado) {
    // Só o síndico cria o PIN: o PIN dá acesso de dono.
    if (nivelDoPapel(logado.papel) !== "dono") {
      return c.json({ error: "Só o síndico cria o PIN do condomínio." }, 403);
    }
    if (logado.contaId) {
      const conta = await get<{ email: string; senha_hash: string }>(
        "SELECT email, senha_hash FROM tenant_contas WHERE id = ? AND tenant_id = ?", [logado.contaId, tenant],
      );
      if (!conta) return c.json({ error: "Login necessário." }, 401);
      if (!conta.senha_hash) {
        return c.json({ error: "Crie a senha da conta antes de criar o PIN." }, 400);
      }
      const chaveConta = `senha:${conta.email}`;
      const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
      if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
      if (!(await verifyPin(String(body?.senha ?? ""), conta.senha_hash))) {
        return c.json({ error: "Confirme com a senha da sua conta." }, 401);
      }
      await limparTentativas(chaveConta);
    }
    const result = await criarPinDaConta(tenant, pin);
    if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
    return c.json({ ok: true });
  }
  const segredo = (c.env as Record<string, unknown> | undefined)?.FACIN_SUPORTE_TOKEN;
  if (typeof segredo !== "string" || !segredo || !segredoConfere(segredo, c.req.header("x-facin-suporte") ?? "")) {
    return c.json({ error: "Não encontrado." }, 404);
  }
  const result = await criarPinPeloSuporte(tenant, pin);
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  return c.json({ ok: true });
});

ownerRoutes.post("/api/owner/login", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const chaveConta = `pin:${tenant}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await loginOwnerPin(c, tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, 401);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

/**
 * Troca do PIN pelo síndico, com o PIN atual. O segredo do token do
 * condomínio é trocado: todo token anterior deixa de valer (quem plantou
 * ou descobriu o PIN antigo sai), e a resposta traz um token novo.
 */
ownerRoutes.post("/api/owner/pin", async (c) => {
  const owner = await requireOwnerStrict(c as never);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  if (nivelDoPapel(owner.papel) !== "dono") return c.json({ error: "Só o síndico troca o PIN." }, 403);
  const tenant = owner.tenant;
  const body = await c.req.json().catch(() => null) as { pin_atual?: string; pin_novo?: string } | null;
  const novo = String(body?.pin_novo ?? "");
  if (!isValidPinNovo(novo)) return c.json({ error: "PIN inválido. Use de 6 a 8 dígitos." }, 400);
  const row = await get<{ pin_hash: string }>("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?", [tenant]);
  if (!row?.pin_hash) return c.json({ error: "Este condomínio ainda não tem PIN. Crie o PIN primeiro." }, 400);
  const chaveConta = `pin:${tenant}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  if (!(await verifyPin(String(body?.pin_atual ?? ""), row.pin_hash))) {
    return c.json({ error: "PIN atual incorreto." }, 401);
  }
  await limparTentativas(chaveConta);
  await run("UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?", [await hashPin(novo), tenant]);
  await trocarSegredoDoToken(tenant);
  const segredo = await get<{ jwt_secret: string }>("SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant]);
  const token = owner.contaId
    ? await assinarTokenConta(tenant, owner.contaId)
    : await signOwnerToken(segredo!.jwt_secret, tenant, 24 * 60 * 60);
  return c.json({ ok: true, token });
});

ownerRoutes.get("/api/owner/status", async (c) => {
  const tenant = tenantId(c);
  const hasPin = await ownerHasPin(c, tenant);
  return c.json({ tenant, hasPin });
});

ownerRoutes.get("/api/owner/me", async (c) => {
  const owner = await requireOwnerStrict(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  return c.json({ tenant: owner.tenant, iss: owner.iss ?? null, papel: owner.papel });
});

ownerRoutes.get("/api/owner/resumo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const resumo = await resumoDoDia(tenant, data);
  // Porteiro e zelador veem as reservas e os chamados do dia, não o caixa.
  const owner = await requireOwner(c);
  if (owner && nivelDoPapel(owner.papel) === "operacao") resumo.caixa = 0;
  const settings = await getSettings(tenant);
  return c.json({ ...resumo, shopName: await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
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
       LEFT JOIN moradores m ON m.id = r.morador_id AND m.tenant_id = r.tenant_id
       LEFT JOIN areas_comuns a ON a.id = r.area_id AND a.tenant_id = r.tenant_id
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
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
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
  // Muda só se o status ainda é o lido (dois cliques ao mesmo tempo mudam
  // uma vez) e, para aprovar, se o horário segue livre na mesma instrução.
  const mudou = await run(
    `UPDATE reservas SET status = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ? AND status = ?
       AND (? <> 'aprovada' OR NOT EXISTS (
         SELECT 1 FROM reservas o
         WHERE o.tenant_id = reservas.tenant_id AND o.area_id = reservas.area_id
           AND o.scheduled_date = reservas.scheduled_date AND o.id <> reservas.id
           AND o.status IN ('pendente', 'aprovada')
           AND o.start_time < reservas.end_time AND o.end_time > reservas.start_time
       ))`,
    [to, id, tenant, reserva.status, to],
  );
  if (!mudou.changes) return c.json({ error: "A reserva mudou enquanto você mexia. Abra de novo." }, 409);
  const settings = await getSettings(tenant);
  const shopName = await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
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
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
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
    await contarChamadoResolvido(tenant, id);
    const settings = await getSettings(tenant);
    const shopName = await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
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
    if (table === "moradores") {
      const unidade = await podeNovaUnidade(tenant, String(body.bloco ?? ""), String(body.apartamento ?? ""));
      if (!unidade.ok) return c.json({ error: unidade.error }, 403);
    }
    if (table === "areas_comuns") {
      const area = await podeNovaArea(tenant);
      if (!area.ok) return c.json({ error: area.error }, 403);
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
    if (table === "moradores" && (body.bloco !== undefined || body.apartamento !== undefined)) {
      const atual = await get<{ bloco: string; apartamento: string }>(
        "SELECT bloco, apartamento FROM moradores WHERE id = ? AND tenant_id = ?",
        [Number(c.req.param("id")), tenant],
      );
      const bloco = body.bloco !== undefined ? String(body.bloco) : atual?.bloco ?? "";
      const apartamento = body.apartamento !== undefined ? String(body.apartamento) : atual?.apartamento ?? "";
      const unidade = await podeNovaUnidade(tenant, bloco, apartamento);
      if (!unidade.ok) return c.json({ error: unidade.error }, 403);
    }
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

ownerRoutes.get("/api/owner/plano", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  return c.json(await painelPlano(tenantId(c)));
});

// POST /api/owner/plano não existe mais: o plano pago (e as faixas de
// unidades e pessoas extras) vem do thelinkpays ou do suporte
// (/api/suporte/plano, routes/thelinkpays.ts). O síndico nunca se promove.

ownerRoutes.get("/api/owner/relatorio", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const de = String(c.req.query("de") ?? "");
  const ate = String(c.req.query("ate") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate) || de > ate) {
    return c.json({ error: "Informe o período com data inicial e data final." }, 400);
  }
  const relatorio = await relatorioPeriodo(tenantId(c), de, ate);
  if (!relatorio.ok) return c.json({ error: relatorio.error }, 403);
  return c.json(relatorio);
});

ownerRoutes.get("/api/owner/caixa/periodo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const de = String(c.req.query("de") ?? "");
  const ate = String(c.req.query("ate") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate) || de > ate) {
    return c.json({ error: "Informe o período com data inicial e data final." }, 400);
  }
  const periodo = await caixaPeriodo(tenantId(c), de, ate);
  if (!periodo.ok) return c.json({ error: periodo.error }, 403);
  return c.json(periodo);
});

ownerRoutes.post("/api/owner/chamados/:id/retorno", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  if (!(await recursoPago(tenant))) return c.json({ error: MSG_RECURSO_PAGO }, 403);
  const chamado = await getChamado(tenant, Number(c.req.param("id")));
  if (!chamado) return c.json({ error: "Chamado não encontrado." }, 404);
  const morador = await get<{ nao_receber_whatsapp: number }>(
    "SELECT COALESCE(nao_receber_whatsapp, 0) as nao_receber_whatsapp FROM moradores WHERE id = ? AND tenant_id = ?",
    [chamado.morador_id, tenant],
  );
  if (morador?.nao_receber_whatsapp === 1) {
    return c.json({ error: "Este morador pediu para não receber WhatsApp." }, 400);
  }
  const settings = await getSettings(tenant);
  const shopName = await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const categoria = CATEGORIA_LABELS[chamado.categoria as Categoria] ?? chamado.categoria;
  const mensagem = chamadoRetornoMessage({
    shopName,
    clientName: chamado.morador_name || "morador",
    identifier: chamado.identifier,
    categoria,
    resposta: chamado.resposta,
  });
  await run(
    `INSERT OR IGNORE INTO lembretes_fila (tenant_id, reserva_id, chamado_id, tipo, janela_min, mensagem, enviar_apos)
     VALUES (?, NULL, ?, 'retorno_chamado', 0, ?, datetime('now'))`,
    [tenant, chamado.id, mensagem],
  );
  return c.json({
    ok: true,
    mensagem,
    whatsapp_link: waMeLink(chamado.morador_phone || "", mensagem),
  });
});

ownerRoutes.get("/api/owner/equipe", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const plano = await painelPlano(tenant);
  const pessoas = await query<{ id: number; email: string; nome: string; papel: string }>(
    "SELECT id, email, nome, papel FROM tenant_contas WHERE tenant_id = ? ORDER BY id",
    [tenant],
  );
  return c.json({ pessoas, usuarios: plano.usuarios, tetoUsuarios: plano.tetoUsuarios });
});

ownerRoutes.post("/api/owner/equipe", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const vaga = await podeNovaPessoaPainel(tenant);
  if (!vaga.ok) return c.json({ error: vaga.error }, 403);
  const body = await c.req.json().catch(() => null) as { email?: string; nome?: string; senha?: string; papel?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const nome = String(body?.nome ?? "").trim();
  const senha = String(body?.senha ?? "");
  const papel = (PAPEIS as readonly string[]).includes(String(body?.papel ?? "")) ? String(body?.papel) : "zelador";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ error: "E-mail inválido." }, 400);
  if (nome.length < 2) return c.json({ error: "Informe o nome." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa de pelo menos 6 caracteres." }, 400);
  const dupe = await get<{ email: string }>("SELECT email FROM tenant_contas WHERE email = ?", [email]);
  if (dupe) return c.json({ error: "Este e-mail já tem acesso." }, 409);
  await run(
    "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, papel) VALUES (?, ?, ?, ?, ?)",
    [tenant, email, nome, await hashPin(senha), papel],
  );
  return c.json({ ok: true }, 201);
});

/**
 * Tira uma pessoa da equipe. O token dela deixa de valer no mesmo instante
 * (a guarda relê a conta a cada pedido). Ninguém remove a própria conta,
 * para o condomínio nunca ficar sem quem o administre.
 */
ownerRoutes.delete("/api/owner/equipe/:id", async (c) => {
  const owner = await requireOwnerStrict(c as never);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = owner.tenant;
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "Pessoa não encontrada." }, 404);
  if (owner.contaId === id) return c.json({ error: "Você não pode remover a própria conta." }, 400);
  const res = await run("DELETE FROM tenant_contas WHERE id = ? AND tenant_id = ?", [id, tenant]);
  if (!res.changes) return c.json({ error: "Pessoa não encontrada." }, 404);
  return c.json({ ok: true });
});
