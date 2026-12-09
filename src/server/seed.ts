/**
 * Seed do piloto condomínio — dados de exemplo em PT-BR, sem dado real.
 *
 * Áreas comuns, moradores e avisos de exemplo. O seed só insere quando a
 * tabela está vazia no D1 inteiro (piloto) ou quando o tenant novo não tem
 * áreas (seedTenant, cadastro). Sample data must never fail a request;
 * retry on the next one.
 */
import { get, query, run } from "./db.ts";

/** [id, name, description, taxa, duration_min] */
const AREAS: ReadonlyArray<readonly [number, string, string, number, number]> = [
  [1, "Salão de festas", "Salão climatizado com mesas e som.", 150, 240],
  [2, "Churrasqueira", "Área gourmet com duas churrasqueiras.", 50, 180],
  [3, "Quadra", "Quadra poliesportiva coberta.", 0, 120],
  [4, "Piscina", "Piscina adulto e infantil, com duchas.", 0, 120],
];

/** [id, name, bloco, apartamento, phone] */
const MORADORES: ReadonlyArray<readonly [number, string, string, string, string]> = [
  [1, "Ana Souza", "A", "101", "(81) 99911-2233"],
  [2, "Bruno Almeida", "A", "203", "(81) 98822-3344"],
  [3, "Carla Mendes", "B", "102", "(81) 97733-4455"],
  [4, "Diego Ferreira", "B", "305", "(81) 96644-5566"],
];

/** [id, titulo, texto, data, fixado] */
const AVISOS: ReadonlyArray<readonly [number, string, string, string, number]> = [
  [1, "Manutenção da bomba d'água", "Na terça, das 9h às 12h, pode faltar água no bloco A. Guarde água para o período.", "2026-12-08", 1],
  [2, "Coleta seletiva", "O caminhão de recicláveis passa às quintas, às 8h. Deixe os sacos no depósito do térreo.", "2026-12-05", 0],
  [3, "Horário da piscina", "Piscina aberta de 8h às 20h. Crianças só com adulto responsável.", "2026-12-01", 0],
];

async function seedIfEmpty(
  table: string,
  cols: string[],
  rows: ReadonlyArray<readonly unknown[]>,
): Promise<void> {
  const row = await get<{ count: number }>(`SELECT COUNT(*) as count FROM ${table}`);
  if ((row?.count ?? 0) > 0) return;
  const placeholders = cols.map(() => "?").join(", ");
  for (const values of rows) {
    await run(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`, [...values]);
  }
}

export async function ensureSeeded(): Promise<void> {
  try {
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('reserva_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('reserva_prefix', 'RSV')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('chamado_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('chamado_prefix', 'CHM')");
    await seedIfEmpty("areas_comuns", ["id", "name", "description", "taxa", "duration_min"], AREAS);
    await seedIfEmpty("moradores", ["id", "name", "bloco", "apartamento", "phone"], MORADORES);
    await seedIfEmpty("avisos", ["id", "titulo", "texto", "data", "fixado"], AVISOS);
    await run(
      "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES ('default', 'Condomínio Piloto', '')",
    );
    const cfg = await get<{ tenant_id: string }>("SELECT tenant_id FROM configuracoes WHERE tenant_id = 'default'");
    if (!cfg) {
      await run(
        `INSERT INTO configuracoes (tenant_id, nome, whatsapp, endereco, antecedencia_minima_min, intervalo_min, horarios, lembrete_janelas)
         VALUES ('default', 'Condomínio Piloto', '', 'Rua das Palmeiras, 100', 60, 60, ?, ?)`,
        [JSON.stringify(defaultHorariosSeed()), JSON.stringify([1440, 120])],
      );
    }
  } catch {
    // Sample data must never fail a request; retry on the next one.
  }
}

function defaultHorariosSeed(): Record<string, { aberto: boolean; inicio: string; fim: string }> {
  const horarios: Record<string, { aberto: boolean; inicio: string; fim: string }> = {};
  for (let d = 0; d <= 6; d++) {
    if (d === 0) horarios["0"] = { aberto: true, inicio: "08:00", fim: "18:00" };
    else horarios[String(d)] = { aberto: true, inicio: "08:00", fim: "22:00" };
  }
  return horarios;
}

/**
 * Seed de um tenant novo (cadastro): as mesmas áreas, avisos e moradores
 * de exemplo do piloto, com o tenant_id do novo tenant. Idempotente: se o
 * tenant já tem áreas, não faz nada.
 */
export async function seedTenant(tenant: string): Promise<void> {
  const existing = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM areas_comuns WHERE tenant_id = ?", [tenant],
  );
  if ((existing?.count ?? 0) > 0) return;
  for (const [, name, description, taxa, duration] of AREAS) {
    await run(
      "INSERT INTO areas_comuns (tenant_id, name, description, taxa, duration_min) VALUES (?, ?, ?, ?, ?)",
      [tenant, name, description, taxa, duration],
    );
  }
  for (const [, name, bloco, apartamento, phone] of MORADORES) {
    await run(
      "INSERT INTO moradores (tenant_id, name, bloco, apartamento, phone) VALUES (?, ?, ?, ?, ?)",
      [tenant, name, bloco, apartamento, phone],
    );
  }
  for (const [, titulo, texto, data, fixado] of AVISOS) {
    await run(
      "INSERT INTO avisos (tenant_id, titulo, texto, data, fixado) VALUES (?, ?, ?, ?, ?)",
      [tenant, titulo, texto, data, fixado],
    );
  }
  await run(
    "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, '', '')",
    [tenant],
  );
  await run(
    `INSERT OR IGNORE INTO configuracoes (tenant_id, nome, whatsapp, endereco, antecedencia_minima_min, intervalo_min, horarios, lembrete_janelas)
     VALUES (?, '', '', '', 60, 60, ?, ?)`,
    [tenant, JSON.stringify(defaultHorariosSeed()), JSON.stringify([1440, 120])],
  );
}

export async function listAreas(tenant: string): Promise<unknown[]> {
  return query("SELECT * FROM areas_comuns WHERE tenant_id = ? AND ativo = 1 ORDER BY name", [tenant]);
}
