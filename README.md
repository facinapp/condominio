# facin-condominio

Piloto de produção do condomínio no facin.app: chamados, avisos e reservas de áreas comuns.

## Stack

Hono + D1 (Cloudflare) + Preact + Tailwind 4 + Vite + TypeScript.

## Comandos

```bash
npm install
npm test
npm run build
```

## Deploy

O orquestrador cria o D1 `db-condominio`, preenche `database_id` no `wrangler.toml` e faz o deploy do Worker `facin-condominio`.

Staging previsto: `https://facin-condominio.facin.workers.dev`.

## Plano pago pelo thelinkpays

O plano pago deste app é vendido como assinatura no [thelinkpays](https://thelinkpays.com).
O app conta o uso no plano grátis e, quando o dono quer mais, o botão
"Assinar o plano pago" abre o checkout no thelinkpays. Ao voltar, o app
confere o plano e libera o pago.

- `THELINKPAYS_URL` fica em `wrangler.toml` (`[vars]`).
- `THELINKPAYS_SECRET` (chave `tlp_sk_…`) é segredo do Worker: no painel da
  Cloudflare, em Settings › Variables and secrets, tipo Secret. A chave sai do
  Studio do thelinkpays, em Apps, e aparece uma vez só.
- Sem a chave, vale a ativação manual pelo suporte (`/api/suporte/plano`).
- Publicação: cada merge no branch principal publica pelo Workers Builds.

## Segurança

O que o app garante hoje (testes em `src/server/seguranca.test.ts`):

- Rotas do síndico só aceitam o token assinado com o segredo do próprio
  condomínio (`owner_auth.jwt_secret`). Sem token, 401, mesmo sem PIN. Não
  há Cloudflare Access, PIN global (`FACIN_OWNER_PIN`) nem segredo global
  (`FACIN_JWT_SECRET`).
- `/api/owner/setup` sem token só funciona para o suporte (header
  `x-facin-suporte` com `FACIN_SUPORTE_TOKEN`): o PIN do piloto `default` ou
  de um condomínio antigo sem PIN e sem conta. Sem o segredo, 404. O síndico
  logado cria o PIN em Ajustes, com a senha da conta. PIN novo tem de 6 a 8
  dígitos; o login ainda aceita os antigos de 4.
- Login com Google confere o `id_token` no Google. Sem `GOOGLE_CLIENT_ID`,
  as rotas do Google respondem 503.
- Limite de tentativas (tabela `tentativas_login`, contado antes de
  conferir, então pedidos em paralelo não furam): 5 por PIN ou e-mail, 20
  por IP em 15 min, e um teto por dia (20 por PIN ou e-mail, 100 por IP);
  cadastro no máximo 5 por IP por hora; reserva e chamado públicos 30 por
  hora por IP e condomínio, contados depois de validar (erro de formulário
  não conta). PIN e senha em PBKDF2.
- Equipe com papel: porteiro e zelador só veem reservas, chamados, avisos e
  áreas; subsíndico e administradora não mexem em Ajustes (Pix), endereço,
  equipe, PIN nem plano. O síndico remove alguém com
  `DELETE /api/owner/equipe/:id` e o acesso cai na hora.
- Troca de senha (`POST /api/auth/senha`) e de PIN (`POST /api/owner/pin`),
  também em Ajustes, pedem a atual. A senha derruba os tokens daquela conta;
  o PIN, todos os do condomínio.
- Google só entra pela conta ligada àquele Google e com o mesmo e-mail
  verificado (id plantado na base antiga dá 409); e-mail com conta de
  senha não é ligado ao Google (409).
- Reserva no mesmo horário, confirmação de taxa e mudança de status são
  conferidas na própria instrução do D1: pedidos em paralelo gravam uma vez.
  A página pública não cria unidade acima do teto do plano.
- O plano pago vem só do thelinkpays ou do suporte (`/api/suporte/plano`,
  header `x-facin-suporte` com o segredo `FACIN_SUPORTE_TOKEN`).
  `POST /api/owner/plano` responde 403.
- Toda consulta filtra pelo condomínio, inclusive nos JOINs, e id vindo do
  corpo (morador, área, reserva) é conferido no condomínio do pedido.
- A página pública não devolve nome, telefone, unidade nem observações de
  morador, e o telefone de um morador já cadastrado não altera o cadastro.
- Pix por condomínio (Ajustes). `FACIN_PIX_*` e `FACIN_SHOP_NAME` do Worker
  valem só para o piloto `default`.
- `RSV-N` e `CHM-N` saem de um contador atômico único no D1.
- O endereço (`/p/<slug>`) troca uma vez só, antes do plano pago (com o
  thelinkpays ligado, conferido lá na hora), e nunca para um endereço que
  já tem dono ou dados, nem para o endereço antigo de outro condomínio:
  409, nada é apagado. Página pública de condomínio que não existe é 404.

Migração a aplicar no D1 que já existe, ANTES do merge (cada merge publica):

```
npx wrangler d1 migrations apply db-condominio --remote
```

Ela aplica `migrations/0002_seguranca.sql` (Pix por condomínio,
`slug_trocado_em`, `tentativas_login`, `slugs_antigos` e a linha em
`tenants` de cada condomínio antigo que só tinha `owner_auth`).
