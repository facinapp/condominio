import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { bindDatabase } from "./db.ts";
import {
  mesSaoPaulo, contarChamadoResolvido, chamadosDoMes, contarUnidades,
  sincronizarCarencia, registrarPlanoManual, MSG_CHAMADO_PAUSADO, MSG_UNIDADE_PAUSADA,
} from "./lib/plg.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWorkday(): string {
  const d = new Date();
  d.setDate(d.getDate() + 2);
  return isoOf(d);
}

const CHAMADO = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Teste Morador",
  telefone: "(81) 99999-8888",
  bloco: "A",
  apartamento: "101",
  categoria: "manutencao",
  descricao: "Vazamento no banheiro social",
  ...over,
});

async function setup() {
  const { db, sqlite } = makeTestDb();
  bindDatabase(db);
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: "suporte-dos-testes" };
  const call = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, {
      ...init,
      headers: { "content-type": "application/json", ...(headers ?? {}) },
    }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  await call("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "135790" }) }, { "x-facin-suporte": "suporte-dos-testes" });
  const login = await call("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "135790" }) });
  const token = login.body.token as string;
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const h = { authorization: `Bearer ${token}`, ...(headers ?? {}) };
    if (headers && "authorization" in headers && !headers.authorization) delete h.authorization;
    return call(path, init, h);
  };
  return { sqlite, req, token, call };
}

test("plg: mês em America/Sao_Paulo vira à meia-noite local", () => {
  assert.equal(mesSaoPaulo(new Date("2026-01-01T02:30:00Z")), "2025-12");
  assert.equal(mesSaoPaulo(new Date("2026-01-01T03:30:00Z")), "2026-01");
});

test("plg: contador sobe só na resolução e uma vez por chamado", async () => {
  const { req } = await setup();
  const criado = await req("/api/public/chamados", { method: "POST", body: CHAMADO() });
  assert.equal(criado.res.status, 201);
  const id = criado.body.chamadoId as number;
  const antes = await req("/api/owner/plano");
  assert.equal(antes.body.chamadosMes, 0);
  await req(`/api/owner/chamados/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "em_andamento" }),
  });
  const meio = await req("/api/owner/plano");
  assert.equal(meio.body.chamadosMes, 0);
  const outro = await req("/api/public/chamados", {
    method: "POST",
    body: CHAMADO({ telefone: "(81) 98888-7777", descricao: "Porta do hall emperrada" }),
  });
  await req(`/api/owner/chamados/${outro.body.chamadoId}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "fechado" }),
  });
  const fechado = await req("/api/owner/plano");
  assert.equal(fechado.body.chamadosMes, 0);
  const resolvido = await req(`/api/owner/chamados/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "resolvido", resposta: "Consertado" }),
  });
  assert.equal(resolvido.res.status, 200);
  const depois = await req("/api/owner/plano");
  assert.equal(depois.body.chamadosMes, 1);
  const deNovo = await contarChamadoResolvido("default", id);
  assert.equal(deNovo.contou, false);
  assert.equal(await chamadosDoMes("default"), 1);
});

test("plg: virada de mês zera a contagem", async () => {
  const { db } = makeTestDb();
  bindDatabase(db);
  const antigo = new Date("2020-06-15T15:00:00Z");
  const agora = new Date("2026-12-11T15:00:00Z");
  const primeiro = await contarChamadoResolvido("default", 7, antigo);
  assert.equal(primeiro.contou, true);
  assert.equal(primeiro.mes, "2020-06");
  assert.equal(await chamadosDoMes("default", antigo), 1);
  assert.equal(await chamadosDoMes("default", agora), 0);
  const neste = await contarChamadoResolvido("default", 8, agora);
  assert.equal(neste.contou, true);
  assert.equal(await chamadosDoMes("default", agora), 1);
  assert.equal(await chamadosDoMes("default", antigo), 1);
});

test("plg: teto abre carência sem bloquear e o fim da carência pausa só criação nova", async () => {
  const { sqlite, req } = await setup();
  const mes = mesSaoPaulo(new Date());
  sqlite.prepare("INSERT INTO uso_mensal (tenant_id, mes, chamados) VALUES (?, ?, 40)").run("default", mes);
  const aviso = await req("/api/owner/plano");
  assert.equal(aviso.body.carencia, true);
  assert.equal(aviso.body.bloqueiaChamados, false);
  const durante = await req("/api/public/chamados", {
    method: "POST",
    body: CHAMADO({ telefone: "(81) 97777-6666", descricao: "Luz do corredor piscando" }),
  });
  assert.equal(durante.res.status, 201);
  const id = durante.body.chamadoId as number;
  sqlite.prepare("UPDATE tenant_plano SET carencia_ate = ? WHERE tenant_id = 'default'").run("2020-01-01T00:00:00.000Z");
  const pausa = await req("/api/public/chamados", {
    method: "POST",
    body: CHAMADO({ telefone: "(81) 96666-5555", descricao: "Torneira da área gourmet" }),
  });
  assert.equal(pausa.res.status, 403);
  assert.equal(pausa.body.error, MSG_CHAMADO_PAUSADO);
  const segue = await req(`/api/owner/chamados/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "em_andamento" }),
  });
  assert.equal(segue.res.status, 200);
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.res.status, 200);
  const reserva = await req("/api/public/reservas", {
    method: "POST",
    body: JSON.stringify({
      nome: "Teste Morador", telefone: "(81) 95555-4444",
      bloco: "A", apartamento: "101",
      area_id: 1, data: nextWorkday(), hora: "10:00",
    }),
  });
  assert.equal(reserva.res.status, 201);
  const leitura = await req("/api/owner/chamados");
  assert.equal(leitura.res.status, 200);
});

