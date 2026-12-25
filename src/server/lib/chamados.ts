/**
 * Chamados do condomínio — abertura, transições e resposta do síndico.
 *
 * Status: aberto -> em_andamento -> resolvido -> fechado
 *          aberto/em_andamento -> fechado
 *          resolvido -> fechado
 */
import { get, query, run } from "../db.ts";
import { digitsOnly, isValidPhoneBR } from "../../shared/format.ts";
import { nextChamadoIdentifier } from "./identifiers.ts";
import { findOrCreateMorador } from "./create-booking.ts";
import { podeCriarChamado, podeNovaUnidade, tetoUnidadesPublicas, MSG_UNIDADE_PUBLICA } from "./plg.ts";

export const CATEGORIAS = ["manutencao", "limpeza", "seguranca", "barulho", "outro"] as const;
export type Categoria = (typeof CATEGORIAS)[number];

export const CATEGORIA_LABELS: Record<Categoria, string> = {
  manutencao: "Manutenção",
  limpeza: "Limpeza",
  seguranca: "Segurança",
  barulho: "Barulho",
  outro: "Outro",
};

export const CHAMADO_STATUSES = ["aberto", "em_andamento", "resolvido", "fechado"] as const;
export type ChamadoStatus = (typeof CHAMADO_STATUSES)[number];

export const ALLOWED_CHAMADO_TRANSITIONS: Record<ChamadoStatus, ChamadoStatus[]> = {
  aberto: ["em_andamento", "fechado"],
  em_andamento: ["resolvido", "fechado"],
  resolvido: ["fechado"],
  fechado: [],
};

export function canTransitionChamado(from: string, to: string): boolean {
  const allowed = ALLOWED_CHAMADO_TRANSITIONS[from as ChamadoStatus];
  return allowed ? (allowed as string[]).includes(to) : false;
}

export function isValidCategoria(value: string): value is Categoria {
  return (CATEGORIAS as readonly string[]).includes(value);
}

export interface ChamadoRow {
  id: number;
  identifier: string;
  morador_id: number;
  categoria: string;
  descricao: string;
  bloco: string;
  apartamento: string;
  status: string;
  resposta: string;
  origem: string;
  created_at: string;
  updated_at: string;
  morador_name: string;
  morador_phone: string;
}

const CHAMADO_SELECT = `
  SELECT c.*, m.name as morador_name, m.phone as morador_phone
  FROM chamados c
  LEFT JOIN moradores m ON m.id = c.morador_id AND m.tenant_id = c.tenant_id
`;

export async function getChamado(tenant: string, id: number): Promise<ChamadoRow | null> {
  return (await get<ChamadoRow>(`${CHAMADO_SELECT} WHERE c.id = ? AND c.tenant_id = ?`, [id, tenant])) ?? null;
}

export async function listChamados(tenant: string, status?: string): Promise<ChamadoRow[]> {
  if (status) {
    return query<ChamadoRow>(
      `${CHAMADO_SELECT} WHERE c.tenant_id = ? AND c.status = ? ORDER BY c.created_at DESC`,
      [tenant, status],
    );
  }
  return query<ChamadoRow>(
    `${CHAMADO_SELECT} WHERE c.tenant_id = ? ORDER BY
      CASE c.status WHEN 'aberto' THEN 0 WHEN 'em_andamento' THEN 1 WHEN 'resolvido' THEN 2 ELSE 3 END,
      c.created_at DESC LIMIT 200`,
    [tenant],
  );
}

export interface CreateChamadoInput {
  tenant: string;
  nome: string;
  telefone: string;
  bloco: string;
  apartamento: string;
  categoria: string;
  descricao: string;
  origem?: string;
  /** Limite da página pública, chamado depois de validar e antes de gravar (segundos de espera, 0 = segue). */
  limite?: () => Promise<number>;
}

export async function createChamado(input: CreateChamadoInput): Promise<{
  ok: boolean;
  error?: string;
  status?: number;
  espera?: number;
  chamadoId?: number;
  identifier?: string;
}> {
  const nome = (input.nome ?? "").trim();
  const telefone = digitsOnly(input.telefone ?? "");
  const bloco = (input.bloco ?? "").trim();
  const apartamento = (input.apartamento ?? "").trim();
  const descricao = (input.descricao ?? "").trim();
  const categoria = (input.categoria ?? "").trim();
  if (nome.length < 2) return { ok: false, error: "Informe o nome completo." };
  if (!isValidPhoneBR(telefone)) return { ok: false, error: "Informe o telefone com DDD." };
  if (!bloco) return { ok: false, error: "Informe o bloco." };
  if (!apartamento) return { ok: false, error: "Informe o apartamento." };
  if (!isValidCategoria(categoria)) return { ok: false, error: "Escolha a categoria do chamado." };
  if (descricao.length < 5) return { ok: false, error: "Descreva o chamado com mais detalhes." };
  const travaChamado = await podeCriarChamado(input.tenant);
  if (!travaChamado.ok) return { ok: false, error: travaChamado.error, status: 403 };
  const travaUnidade = await podeNovaUnidade(input.tenant, bloco, apartamento);
  if (!travaUnidade.ok) return { ok: false, error: travaUnidade.error, status: 403 };

  if (input.limite) {
    const espera = await input.limite();
    if (espera > 0) return { ok: false, status: 429, espera };
  }
  // Pela página pública, unidade nova só entra abaixo do teto, conferido no
  // próprio INSERT (pedidos em paralelo não passam).
  const publico = input.origem !== "painel";
  const moradorId = await findOrCreateMorador(
    input.tenant, nome, telefone, bloco, apartamento, !publico,
    publico ? await tetoUnidadesPublicas(input.tenant) : null,
  );
  if (moradorId === null) return { ok: false, error: MSG_UNIDADE_PUBLICA, status: 403 };
  const identifier = await nextChamadoIdentifier();
  const res = await run(
    `INSERT INTO chamados (
      tenant_id, identifier, morador_id, categoria, descricao, bloco, apartamento, status, origem
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'aberto', ?)`,
    [input.tenant, identifier, moradorId, categoria, descricao, bloco, apartamento, input.origem ?? "publico"],
  );
  return { ok: true, chamadoId: Number(res.lastInsertRowid), identifier };
}
