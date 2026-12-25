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
  const naoExiste = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": "condo-alheio" });
  assert.equal(naoExiste.status, 404);
  const vitima = await criarCondominio(req, "Condomínio Alvo");
  const ataque = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 401);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN do condomínio foi criado sem login");
  const login = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // Com contas já criadas, o piloto `default` também não cria PIN sem token.
  const piloto = await req("POST", "/api/owner/setup", { pin: "1234" });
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
  const { req } = setup();
  assert.equal((await req("POST", "/api/owner/setup", { pin: "2468" })).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "2468" }, { "cf-connecting-ip": "203.0.113.10" });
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
  // Uma visita à página do endereço novo cria linha solta de plano: a troca não pode quebrar.
  await req("GET", "/api/public/loja?tenant=endereco-novo");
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
