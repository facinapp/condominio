-- Segurança antes da venda no thelinkpays (25/12/2026).
--
-- Para bancos NOVOS, src/server/schema.sql já cria tudo. Para o D1 que já
-- existe: wrangler d1 migrations apply db-condominio --remote
--
-- O que muda:
--  - Pix por condomínio (antes vinha de FACIN_PIX_* do Worker, igual para
--    todos). O condomínio piloto `default` continua com o Pix do Worker até
--    cadastrar o próprio; os outros cadastram o deles em Ajustes.
--  - Troca de endereço registrada (só uma vez, antes do plano pago).
--  - Tabela de tentativas para o limite de login, cadastro e rotas públicas.
--  - Endereços antigos guardados (slugs_antigos): ninguém cadastra o
--    endereço velho de outro condomínio.
--  - Condomínio antigo, criado pelo setup de PIN antes do cadastro, tem
--    owner_auth e dados mas não tem linha em `tenants`: a última instrução
--    cria essa linha. Sem ela, a página pública dele responderia 404 e a
--    troca de endereço o trataria como inexistente.
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS slugs_antigos (slug TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, trocado_em TEXT DEFAULT (datetime('now')));
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT tenant_id, '', '' FROM owner_auth WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
