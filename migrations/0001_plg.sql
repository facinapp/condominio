-- Plano do condomínio, uso mensal de chamados resolvidos e vagas do painel.
-- Aplicar no D1 já existente. Não recria tabelas do piloto.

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

ALTER TABLE tenant_contas ADD COLUMN papel TEXT NOT NULL DEFAULT 'sindico';
