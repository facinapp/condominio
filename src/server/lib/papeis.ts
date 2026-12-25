/**
 * Papéis da equipe do condomínio e o que cada um alcança no painel.
 *
 *   - sindico: tudo (é o dono: PIN do condomínio ou conta com papel síndico).
 *   - subsindico, administradora (gestão): o dia a dia inteiro, inclusive
 *     moradores, caixa, avisos e mensagens, mas NÃO mexe em Ajustes (Pix,
 *     WhatsApp, horários), endereço, equipe, PIN nem plano.
 *   - zelador, porteiro (operação): reservas e chamados, e só lê avisos e
 *     áreas. Não vê a lista de moradores, o caixa, o relatório nem as
 *     mensagens, e não confirma taxa.
 *
 * A guarda do index.ts chama `podeAcessar` em todo pedido com token. Papel
 * desconhecido cai na operação (o mínimo).
 */

export type Nivel = "dono" | "gestao" | "operacao";

export const PAPEIS = ["sindico", "subsindico", "zelador", "porteiro", "administradora"] as const;

export function nivelDoPapel(papel: string): Nivel {
  if (papel === "sindico") return "dono";
  if (papel === "subsindico" || papel === "administradora") return "gestao";
  return "operacao";
}

/** Rotas que só o síndico alcança, para qualquer método. */
const SO_DONO = [
  /^\/api\/settings$/, // GET liberado abaixo para gestão e operação
  /^\/api\/auth\/slug$/,
  /^\/api\/auth\/senha$/, // cada conta troca a própria senha: liberado abaixo
  /^\/api\/owner\/equipe(\/|$)/,
  /^\/api\/owner\/pin$/,
  /^\/api\/owner\/setup$/,
  /^\/api\/plano\//,
];

/** O que a operação (porteiro, zelador) alcança: [método, caminho]. */
const OPERACAO: Array<[string, RegExp]> = [
  ["GET", /^\/api\/owner\/me$/],
  ["GET", /^\/api\/auth\/me$/],
  ["GET", /^\/api\/owner\/resumo$/],
  ["GET", /^\/api\/owner\/plano$/],
  ["GET", /^\/api\/settings$/],
  ["GET", /^\/api\/owner\/reservas(\/\d+)?$/],
  ["POST", /^\/api\/owner\/reservas$/],
  ["PATCH", /^\/api\/owner\/reservas\/\d+\/status$/],
  ["GET", /^\/api\/owner\/chamados(\/\d+)?$/],
  ["POST", /^\/api\/owner\/chamados$/],
  ["PATCH", /^\/api\/owner\/chamados\/\d+\/status$/],
  ["POST", /^\/api\/owner\/chamados\/\d+\/retorno$/],
  ["GET", /^\/api\/owner\/avisos$/],
  ["GET", /^\/api\/owner\/areas\/?$/],
  ["GET", /^\/api\/lembretes$/],
  ["POST", /^\/api\/lembretes\/\d+\/enviado$/],
  ["POST", /^\/api\/auth\/senha$/],
];

export function podeAcessar(papel: string, metodo: string, caminho: string): boolean {
  const nivel = nivelDoPapel(papel);
  if (nivel === "dono") return true;
  const m = metodo.toUpperCase();
  if (m === "POST" && caminho === "/api/auth/senha") return true;
  if (nivel === "gestao") {
    if (m === "GET" && caminho === "/api/settings") return true;
    return !SO_DONO.some((re) => re.test(caminho));
  }
  return OPERACAO.some(([metodoOk, re]) => metodoOk === m && re.test(caminho));
}
