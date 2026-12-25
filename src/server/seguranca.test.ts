import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";

// Proteções antes da venda no thelinkpays: um estranho que se cadastra nunca
// alcança os dados de outro condomínio, nem os dados dos moradores. Aqui o
// pedido vai SEM token automático: cada chamada leva só o que o teste passa.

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
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { req, sqlite };
}

let contas = 0;
async function criarCondominio(req: ReturnType<typeof setup>["req"], nome: string) {
  const n = ++contas;
  const r = await req("POST", "/api/auth/cadastro", {
    email: `sindico${n}@condo.com`, senha: "senha123", nome_condominio: nome,
  }, { "cf-connecting-ip": `198.51.100.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email: `sindico${n}@condo.com`, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function areaComTaxa(req: ReturnType<typeof setup>["req"], tenant: string): Promise<number> {
  const r = await req("GET", `/api/public/areas?tenant=${tenant}`);
  const area = (r.body.areas as Array<{ id: number; taxa: number }>).find((a) => a.taxa > 0);
  assert.ok(area, "o seed tem área com taxa");
  return area.id;
}

function jwtSemAssinatura(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.`;
}

test("google: token forjado com o e-mail do síndico não entra; sem GOOGLE_CLIENT_ID, 503", async (t) => {
  const original = globalThis.fetch;
  // O Google recusa o token forjado (tokeninfo responde 400).
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });

  const desligado = setup();
  const semId = await desligado.req("POST", "/api/auth/google", { id_token: jwtSemAssinatura({ sub: "x", email: "a@b.com" }) });
  assert.equal(semId.status, 503);

  const { req } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarCondominio(req, "Condomínio da Vítima");
  const r = await req("POST", "/api/auth/google", {
    id_token: jwtSemAssinatura({ sub: "x", email: vitima.email, email_verified: true }),
  });
  assert.equal(r.status, 401);
  assert.equal(r.body.token, undefined);
});

test("setup: PIN de outro condomínio dá 404; condomínio cadastrado sem token não ganha PIN", async () => {
  const { req, sqlite } = setup();
  const naoExiste = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-tenant": "condo-alheio" });
  assert.equal(naoExiste.status, 404);
  const vitima = await criarCondominio(req, "Condomínio Alvo");
  const ataque = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 404);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN do condomínio foi criado sem login");
  const login = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // Com contas já criadas, o piloto `default` também não cria PIN sem token.
  const piloto = await req("POST", "/api/owner/setup", { pin: "123456" });
  assert.equal(piloto.status, 404);
});

