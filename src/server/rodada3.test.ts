import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { hashPin } from "./core/cripto.ts";
import { confirmarTaxa } from "./lib/bookings.ts";

// Rodada 3 da revisão independente: Google plantado, PIN novo de 6 a 8
// dígitos, setup do piloto só pelo suporte, limite público contado depois de
// validar, corridas (reserva dupla, taxa dupla, aprovação dupla, teto de
// unidades) e os itens baixos do condominio. Cada teste falha no código de
// antes da rodada 3.

const SUPORTE = "segredo-do-suporte-com-mais-de-24-caracteres";

function proximoDiaUtil(dias = 1): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}, cru?: string) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(cru !== undefined ? { body: cru } : body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { req, sqlite };
}

let contas = 0;
async function criarCondominio(req: ReturnType<typeof setup>["req"], nome: string) {
  const n = ++contas;
  const email = `r3-sindico${n}@condo.com`;
  const r = await req("POST", "/api/auth/cadastro", { email, senha: "senha123", nome_condominio: nome }, { "cf-connecting-ip": `192.0.2.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function areaComTaxa(req: ReturnType<typeof setup>["req"], tenant: string): Promise<number> {
  const r = await req("GET", `/api/public/areas?tenant=${tenant}`);
  const area = (r.body.areas as Array<{ id: number; taxa: number }>).find((a) => a.taxa > 0);
  assert.ok(area, "o seed tem área com taxa");
  return area.id;
}

function googleFalso(t: { after: (fn: () => void) => void }, conta: { sub: string; email: string }) {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: conta.email, sub: conta.sub, name: "Fulano",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
}

const unidades = (sqlite: ReturnType<typeof setup>["sqlite"], tenant: string) => (sqlite.prepare(
  "SELECT COUNT(*) as n FROM (SELECT DISTINCT lower(trim(bloco)), lower(trim(apartamento)) FROM moradores WHERE tenant_id = ?)",
).get(tenant) as { n: number }).n;

test("R3-1 google: id plantado na conta da vítima não entra com o Google de outro e-mail (409)", async (t) => {
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarCondominio(req, "Condomínio Plantado");
  // O código antigo gravava o sub de um token sem assinatura na conta do e-mail.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-do-atacante' WHERE email = ?").run(vitima.email);
  googleFalso(t, { sub: "sub-do-atacante", email: "atacante@gmail.com" });
  const r = await req("POST", "/api/auth/google", { id_token: "token-verdadeiro-do-atacante" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.token, undefined);
  // O mesmo Google com o e-mail da própria conta segue entrando (maiúsculas não importam).
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-da-vitima' WHERE email = ?").run(vitima.email);
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: vitima.email.toUpperCase(), sub: "sub-da-vitima",
  }), { status: 200 })) as typeof fetch;
  const ok = await req("POST", "/api/auth/google", { id_token: "token-da-vitima" });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.tenant, vitima.tenant);
});

test("R3-1 migração: zera os google_sub plantados", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../../migrations/0002_seguranca.sql", import.meta.url), "utf-8");
  assert.match(sql, /UPDATE tenant_contas SET google_sub = ''/);
});

test("R3-2 PIN novo: 6 a 8 dígitos; o de 4 dígitos antigo ainda entra; criar o PIN pede a senha da conta", async () => {
  const { req, sqlite } = setup();
  const condo = await criarCondominio(req, "Condomínio PIN Novo");
  // Criar o PIN com o token exige a senha da conta (token roubado não cria PIN).
  assert.equal((await req("POST", "/api/owner/setup", { pin: "135790" }, condo.auth)).status, 401);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "135790", senha: "errada" }, condo.auth)).status, 401);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "1357", senha: "senha123" }, condo.auth)).status, 400);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "135790", senha: "senha123" }, condo.auth)).status, 200);
  // Trocar: o novo também tem de ter 6 a 8 dígitos.
  const curto = await req("POST", "/api/owner/pin", { pin_atual: "135790", pin_novo: "2468" }, condo.auth);
  assert.equal(curto.status, 400);
  const troca = await req("POST", "/api/owner/pin", { pin_atual: "135790", pin_novo: "24680246" }, condo.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  // PIN antigo de 4 dígitos (de antes da regra) continua entrando.
  sqlite.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?").run(await hashPin("4321"), condo.tenant);
  assert.equal((await req("POST", "/api/owner/login", { pin: "4321" }, { "x-facin-tenant": condo.tenant })).status, 200);
});

test("R3-3 piloto: o primeiro PIN do default só sai com o segredo do suporte", async () => {
  const semSegredo = setup();
  assert.equal((await semSegredo.req("POST", "/api/owner/setup", { pin: "135790" })).status, 404);
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "135790" })).status, 404);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "135790" }, { "x-facin-suporte": "errado" })).status, 404);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "1357" }, { "x-facin-suporte": SUPORTE })).status, 400);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "135790" }, { "x-facin-suporte": SUPORTE })).status, 200);
  // Nunca sobrescreve um PIN que já existe.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "999999" }, { "x-facin-suporte": SUPORTE })).status, 409);
  assert.equal((await req("POST", "/api/owner/login", { pin: "135790" })).status, 200);
  // Condomínio com conta não ganha PIN pelo suporte (entra pela conta).
  const condo = await criarCondominio(req, "Condomínio Com Conta");
  assert.equal((await req("POST", "/api/owner/setup", { pin: "135790" }, { "x-facin-suporte": SUPORTE, "x-facin-tenant": condo.tenant })).status, 409);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(condo.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "");
});

test("R3-4 público: erro de formulário e JSON quebrado não gastam a vez; 30 por hora por IP", async () => {
  const { req, sqlite } = setup();
  const condo = await criarCondominio(req, "Condomínio Prédio");
  const morador = sqlite.prepare("SELECT phone, bloco, apartamento FROM moradores WHERE tenant_id = ? LIMIT 1")
    .get(condo.tenant) as { phone: string; bloco: string; apartamento: string };
  const ip = { "cf-connecting-ip": "198.51.100.77" };
  for (let i = 0; i < 40; i++) {
    const r = await req("POST", `/api/public/chamados?tenant=${condo.tenant}`, { nome: "Morador", telefone: "123", bloco: "A", apartamento: "1", categoria: "outro", descricao: "Lâmpada" }, ip);
    assert.equal(r.status, 400, `tentativa ${i}: ${r.status}`);
  }
  for (let i = 0; i < 5; i++) {
    assert.equal((await req("POST", `/api/public/chamados?tenant=${condo.tenant}`, undefined, ip, "{quebrado")).status, 400);
  }
  const certos = [];
  for (let i = 0; i < 31; i++) {
    certos.push((await req("POST", `/api/public/chamados?tenant=${condo.tenant}`, {
      nome: "Morador Real", telefone: morador.phone, bloco: morador.bloco, apartamento: morador.apartamento, categoria: "outro", descricao: `Chamado ${i}`,
    }, ip)).status);
  }
  assert.equal(certos.filter((s) => s === 201).length, 30);
  assert.equal(certos.at(-1), 429);
});

test("R3-7 corrida: o mesmo horário em paralelo vira uma reserva só", async () => {
  const { req, sqlite } = setup();
  const condo = await criarCondominio(req, "Condomínio Corrida");
  const area = await areaComTaxa(req, condo.tenant);
  const morador = sqlite.prepare("SELECT phone, bloco, apartamento FROM moradores WHERE tenant_id = ? LIMIT 1")
    .get(condo.tenant) as { phone: string; bloco: string; apartamento: string };
  const data = proximoDiaUtil(2);
  const r = await Promise.all(Array.from({ length: 6 }, (_, i) => req("POST", `/api/public/reservas?tenant=${condo.tenant}`, {
    nome: "Morador", telefone: morador.phone, bloco: morador.bloco, apartamento: morador.apartamento, area_id: area, data, hora: "10:00",
  }, { "cf-connecting-ip": `198.51.100.${120 + i}` })));
  assert.equal(r.filter((x) => x.status === 201).length, 1, JSON.stringify(r.map((x) => x.status)));
  assert.ok(r.filter((x) => x.status !== 201).every((x) => x.status === 409));
  const n = sqlite.prepare("SELECT COUNT(*) as n FROM reservas WHERE tenant_id = ? AND area_id = ? AND scheduled_date = ?").get(condo.tenant, area, data) as { n: number };
  assert.equal(n.n, 1);
});

test("R3-7 corrida: confirmar a taxa duas vezes ao mesmo tempo lança no caixa uma vez", async () => {
  const { req, sqlite } = setup();
  const condo = await criarCondominio(req, "Condomínio Caixa");
  const area = await areaComTaxa(req, condo.tenant);
  const morador = sqlite.prepare("SELECT phone, bloco, apartamento FROM moradores WHERE tenant_id = ? LIMIT 1")
    .get(condo.tenant) as { phone: string; bloco: string; apartamento: string };
  const criada = await req("POST", `/api/public/reservas?tenant=${condo.tenant}`, {
    nome: "Morador", telefone: morador.phone, bloco: morador.bloco, apartamento: morador.apartamento, area_id: area, data: proximoDiaUtil(3), hora: "09:00",
  });
  assert.equal(criada.status, 201, JSON.stringify(criada.body));
  const id = criada.body.reserva.id as number;
  // Direto na regra (sem o tempo variável da conferência do token), como dois toques seguidos.
  const taxas = await Promise.all(Array.from({ length: 5 }, () => confirmarTaxa(condo.tenant, id, "pix", "2026-12-25")));
  assert.equal(taxas.filter((x) => x.ok).length, 1, JSON.stringify(taxas));
  const caixa = sqlite.prepare("SELECT COUNT(*) as n FROM caixa_movimentos WHERE tenant_id = ? AND reserva_id = ?").get(condo.tenant, id) as { n: number };
  assert.equal(caixa.n, 1);
});

test("R3-8 unidades: a página pública nunca passa do teto, nem em paralelo nem na carência", async () => {
  const { req, sqlite } = setup();
  const condo = await criarCondominio(req, "Condomínio Teto");
  for (let i = 0; unidades(sqlite, condo.tenant) < 18; i++) {
    sqlite.prepare("INSERT INTO moradores (tenant_id, name, bloco, apartamento, phone) VALUES (?, 'M', 'X', ?, ?)").run(condo.tenant, String(i), `8190000${String(i).padStart(4, "0")}`);
  }
  const r = await Promise.all(Array.from({ length: 10 }, (_, i) => req("POST", `/api/public/chamados?tenant=${condo.tenant}`, {
    nome: `Falso ${i}`, telefone: `(81) 97${String(i).padStart(3, "0")}-1111`, bloco: "FALSO", apartamento: String(i), categoria: "outro", descricao: "Chamado falso",
  }, { "cf-connecting-ip": `203.0.113.${150 + i}` })));
  assert.equal(r.filter((x) => x.status === 201).length, 2, JSON.stringify(r.map((x) => x.status)));
  assert.equal(unidades(sqlite, condo.tenant), 20);
  // Reserva pública de unidade nova também para no teto.
  const area = await areaComTaxa(req, condo.tenant);
  const reserva = await req("POST", `/api/public/reservas?tenant=${condo.tenant}`, {
    nome: "Outro Falso", telefone: "(81) 96666-1111", bloco: "FALSO", apartamento: "99", area_id: area, data: proximoDiaUtil(), hora: "15:00",
  });
  assert.equal(reserva.status, 403);
  assert.equal(unidades(sqlite, condo.tenant), 20);
  // O síndico segue cadastrando pelo painel durante a carência do plano.
  const painel = await req("POST", "/api/owner/chamados", {
    nome: "Morador Novo", telefone: "(81) 95555-1111", bloco: "NOVO", apartamento: "1", categoria: "outro", descricao: "Pelo painel",
  }, condo.auth);
  assert.equal(painel.status, 201, JSON.stringify(painel.body));
});

test("R3-8 sessão: trocar a própria senha derruba só os tokens daquela conta", async () => {
  const { req } = setup();
  const condo = await criarCondominio(req, "Condomínio Sessões");
  assert.equal((await req("POST", "/api/owner/equipe", { email: "r3-zelador@x.com", nome: "Zelador", senha: "zela1234", papel: "zelador" }, condo.auth)).status, 201);
  const login = await req("POST", "/api/auth/login", { email: "r3-zelador@x.com", senha: "zela1234" });
  const zelador = { authorization: `Bearer ${login.body.token}`, "x-facin-tenant": condo.tenant };
  const troca = await req("POST", "/api/auth/senha", { senha_atual: "zela1234", senha_nova: "zela5678" }, zelador);
  assert.equal(troca.status, 200);
  assert.equal((await req("GET", "/api/owner/moradores", undefined, condo.auth)).status, 200, "o síndico caiu");
  assert.equal((await req("GET", "/api/owner/reservas", undefined, zelador)).status, 401, "o token antigo do zelador vale");
  const novo = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": condo.tenant };
  assert.equal((await req("GET", "/api/owner/reservas", undefined, novo)).status, 200);
});

test("R3-8 tenant: ?tenant= inválido é 404 e não cai no piloto", async () => {
  const { req, sqlite } = setup();
  const r = await req("POST", "/api/public/chamados?tenant=ALFA", {
    nome: "Morador", telefone: "(81) 98888-7777", bloco: "A", apartamento: "1", categoria: "outro", descricao: "Vazamento",
  });
  assert.equal(r.status, 404);
  assert.equal((await req("GET", "/api/public/loja", undefined, { "x-facin-tenant": "Com Espaço" })).status, 404);
  const n = sqlite.prepare("SELECT COUNT(*) as n FROM chamados WHERE tenant_id = 'default'").get() as { n: number };
  assert.equal(n.n, 0);
});

test("R3-8 piloto: o default não troca de endereço", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "135790" }, { "x-facin-suporte": SUPORTE })).status, 200);
  const login = await req("POST", "/api/owner/login", { pin: "135790" });
  const r = await req("POST", "/api/auth/slug", { slug: "piloto-novo" }, { authorization: `Bearer ${login.body.token}` });
  assert.equal(r.status, 403, JSON.stringify(r.body));
});

test("R3-8 cadastro: o mesmo nome ao mesmo tempo não dá 500", async () => {
  const { req } = setup();
  const r = await Promise.all(Array.from({ length: 8 }, (_, i) => req("POST", "/api/auth/cadastro", {
    email: `r3-igual${i}@x.com`, senha: "senha123", nome_condominio: "Residencial Igual",
  }, { "cf-connecting-ip": `203.0.113.${200 + i}` })));
  assert.deepEqual(r.map((x) => x.status), Array(8).fill(201));
  assert.equal(new Set(r.map((x) => x.body.tenant)).size, 8);
});
