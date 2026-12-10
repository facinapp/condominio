import type { DiaHorario } from "../api";

export const DIAS_CURTOS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export function diasAbertos(horarios: Record<string, DiaHorario> | undefined): { dia: string; texto: string }[] {
  if (!horarios) return [];
  const saida: { dia: string; texto: string }[] = [];
  for (let i = 0; i < 7; i++) {
    const dia = horarios[String(i)];
    if (!dia?.aberto || !dia.inicio || !dia.fim) continue;
    saida.push({ dia: DIAS_CURTOS[i], texto: `${dia.inicio} às ${dia.fim}` });
  }
  return saida;
}

export function temTelefone(valor: string | undefined): boolean {
  return (valor ?? "").replace(/\D/g, "").length >= 8;
}
