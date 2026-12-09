/**
 * Identificadores — `RSV-N` para reservas e `CHM-N` para chamados.
 */
import { get, run } from "../db.ts";

async function nextIdentifier(prefixKey: string, counterKey: string, fallbackPrefix: string): Promise<string> {
  const row = await get<{ value: string }>(
    "SELECT value FROM _meta WHERE key = ?", [prefixKey],
  );
  const prefix = row?.value || fallbackPrefix;
  const counter = await get<{ value: string }>(
    "SELECT value FROM _meta WHERE key = ?", [counterKey],
  );
  const next = (Number(counter?.value ?? 0) || 0) + 1;
  await run(
    "INSERT INTO _meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [counterKey, String(next)],
  );
  return `${prefix}-${next}`;
}

export async function nextReservaIdentifier(): Promise<string> {
  return nextIdentifier("reserva_prefix", "reserva_counter", "RSV");
}

export async function nextChamadoIdentifier(): Promise<string> {
  return nextIdentifier("chamado_prefix", "chamado_counter", "CHM");
}
