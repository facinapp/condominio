import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 && false); // domingo também abre no seed
  d.setDate(d.getDate() + 1);
  return isoOf(d);
}

async function setup(envExtra: Record<string, unknown> = {}, opts: { session?: boolean } = {}) {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: "suporte-dos-testes", ...envExtra };
  const call = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  let token = "";
  if (opts.session !== false) {
    // O PIN do piloto sai pelo suporte (sem o segredo, o setup é 404).
    const criado = await call("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "135790" }) }, { "x-facin-suporte": "suporte-dos-testes" });
    if (criado.res.status !== 200) {
      throw new Error(`PIN de teste não foi criado: ${criado.res.status} ${JSON.stringify(criado.body)}`);
    }
    const login = await call("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "135790" }) });
    if (login.res.status !== 200 || !login.body.token) {
      throw new Error(`login de teste falhou: ${login.res.status}`);
    }
    token = login.body.token as string;
  }
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const h = { ...(headers ?? {}) };
    if (token && !h.authorization && !h["x-facin-tenant"]) {
      h.authorization = `Bearer ${token}`;
    }
    return call(path, init, h);
  };
  return { app, env, req, token };
}

const RESERVA = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Teste Morador", telefone: "(81) 99999-8888",
  bloco: "A", apartamento: "101",
  area_id: 1, data: nextWorkday(), hora: "10:00",
  ...over,
});

const CHAMADO = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Teste Morador", telefone: "(81) 99999-8888",
  bloco: "A", apartamento: "101",
  categoria: "manutencao",
  descricao: "Vazamento no banheiro social",
  ...over,
});

test("API: seed do piloto carrega áreas, moradores e avisos", async () => {
  const { req } = await setup();
  const { res, body } = await req("/api/public/areas");
  assert.equal(res.status, 200);
  assert.equal(body.areas.length, 4);
  const salao = body.areas.find((a: any) => a.name === "Salão de festas");
  assert.equal(salao.taxa, 150);
  const avisos = await req("/api/public/avisos");
  assert.equal(avisos.body.avisos.length, 3);
  assert.ok(avisos.body.avisos.some((a: any) => a.fixado === 1));
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.pix.configurado, false);
  assert.equal(loja.body.nome, "Condomínio Piloto");
  assert.equal(loja.body.endereco, "Rua das Palmeiras, 100");
  assert.ok(loja.body.horarios);
});

test("API: chamado público cria CHM-N com unidade e categoria", async () => {
  const { req } = await setup();
  const { res, body } = await req("/api/public/chamados", { method: "POST", body: CHAMADO() });
  assert.equal(res.status, 201);
  assert.equal(body.identifier, "CHM-1");
  const lista = await req("/api/owner/chamados");
  assert.equal(lista.body.chamados.length, 1);
  assert.equal(lista.body.chamados[0].status, "aberto");
  assert.equal(lista.body.chamados[0].bloco, "A");
  assert.equal(lista.body.chamados[0].categoria, "manutencao");
});

test("API: chamado rejeita telefone sem DDD, bloco e descrição curta", async () => {
  const { req } = await setup();
  const noDdd = await req("/api/public/chamados", { method: "POST", body: CHAMADO({ telefone: "99999-8888" }) });
  assert.equal(noDdd.res.status, 400);
  const noBloco = await req("/api/public/chamados", { method: "POST", body: CHAMADO({ bloco: "" }) });
  assert.equal(noBloco.res.status, 400);
  const short = await req("/api/public/chamados", { method: "POST", body: CHAMADO({ descricao: "abc" }) });
  assert.equal(short.res.status, 400);
});

