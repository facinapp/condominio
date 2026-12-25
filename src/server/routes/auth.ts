/**
 * Auth de tenants — cadastro de condomínios, login e Google.
 *
 *   - POST /api/auth/cadastro: conta do síndico (e-mail + senha), tenant com
 *     slug único e seed próprio. Devolve token + tenant.
 *   - POST /api/auth/login: e-mail + senha -> token + tenant. O token é da
 *     CONTA (lib/auth.ts): leva o papel dela (síndico ou equipe).
 *   - POST /api/auth/google: id_token do Google conferido no Google
 *     (core/google.ts: assinatura, aud, iss, exp, e-mail verificado). Sem
 *     GOOGLE_CLIENT_ID no Worker, 503. Só entra na conta que já tem este
 *     Google (`google_sub`); e-mail com conta de senha não é ligado ao
 *     Google (409): quem cadastrou o e-mail de outra pessoa com uma senha
 *     não ganha o acesso dela quando ela entrar pelo Google.
 *   - POST /api/auth/senha: a conta troca a própria senha (com a atual);
 *     os tokens anteriores dessa conta deixam de valer.
 *   - POST /api/auth/slug: troca o endereço uma vez só, antes do plano pago,
 *     movendo TODAS as tabelas do condomínio, e nunca para um endereço que
 *     já tem dono ou dados (409, nada é apagado).
 *
 * Limites (core/limite.ts, contados ANTES de conferir): login com 5 erros
 * por e-mail ou 20 por IP em 15 min bloqueia; cadastro (e-mail ou Google)
 * no máximo 5 por IP por hora. Cada bloqueio seguido dobra.
 * Não existe mais login pelo Cloudflare Access.
 */
import { Hono } from "hono";
import { get, run } from "../db.ts";
import { tenantId, slugifyTenant, isValidTenantSlug, DEFAULT_TENANT } from "../lib/tenancy.ts";
import { signOwnerToken, hashPin, verifyPin, hashLegado, generateJwtSecret } from "../core/cripto.ts";
import { verificarIdTokenGoogle } from "../core/google.ts";
import {
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, ipDoPedido, tentar, devolverTentativa,
  limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { requireOwner, assinarTokenConta, encerrarSessoesDaConta } from "../lib/auth.ts";
import { recursoPago } from "../lib/plg.ts";
import { planoThelinkpays, sincronizarPlano, thelinkpaysLigado } from "../lib/thelinkpays.ts";
import { seedTenant } from "../seed.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";

export const authRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Tabelas com `tenant_id`, todas as do schema.sql. A troca de endereço move
 * todas; `slugOcupado` confere todas.
 */
export const TABELAS_DO_TENANT = [
  "tenant_contas", "owner_auth", "configuracoes", "areas_comuns", "moradores",
  "chamados", "avisos", "reservas", "caixa_movimentos", "lembretes_fila",
  "mensagens_agendadas", "mensagem_envios",
  "tenant_plano", "uso_mensal", "uso_chamado_contado",
];

/**
 * O endereço já tem dono ou dados? Um condomínio antigo (criado pelo setup
 * de PIN, antes do cadastro) pode ter `owner_auth`, moradores e caixa sem
 * linha em `tenants`: ele está EM USO. Também ficam em uso os endereços
 * antigos de quem já trocou (`slugs_antigos`), para ninguém receber as
 * visitas dos links velhos nem a conta dele no thelinkpays.
 *
 * A única linha que pode existir num endereço livre é a de `tenant_plano`
 * grátis criada sozinha por uma visita antiga à página pública; quem chama
 * apaga essa linha antes de usar o endereço. Plano pago ou com faixas
 * conta como em uso. Erro ao consultar também conta como em uso.
 */
export async function slugOcupado(slug: string): Promise<boolean> {
  if (!isValidTenantSlug(slug)) return true;
  try {
    if (await get("SELECT 1 as x FROM tenants WHERE tenant_id = ?", [slug])) return true;
    if (await get("SELECT 1 as x FROM slugs_antigos WHERE slug = ?", [slug])) return true;
    for (const table of TABELAS_DO_TENANT) {
      if (table === "tenant_plano") continue;
      if (await get(`SELECT 1 as x FROM ${table} WHERE tenant_id = ? LIMIT 1`, [slug])) return true;
    }
    const plano = await get<{ plano: string; faixas_unidades: number; usuarios_extras: number }>(
      "SELECT plano, faixas_unidades, usuarios_extras FROM tenant_plano WHERE tenant_id = ?", [slug],
    );
    if (plano && (plano.plano !== "gratis" || plano.faixas_unidades > 0 || plano.usuarios_extras > 0)) return true;
    return false;
  } catch {
    return true;
  }
}

/** Apaga a linha solta de plano grátis de um endereço livre (ver `slugOcupado`). */
async function limparPlanoSolto(slug: string): Promise<void> {
  await run(
    "DELETE FROM tenant_plano WHERE tenant_id = ? AND plano = 'gratis' AND faixas_unidades = 0 AND usuarios_extras = 0",
    [slug],
  );
}

async function garantirSegredo(tenant: string): Promise<void> {
  await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [tenant, generateJwtSecret()],
  );
}

