/**
 * Configurações do condomínio — uma linha por tenant.
 *
 * Horários: expediente da administração (JSON por dia da semana).
 * Também governam a disponibilidade das áreas comuns na página pública.
 */
import { get, run } from "../db.ts";
import { isValidTimeBR } from "../../shared/format.ts";

export interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

export type Horarios = Record<string, DiaHorario>;

export interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Horarios;
  lembrete_janelas: number[];
  /** Pix do próprio condomínio (taxa de reserva). Sem chave, não há Pix. */
  pix_chave: string;
  pix_nome: string;
  pix_cidade: string;
}

export const DIAS_SEMANA = [
  "Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira",
  "Quinta-feira", "Sexta-feira", "Sábado",
];

export function defaultHorarios(): Horarios {
  const horarios: Horarios = {};
  for (let d = 0; d <= 6; d++) {
    if (d === 0) horarios["0"] = { aberto: true, inicio: "08:00", fim: "18:00" };
    else horarios[String(d)] = { aberto: true, inicio: "08:00", fim: "22:00" };
  }
  return horarios;
}

export function defaultSettings(): Settings {
  return {
    nome: "",
    whatsapp: "",
    endereco: "",
    antecedencia_minima_min: 60,
    intervalo_min: 60,
    horarios: defaultHorarios(),
    lembrete_janelas: [1440, 120],
    pix_chave: "",
    pix_nome: "",
    pix_cidade: "",
  };
}

export function parseLembreteJanelas(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  if (value.length === 0 || value.length > 3) return null;
  const nums = value.map((v) => Number(v));
  if (nums.some((n) => !Number.isInteger(n) || n < 15 || n > 60 * 24 * 7)) return null;
  return [...new Set(nums)].sort((a, b) => b - a);
}

export function parseHorarios(value: unknown): Horarios | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const out: Horarios = {};
  for (let d = 0; d <= 6; d++) {
    const dia = (value as Record<string, unknown>)[String(d)];
    if (typeof dia !== "object" || dia === null) return null;
    const aberto = (dia as Record<string, unknown>).aberto;
    const inicio = (dia as Record<string, unknown>).inicio;
    const fim = (dia as Record<string, unknown>).fim;
    if (typeof aberto !== "boolean" || typeof inicio !== "string" || typeof fim !== "string") return null;
    if (!isValidTimeBR(inicio) || !isValidTimeBR(fim)) return null;
    if (inicio >= fim) return null;
    out[String(d)] = { aberto, inicio, fim };
  }
  return out;
}

export async function getSettings(tenant: string): Promise<Settings> {
  const row = await get<{
    nome: string; whatsapp: string; endereco: string;
    antecedencia_minima_min: number; intervalo_min: number; horarios: string;
    lembrete_janelas: string; pix_chave: string; pix_nome: string; pix_cidade: string;
  }>("SELECT nome, whatsapp, endereco, antecedencia_minima_min, intervalo_min, horarios, lembrete_janelas, pix_chave, pix_nome, pix_cidade FROM configuracoes WHERE tenant_id = ?", [tenant])
    // Banco sem a migração 0002 (sem as colunas do Pix): lê o resto em vez
    // de cair nos padrões e "zerar" WhatsApp, endereço e horários na tela.
    .catch(() => get<{
      nome: string; whatsapp: string; endereco: string;
      antecedencia_minima_min: number; intervalo_min: number; horarios: string;
      lembrete_janelas: string; pix_chave: string; pix_nome: string; pix_cidade: string;
    }>("SELECT nome, whatsapp, endereco, antecedencia_minima_min, intervalo_min, horarios, lembrete_janelas, '' as pix_chave, '' as pix_nome, '' as pix_cidade FROM configuracoes WHERE tenant_id = ?", [tenant]))
    .catch(() => null);
  const nomeCondo = await nomeDoTenant(tenant);
  if (!row) return { ...defaultSettings(), nome: nomeCondo };
  const parsed = parseHorarios(safeJson(row.horarios));
  const janelas = parseLembreteJanelas(safeJson(row.lembrete_janelas));
  const base = defaultSettings();
  const nomeSalvo = (row.nome ?? "").trim();
  return {
    nome: nomeSalvo || nomeCondo,
    whatsapp: row.whatsapp ?? "",
    endereco: row.endereco ?? "",
    antecedencia_minima_min: Number.isFinite(row.antecedencia_minima_min) ? row.antecedencia_minima_min : base.antecedencia_minima_min,
    intervalo_min: Number.isFinite(row.intervalo_min) ? row.intervalo_min : base.intervalo_min,
    horarios: parsed ?? base.horarios,
    lembrete_janelas: janelas ?? base.lembrete_janelas,
    pix_chave: row.pix_chave ?? "",
    pix_nome: row.pix_nome ?? "",
    pix_cidade: row.pix_cidade ?? "",
  };
}