test("plg: unidade nova pausa depois da carência e unidade existente não", async () => {
  const { sqlite, req } = await setup();
  for (let i = 0; i < 16; i++) {
    sqlite.prepare(
      "INSERT INTO moradores (tenant_id, name, bloco, apartamento, phone) VALUES ('default', ?, 'C', ?, ?)",
    ).run(`Morador ${i}`, String(300 + i), `(81) 91000-${String(i).padStart(4, "0")}`);
  }
  assert.equal(await contarUnidades("default"), 20);
  const aviso = await sincronizarCarencia("default");
  assert.equal(aviso.carencia, true);
  assert.equal(aviso.bloqueiaUnidades, false);
  const durante = await req("/api/owner/moradores", {
    method: "POST",
    body: JSON.stringify({ name: "Nova Unidade", bloco: "D", apartamento: "1", phone: "(81) 90000-0001" }),
  });
  assert.equal(durante.res.status, 201);
  sqlite.prepare("UPDATE tenant_plano SET carencia_ate = ? WHERE tenant_id = 'default'").run("2020-01-01T00:00:00.000Z");
  const pausa = await req("/api/owner/moradores", {
    method: "POST",
    body: JSON.stringify({ name: "Outra Unidade", bloco: "E", apartamento: "2", phone: "(81) 90000-0002" }),
  });
  assert.equal(pausa.res.status, 403);
  assert.equal(pausa.body.error, MSG_UNIDADE_PAUSADA);
  const mesma = await req("/api/owner/moradores", {
    method: "POST",
    body: JSON.stringify({ name: "Vizinho", bloco: "A", apartamento: "101", phone: "(81) 90000-0003" }),
  });
  assert.equal(mesma.res.status, 201);
});

