/**
 * Auth do síndico — conta, PIN e Cloudflare Access.
 *
 * O portão do Access protege as páginas do painel. As rotas do síndico
 * aceitam qualquer credencial válida: JWT do Access ou token da conta/PIN
 * assinado com o `jwt_secret` da linha `owner_auth` daquele condomínio.
 * Sem credencial válida a resposta é 401. Não existe modo aberto.
 * O tenant dentro do token tem de ser o tenant resolvido no pedido.
 */
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, isValidPin } from "./owner-crypto.ts";
import { verifyAccessRequest } from "./access.ts";
import { tenantId } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  email?: string;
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

function envSecret(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_JWT_SECRET;
  return typeof env === "string" && env.length >= 16 ? env : null;
}

function envPin(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_OWNER_PIN;
  return typeof env === "string" && isValidPin(env) ? env : null;
}

export async function ownerHasPin(c: { env?: Record<string, unknown> }, tenant: string): Promise<boolean> {
  if (envPin(c)) return true;
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

export function accessConfigured(c: { env?: Record<string, unknown> }): boolean {
  const team = c.env?.CF_ACCESS_TEAM_DOMAIN;
  const aud = c.env?.CF_ACCESS_AUD;
  return (
    typeof team === "string" && team.length > 0 &&
    typeof aud === "string" && aud.length > 0 && !aud.startsWith("PREENCHER_")
  );
}

export async function setupOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const existing = await getOwnerAuth(tenant);
  if (existing?.pin_hash) return { ok: false, error: "PIN já criado para este condomínio." };
  if (envPin(c)) return { ok: false, error: "PIN já criado para este condomínio." };
  const secret = crypto.randomUUID() + crypto.randomUUID();
  await run(
    `INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET pin_hash = excluded.pin_hash, updated_at = datetime('now')`,
    [tenant, await hashPin(pin), secret],
  );
  return { ok: true };
}

export async function loginOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const env = envPin(c);
  if (env) {
    if (pin !== env) return { ok: false, error: "PIN incorreto." };
    const row = await getOwnerAuth(tenant);
    const secret = row?.jwt_secret || envSecret(c) || `facin:${tenant}:${env}`;
    return { ok: true, token: await signOwnerToken(secret, tenant, 24 * 60 * 60) };
  }
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para este condomínio." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  const secret = row.jwt_secret || envSecret(c);
  if (!secret) return { ok: false, error: "Não foi possível entrar." };
  return { ok: true, token: await signOwnerToken(secret, tenant, 24 * 60 * 60) };
}

type GuardContext = {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined };
};

/** Token da conta ou do PIN, conferido com o segredo do condomínio resolvido. */
async function acceptOwnerToken(c: GuardContext, tenant: string): Promise<OwnerClaims | null> {
  const header = c.req?.header?.("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  const row = await getOwnerAuth(tenant);
  if (row?.jwt_secret && await verifyOwnerToken(token, row.jwt_secret, tenant)) {
    return { tenant, iss: "owner" };
  }
  const env = envSecret(c);
  if (env && env !== row?.jwt_secret && await verifyOwnerToken(token, env, tenant)) {
    return { tenant, iss: "pin" };
  }
  return null;
}

/**
 * Credencial válida: JWT do Access ou token do síndico.
 * Sem uma das duas, null (o chamador responde 401). Nunca autoriza no vazio.
 */
export async function requireOwnerStrict(c: GuardContext): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const access = await verifyAccessRequest(c);
  if (access) return { tenant, email: access.email, iss: access.iss };
  return acceptOwnerToken(c, tenant);
}

export async function verifyOwner(c: GuardContext): Promise<OwnerClaims | null> {
  return requireOwnerStrict(c);
}

export async function requireOwner(c: GuardContext): Promise<OwnerClaims | null> {
  return requireOwnerStrict(c);
}
