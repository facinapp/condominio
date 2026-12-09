/**
 * Configurações do condomínio — horários da administração, lembretes e slug.
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import {
  getSettings, saveSettings, defaultSettings, parseHorarios,
  parseLembreteJanelas, DIAS_SEMANA,
} from "../lib/settings.ts";

export const settingsRoutes = new Hono();

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

settingsRoutes.get("/api/settings", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({ ...settings, dias_semana: DIAS_SEMANA, tenant });
});

settingsRoutes.put("/api/settings", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const current = await getSettings(tenant);
  const next = { ...current };
  if (typeof body.nome === "string") next.nome = body.nome.slice(0, 120);
  if (typeof body.whatsapp === "string") next.whatsapp = body.whatsapp.slice(0, 20);
  if (typeof body.endereco === "string") next.endereco = body.endereco.slice(0, 200);
  if (typeof body.antecedencia_minima_min === "number" && body.antecedencia_minima_min >= 0 && body.antecedencia_minima_min <= 60 * 24) {
    next.antecedencia_minima_min = Math.floor(body.antecedencia_minima_min);
  }
  if (typeof body.intervalo_min === "number" && body.intervalo_min >= 15 && body.intervalo_min <= 240) {
    next.intervalo_min = Math.floor(body.intervalo_min);
  }
  if (body.horarios !== undefined) {
    const parsed = parseHorarios(body.horarios);
    if (!parsed) return c.json({ error: "Horários inválidos." }, 400);
    next.horarios = parsed;
  }
  if (body.lembrete_janelas !== undefined) {
    const parsed = parseLembreteJanelas(body.lembrete_janelas);
    if (!parsed) return c.json({ error: "Janelas de lembrete inválidas." }, 400);
    next.lembrete_janelas = parsed;
  }
  await saveSettings(tenant, next);
  return c.json({ ok: true, settings: next });
});

export { defaultSettings };