test("plg: plano pago não bloqueia chamado nem unidade", async () => {
  const { sqlite, req } = await setup();
  const mes = mesSaoPaulo(new Date());
  sqlite.prepare("INSERT INTO uso_mensal (tenant_id, mes, chamados) VALUES (?, ?, 80)").run("default", mes);
  sqlite.prepare(
    "INSERT INTO tenant_plano (tenant_id, plano, origem, ativado_em, carencia_ate) VALUES ('default', 'pago', 'manual', ?, '2020-01-01T00:00:00.000Z')",
  ).run(new Date().toISOString());
  const plano = await req("/api/owner/plano");
  assert.equal(plano.body.plano, "pago");
  assert.equal(plano.body.bloqueiaChamados, false);
  assert.equal(plano.body.chamadosIlimitados, true);
  assert.equal(plano.body.marca, false);
  const criado = await req("/api/public/chamados", {
    method: "POST",
    body: CHAMADO({ telefone: "(81) 94444-3333", descricao: "Infiltração na garagem" }),
  });
  assert.equal(criado.res.status, 201);
  const unidade = await req("/api/owner/moradores", {
    method: "POST",
    body: JSON.stringify({ name: "Cobertura", bloco: "Z", apartamento: "900", phone: "(81) 90000-0099" }),
  });
  assert.equal(unidade.res.status, 201);
});

test("plg: tenant A não altera o uso do tenant B", async () => {
  const { req, call } = await setup();
  const cad = await call("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "sindico@aurora.com", senha: "senha12", nome_condominio: "Residencial Aurora" }),
  });
  assert.equal(cad.res.status, 201);
  const tenantA = cad.body.tenant as string;
  const headersA = { authorization: `Bearer ${cad.body.token}`, "x-facin-tenant": tenantA };
  const criado = await call("/api/public/chamados", {
    method: "POST",
    body: CHAMADO({ telefone: "(81) 93333-2222", descricao: "Campainha do bloco A muda" }),
  }, { "x-facin-tenant": tenantA });
  const id = criado.body.chamadoId as number;
  await call(`/api/owner/chamados/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "em_andamento" }),
  }, headersA);
  await call(`/api/owner/chamados/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "resolvido" }),
  }, headersA);
  const planoA = await call("/api/owner/plano", undefined, headersA);
  assert.equal(planoA.res.status, 200);
  assert.equal(planoA.body.chamadosMes, 1);
  const planoB = await req("/api/owner/plano");
  assert.equal(planoB.body.chamadosMes, 0);
  const cruzado = await call("/api/owner/plano", undefined, {
    authorization: `Bearer ${cad.body.token}`,
    "x-facin-tenant": "default",
  });
  assert.equal(cruzado.res.status, 401);
  assert.equal(await chamadosDoMes(tenantA), 1);
  assert.equal(await chamadosDoMes("default"), 0);
});

test("plg: marca aparece no grátis e some no pago", async () => {
  const { req } = await setup();
  const livre = await req("/api/public/loja");
  assert.equal(livre.body.marca, true);
  // O síndico não se promove: o pago vem do thelinkpays ou do suporte.
  const sozinho = await req("/api/owner/plano", { method: "POST", body: JSON.stringify({ acao: "pago" }) });
  assert.equal(sozinho.res.status, 403);
  assert.equal((await req("/api/public/loja")).body.marca, true);
  await registrarPlanoManual("default", "pago");
  const pago = await req("/api/owner/plano");
  assert.equal(pago.body.plano, "pago");
  assert.equal(pago.body.origem, "manual");
  assert.ok(pago.body.ativadoEm);
  const sem = await req("/api/public/loja");
  assert.equal(sem.body.marca, false);
  const relatorio = await req("/api/owner/relatorio?de=2026-01-01&ate=2026-12-31");
  assert.equal(relatorio.res.status, 200);
  await registrarPlanoManual("default", "gratis");
  const travado = await req("/api/owner/relatorio?de=2026-01-01&ate=2026-12-31");
  assert.equal(travado.res.status, 403);
  const caixaDia = await req("/api/owner/caixa");
  assert.equal(caixaDia.res.status, 200);
});
