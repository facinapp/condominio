/**
 * Plano pago pelo thelinkpays: estado e link de assinatura.
 * As rotas do plano são do síndico (token do condomínio); a ativação manual
 * é do suporte (segredo próprio).
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { linkDeUpgrade, sincronizarPlano, thelinkpaysLigado } from "../lib/thelinkpays.ts";
import { painelPlano, registrarPlanoManual } from "../lib/plg.ts";
import { get } from "../db.ts";

export const thelinkpaysRoutes = new Hono();

// O plano pago (e as faixas de unidades e pessoas extras) só vem da
// assinatura no thelinkpays ou do suporte (/api/suporte/plano, com
// FACIN_SUPORTE_TOKEN). O síndico nunca marca o pago sozinho pelo painel,
// com ou sem o thelinkpays.
thelinkpaysRoutes.on(["POST", "PUT", "PATCH"], ["/api/owner/plano", "/api/owner/plano/*"], (c) => {
  return c.json({ error: "O plano pago é assinado pelo thelinkpays. Use o botão Assinar o plano pago." }, 403);
});

/** Comparação em tempo constante para o segredo do suporte. */
export function segredoConfere(esperado: string, recebido: string): boolean {
  const a = new TextEncoder().encode(esperado);
  const b = new TextEncoder().encode(recebido);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/**
 * Ativação manual do plano pelo suporte do facin (nunca pelo síndico).
 * Protegida pelo segredo FACIN_SUPORTE_TOKEN no header `x-facin-suporte`;
 * sem o segredo configurado no Worker, a rota fica desligada (503).
 * O condomínio vem de `?tenant=` ou `x-facin-tenant` e tem de existir.
 * Ações: pago, gratis, faixa_unidades, retirar_faixa, usuario_extra,
 * retirar_usuario.
 */
thelinkpaysRoutes.post("/api/suporte/plano", async (c) => {
  const segredo = (c.env as Record<string, unknown> | undefined)?.FACIN_SUPORTE_TOKEN;
  const esperado = typeof segredo === "string" ? segredo : "";
  if (!esperado) return c.json({ error: "A ativação manual do plano não está ligada neste ambiente." }, 503);
  if (!segredoConfere(esperado, c.req.header("x-facin-suporte") ?? "")) {
    return c.json({ error: "Acesso do suporte inválido." }, 401);
  }
  const tenant = tenantId(c as never);
  const existe = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null);
  if (!existe) return c.json({ error: "Condomínio não encontrado." }, 404);
  const body = await c.req.json().catch(() => null) as { acao?: string } | null;
  const result = await registrarPlanoManual(tenant, String(body?.acao ?? ""));
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ ok: true, ...(await painelPlano(tenant)) });
});

thelinkpaysRoutes.get("/api/plano/thelinkpays", async (c) => {
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const estado = await sincronizarPlano(tenantId(c as never), c.req.query("atualizar") === "1");
  return c.json(estado);
});

thelinkpaysRoutes.post("/api/plano/upgrade", async (c) => {
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  if (!thelinkpaysLigado()) {
    return c.json({ error: "A assinatura ainda não está disponível. Fale com o suporte para ativar o plano pago." }, 503);
  }
  const tenant = tenantId(c as never);
  const origin = new URL(c.req.url).origin;
  const volta = `${origin}/painel?upgrade=voltou&tenant=${encodeURIComponent(tenant)}`;
  try {
    const url = await linkDeUpgrade(tenant, volta);
    if (!url) return c.json({ error: "A assinatura ainda não está disponível." }, 503);
    return c.json({ url });
  } catch (err) {
    const e = err as { status?: number; code?: string; message?: string };
    console.error("thelinkpays: link de assinatura falhou", e.status ?? 0, e.code ?? "", e.message ?? "");
    return c.json({ error: "Não consegui abrir a assinatura agora. Tente de novo em alguns minutos." }, 502);
  }
});
