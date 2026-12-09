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

O orquestrador cria o D1 `db-condominio`, preenche `database_id` e `CF_ACCESS_AUD` no `wrangler.toml`, e faz o deploy do Worker `facin-condominio`.

Staging previsto: `https://facin-condominio.facin.workers.dev`.
