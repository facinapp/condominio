/**
 * Auth do síndico — token por condomínio, segredo guardado no D1 (`owner_auth`).
 *
 * Cada condomínio tem uma linha em `owner_auth` com o segredo que assina o
 * token dele e, quando o síndico usa PIN, o hash do PIN (PBKDF2,
 * core/cripto.ts). Contas de e-mail/senha ou Google têm a linha com
 * `pin_hash` vazio.
 *
 * Não existe modo aberto: sem token válido do próprio condomínio, as rotas
 * do síndico respondem 401. Também não existe mais Cloudflare Access nem
 * PIN/segredo global por variável de ambiente (FACIN_OWNER_PIN /
 * FACIN_JWT_SECRET): um PIN do Worker valeria para todos os condomínios, e
 * o Access aceitava o tenant de qualquer header.
 *
 * O token só vale se foi assinado com o `jwt_secret` deste condomínio e traz
 * este condomínio no claim `tenant`.
 */
import { get, run } from "../db.ts";
import {
  signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, isValidPinNovo, generateJwtSecret,
} from "../core/cripto.ts";
import { tenantId, DEFAULT_TENANT } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  iss?: string;
  /**
   * Papel de quem entrou. `sindico` é o dono (PIN do condomínio ou conta
   * com papel síndico). Os outros papéis da equipe só alcançam as rotas de
   * `podeAcessar` (lib/papeis.ts).
   */
  papel: string;
  /** Conta da equipe (tenant_contas.id) quando o login foi por e-mail/Google. */
  contaId?: number;
}

export { isValidPin };

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

/** O condomínio já tem PIN? Linha com pin_hash vazio (conta) NÃO conta. */
export async function ownerHasPin(_c: unknown, tenant: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

/**
 * PIN criado pelo suporte (`x-facin-suporte` com o FACIN_SUPORTE_TOKEN do
 * Worker; a rota confere o segredo antes de chamar aqui). Serve ao piloto
 * `default` numa instalação nova e ao condomínio antigo que ficou sem
 * nenhum acesso (sem PIN e sem conta). Sem o segredo, ninguém cria PIN sem
 * login: num banco vazio, o primeiro anônimo criaria o PIN do piloto.
 *
 * `status` 404 quando o condomínio não existe, 409 quando já tem PIN ou
 * conta (nunca sobrescreve), 400 quando o PIN é inválido (6 a 8 dígitos).
 */
export async function criarPinPeloSuporte(
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  const existe = tenant === DEFAULT_TENANT
    || !!(await get("SELECT 1 as x FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null))
    || !!(await getOwnerAuth(tenant));
  if (!existe) return { ok: false, status: 404, error: "Condomínio não encontrado." };
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 6 a 8 dígitos." };
  const conta = await get("SELECT 1 as x FROM tenant_contas WHERE tenant_id = ? LIMIT 1", [tenant]).catch(() => null);
  if (conta) return { ok: false, status: 409, error: "Este condomínio tem conta: o síndico entra por ela e cria o PIN em Ajustes." };
  const hash = await hashPin(pin);
  const novo = await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)",
    [tenant, hash, generateJwtSecret()],
  );
  if (novo.changes) return { ok: true };
  const vazio = await run(
    "UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ''",
    [hash, tenant],
  );
  if (!vazio.changes) return { ok: false, status: 409, error: "PIN já criado para este condomínio." };
  return { ok: true };
}

/** Valida o PIN e devolve o token de sessão (24h). Hash antigo é refeito em PBKDF2. */
export async function loginOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para este condomínio." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  if (hashLegado(row.pin_hash)) {
    await run("UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?", [await hashPin(pin), tenant])
      .catch(() => undefined);
  }
  return { ok: true, token: await signOwnerToken(row.jwt_secret, tenant, 24 * 60 * 60) };
}

type GuardContext = {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined };
};

