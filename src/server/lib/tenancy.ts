/**
 * Tenancy facin — nível 2 (dentro do produto).
 *
 * Nível 1 é duro e não está aqui: 1 subdomínio = 1 produto = 1 Worker + 1 D1.
 * `condominio.facin.app` só enxerga o D1 `db-condominio`; o token de um
 * condomínio nunca abre outro, porque nem o banco é o mesmo.
 *
 * Nível 2 é este arquivo: dentro do D1 do produto, cada condomínio cliente
 * é um `tenant_id`, e TODA query é filtrada por ele. O tenant do pedido
 * vem, nesta ordem:
 *   1. variável de contexto `tenantId` (definida pelo middleware);
 *   2. parâmetro `?tenant=` da URL (cadastro e vitrine no staging);
 *   3. header `x-facin-tenant` (painel do síndico e testes multi-tenant);
 *   4. variável de ambiente `FACIN_TENANT_ID` (um tenant por deploy);
 *   5. `default` — o tenant do piloto.
 */

export const DEFAULT_TENANT = "default";

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function resolveTenantId(c: {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
  get?: (key: string) => unknown;
}): string {
  try {
    const fromContext = c.get?.("tenantId");
    if (typeof fromContext === "string" && TENANT_RE.test(fromContext)) return fromContext;
  } catch { /* contexto sem tenant — segue */ }
  try {
    const fromQuery = c.req?.query?.("tenant");
    if (typeof fromQuery === "string" && TENANT_RE.test(fromQuery)) return fromQuery;
  } catch { /* sem query — segue */ }
  const fromHeader = c.req?.header?.("x-facin-tenant");
  if (typeof fromHeader === "string" && TENANT_RE.test(fromHeader)) return fromHeader;
  const fromEnv = c.env?.FACIN_TENANT_ID;
  if (typeof fromEnv === "string" && TENANT_RE.test(fromEnv)) return fromEnv;
  return DEFAULT_TENANT;
}

/**
 * O pedido trouxe um `?tenant=` ou `x-facin-tenant` que não é um endereço
 * válido (maiúsculas, espaço, acento)? Antes ele era ignorado e o pedido
 * caía no piloto `default`: um chamado para `?tenant=ALFA` era gravado no
 * condomínio errado. O index.ts responde 404.
 */
export function tenantInformadoInvalido(c: {
  req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
}): boolean {
  const informados = [c.req?.query?.("tenant"), c.req?.header?.("x-facin-tenant")];
  return informados.some((v) => typeof v === "string" && v !== "" && !TENANT_RE.test(v));
}

export function tenantId(c: Parameters<typeof resolveTenantId>[0]): string {
  return resolveTenantId(c);
}

export function productFromHost(host: string | undefined): string {
  if (!host) return "condominio";
  const clean = host.split(":")[0].toLowerCase();
  if (clean.endsWith(".facin.app")) return clean.slice(0, -".facin.app".length) || "condominio";
  return "condominio";
}

export function slugifyTenant(nome: string): string {
  const slug = (nome ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
  return slug;
}

/**
 * Endereços que nenhum condomínio pode ter: o piloto e nomes que parecem
 * do próprio facin (painel, suporte, api...), para ninguém se passar pelo
 * serviço num link /p/<slug>.
 */
const SLUGS_RESERVADOS = new Set([
  "default", "api", "admin", "administrador", "painel", "suporte", "ajuda", "facin",
  "login", "entrar", "cadastro", "comecar", "privacidade", "termos", "p", "www",
  "app", "static", "assets", "thelinkpays", "pagamento", "pix", "sindico",
]);

export function isValidTenantSlug(slug: string): boolean {
  return TENANT_RE.test(slug ?? "") && !SLUGS_RESERVADOS.has(slug);
}
