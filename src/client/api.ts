/** Cliente HTTP mínimo do facin-condominio (fetch + JSON). */

const INGLES: Record<string, string> = {
  "Failed to fetch": "Não consegui falar com o condomínio agora. Confira a conexão e tente de novo.",
  "NetworkError when attempting to fetch resource.": "Não consegui falar com o condomínio agora. Confira a conexão e tente de novo.",
  "Load failed": "Não consegui falar com o condomínio agora. Confira a conexão e tente de novo.",
  Unauthorized: "Entre de novo para continuar.",
  Forbidden: "Você não pode ver isso neste condomínio.",
  "Not Found": "Não encontrei o que você pediu.",
  "Internal Server Error": "Algo saiu do esperado. Tente de novo.",
};

export function mensagemDeErro(e: unknown): string {
  const msg = e instanceof Error ? e.message : "";
  if (!msg || msg === "Failed to fetch" || msg.includes("NetworkError") || msg === "Load failed") {
    return "Não consegui falar com o condomínio agora. Confira a conexão e tente de novo.";
  }
  return INGLES[msg] ?? msg;
}

function textoHttp(status: number, data: unknown): string {
  const bruto = typeof (data as { error?: unknown })?.error === "string"
    ? (data as { error: string }).error
    : "";
  if (bruto && INGLES[bruto]) return INGLES[bruto];
  if (bruto) return bruto;
  if (status === 401) return "Entre de novo para continuar.";
  if (status === 403) return "Você não pode ver isso neste condomínio.";
  if (status === 404) return "Não encontrei o que você pediu.";
  if (status >= 500) return "Algo saiu do esperado. Tente de novo.";
  return "Não consegui concluir agora. Tente de novo.";
}

const TOKEN_KEY = "facin_token";
const TENANT_KEY = "facin_tenant";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null, tenant?: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    if (tenant) localStorage.setItem(TENANT_KEY, tenant);
  } catch { /* sem storage */ }
}

export function getTenant(): string | null {
  try {
    return localStorage.getItem(TENANT_KEY);
  } catch {
    return null;
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(textoHttp(res.status, data));
  }
  return data as T;
}

export interface Area {
  id: number;
  name: string;
  description: string;
  taxa: number;
  duration_min: number;
  ativo?: number;
}

export interface Aviso {
  id: number;
  titulo: string;
  texto: string;
  data: string;
  fixado: number;
}

export interface Morador {
  id: number;
  name: string;
  bloco: string;
  apartamento: string;
  phone: string;
  nao_receber_whatsapp?: number;
}

export interface Reserva {
  id: number;
  identifier: string;
  morador_id: number;
  area_id: number;
  scheduled_date: string;
  start_time: string;
  end_time: string;
  status: string;
  taxa: number;
  taxa_status: string;
  forma_pagamento: string;
  morador_name?: string;
  morador_phone?: string;
  morador_bloco?: string;
  morador_apartamento?: string;
  area_name?: string;
}

export interface Chamado {
  id: number;
  identifier: string;
  morador_id: number;
  categoria: string;
  descricao: string;
  bloco: string;
  apartamento: string;
  status: string;
  resposta: string;
  morador_name?: string;
  morador_phone?: string;
}

export interface FilaItem {
  id: number;
  reserva_id: number;
  chamado_id: number;
  identifier: string;
  morador_name: string;
  morador_phone: string;
  tipo: string;
  janela_min: number | null;
  mensagem: string;
  enviar_apos: string;
  status: string;
  whatsapp_link: string;
}

export interface Categoria {
  id: string;
  label: string;
}

export interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

export interface Loja {
  tenant: string;
  nome: string;
  whatsapp: string;
  endereco: string;
  horarios: Record<string, DiaHorario>;
  marca?: boolean;
}

export interface PlanoEstado {
  plano: "gratis" | "pago";
  origem: string;
  ativadoEm: string;
  ativadoEmRotulo: string;
  mes: string;
  chamadosMes: number;
  tetoChamados: number | null;
  chamadosIlimitados: boolean;
  unidades: number;
  tetoUnidades: number | null;
  unidadesIlimitadas: boolean;
  carencia: boolean;
  carenciaAte: string;
  carenciaAteRotulo: string;
  bloqueiaChamados: boolean;
  bloqueiaUnidades: boolean;
  marca: boolean;
  usuarios: number;
  tetoUsuarios: number;
  faixasUnidades: number;
  usuariosExtras: number;
  proposta: {
    planoMensal: string;
    planoAnual: string;
    faixaUnidades: string;
    usuarioExtra: string;
    aviso: string;
  };
  recursos: Array<{ id: string; nome: string; incluso: boolean }>;
}

export interface MovimentoCaixa {
  id: number;
  tipo: string;
  valor: number;
  forma_pagamento: string;
  descricao: string;
}

export interface CaixaDia {
  total: number;
  entradas: number;
  saidas: number;
  por_forma: Record<string, number>;
  movimentos: MovimentoCaixa[];
}

export interface MensagemResumo {
  id: number;
  titulo: string;
  mensagem: string;
  envios: number;
  enviados: number;
}

export interface MensagemDetalhe {
  id: number;
  titulo: string;
  envios: Array<{
    id: number;
    morador_name: string;
    mensagem: string;
    whatsapp_link: string;
    status: string;
  }>;
}
