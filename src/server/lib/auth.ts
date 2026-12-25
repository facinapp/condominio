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
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, generateJwtSecret } from "../core/cripto.ts";
import { tenantId, DEFAULT_TENANT } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  iss?: string;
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
 * Primeiro PIN do condomínio piloto (`default`), só numa instalação nova,
 * quando ainda não existe nenhuma linha em `owner_auth`. Condomínios de
 * verdade nascem no cadastro já com a linha criada, então nunca passam por
 * aqui, e ninguém toma um condomínio criando um PIN para ele.
 */
export async function podeCriarPrimeiroPin(tenant: string): Promise<boolean> {
  if (tenant !== DEFAULT_TENANT) return false;
  const any = await get<{ count: number }>("SELECT COUNT(*) as count FROM owner_auth").catch(() => null);
  return (any?.count ?? 0) === 0;
}

/**
 * Cria o PIN do síndico do piloto. `status` 404 quando o condomínio não pode
 * criar PIN por aqui, 409 quando já existe acesso, 400 quando o PIN é
 * inválido. Nunca sobrescreve uma linha existente de `owner_auth`.
 */
export async function setupOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  if (await getOwnerAuth(tenant)) return { ok: false, status: 409, error: "O acesso deste condomínio já está criado — entre com o PIN ou com a conta." };
  if (!(await podeCriarPrimeiroPin(tenant))) {
    return { ok: false, status: 404, error: "Condomínio não encontrado. Para criar o seu, faça o cadastro com e-mail e senha." };
  }
  if (!isValidPin(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const res = await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)",
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  if (!res.changes) return { ok: false, status: 409, error: "O acesso deste condomínio já está criado — entre com o PIN ou com a conta." };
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

/**
 * Valida o token do síndico de um pedido. Devolve os claims ou null.
 * Só o Bearer assinado com o segredo do condomínio do pedido passa.
 */
export async function verifyOwner(c: GuardContext): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const header = c.req?.header?.("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  if (!(await verifyOwnerToken(token, row.jwt_secret, tenant))) return null;
  return { tenant, iss: "facin" };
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
 * do síndico, e só quando ainda não há PIN. Trocar um PIN existente fica com
 * o suporte.
 */
export async function criarPinDaConta(
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 409; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ''",
    [await hashPin(pin), tenant],
  );
  if (!res.changes) return { ok: false, status: 409, error: "PIN já criado para este condomínio." };
  return { ok: true };
}
