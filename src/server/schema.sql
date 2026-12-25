-- Schema do piloto condomínio (facin.app) — Hono + D1.
--
-- Domínio (recorte da base Condo, MIT): chamados, avisos e reservas de
-- áreas comuns. Caixa simples do dia com taxas de reserva e entradas/
-- saídas avulsas. Sem boletos, marketplace, portaria ou assembleia.
--
-- Todo tenant (condomínio) vive no mesmo D1 do produto; TODA tabela
-- carrega tenant_id e TODA query filtra por ele. Ver lib/tenancy.ts.
--
-- Status do chamado: aberto -> em_andamento -> resolvido -> fechado
--                     aberto/em_andamento -> fechado
-- Status da reserva: pendente -> aprovada -> concluida
--                     pendente -> recusada | cancelada
--                     aprovada -> cancelada
CREATE TABLE IF NOT EXISTS _meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS tenants (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  -- Troca de endereço: uma vez só, antes do plano pago.
  slug_trocado_em TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tenant_contas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL DEFAULT '',
  senha_hash TEXT NOT NULL DEFAULT '',
  google_sub TEXT DEFAULT '',
  papel TEXT NOT NULL DEFAULT 'sindico',
  -- Sessão da conta: trocar a senha sobe o número e derruba só os tokens dela.
  sessao INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tenant_contas_tenant ON tenant_contas(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_contas_google ON tenant_contas(google_sub);
CREATE TABLE IF NOT EXISTS owner_auth (
  tenant_id TEXT PRIMARY KEY,
  pin_hash TEXT NOT NULL,
  jwt_secret TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS configuracoes (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  endereco TEXT NOT NULL DEFAULT '',
  antecedencia_minima_min INTEGER NOT NULL DEFAULT 60,
  intervalo_min INTEGER NOT NULL DEFAULT 60,
  horarios TEXT NOT NULL DEFAULT '{}',
  lembrete_janelas TEXT NOT NULL DEFAULT '[1440,120]',
  -- Pix do próprio condomínio (sem chave, a reserva não mostra Pix).
  pix_chave TEXT NOT NULL DEFAULT '',
  pix_nome TEXT NOT NULL DEFAULT '',
  pix_cidade TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_configuracoes_tenant ON configuracoes(tenant_id);
CREATE TABLE IF NOT EXISTS areas_comuns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  taxa REAL NOT NULL DEFAULT 0,
  duration_min INTEGER NOT NULL DEFAULT 120,
  ativo INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_areas_tenant ON areas_comuns(tenant_id);
CREATE TABLE IF NOT EXISTS moradores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL DEFAULT '',
  bloco TEXT NOT NULL DEFAULT '',
  apartamento TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  nao_receber_whatsapp INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_moradores_tenant ON moradores(tenant_id);
CREATE INDEX IF NOT EXISTS idx_moradores_tenant_phone ON moradores(tenant_id, phone);
CREATE TABLE IF NOT EXISTS chamados (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  identifier TEXT NOT NULL DEFAULT '',
  morador_id INTEGER NOT NULL DEFAULT 0,
  categoria TEXT NOT NULL DEFAULT 'outro',
  descricao TEXT NOT NULL DEFAULT '',
  bloco TEXT NOT NULL DEFAULT '',
  apartamento TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'aberto',
  resposta TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT 'publico',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_chamados_tenant ON chamados(tenant_id);
CREATE INDEX IF NOT EXISTS idx_chamados_tenant_status ON chamados(tenant_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_chamados_tenant_identifier ON chamados(tenant_id, identifier);
CREATE TABLE IF NOT EXISTS avisos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  titulo TEXT NOT NULL DEFAULT '',
  texto TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT (date('now')),
  fixado INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_avisos_tenant ON avisos(tenant_id);
CREATE INDEX IF NOT EXISTS idx_avisos_tenant_fixado ON avisos(tenant_id, fixado);
CREATE TABLE IF NOT EXISTS reservas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  identifier TEXT NOT NULL DEFAULT '',
  morador_id INTEGER NOT NULL DEFAULT 0,
  area_id INTEGER NOT NULL DEFAULT 0,
  scheduled_date TEXT NOT NULL DEFAULT '',
  start_time TEXT NOT NULL DEFAULT '',
  end_time TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pendente',
  origem TEXT NOT NULL DEFAULT 'publico',
  observacoes TEXT NOT NULL DEFAULT '',
  taxa REAL NOT NULL DEFAULT 0,
  taxa_status TEXT NOT NULL DEFAULT '',
  taxa_pix TEXT DEFAULT '',
  forma_pagamento TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reservas_tenant ON reservas(tenant_id);
CREATE INDEX IF NOT EXISTS idx_reservas_tenant_date ON reservas(tenant_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_reservas_tenant_area_date ON reservas(tenant_id, area_id, scheduled_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reservas_tenant_identifier ON reservas(tenant_id, identifier);
CREATE TABLE IF NOT EXISTS caixa_movimentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  data TEXT NOT NULL DEFAULT (date('now')),
  tipo TEXT NOT NULL DEFAULT 'entrada',
  valor REAL NOT NULL DEFAULT 0,
  forma_pagamento TEXT NOT NULL DEFAULT '',
  descricao TEXT NOT NULL DEFAULT '',
  reserva_id INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_caixa_tenant_data ON caixa_movimentos(tenant_id, data);
CREATE TABLE IF NOT EXISTS lembretes_fila (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  reserva_id INTEGER DEFAULT 0,
  chamado_id INTEGER DEFAULT 0,
  tipo TEXT NOT NULL DEFAULT 'lembrete',
  janela_min INTEGER,
  mensagem TEXT NOT NULL DEFAULT '',
  enviar_apos TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pendente',
  enviado_em TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lembretes_fila_reserva_unico
  ON lembretes_fila(tenant_id, reserva_id, tipo, janela_min);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lembretes_fila_chamado_unico
  ON lembretes_fila(tenant_id, chamado_id, tipo, janela_min);
CREATE INDEX IF NOT EXISTS idx_lembretes_fila_tenant ON lembretes_fila(tenant_id, status);
CREATE TABLE IF NOT EXISTS mensagens_agendadas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  titulo TEXT NOT NULL DEFAULT '',
  mensagem TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL DEFAULT 'manual',
  enviar_apos TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'agendada',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS mensagem_envios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  mensagem_id INTEGER NOT NULL REFERENCES mensagens_agendadas(id) ON DELETE CASCADE,
  morador_id INTEGER NOT NULL REFERENCES moradores(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pendente',
  enviado_em TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mensagem_envios_tenant ON mensagem_envios(tenant_id, mensagem_id);

CREATE TABLE IF NOT EXISTS tenant_plano (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis',
  ativado_em TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT 'manual',
  carencia_ate TEXT NOT NULL DEFAULT '',
  carencia_motivo TEXT NOT NULL DEFAULT '',
  faixas_unidades INTEGER NOT NULL DEFAULT 0,
  usuarios_extras INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS uso_mensal (
  tenant_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  chamados INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, mes)
);

CREATE TABLE IF NOT EXISTS uso_chamado_contado (
  tenant_id TEXT NOT NULL,
  chamado_id INTEGER NOT NULL,
  mes TEXT NOT NULL,
  PRIMARY KEY (tenant_id, chamado_id)
);
-- Limite de tentativas de login e cadastro (core/limite.ts).
CREATE TABLE IF NOT EXISTS tentativas_login (
  chave TEXT PRIMARY KEY,
  tentativas INTEGER NOT NULL DEFAULT 0,
  janela_inicio INTEGER NOT NULL DEFAULT 0,
  bloqueado_ate INTEGER NOT NULL DEFAULT 0
);
-- Endereços antigos de quem já trocou (POST /api/auth/slug). Ficam
-- reservados: ninguém cadastra o endereço velho de outro condomínio.
CREATE TABLE IF NOT EXISTS slugs_antigos (
  slug TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  trocado_em TEXT DEFAULT (datetime('now'))
);