test("API: transições de chamado aberto -> em_andamento -> resolvido -> fechado", async () => {
  const { req } = await setup();
  const created = await req("/api/public/chamados", { method: "POST", body: CHAMADO() });
  const id = created.body.chamadoId as number;
  const skip = await req(`/api/owner/chamados/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "resolvido" }) });
  assert.equal(skip.res.status, 400);
  const andamento = await req(`/api/owner/chamados/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "em_andamento", resposta: "Equipe a caminho" }),
  });
  assert.equal(andamento.res.status, 200);
  assert.equal(andamento.body.chamado.status, "em_andamento");
  const resolvido = await req(`/api/owner/chamados/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "resolvido", resposta: "Consertado" }),
  });
  assert.equal(resolvido.res.status, 200);
  assert.equal(resolvido.body.chamado.status, "resolvido");
  const fila = await req("/api/lembretes");
  assert.ok(fila.body.fila.some((f: any) => f.tipo === "chamado_resolvido"));
  const fechado = await req(`/api/owner/chamados/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "fechado" }) });
  assert.equal(fechado.res.status, 200);
  assert.equal(fechado.body.chamado.status, "fechado");
});

test("API: reserva pública cria RSV-N com taxa do salão", async () => {
  const { req } = await setup();
  const { res, body } = await req("/api/public/reservas", { method: "POST", body: RESERVA() });
  assert.equal(res.status, 201);
  assert.equal(body.identifier, "RSV-1");
  assert.equal(body.reserva.status, "pendente");
  assert.equal(body.taxa, 150);
  assert.equal(body.taxa_status, "pendente");
  assert.equal(body.pix_payload, "");
  assert.equal(body.reserva.start_time, "10:00");
});

test("API: reserva rejeita telefone sem DDD e área inválida", async () => {
  const { req } = await setup();
  const noDdd = await req("/api/public/reservas", { method: "POST", body: RESERVA({ telefone: "99999-8888" }) });
  assert.equal(noDdd.res.status, 400);
  const noApt = await req("/api/public/reservas", { method: "POST", body: RESERVA({ apartamento: "" }) });
  assert.equal(noApt.res.status, 400);
  const noArea = await req("/api/public/reservas", { method: "POST", body: RESERVA({ area_id: 99 }) });
  assert.equal(noArea.res.status, 400);
});

test("API: disponibilidade lista horários livres da área", async () => {
  const { req } = await setup();
  const date = nextWorkday();
  const { res, body } = await req(`/api/public/disponibilidade?area_id=1&data=${date}`);
  assert.equal(res.status, 200);
  assert.ok(body.horarios.some((h: any) => h.hora === "10:00"));
});

test("API: conflito de horário na mesma área", async () => {
  const { req } = await setup();
  const date = nextWorkday();
  const first = await req("/api/public/reservas", { method: "POST", body: RESERVA({ data: date, hora: "10:00" }) });
  assert.equal(first.res.status, 201);
  const conflict = await req("/api/public/reservas", {
    method: "POST",
    body: RESERVA({ data: date, hora: "10:00", telefone: "(81) 98888-7777", nome: "Outro" }),
  });
  assert.equal(conflict.res.status, 409);
  assert.ok(String(conflict.body.error).includes("já está reservado"));
  // Outra área no mesmo horário: ok
  const other = await req("/api/public/reservas", {
    method: "POST",
    body: RESERVA({ data: date, hora: "10:00", area_id: 2, telefone: "(81) 97777-6666", nome: "Terceiro" }),
  });
  assert.equal(other.res.status, 201);
});

test("API: aprovação e recusa de reserva", async () => {
  const { req } = await setup();
  const a = await req("/api/public/reservas", { method: "POST", body: RESERVA({ hora: "10:00" }) });
  const b = await req("/api/public/reservas", {
    method: "POST",
    body: RESERVA({ hora: "14:00", telefone: "(81) 91111-2222", nome: "Outra" }),
  });
  const approve = await req(`/api/owner/reservas/${a.body.reserva.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "aprovada" }),
  });
  assert.equal(approve.res.status, 200);
  assert.equal(approve.body.reserva.status, "aprovada");
  const refuse = await req(`/api/owner/reservas/${b.body.reserva.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "recusada" }),
  });
  assert.equal(refuse.res.status, 200);
  assert.equal(refuse.body.reserva.status, "recusada");
});