test("guarda: sem token é 401 mesmo sem PIN; token de outro condomínio também; env antiga não abre", async () => {
  const { req } = setup({ FACIN_OWNER_PIN: "1234", FACIN_JWT_SECRET: "segredo-global-de-teste-1234" });
  assert.equal((await req("GET", "/api/owner/resumo")).status, 401);
  assert.equal((await req("GET", "/api/owner/moradores")).status, 401);
  assert.equal((await req("POST", "/api/owner/login", { pin: "1234" })).status, 401);
  const a = await criarCondominio(req, "Condomínio A");
  const b = await criarCondominio(req, "Condomínio B");
  assert.equal((await req("GET", "/api/owner/moradores", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  assert.equal((await req("GET", "/api/settings", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  const cruzado = await req("GET", "/api/owner/moradores", undefined, { authorization: b.auth.authorization, "x-facin-tenant": a.tenant });
  assert.equal(cruzado.status, 401);
  assert.equal((await req("GET", "/api/owner/moradores", undefined, a.auth)).status, 200);
});

test("limite: 5 PINs errados bloqueiam o 6º, até o certo; senha e cadastro também", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246802" }, { "x-facin-suporte": "segredo-do-suporte" })).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "246802" }, { "cf-connecting-ip": "203.0.113.10" });
  assert.equal(bloqueado.status, 429);
  assert.match(String(bloqueado.body.error), /tentativas|minuto/i);

  const condo = await criarCondominio(req, "Condomínio Senha");
  for (let i = 0; i < 5; i++) {
    assert.equal((await req("POST", "/api/auth/login", { email: condo.email, senha: "errada99" })).status, 401);
  }
  assert.equal((await req("POST", "/api/auth/login", { email: condo.email, senha: "senha123" })).status, 429);

  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/auth/cadastro", { email: `spam${i}@x.com`, senha: "senha123", nome_condominio: `Spam ${i}` }, { "cf-connecting-ip": "203.0.113.50" });
    assert.equal(r.status, 201);
  }
  const sexto = await req("POST", "/api/auth/cadastro", { email: "spam9@x.com", senha: "senha123", nome_condominio: "Spam 9" }, { "cf-connecting-ip": "203.0.113.50" });
  assert.equal(sexto.status, 429);
});

test("isolamento: mensagem para morador de outro condomínio é recusada e nomes alheios não vazam", async () => {
  const { req, sqlite } = setup();
  const a = await criarCondominio(req, "Condomínio Isola A");
  const b = await criarCondominio(req, "Condomínio Isola B");
  const moradorDeB = sqlite.prepare("SELECT id FROM moradores WHERE tenant_id = ? LIMIT 1").get(b.tenant) as { id: number };
  sqlite.prepare("UPDATE moradores SET name = 'Morador Secreto', phone = '81900001111' WHERE id = ?").run(moradorDeB.id);

  const msg = await req("POST", "/api/mensagens", { titulo: "Oi", mensagem: "Olá {nome}", morador_id: moradorDeB.id }, a.auth);
  assert.equal(msg.status, 404);
  const envios = sqlite.prepare("SELECT COUNT(*) as n FROM mensagem_envios WHERE morador_id = ?").get(moradorDeB.id) as { n: number };
  assert.equal(envios.n, 0);
  const criadas = sqlite.prepare("SELECT COUNT(*) as n FROM mensagens_agendadas WHERE tenant_id = ?").get(a.tenant) as { n: number };
  assert.equal(criadas.n, 0);

  // Uma linha antiga que aponte para o morador de B não mostra o nome dele no painel de A.
  const chamado = await req("POST", `/api/public/chamados?tenant=${a.tenant}`, {
    nome: "Morador A", telefone: "(81) 99999-1000", bloco: "A", apartamento: "101", categoria: "limpeza", descricao: "Lixo no hall",
  });
  assert.equal(chamado.status, 201, JSON.stringify(chamado.body));
  sqlite.prepare("UPDATE chamados SET morador_id = ? WHERE id = ?").run(moradorDeB.id, chamado.body.chamadoId);
  for (const rota of ["/api/owner/chamados", `/api/owner/chamados/${chamado.body.chamadoId}`]) {
    const r = await req("GET", rota, undefined, a.auth);
    assert.equal(r.status, 200);
    const texto = JSON.stringify(r.body);
    assert.ok(!texto.includes("Morador Secreto") && !texto.includes("81900001111"), `morador de outro condomínio vazou em ${rota}`);
  }

  // O piloto `default` (dono pelo token de teste) também não alcança B.
  const piloto = await req("POST", "/api/mensagens", { titulo: "Oi", mensagem: "x", morador_id: moradorDeB.id },
    await comoDono(sqlite, "/api/mensagens"));
  assert.equal(piloto.status, 404);
});

test("público: reserva não devolve dados do morador e telefone alheio não muda o cadastro", async () => {
  const { req, sqlite } = setup();
  const condo = await criarCondominio(req, "Condomínio Privado");
  const morador = sqlite.prepare("SELECT id, name, bloco, apartamento, phone FROM moradores WHERE tenant_id = ? LIMIT 1")
    .get(condo.tenant) as { id: number; name: string; bloco: string; apartamento: string; phone: string };
  const r = await req("POST", `/api/public/reservas?tenant=${condo.tenant}`, {
    nome: "Intruso Qualquer", telefone: morador.phone, bloco: "Z", apartamento: "999",
    area_id: await areaComTaxa(req, condo.tenant), data: proximoDiaUtil(), hora: "10:00", observacoes: "festa da firma",
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const texto = JSON.stringify(r.body);
  for (const proibido of [morador.name, morador.phone, "festa da firma", "Intruso", "morador_", "observacoes"]) {
    assert.ok(!texto.includes(proibido), `vazou ${proibido}`);
  }
  assert.equal(r.body.reserva.identifier, r.body.identifier);
  const depois = sqlite.prepare("SELECT name, bloco, apartamento FROM moradores WHERE id = ?").get(morador.id) as { name: string; bloco: string; apartamento: string };
  assert.deepEqual({ ...depois }, { name: morador.name, bloco: morador.bloco, apartamento: morador.apartamento });

  const chamado = await req("POST", `/api/public/chamados?tenant=${condo.tenant}`, {
    nome: "Outro Intruso", telefone: morador.phone, bloco: "Y", apartamento: "1", categoria: "outro", descricao: "Teste de troca",
  });
  assert.equal(chamado.status, 201);
  const aindaIgual = sqlite.prepare("SELECT name FROM moradores WHERE id = ?").get(morador.id) as { name: string };
  assert.equal(aindaIgual.name, morador.name);

  // Condomínio que não existe não recebe chamado (nem linha solta no banco).
  const fantasma = await req("POST", "/api/public/chamados?tenant=nao-existe", {
    nome: "Alguém", telefone: "(81) 98888-0000", bloco: "A", apartamento: "1", categoria: "outro", descricao: "Teste",
  });
  assert.equal(fantasma.status, 404);
  const soltas = sqlite.prepare("SELECT COUNT(*) as n FROM moradores WHERE tenant_id = 'nao-existe'").get() as { n: number };
  assert.equal(soltas.n, 0);
});

test("pix: condomínio cadastrado nunca usa o Pix do Worker; usa o dele", async () => {
  const { req } = setup({ FACIN_PIX_CHAVE: "123e4567-e89b-12d3-a456-426614174000", FACIN_PIX_NOME: "FACIN", FACIN_PIX_CIDADE: "RECIFE" });
  const condo = await criarCondominio(req, "Condomínio Pix");
  const area = await areaComTaxa(req, condo.tenant);
  const reservar = (hora: string, telefone: string) => req("POST", `/api/public/reservas?tenant=${condo.tenant}`, {
    nome: "Morador Pix", telefone, bloco: "B", apartamento: "202", area_id: area, data: proximoDiaUtil(), hora,
  });
  const semPix = await reservar("08:00", "(81) 97777-0001");
  assert.equal(semPix.status, 201, JSON.stringify(semPix.body));
  assert.equal(semPix.body.pix_payload, "", "não pode cair no Pix do Worker");
  const vitrine = await req("GET", `/api/public/loja?tenant=${condo.tenant}`);
  assert.equal(vitrine.body.pix.configurado, false);
  // O piloto segue com o Pix do Worker.
  assert.equal((await req("GET", "/api/public/loja")).body.pix.configurado, true);

  assert.equal((await req("PUT", "/api/settings", { pix_chave: "chave errada" }, condo.auth)).status, 400);
  const salvo = await req("PUT", "/api/settings", { pix_chave: "sindico@condopix.com", pix_nome: "Condo Pix", pix_cidade: "RECIFE" }, condo.auth);
  assert.equal(salvo.status, 200, JSON.stringify(salvo.body));
  const comPix = await reservar("14:00", "(81) 97777-0002");
  assert.equal(comPix.status, 201, JSON.stringify(comPix.body));
  assert.ok(String(comPix.body.pix_payload).startsWith("000201"));
  assert.ok(String(comPix.body.pix_payload).includes("sindico@condopix.com"));
  assert.ok(!String(comPix.body.pix_payload).includes("123e4567"));
});

test("identificador: chamados ao mesmo tempo não repetem o CHM-N, nem entre condomínios", async () => {
  const { req } = setup();
  const a = await criarCondominio(req, "Condomínio Um");
  const b = await criarCondominio(req, "Condomínio Dois");
  const pedidos = [a, a, a, b, b, a, b, a].map((condo, i) => req("POST", `/api/public/chamados?tenant=${condo.tenant}`, {
    nome: `Morador ${i}`, telefone: `(81) 96666-000${i}`, bloco: "C", apartamento: String(300 + i),
    categoria: "manutencao", descricao: `Pedido ${i}`,
  }));
  const respostas = await Promise.all(pedidos);
  for (const r of respostas) assert.equal(r.status, 201, JSON.stringify(r.body));
  const ids = respostas.map((r) => r.body.identifier as string);
  assert.equal(new Set(ids).size, ids.length, `identificadores repetidos: ${ids.join(", ")}`);
});

test("plano: o síndico não marca o pago; só o suporte com o segredo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const condo = await criarCondominio(req, "Condomínio Plano");
  for (const acao of ["pago", "faixa_unidades", "usuario_extra"]) {
    assert.equal((await req("POST", "/api/owner/plano", { acao }, condo.auth)).status, 403);
  }
  const plano = await req("GET", "/api/owner/plano", undefined, condo.auth);
  assert.equal(plano.body.plano, "gratis");
  assert.equal(plano.body.faixasUnidades, 0);
  const semSegredo = await req("POST", `/api/suporte/plano?tenant=${condo.tenant}`, { acao: "pago" }, { "x-facin-suporte": "chute" });
  assert.equal(semSegredo.status, 401);
  const suporte = await req("POST", `/api/suporte/plano?tenant=${condo.tenant}`, { acao: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(suporte.status, 200);
  assert.equal((await req("GET", "/api/owner/plano", undefined, condo.auth)).body.plano, "pago");
  const desligado = setup();
  assert.equal((await desligado.req("POST", "/api/suporte/plano?tenant=default", { acao: "pago" }, { "x-facin-suporte": "" })).status, 503);
});

test("endereço: troca uma vez só, leva plano e uso junto, e não troca no plano pago", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const condo = await criarCondominio(req, "Condomínio Endereço");
  const ch = await req("POST", `/api/public/chamados?tenant=${condo.tenant}`, {
    nome: "Morador", telefone: "(81) 95555-0000", bloco: "A", apartamento: "1", categoria: "outro", descricao: "Teste",
  });
  assert.equal(ch.status, 201);
  for (const status of ["em_andamento", "resolvido"]) {
    assert.equal((await req("PATCH", `/api/owner/chamados/${ch.body.chamadoId}/status`, { status }, condo.auth)).status, 200);
  }
  // Página pública de endereço que não existe é 404 e não cria linha solta.
  assert.equal((await req("GET", "/api/public/loja?tenant=endereco-novo")).status, 404);
  const solta = sqlite.prepare("SELECT COUNT(*) as n FROM tenant_plano WHERE tenant_id = 'endereco-novo'").get() as { n: number };
  assert.equal(solta.n, 0);
  // Linha solta antiga (de antes do 404): só plano grátis, nada mais. É a
  // única coisa que a troca pode apagar no endereço novo.
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano, origem) VALUES ('endereco-novo', 'gratis', 'manual')").run();
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, condo.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  for (const tabela of ["tenant_plano", "uso_mensal", "uso_chamado_contado", "chamados", "moradores", "owner_auth", "configuracoes"]) {
    const velho = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(condo.tenant) as { n: number };
    assert.equal(velho.n, 0, `${tabela} ficou no endereço antigo`);
  }
  const uso = sqlite.prepare("SELECT chamados FROM uso_mensal WHERE tenant_id = 'endereco-novo'").get() as { chamados: number };
  assert.equal(uso.chamados, 1);
  const novoAuth = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "endereco-novo" };
  assert.equal((await req("GET", "/api/owner/chamados", undefined, novoAuth)).body.chamados.length, 1);
  const segunda = await req("POST", "/api/auth/slug", { slug: "outro-endereco" }, novoAuth);
  assert.equal(segunda.status, 403);

  const paga = await criarCondominio(req, "Condomínio Pago");
  await req("POST", `/api/suporte/plano?tenant=${paga.tenant}`, { acao: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  const noPago = await req("POST", "/api/auth/slug", { slug: "pago-novo" }, paga.auth);
  assert.equal(noPago.status, 403);
});

/* ---------- Rodada 2 (revisão independente) ---------- */

/** Condomínio antigo, do setup de PIN: owner_auth, moradores e caixa, sem linha em `tenants`. */
function criarOrfao(sqlite: ReturnType<typeof setup>["sqlite"], slug: string) {
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, 'hash-do-pin', 'segredo-do-orfao')").run(slug);
  sqlite.prepare("INSERT INTO moradores (tenant_id, name, bloco, apartamento, phone) VALUES (?, 'Morador Antigo', 'A', '101', '81911112222')").run(slug);
  sqlite.prepare("INSERT INTO caixa_movimentos (tenant_id, data, tipo, valor, forma_pagamento, descricao) VALUES (?, '2026-01-01', 'entrada', 500, 'pix', 'Taxa condominial')").run(slug);
}

function contarOrfao(sqlite: ReturnType<typeof setup>["sqlite"], slug: string) {
  const n = (t: string) => (sqlite.prepare(`SELECT COUNT(*) as n FROM ${t} WHERE tenant_id = ?`).get(slug) as { n: number }).n;
  const auth = sqlite.prepare("SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?").get(slug) as { pin_hash: string; jwt_secret: string } | undefined;
  return { moradores: n("moradores"), caixa: n("caixa_movimentos"), contas: n("tenant_contas"), auth: auth ? { ...auth } : null };
}

test("B1: troca de endereço para um condomínio antigo sem linha em tenants é 409 e não apaga nada", async () => {
  const { req, sqlite } = setup();
  criarOrfao(sqlite, "condominio-antigo");
  const antes = contarOrfao(sqlite, "condominio-antigo");
  const atacante = await criarCondominio(req, "Condomínio Atacante");
  const troca = await req("POST", "/api/auth/slug", { slug: "condominio-antigo" }, atacante.auth);
  assert.equal(troca.status, 409, JSON.stringify(troca.body));
  assert.equal(troca.body.token, undefined);
  assert.deepEqual(contarOrfao(sqlite, "condominio-antigo"), antes);
  assert.deepEqual(antes, { moradores: 1, caixa: 1, contas: 0, auth: { pin_hash: "hash-do-pin", jwt_secret: "segredo-do-orfao" } });
  // Endereço com só uma conta, ou só reservas, também está em uso.
  sqlite.prepare("INSERT INTO avisos (tenant_id, titulo, texto, data) VALUES ('so-aviso', 'x', 'y', '2026-01-01')").run();
  assert.equal((await req("POST", "/api/auth/slug", { slug: "so-aviso" }, atacante.auth)).status, 409);
  // O atacante continua no endereço dele.
  assert.equal((await req("GET", "/api/owner/moradores", undefined, atacante.auth)).status, 200);
});

test("B1: cadastro com o nome de um condomínio antigo ganha outro endereço e não entra no antigo", async () => {
  const { req, sqlite } = setup();
  criarOrfao(sqlite, "residencial-flores");
  const antes = contarOrfao(sqlite, "residencial-flores");
  const novo = await req("POST", "/api/auth/cadastro", { email: "novo@x.com", senha: "senha123", nome_condominio: "Residencial Flores" });
  assert.equal(novo.status, 201, JSON.stringify(novo.body));
  assert.notEqual(novo.body.tenant, "residencial-flores");
  assert.deepEqual(contarOrfao(sqlite, "residencial-flores"), antes);
  // O token do cadastro novo não abre o condomínio antigo.
  const cruzado = await req("GET", "/api/owner/moradores", undefined, { authorization: `Bearer ${novo.body.token}`, "x-facin-tenant": "residencial-flores" });
  assert.equal(cruzado.status, 401);
  const conta = sqlite.prepare("SELECT tenant_id FROM tenant_contas WHERE email = 'novo@x.com'").get() as { tenant_id: string };
  assert.equal(conta.tenant_id, novo.body.tenant);
});

test("B1: a migração cria a linha em tenants do condomínio antigo", async () => {
  const { readFileSync } = await import("node:fs");
  const { sqlite, req } = setup();
  criarOrfao(sqlite, "legado-pin");
  const sql = readFileSync(new URL("../../migrations/0002_seguranca.sql", import.meta.url), "utf-8");
  for (const linha of sql.split("\n").filter((l) => l.trim() && !l.startsWith("--"))) {
    try { sqlite.exec(linha); } catch { /* ALTER já aplicado no schema.sql dos testes */ }
  }
  const row = sqlite.prepare("SELECT tenant_id FROM tenants WHERE tenant_id = 'legado-pin'").get();
  assert.ok(row, "a migração não criou a linha do condomínio antigo");
  // Com a linha, a página pública dele volta a responder.
  assert.equal((await req("GET", "/api/public/areas?tenant=legado-pin")).status, 200);
});

test("endereço: o antigo fica reservado, nomes do facin não podem e o pago no thelinkpays trava a troca", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req } = setup();
  const condo = await criarCondominio(req, "Condomínio Muda");
  assert.equal((await req("POST", "/api/auth/slug", { slug: "admin" }, condo.auth)).status, 400);
  const troca = await req("POST", "/api/auth/slug", { slug: "condominio-mudou" }, condo.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  // Quem se cadastra com o nome antigo não pega o endereço antigo.
  const outro = await req("POST", "/api/auth/cadastro", { email: "pega@x.com", senha: "senha123", nome_condominio: "Condomínio Muda" });
  assert.equal(outro.status, 201);
  assert.notEqual(outro.body.tenant, condo.tenant);
  const outroAuth = { authorization: `Bearer ${outro.body.token}`, "x-facin-tenant": outro.body.tenant };
  assert.equal((await req("POST", "/api/auth/slug", { slug: condo.tenant }, outroAuth)).status, 409);

  // Pagou no thelinkpays e ainda não voltou ao painel: a troca confere lá.
  globalThis.fetch = (async () => new Response(JSON.stringify({ account: "x", plan: "paid", state: "ACTIVE", validUntil: null, limits: null }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
  const tlp = setup({ THELINKPAYS_SECRET: `tlp_sk_rodada2_${Date.now()}`, THELINKPAYS_URL: "https://thelinkpays.test" });
  const pagou = await criarCondominio(tlp.req, "Condomínio Pagou");
  assert.equal((await tlp.req("POST", "/api/auth/slug", { slug: "pagou-novo" }, pagou.auth)).status, 403);
  // thelinkpays fora do ar: não troca às cegas.
  globalThis.fetch = (async () => { throw new Error("fora do ar"); }) as typeof fetch;
  const fora = setup({ THELINKPAYS_SECRET: `tlp_sk_rodada2b_${Date.now()}`, THELINKPAYS_URL: "https://thelinkpays.test" });
  const semResposta = await criarCondominio(fora.req, "Condomínio Fora");
  assert.equal((await fora.req("POST", "/api/auth/slug", { slug: "fora-novo" }, semResposta.auth)).status, 503);
});

test("limite: 30 PINs errados em paralelo passam no máximo 5; senha em paralelo também", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246802" }, { "x-facin-suporte": "segredo-do-suporte" })).status, 200);
  const pins = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/owner/login", { pin: String(1000 + i) }, { "cf-connecting-ip": `203.0.113.${100 + i}` })));
  const passaram = pins.filter((r) => r.status !== 429).length;
  assert.ok(passaram <= 5, `${passaram} tentativas de PIN passaram do limite`);
  const condo = await criarCondominio(req, "Condomínio Paralelo");
  const senhas = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/auth/login", { email: condo.email, senha: `errada${i}` }, { "cf-connecting-ip": `203.0.114.${i}` })));
  assert.ok(senhas.filter((r) => r.status !== 429).length <= 5);
});

test("B3: reserva e chamado públicos têm limite por IP; condomínio inexistente é 404 sem criar nada", async () => {
  const { req, sqlite } = setup();
  const condo = await criarCondominio(req, "Condomínio Spam");
  const ip = { "cf-connecting-ip": "198.51.100.200" };
  // Telefone e unidade de um morador do seed: a página pública não cria
  // unidade nova acima do teto, então o limite aqui é só o de pedidos.
  const morador = sqlite.prepare("SELECT phone, bloco, apartamento FROM moradores WHERE tenant_id = ? LIMIT 1")
    .get(condo.tenant) as { phone: string; bloco: string; apartamento: string };
  const respostas = [];
  for (let i = 0; i < 32; i++) {
    respostas.push(await req("POST", `/api/public/chamados?tenant=${condo.tenant}`, {
      nome: `Falso ${i}`, telefone: morador.phone, bloco: morador.bloco, apartamento: morador.apartamento,
      categoria: "outro", descricao: "Chamado falso",
    }, ip));
  }
  // LIMITE_PUBLICO: 30 por hora por IP e condomínio.
  assert.equal(respostas.filter((r) => r.status === 201).length, 30);
  assert.equal(respostas.at(-1)!.status, 429);
  const reserva = await req("POST", `/api/public/reservas?tenant=${condo.tenant}`, {
    nome: "Falso", telefone: morador.phone, bloco: morador.bloco, apartamento: morador.apartamento, area_id: await areaComTaxa(req, condo.tenant), data: proximoDiaUtil(), hora: "10:00",
  }, ip);
  assert.equal(reserva.status, 429);
  // Outro IP segue normal: o limite não tranca o condomínio para os moradores.
  const vizinho = await req("POST", `/api/public/chamados?tenant=${condo.tenant}`, {
    nome: "Morador Real", telefone: "(81) 93333-0000", bloco: "A", apartamento: "1", categoria: "outro", descricao: "Lâmpada queimada",
  }, { "cf-connecting-ip": "198.51.100.201" });
  assert.equal(vizinho.status, 201);

  for (const rota of ["loja", "areas", "avisos"]) {
    assert.equal((await req("GET", `/api/public/${rota}?tenant=inventado-${rota}`)).status, 404);
  }
  const linhas = sqlite.prepare("SELECT COUNT(*) as n FROM tenant_plano WHERE tenant_id LIKE 'inventado-%'").get() as { n: number };
  assert.equal(linhas.n, 0);
});

test("M1: reserva não cria unidade além do limite do plano, nem pelo painel nem pela página pública", async () => {
  const { req, sqlite } = setup();
  const condo = await criarCondominio(req, "Condomínio Cheio");
  const unidades = () => (sqlite.prepare(
    "SELECT COUNT(*) as n FROM (SELECT DISTINCT lower(bloco), lower(apartamento) FROM moradores WHERE tenant_id = ?)",
  ).get(condo.tenant) as { n: number }).n;
  for (let i = 0; unidades() < 20; i++) {
    sqlite.prepare("INSERT INTO moradores (tenant_id, name, bloco, apartamento, phone) VALUES (?, 'M', 'X', ?, ?)").run(condo.tenant, String(i), `8190000${String(i).padStart(4, "0")}`);
  }
  await req("GET", "/api/owner/plano", undefined, condo.auth); // abre a carência
  sqlite.prepare("UPDATE tenant_plano SET carencia_ate = '2020-01-01T00:00:00.000Z' WHERE tenant_id = ?").run(condo.tenant);
  const antes = unidades();
  const area = await areaComTaxa(req, condo.tenant);
  const dados = (hora: string, tel: string) => ({ nome: "Unidade Nova", telefone: tel, bloco: "NOVO", apartamento: hora.slice(0, 2), area_id: area, data: proximoDiaUtil(), hora });
  const painel = await req("POST", "/api/owner/reservas", dados("08:00", "(81) 92222-0001"), condo.auth);
  assert.equal(painel.status, 403, JSON.stringify(painel.body));
  const publica = await req("POST", `/api/public/reservas?tenant=${condo.tenant}`, dados("14:00", "(81) 92222-0002"));
  assert.equal(publica.status, 403, JSON.stringify(publica.body));
  assert.equal(unidades(), antes);
});

async function googleFalso(t: { after: (fn: () => void) => void }, conta: { sub: string; email: string }) {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: conta.email, sub: conta.sub, name: "Fulano",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
}

test("google: e-mail cadastrado com senha por outra pessoa não é ligado ao Google (409)", async (t) => {
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  // O atacante cadastra o e-mail da vítima com uma senha dele.
  const plantado = await criarCondominio(req, "Condomínio Armadilha");
  await googleFalso(t, { sub: "google-da-vitima", email: plantado.email });
  const r = await req("POST", "/api/auth/google", { id_token: "token-valido" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.token, undefined);
  const conta = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = ?").get(plantado.email) as { google_sub: string };
  assert.equal(conta.google_sub, "", "o Google foi ligado à conta plantada");
});

test("google: entra pela conta que já tem este Google; conta nova pelo Google cria o condomínio", async (t) => {
  const { req } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  await googleFalso(t, { sub: "sub-123", email: "google@x.com" });
  const primeira = await req("POST", "/api/auth/google", { id_token: "a", nome_condominio: "Condomínio Google" });
  assert.equal(primeira.status, 201, JSON.stringify(primeira.body));
  const segunda = await req("POST", "/api/auth/google", { id_token: "a" });
  assert.equal(segunda.status, 200);
  assert.equal(segunda.body.tenant, primeira.body.tenant);
  const auth = { authorization: `Bearer ${segunda.body.token}`, "x-facin-tenant": segunda.body.tenant };
  assert.equal((await req("GET", "/api/owner/moradores", undefined, auth)).status, 200);
});

test("A2: porteiro não recebe acesso de dono; removido, perde o acesso na hora", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const condo = await criarCondominio(req, "Condomínio Equipe");
  const criado = await req("POST", "/api/owner/equipe", { email: "porteiro@x.com", nome: "Seu Zé", senha: "porta123", papel: "porteiro" }, condo.auth);
  assert.equal(criado.status, 201, JSON.stringify(criado.body));
  const login = await req("POST", "/api/auth/login", { email: "porteiro@x.com", senha: "porta123" });
  assert.equal(login.status, 200);
  const porteiro = { authorization: `Bearer ${login.body.token}`, "x-facin-tenant": condo.tenant };
  // O dia a dia do porteiro.
  for (const rota of ["/api/owner/reservas", "/api/owner/chamados", "/api/owner/avisos", "/api/owner/resumo"]) {
    assert.equal((await req("GET", rota, undefined, porteiro)).status, 200, rota);
  }
  assert.equal((await req("GET", "/api/owner/me", undefined, porteiro)).body.papel, "porteiro");
  assert.equal((await req("GET", "/api/owner/resumo", undefined, porteiro)).body.caixa, 0);
  // O que é do síndico.
  const proibidas: Array<[string, string, unknown?]> = [
    ["GET", "/api/owner/moradores"], ["GET", "/api/owner/caixa"], ["POST", "/api/owner/caixa", { tipo: "saida", valor: 1, forma_pagamento: "pix", descricao: "x" }],
    ["PUT", "/api/settings", { pix_chave: "ladrao@x.com" }], ["POST", "/api/auth/slug", { slug: "roubado" }],
    ["GET", "/api/owner/equipe"], ["POST", "/api/owner/equipe", { email: "b@x.com", nome: "Bê", senha: "123456", papel: "sindico" }],
    ["POST", "/api/owner/setup", { pin: "1234" }], ["POST", "/api/plano/upgrade"], ["GET", "/api/mensagens"],
    ["GET", "/api/owner/relatorio?de=2026-01-01&ate=2026-01-31"], ["POST", "/api/owner/reservas/1/taxa-confirmada", {}],
  ];
  for (const [metodo, rota, corpo] of proibidas) {
    const r = await req(metodo, rota, corpo, porteiro);
    assert.equal(r.status, 403, `${metodo} ${rota} deu ${r.status}`);
  }
  const pix = sqlite.prepare("SELECT pix_chave FROM configuracoes WHERE tenant_id = ?").get(condo.tenant) as { pix_chave: string } | undefined;
  assert.notEqual(pix?.pix_chave, "ladrao@x.com");
  const pinCriado = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(condo.tenant) as { pin_hash: string };
  assert.equal(pinCriado.pin_hash, "");

  // Subsíndico (gestão) vê moradores e caixa, mas não troca Pix nem endereço.
  // (A vaga extra do painel vem do suporte.)
  await req("POST", `/api/suporte/plano?tenant=${condo.tenant}`, { acao: "usuario_extra" }, { "x-facin-suporte": "segredo-do-suporte" });
  const subCriado = await req("POST", "/api/owner/equipe", { email: "sub@x.com", nome: "Sub", senha: "sub12345", papel: "subsindico" }, condo.auth);
  assert.equal(subCriado.status, 201, JSON.stringify(subCriado.body));
  const sub = await req("POST", "/api/auth/login", { email: "sub@x.com", senha: "sub12345" });
  const subAuth = { authorization: `Bearer ${sub.body.token}`, "x-facin-tenant": condo.tenant };
  assert.equal((await req("GET", "/api/owner/moradores", undefined, subAuth)).status, 200);
  assert.equal((await req("PUT", "/api/settings", { pix_chave: "sub@x.com" }, subAuth)).status, 403);
  assert.equal((await req("POST", "/api/auth/slug", { slug: "do-sub" }, subAuth)).status, 403);

  const equipe = await req("GET", "/api/owner/equipe", undefined, condo.auth);
  const idPorteiro = (equipe.body.pessoas as Array<{ id: number; email: string }>).find((p) => p.email === "porteiro@x.com")!.id;
  assert.equal((await req("DELETE", `/api/owner/equipe/${idPorteiro}`, undefined, porteiro)).status, 403);
  assert.equal((await req("DELETE", `/api/owner/equipe/${idPorteiro}`, undefined, condo.auth)).status, 200);
  assert.equal((await req("GET", "/api/owner/reservas", undefined, porteiro)).status, 401);
  // Ninguém remove a si mesmo; e não alcança a equipe de outro condomínio.
  const outro = await criarCondominio(req, "Condomínio Vizinho");
  const idSub = (equipe.body.pessoas as Array<{ id: number; email: string }>).find((p) => p.email === "sub@x.com")!.id;
  assert.equal((await req("DELETE", `/api/owner/equipe/${idSub}`, undefined, outro.auth)).status, 404);
});

test("troca de senha e de PIN derrubam os tokens antigos e pedem a senha/PIN atual", async () => {
  const { req } = setup();
  const condo = await criarCondominio(req, "Condomínio Troca");
  assert.equal((await req("POST", "/api/auth/senha", { senha_atual: "errada", senha_nova: "nova12345" }, condo.auth)).status, 401);
  const troca = await req("POST", "/api/auth/senha", { senha_atual: "senha123", senha_nova: "nova12345" }, condo.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  assert.equal((await req("GET", "/api/owner/moradores", undefined, condo.auth)).status, 401, "token antigo ainda vale");
  const novo = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": condo.tenant };
  assert.equal((await req("GET", "/api/owner/moradores", undefined, novo)).status, 200);
  assert.equal((await req("POST", "/api/auth/login", { email: condo.email, senha: "nova12345" })).status, 200);

  // PIN: criado uma vez com o token e a senha da conta; trocar pede o atual.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "135790", senha: "nova12345" }, novo)).status, 200);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "999999", senha: "nova12345" }, novo)).status, 409);
  assert.equal((await req("POST", "/api/owner/pin", { pin_atual: "000000", pin_novo: "246802" }, novo)).status, 401);
  const pin = await req("POST", "/api/owner/pin", { pin_atual: "135790", pin_novo: "246802" }, novo);
  assert.equal(pin.status, 200, JSON.stringify(pin.body));
  assert.equal((await req("GET", "/api/owner/moradores", undefined, novo)).status, 401);
  assert.equal((await req("POST", "/api/owner/login", { pin: "246802" }, { "x-facin-tenant": condo.tenant })).status, 200);
});

test("M4: sem as colunas da migração, as configurações salvas continuam aparecendo", async () => {
  const { req, sqlite } = setup();
  const condo = await criarCondominio(req, "Condomínio Sem Migração");
  assert.equal((await req("PUT", "/api/settings", { whatsapp: "81988887777", endereco: "Rua das Flores, 10" }, condo.auth)).status, 200);
  for (const col of ["pix_chave", "pix_nome", "pix_cidade"]) sqlite.exec(`ALTER TABLE configuracoes DROP COLUMN ${col}`);
  const r = await req("GET", "/api/settings", undefined, condo.auth);
  assert.equal(r.status, 200);
  assert.equal(r.body.whatsapp, "81988887777");
  assert.equal(r.body.endereco, "Rua das Flores, 10");
});
