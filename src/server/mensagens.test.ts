import test from "node:test";
import assert from "node:assert/strict";
import {
  primeiroNome, renderMensagem, waMeLink, chamadoResolvidoMessage, reservaLembreteMessage,
} from "../shared/mensagens.ts";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

test("mensagens: primeiro nome e {nome}", () => {
  assert.equal(primeiroNome("Ana Souza"), "Ana");
  assert.equal(renderMensagem("Oi, {nome}.", "Bruno Almeida"), "Oi, Bruno.");
});

test("mensagens: wa.me com DDI 55", () => {
  const link = waMeLink("(81) 99999-8888", "Oi");
  assert.ok(link.startsWith("https://wa.me/5581999998888"));
  assert.equal(waMeLink("9999", "Oi"), "");
});

test("mensagens: textos de chamado e reserva", () => {
  const ch = chamadoResolvidoMessage({
    shopName: "Condomínio Piloto", clientName: "Ana Souza", identifier: "CHM-1", categoria: "Manutenção",
  });
  assert.ok(ch.includes("CHM-1"));
  assert.ok(ch.includes("Ana"));
  const lem = reservaLembreteMessage({
    shopName: "Condomínio Piloto", clientName: "Bruno", areaName: "Salão de festas",
    date: "2026-12-15", startTime: "10:00",
  });
  assert.ok(lem.includes("15/12/2026"));
  assert.ok(lem.includes("Salão de festas"));
});

test("mensagens: criar campanha manual respeita opt-out", async () => {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: "suporte-dos-testes" };
  const req = async (path: string, init?: RequestInit) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", "x-facin-suporte": "suporte-dos-testes" } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  await req("/api/public/areas");
  const setupPin = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "135790" }) });
  assert.equal(setupPin.res.status, 200);
  const login = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "135790" }) });
  assert.equal(login.res.status, 200);
  const auth = async (path: string, init?: RequestInit) => {
    const res = await app.request(path, {
      ...init,
      headers: { "content-type": "application/json", authorization: `Bearer ${login.body.token}` },
    }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  const moradores = await auth("/api/owner/moradores");
  const id = moradores.body.moradores[0].id as number;
  await auth(`/api/owner/moradores/${id}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: true }),
  });
  const created = await auth("/api/mensagens", {
    method: "POST",
    body: JSON.stringify({ titulo: "Aviso geral", mensagem: "Oi, {nome}." }),
  });
  assert.equal(created.res.status, 201);
  assert.equal(created.body.envios, moradores.body.moradores.length - 1);
});