test("API: avisos e aviso fixado no topo", async () => {
  const { req } = await setup();
  const created = await req("/api/owner/avisos", {
    method: "POST",
    body: JSON.stringify({ titulo: "Assembleia", texto: "Reunião no salão às 19h.", fixado: true }),
  });
  assert.equal(created.res.status, 201);
  const pub = await req("/api/public/avisos");
  assert.equal(pub.body.avisos[0].fixado, 1);
  assert.ok(pub.body.avisos.some((a: any) => a.titulo === "Assembleia"));
});

test("API: filtro por tenant_id isola os dados", async () => {
  const { req } = await setup();
  await req("/api/public/chamados", { method: "POST", body: CHAMADO() });
  await req("/api/public/reservas", { method: "POST", body: RESERVA() });
  const mine = await req("/api/owner/chamados");
  assert.equal(mine.body.chamados.length, 1);
  const outroCad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "sindico@outro.com", senha: "senha12", nome_condominio: "Outro Condo" }),
  });
  assert.equal(outroCad.res.status, 201);
  const outro = { "x-facin-tenant": outroCad.body.tenant, authorization: `Bearer ${outroCad.body.token}` };
  const other = await req("/api/owner/chamados", undefined, outro);
  assert.equal(other.res.status, 200);
  assert.equal(other.body.chamados.length, 0);
  const otherRes = await req("/api/owner/reservas", undefined, outro);
  assert.equal(otherRes.body.reservas.length, 0);
  const area = await req("/api/owner/areas", {
    method: "POST",
    body: JSON.stringify({ name: "Área secreta", taxa: 10, duration_min: 60 }),
  }, outro);
  assert.equal(area.res.status, 201);
  const mineAreas = await req("/api/public/areas");
  assert.ok(!mineAreas.body.areas.some((a: any) => a.name === "Área secreta"));
});