/** Token de 24h da conta (síndico ou equipe), assinado com o segredo do condomínio. */
async function tokenDaConta(tenant: string, contaId: number): Promise<string> {
  await garantirSegredo(tenant);
  return assinarTokenConta(tenant, contaId);
}

/**
 * Cria o condomínio de um cadastro novo. O endereço sai do nome; se já
 * estiver em uso (inclusive por um condomínio antigo sem linha em
 * `tenants`), ganha um sufixo. Nunca reaproveita o endereço, o segredo de
 * token nem os dados de outro condomínio.
 */
async function criarCondominio(
  email: string, nomeCondo: string, googleSub?: string, tentativa = 0,
): Promise<{ tenant: string; contaId: number }> {
  let slug = slugifyTenant(nomeCondo) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(slug)) slug = `condo-${Date.now().toString(36)}`;
  let candidate = slug;
  let n = 2;
  while (await slugOcupado(candidate)) {
    if (n > 25) throw new Error("não achei endereço livre para o cadastro");
    candidate = n <= 20 ? `${slug}-${n}` : `condo-${crypto.randomUUID().slice(0, 8)}`;
    n++;
  }
  await limparPlanoSolto(candidate);
  // Dois cadastros com o mesmo nome ao mesmo tempo: o segundo perde a chave
  // primária de `tenants` e tenta o próximo endereço (antes, erro 500).
  const criado = await run(
    "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')", [candidate, nomeCondo],
  );
  if (!criado.changes) {
    if (tentativa >= 20) throw new Error("não achei endereço livre para o cadastro");
    return criarCondominio(email, nomeCondo, googleSub, tentativa + 1);
  }
  await garantirSegredo(candidate);
  const res = await run(
    "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, '', ?)",
    [candidate, email, nomeCondo, googleSub ?? ""],
  );
  await seedTenant(candidate);
  return { tenant: candidate, contaId: Number(res.lastInsertRowid) };
}

