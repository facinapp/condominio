/** Cliente HTTP mínimo do facin-condominio (fetch + JSON). */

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
    throw new Error((data as { error?: string }).error || `Erro ${res.status}`);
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