test("API: caixa do dia com taxa confirmada e lançamento avulso", async () => {
  const { req } = await setup();
  const date = nextWorkday();
  const created = await req("/api/public/reservas", { method: "POST", body: RESERVA({ data: date }) });
  const id = created.body.reserva.id as number;
  await req(`/api/owner/reservas/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "aprovada" }) });
  const before = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(before.body.total, 0);
  const conf = await req(`/api/owner/reservas/${id}/taxa-confirmada`, {
    method: "POST", body: JSON.stringify({ forma_pagamento: "pix", data: date }),
  });
  assert.equal(conf.res.status, 200);
  const after = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(after.body.total, 150);
  assert.equal(after.body.por_forma.pix, 150);
  const avulso = await req("/api/owner/caixa", {
    method: "POST",
    body: JSON.stringify({ data: date, tipo: "saida", valor: 20, forma_pagamento: "dinheiro", descricao: "Material de limpeza" }),
  });
  assert.equal(avulso.res.status, 201);
  const final = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(final.body.total, 130);
  assert.equal(final.body.saidas, 20);
});

test("API: PIN setup, login e bloqueio após criar", async () => {
  const { req } = await setup({}, { session: false });
  const status0 = await req("/api/owner/status");
  assert.equal(status0.body.hasPin, false);
  const semSuporte = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "123456" }) });
  assert.equal(semSuporte.res.status, 404);
  const setupPin = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "123456" }) }, { "x-facin-suporte": "suporte-dos-testes" });
  assert.equal(setupPin.res.status, 200);
  const again = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "567890" }) }, { "x-facin-suporte": "suporte-dos-testes" });
  assert.equal(again.res.status, 409);
  const bad = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "0000" }) });
  assert.equal(bad.res.status, 401);
  const ok = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "123456" }) });
  assert.equal(ok.res.status, 200);
  assert.ok(ok.body.token);
  const blocked = await req("/api/owner/chamados");
  assert.equal(blocked.res.status, 401);
  const withToken = await req("/api/owner/chamados", undefined, { authorization: `Bearer ${ok.body.token}` });
  assert.equal(withToken.res.status, 200);
});

test("API: configurações salvam nome e antecedência", async () => {
  const { req } = await setup();
  const put = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ nome: "Residencial Verde", antecedencia_minima_min: 120 }),
  });
  assert.equal(put.res.status, 200);
  assert.equal(put.body.settings.nome, "Residencial Verde");
  assert.equal(put.body.settings.antecedencia_minima_min, 120);
  const get = await req("/api/settings");
  assert.equal(get.body.nome, "Residencial Verde");
});

test("API: cadastro multi-tenant cria seed próprio", async () => {
  const { req } = await setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "sindico@exemplo.com", senha: "senha12", nome_condominio: "Residencial Aurora",
    }),
  });
  assert.equal(cad.res.status, 201);
  assert.ok(cad.body.tenant);
  assert.notEqual(cad.body.tenant, "default");
  const areas = await req("/api/public/areas", undefined, { "x-facin-tenant": cad.body.tenant });
  assert.equal(areas.body.areas.length, 4);
  const avisos = await req("/api/public/avisos", undefined, { "x-facin-tenant": cad.body.tenant });
  assert.equal(avisos.body.avisos.length, 3);
  const ajustes = await req("/api/settings", undefined, {
    "x-facin-tenant": cad.body.tenant,
    authorization: `Bearer ${cad.body.token}`,
  });
  assert.equal(ajustes.res.status, 200);
  assert.equal(ajustes.body.nome, "Residencial Aurora");
  const salvo = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ nome: "Aurora Residencial" }),
  }, {
    "x-facin-tenant": cad.body.tenant,
    authorization: `Bearer ${cad.body.token}`,
  });
  assert.equal(salvo.res.status, 200);
  assert.equal(salvo.body.settings.nome, "Aurora Residencial");
  const deNovo = await req("/api/settings", undefined, {
    "x-facin-tenant": cad.body.tenant,
    authorization: `Bearer ${cad.body.token}`,
  });
  assert.equal(deNovo.body.nome, "Aurora Residencial");
});

test("API: troca de slug atualiza tenant e mantém isolamento", async () => {
  const { req } = await setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "admin@exemplo.com", senha: "senha12", nome_condominio: "Torre Sul",
    }),
  });
  const oldTenant = cad.body.tenant as string;
  await req("/api/public/chamados", {
    method: "POST", body: CHAMADO(),
  }, { "x-facin-tenant": oldTenant });
  assert.notEqual(oldTenant, "torre-sul-novo");
  const slug = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "torre-sul-novo" }),
  }, { "x-facin-tenant": oldTenant, authorization: `Bearer ${cad.body.token}` });
  assert.equal(slug.res.status, 200);
  assert.equal(slug.body.tenant, "torre-sul-novo");
  const deNovo = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "admin@exemplo.com", senha: "senha12" }),
  });
  assert.equal(deNovo.res.status, 200);
  const chamados = await req("/api/owner/chamados", undefined, {
    "x-facin-tenant": "torre-sul-novo",
    authorization: `Bearer ${deNovo.body.token}`,
  });
  assert.equal(chamados.res.status, 200);
  assert.equal(chamados.body.chamados.length, 1);
  // O endereço antigo não abre mais nada, nem com o token antigo.
  const old = await req("/api/owner/chamados", undefined, {
    "x-facin-tenant": oldTenant,
    authorization: `Bearer ${cad.body.token}`,
  });
  assert.equal(old.res.status, 401);
  const setupAntigo = await req("/api/owner/setup", {
    method: "POST", body: JSON.stringify({ pin: "975310" }),
  }, { "x-facin-tenant": oldTenant, "x-facin-suporte": "suporte-dos-testes" });
  assert.equal(setupAntigo.res.status, 404);
  // Uma troca só.
  const deNovoSlug = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "torre-sul-outra" }),
  }, { "x-facin-tenant": "torre-sul-novo", authorization: `Bearer ${slug.body.token}` });
  assert.equal(deNovoSlug.res.status, 403);
});

test("API: opt-out do morador impede fila de WhatsApp", async () => {
  const { req } = await setup();
  const created = await req("/api/public/chamados", { method: "POST", body: CHAMADO() });
  const id = created.body.chamadoId as number;
  const lista = await req("/api/owner/chamados");
  const moradorId = lista.body.chamados[0].morador_id as number;
  await req(`/api/owner/moradores/${moradorId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: true }),
  });
  await req(`/api/owner/chamados/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "em_andamento" }),
  });
  await req(`/api/owner/chamados/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "resolvido" }),
  });
  const fila = await req("/api/lembretes");
  assert.ok(!fila.body.fila.some((f: any) => f.tipo === "chamado_resolvido" && f.chamado_id === id));
});