function b64url(texto: string): string {
  const bytes = new TextEncoder().encode(texto);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function lerPayload(token: string): Record<string, unknown> | null {
  try {
    const parte = token.split(".")[1] ?? "";
    const pad = parte.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(pad + "=".repeat((4 - (pad.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function assinarHmac(secret: string, dados: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(dados)));
  let bin = "";
  for (const b of sig) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Token de uma CONTA (e-mail/senha ou Google), síndico ou equipe. Mesmo
 * formato e mesmo segredo do token do PIN (core/cripto.ts confere a
 * assinatura, o tenant e a validade), com `sub: "conta"` e o id da conta.
 * A guarda relê a conta a cada pedido: conta removida ou papel trocado vale
 * na hora, sem esperar o token vencer. `v` é a sessão da conta
 * (`tenant_contas.sessao`): trocar a senha sobe a sessão e derruba só os
 * tokens daquela conta (`encerrarSessoesDaConta`).
 */
export async function assinarTokenConta(tenant: string, contaId: number, segundos = 24 * 60 * 60): Promise<string> {
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) throw new Error("condomínio sem segredo de token");
  const conta = await get<{ sessao: number }>(
    "SELECT sessao FROM tenant_contas WHERE id = ? AND tenant_id = ?", [contaId, tenant],
  );
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({
    sub: "conta", tenant, conta: contaId, v: Number(conta?.sessao ?? 0), exp: Math.floor(Date.now() / 1000) + segundos,
  }));
  return `${header}.${payload}.${await assinarHmac(row.jwt_secret, `${header}.${payload}`)}`;
}

/**
 * Troca o segredo que assina os tokens do condomínio: todos os tokens
 * emitidos antes (PIN, contas, equipe) deixam de valer. Usado depois de
 * trocar senha ou PIN.
 */
export async function trocarSegredoDoToken(tenant: string): Promise<void> {
  await run(
    "UPDATE owner_auth SET jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ?",
    [generateJwtSecret(), tenant],
  );
}

/**
 * Derruba os tokens de UMA conta (troca da própria senha): a sessão dela
 * sobe e os tokens com a sessão antiga deixam de valer. As outras contas e
 * o PIN do condomínio seguem logados.
 */
export async function encerrarSessoesDaConta(tenant: string, contaId: number): Promise<void> {
  await run("UPDATE tenant_contas SET sessao = sessao + 1 WHERE id = ? AND tenant_id = ?", [contaId, tenant]);
}

/**
 * Valida o token de um pedido. Devolve os claims ou null.
 * Só o Bearer assinado com o segredo do condomínio do pedido passa. Token
 * do PIN (`sub: "owner"`) é o síndico; token de conta traz o papel atual
 * da conta no banco, e conta que não existe mais (ou é de outro
 * condomínio) não entra.
 */
export async function verifyOwner(c: GuardContext): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const header = c.req?.header?.("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  if (!(await verifyOwnerToken(token, row.jwt_secret, tenant))) return null;
  const payload = lerPayload(token);
  if (payload?.sub === "owner") return { tenant, iss: "facin", papel: "sindico" };
  if (payload?.sub !== "conta") return null;
  const contaId = Number(payload.conta);
  if (!Number.isInteger(contaId) || contaId <= 0) return null;
  const conta = await get<{ papel: string; sessao: number }>(
    "SELECT papel, sessao FROM tenant_contas WHERE id = ? AND tenant_id = ?", [contaId, tenant],
  ).catch(() => null);
  if (!conta) return null;
  if (Number(payload.v ?? 0) !== Number(conta.sessao ?? 0)) return null;
  return { tenant, iss: "facin", papel: conta.papel || "sindico", contaId };
}

/** Guarda de rota do síndico: sem login válido, null (a rota responde 401). */
export async function requireOwner(c: GuardContext): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** Guarda das rotas `/api/owner/*`. Mesma regra de `requireOwner`. */
export async function requireOwnerStrict(c: GuardContext): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/**
 * PIN de um condomínio que entrou pela conta (e-mail/Google): só com o token
 * do síndico e a senha da conta (a rota confere), e só quando ainda não há
 * PIN. Trocar um PIN existente é `POST /api/owner/pin`, com o PIN atual.
 * PIN novo tem de 6 a 8 dígitos (o login ainda aceita os antigos de 4).
 */
export async function criarPinDaConta(
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 409; error?: string }> {
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 6 a 8 dígitos." };
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ''",
    [await hashPin(pin), tenant],
  );
  if (!res.changes) return { ok: false, status: 409, error: "PIN já criado para este condomínio." };
  return { ok: true };
}
