/**
 * Identificadores — `RSV-N` para reservas e `CHM-N` para chamados.
 *
 * Cada prefixo tem UM contador no D1 (`_meta.reserva_counter`,
 * `_meta.chamado_counter`), incrementado numa instrução só
 * (UPDATE ... RETURNING), sem corrida entre dois pedidos. Antes era SELECT
 * e depois gravação: duas reservas ao mesmo tempo pegavam o mesmo número e
 * uma delas falhava com erro 500 no índice único.
 *
 * Na primeira chamada de cada isolate, o contador é alinhado ao maior número
 * já usado na tabela, para nunca repetir um identificador emitido antes.
 */
import { get, run } from "../db.ts";

const alinhados = new Set<string>();

async function alinharContador(counterKey: string, tabela: "reservas" | "chamados"): Promise<void> {
  await run("INSERT OR IGNORE INTO _meta (key, value) VALUES (?, '0')", [counterKey]);
  const maior = await get<{ n: number | null }>(
    `SELECT MAX(CAST(SUBSTR(identifier, INSTR(identifier, '-') + 1) AS INTEGER)) as n FROM ${tabela}`,
  );
  const n = Number(maior?.n ?? 0);
  if (Number.isFinite(n) && n > 0) {
    await run(
      "UPDATE _meta SET value = CAST(? AS TEXT) WHERE key = ? AND CAST(value AS INTEGER) < ?",
      [n, counterKey, n],
    );
  }
  alinhados.add(counterKey);
}

async function nextIdentifier(
  prefixKey: string, counterKey: string, fallbackPrefix: string, tabela: "reservas" | "chamados",
): Promise<string> {
  if (!alinhados.has(counterKey)) await alinharContador(counterKey, tabela);
  const row = await get<{ value: string }>(
    "UPDATE _meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = ? RETURNING value",
    [counterKey],
  );
  const next = parseInt(row?.value ?? "", 10);
  if (!Number.isFinite(next)) throw new Error("Contador de identificadores indisponível.");
  const prefix = await get<{ value: string }>("SELECT value FROM _meta WHERE key = ?", [prefixKey]);
  return `${prefix?.value || fallbackPrefix}-${next}`;
}

export async function nextReservaIdentifier(): Promise<string> {
  return nextIdentifier("reserva_prefix", "reserva_counter", "RSV", "reservas");
}

export async function nextChamadoIdentifier(): Promise<string> {
  return nextIdentifier("chamado_prefix", "chamado_counter", "CHM", "chamados");
}