test("API: lembretes de reserva entram na fila ao aprovar", async () => {
  const { req } = await setup();
  const created = await req("/api/public/reservas", { method: "POST", body: RESERVA() });
  const id = created.body.reserva.id as number;
  await req(`/api/owner/reservas/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "aprovada" }) });
  const fila = await req("/api/lembretes");
  assert.ok(fila.body.fila.some((f: any) => f.tipo === "reserva_aprovada"));
  assert.ok(fila.body.fila.some((f: any) => f.tipo === "lembrete"));
});

test("API: privacidade e health respondem", async () => {
  const { req } = await setup();
  const { res, body } = await req("/api/health");
  assert.equal(res.status, 200);
  assert.equal(body.app, "facin-condominio");
  const priv = await req("/privacidade");
  assert.equal(priv.res.status, 200);
});

test("guarda: sem credencial, rotas do síndico respondem 401", async () => {
  const { req } = await setup({}, { session: false });
  assert.equal((await req("/api/owner/resumo")).res.status, 401);
  assert.equal((await req("/api/owner/areas")).res.status, 401);
  assert.equal((await req("/api/settings")).res.status, 401);
  assert.equal((await req("/api/lembretes")).res.status, 401);
  const pub = await req("/api/public/areas");
  assert.equal(pub.res.status, 200);
});

test("guarda: variáveis antigas do Access não abrem as rotas do síndico", async () => {
  const { req } = await setup({
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "PREENCHER_APOS_ACCESS",
  }, { session: false });
  assert.equal((await req("/api/owner/resumo")).res.status, 401);
  assert.equal((await req("/api/public/areas")).res.status, 200);
});

test("guarda: aceita só o token do próprio condomínio", async () => {
  const { req } = await setup({}, { session: false });
  assert.equal((await req("/api/owner/resumo")).res.status, 401);
  assert.equal((await req("/api/owner/caixa")).res.status, 401);

  const conta = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "sindico@aurora.com", senha: "senha12", nome_condominio: "Residencial Aurora",
    }),
  });
  assert.equal(conta.res.status, 201);
  const dono = await req("/api/owner/resumo", undefined, {
    authorization: `Bearer ${conta.body.token}`,
    "x-facin-tenant": conta.body.tenant,
  });
  assert.equal(dono.res.status, 200);

  const outra = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "admin@torre.com", senha: "senha12", nome_condominio: "Torre Norte",
    }),
  });
  const cruzado = await req("/api/owner/resumo", undefined, {
    authorization: `Bearer ${conta.body.token}`,
    "x-facin-tenant": outra.body.tenant,
  });
  assert.ok(cruzado.res.status === 401 || cruzado.res.status === 403);

  // Sem o segredo do suporte, o setup sem token não cria PIN do piloto.
  const pinSetup = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "135790" }) });
  assert.equal(pinSetup.res.status, 404);
  // O síndico logado cria o PIN do próprio condomínio, uma vez, com a senha da conta.
  const pinConta = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "135790", senha: "senha12" }) }, {
    authorization: `Bearer ${conta.body.token}`, "x-facin-tenant": conta.body.tenant,
  });
  assert.equal(pinConta.res.status, 200);
  const pin = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "135790" }) }, { "x-facin-tenant": conta.body.tenant });
  assert.equal(pin.res.status, 200);
  const comPin = await req("/api/owner/chamados", undefined, { authorization: `Bearer ${pin.body.token}`, "x-facin-tenant": conta.body.tenant });
  assert.equal(comPin.res.status, 200);

  const pub = await req("/api/public/areas");
  assert.equal(pub.res.status, 200);
  assert.equal(pub.body.areas.length, 4);
  assert.equal((await req("/api/health")).res.status, 200);
});
