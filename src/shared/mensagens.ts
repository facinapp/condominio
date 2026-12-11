/**
 * Mensagens por WhatsApp — disparo manual via wa.me, sem API paga.
 *
 * O facin NÃO envia sozinho: o síndico toca "Enviar no WhatsApp" e o
 * WhatsApp abre no celular dele, com a mensagem pronta.
 */
import { digitsOnly } from "./format.ts";

export function primeiroNome(nome: string): string {
  return (nome ?? "").trim().split(/\s+/)[0] ?? "";
}

export function renderMensagem(template: string, nome: string): string {
  return (template ?? "").replace(/\{nome\}/g, primeiroNome(nome));
}

export function normalizePhoneWaMe(phone: string): string {
  const d = digitsOnly(phone);
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if (d.length === 12 || d.length === 13) return d.startsWith("55") ? d : "";
  return "";
}

export function waMeLink(phone: string, message: string): string {
  const digits = normalizePhoneWaMe(phone);
  if (!digits) return "";
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function formatDataBR(dateISO: string): string {
  const [y, m, d] = (dateISO ?? "").split("-");
  return d && m && y ? `${d}/${m}/${y}` : dateISO;
}

/** Aviso de chamado resolvido (síndico -> morador). */
export function chamadoResolvidoMessage(opts: {
  shopName: string;
  clientName: string;
  identifier: string;
  categoria: string;
}): string {
  return (
    `Oi, ${primeiroNome(opts.clientName)}. Aqui é da administração do ${opts.shopName}. ` +
    `Seu chamado ${opts.identifier} (${opts.categoria}) foi resolvido. ` +
    `Se ainda precisar de algo, responde aqui.`
  );
}

/** Confirmação de reserva aprovada. */
export function reservaAprovadaMessage(opts: {
  shopName: string;
  clientName: string;
  areaName: string;
  date: string;
  startTime: string;
}): string {
  return (
    `Oi, ${primeiroNome(opts.clientName)}. Sua reserva do ${opts.areaName} no ${opts.shopName} ` +
    `foi aprovada para ${formatDataBR(opts.date)} às ${opts.startTime}.`
  );
}

/** Retorno de chamado, ainda enviado à mão pelo síndico. */
export function chamadoRetornoMessage(opts: {
  shopName: string;
  clientName: string;
  identifier: string;
  categoria: string;
  resposta: string;
}): string {
  const resposta = (opts.resposta ?? "").trim();
  const complemento = resposta ? ` ${resposta}` : "";
  return (
    `Oi, ${primeiroNome(opts.clientName)}. Aqui é da administração do ${opts.shopName}. ` +
    `Sobre o chamado ${opts.identifier} (${opts.categoria}): estamos cuidando disso.${complemento}`
  );
}

/** Lembrete de reserva. */
export function reservaLembreteMessage(opts: {
  shopName: string;
  clientName: string;
  areaName: string;
  date: string;
  startTime: string;
}): string {
  return (
    `Oi, ${primeiroNome(opts.clientName)}. Lembrete da sua reserva do ${opts.areaName} ` +
    `no ${opts.shopName}: ${formatDataBR(opts.date)} às ${opts.startTime}.`
  );
}