authRoutes.post("/api/auth/cadastro", async (c) => {
  const chaveIp = `comecar:${ipDoPedido(c)}`;
  const espera = await tentar([[chaveIp, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; nome_condominio?: string; nome_estudio?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nomeCondo = String(body?.nome_condominio ?? body?.nome_estudio ?? body?.nome ?? "").trim();
  const invalido = !EMAIL_RE.test(email) ? "E-mail inválido."
    : senha.length < 6 ? "A senha precisa de pelo menos 6 caracteres."
    : nomeCondo.length < 2 ? "Informe o nome do condomínio." : "";
  if (invalido) {
    // Erro de digitação não gasta a vez do cadastro.
    await devolverTentativa(chaveIp);
    return c.json({ error: invalido }, 400);
  }
  const dupe = await get<{ email: string }>(
    "SELECT email FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (dupe) return c.json({ error: "Este e-mail já tem conta." }, 409);
  const { tenant, contaId } = await criarCondominio(email, nomeCondo);
  const senhaHash = await hashPin(senha);
  await run("UPDATE tenant_contas SET senha_hash = ? WHERE id = ?", [senhaHash, contaId]);
  const token = await tokenDaConta(tenant, contaId);
  return c.json({ ok: true, token, tenant }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email) || !senha) return c.json({ error: "E-mail ou senha inválidos." }, 400);
  const chaveConta = `senha:${email}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ id: number; tenant_id: string; senha_hash: string }>(
    "SELECT id, tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (!conta || !conta.senha_hash || !(await verifyPin(senha, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  await limparTentativas(chaveConta);
  if (hashLegado(conta.senha_hash)) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE id = ?", [await hashPin(senha), conta.id]);
  }
  const token = await tokenDaConta(conta.tenant_id, conta.id);
  return c.json({ ok: true, token, tenant: conta.tenant_id });
});

authRoutes.post("/api/auth/google", async (c) => {
  const clientId = (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) {
    return c.json({ error: "O login com Google ainda não foi configurado — entre com e-mail e senha." }, 503);
  }
  const body = await c.req.json().catch(() => null) as { id_token?: string; nome_condominio?: string; nome_estudio?: string } | null;
  const claims = await verificarIdTokenGoogle(clientId, String(body?.id_token ?? ""));
  if (!claims) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
  // 1. Conta que já é deste Google: entra, se o e-mail verificado for o da
  // conta. O código antigo gravava o `google_sub` de um token sem assinatura
  // na conta de qualquer e-mail: quem plantou o próprio id na conta da
  // vítima chegaria aqui com o Google verdadeiro dele, de outro e-mail.
  const porSub = await get<{ id: number; tenant_id: string; email: string }>(
    "SELECT id, tenant_id, email FROM tenant_contas WHERE google_sub = ? AND COALESCE(google_sub, '') <> ''", [claims.sub],
  ).catch(() => null);
  if (porSub) {
    if (porSub.email.trim().toLowerCase() !== claims.email.trim().toLowerCase()) {
      return c.json({ error: "Esta conta Google não confere com o e-mail cadastrado. Entre com e-mail e senha." }, 409);
    }
    return c.json({ ok: true, token: await tokenDaConta(porSub.tenant_id, porSub.id), tenant: porSub.tenant_id });
  }
  const porEmail = await get<{ id: number; tenant_id: string; senha_hash: string; google_sub: string | null }>(
    "SELECT id, tenant_id, senha_hash, google_sub FROM tenant_contas WHERE email = ?", [claims.email],
  ).catch(() => null);
  if (porEmail) {
    // 2. E-mail com conta de senha (ou de outro Google): não liga nem entra.
    // Quem cadastrou este e-mail pode não ser o dono dele.
    if (porEmail.senha_hash || (porEmail.google_sub ?? "") !== "") {
      return c.json({ error: "Este e-mail já tem conta com senha. Entre com e-mail e senha." }, 409);
    }
    // 3. Conta antiga sem senha e sem Google (vinha do Cloudflare Access, que
    // já conferia o e-mail): liga a este Google e entra.
    await run("UPDATE tenant_contas SET google_sub = ? WHERE id = ? AND COALESCE(google_sub, '') = ''", [claims.sub, porEmail.id]);
    return c.json({ ok: true, token: await tokenDaConta(porEmail.tenant_id, porEmail.id), tenant: porEmail.tenant_id });
  }
  // 4. Primeira entrada pelo Google cria o condomínio: conta como cadastro.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const nomeCondo = String(body?.nome_condominio ?? body?.nome_estudio ?? claims.nome ?? "").trim() || "Meu condomínio";
  const { tenant, contaId } = await criarCondominio(claims.email, nomeCondo, claims.sub);
  const token = await tokenDaConta(tenant, contaId);
  return c.json({ ok: true, token, tenant, created: true }, 201);
});

/**
 * A conta logada troca a própria senha, com a senha atual. Os tokens
 * anteriores DESTA conta deixam de valer (sessão da conta), e a resposta
 * traz um token novo. As outras contas e o PIN seguem: um zelador que troca
 * a senha não derruba o síndico.
 */
authRoutes.post("/api/auth/senha", async (c) => {
  const owner = await requireOwner(c as never);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  if (!owner.contaId) return c.json({ error: "Você entrou pelo PIN. Para trocar o PIN, use a troca de PIN." }, 400);
  const body = await c.req.json().catch(() => null) as { senha_atual?: string; senha_nova?: string } | null;
  const atual = String(body?.senha_atual ?? "");
  const nova = String(body?.senha_nova ?? "");
  if (nova.length < 6) return c.json({ error: "A senha nova precisa de pelo menos 6 caracteres." }, 400);
  const conta = await get<{ id: number; email: string; senha_hash: string }>(
    "SELECT id, email, senha_hash FROM tenant_contas WHERE id = ? AND tenant_id = ?", [owner.contaId, owner.tenant],
  );
  if (!conta) return c.json({ error: "Login necessário." }, 401);
  const chaveConta = `senha:${conta.email}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  // Conta só com Google (sem senha) cria a primeira senha sem a atual.
  if (conta.senha_hash && !(await verifyPin(atual, conta.senha_hash))) {
    return c.json({ error: "Senha atual incorreta." }, 401);
  }
  await limparTentativas(chaveConta);
  await run("UPDATE tenant_contas SET senha_hash = ? WHERE id = ?", [await hashPin(nova), conta.id]);
  await encerrarSessoesDaConta(owner.tenant, conta.id);
  return c.json({ ok: true, token: await assinarTokenConta(owner.tenant, conta.id) });
});

/**
 * Troca o endereço (slug) do condomínio. Uma vez só, e antes do plano pago:
 * depois disso o endereço já está nos avisos aos moradores e na conta do
 * thelinkpays (que é o tenant_id), e quem troca é o suporte. Com o
 * thelinkpays ligado, o plano é conferido lá na hora (quem acabou de pagar
 * e ainda não voltou ao painel também é pago). Move TODAS as tabelas do
 * condomínio, inclusive plano, uso do mês e configurações.
 *
 * Endereço em uso (`slugOcupado`) é 409 e nada é apagado. O endereço antigo
 * fica guardado em `slugs_antigos` e não pode ser cadastrado de novo.
 */
authRoutes.post("/api/auth/slug", async (c) => {
  const tenant = tenantId(c);
  const owner = await requireOwner(c as never);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { slug?: string } | null;
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  if (!isValidTenantSlug(slug)) return c.json({ error: "Slug inválido. Use letras minúsculas, números e hífen." }, 400);
  if (slug === tenant) return c.json({ error: "Este já é o endereço do condomínio." }, 400);
  // O piloto não troca: sem o `default`, ele ficaria sem dono para sempre.
  if (tenant === DEFAULT_TENANT) return c.json({ error: "O endereço do condomínio piloto não muda. Fale com o suporte." }, 403);
  const atual = await get<{ slug_trocado_em: string }>(
    "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (!atual || atual.slug_trocado_em) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  if (thelinkpaysLigado()) {
    await sincronizarPlano(tenant, true);
    if (!(await planoThelinkpays(tenant))) {
      return c.json({ error: "Não consegui conferir o plano agora. Tente de novo em alguns minutos." }, 503);
    }
  }
  if (await recursoPago(tenant)) {
    return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
  }
  if (await slugOcupado(slug)) return c.json({ error: "Este endereço já está em uso." }, 409);
  await limparPlanoSolto(slug);
  await run("UPDATE tenants SET tenant_id = ?, slug_trocado_em = datetime('now') WHERE tenant_id = ?", [slug, tenant]);
  for (const table of TABELAS_DO_TENANT) {
    await run(`UPDATE ${table} SET tenant_id = ? WHERE tenant_id = ?`, [slug, tenant]);
  }
  await run("INSERT OR IGNORE INTO slugs_antigos (slug, tenant_id) VALUES (?, ?)", [tenant, slug]);
  const segredo = await get<{ jwt_secret: string }>("SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [slug]);
  const token = owner.contaId
    ? await assinarTokenConta(slug, owner.contaId)
    : await signOwnerToken(segredo!.jwt_secret, slug, 24 * 60 * 60);
  return c.json({ ok: true, tenant: slug, token });
});

authRoutes.get("/api/auth/me", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({ tenant, shopName: await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});