async function nomeDoTenant(tenant: string): Promise<string> {
  const row = await get<{ nome: string }>(
    "SELECT nome FROM tenants WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return (row?.nome ?? "").trim();
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text || "{}");
  } catch {
    return {};
  }
}

export async function saveSettings(tenant: string, settings: Settings): Promise<void> {
  await run(
    `INSERT INTO configuracoes (tenant_id, nome, whatsapp, endereco, antecedencia_minima_min, intervalo_min, horarios, lembrete_janelas, pix_chave, pix_nome, pix_cidade, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(tenant_id) DO UPDATE SET
       nome = excluded.nome, whatsapp = excluded.whatsapp, endereco = excluded.endereco,
       antecedencia_minima_min = excluded.antecedencia_minima_min,
       intervalo_min = excluded.intervalo_min, horarios = excluded.horarios,
       lembrete_janelas = excluded.lembrete_janelas,
       pix_chave = excluded.pix_chave, pix_nome = excluded.pix_nome, pix_cidade = excluded.pix_cidade,
       updated_at = datetime('now')`,
    [tenant, settings.nome, settings.whatsapp, settings.endereco,
     settings.antecedencia_minima_min, settings.intervalo_min, JSON.stringify(settings.horarios),
     JSON.stringify(settings.lembrete_janelas), settings.pix_chave, settings.pix_nome, settings.pix_cidade],
  );
}

export function weekdayOf(dateISO: string): number {
  const [y, m, d] = dateISO.split("-").map(Number);
  return new Date(y, m - 1, d, 12).getDay();
}

export function horarioDoDia(settings: Settings, dateISO: string): DiaHorario | null {
  const dia = settings.horarios[String(weekdayOf(dateISO))];
  if (!dia || !dia.aberto) return null;
  return dia;
}

/**
 * Nome do condomínio nas mensagens e telas: o das configurações (ou do
 * cadastro). FACIN_SHOP_NAME do Worker só vale para o tenant piloto
 * (`default`): num condomínio cadastrado, o morador veria o nome de outro.
 */
export async function nomeDaLoja(
  tenant: string, settings: Settings, env: Record<string, unknown> | undefined,
): Promise<string> {
  if (settings.nome) return settings.nome;
  if (tenant === "default") {
    return (typeof env?.FACIN_SHOP_NAME === "string" && env.FACIN_SHOP_NAME) || "Condomínio Piloto";
  }
  return "Seu condomínio";
}

/**
 * Pix do condomínio: o das configurações. As variáveis FACIN_PIX_* do Worker
 * só valem para o tenant piloto (`default`), nunca para um condomínio
 * cadastrado: o morador dele pagaria a taxa no Pix de outra pessoa.
 */
export function pixDaLoja(
  settings: Settings, tenant: string, env: Record<string, unknown> | undefined, nomeLoja: string,
): { chave: string; nome: string; cidade: string } | null {
  if (settings.pix_chave) {
    return { chave: settings.pix_chave, nome: settings.pix_nome || nomeLoja, cidade: settings.pix_cidade || "BRASIL" };
  }
  if (tenant === "default" && typeof env?.FACIN_PIX_CHAVE === "string" && env.FACIN_PIX_CHAVE) {
    return {
      chave: env.FACIN_PIX_CHAVE,
      nome: (typeof env.FACIN_PIX_NOME === "string" && env.FACIN_PIX_NOME) || nomeLoja,
      cidade: (typeof env.FACIN_PIX_CIDADE === "string" && env.FACIN_PIX_CIDADE) || "BRASIL",
    };
  }
  return null;
}

export { chavePixValida } from "../core/pix.ts";
