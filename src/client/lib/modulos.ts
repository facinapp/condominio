export type Modulo =
  | "hoje"
  | "chamados"
  | "reservas"
  | "caixa"
  | "avisos"
  | "moradores"
  | "areas"
  | "mensagens"
  | "assembleia"
  | "plano"
  | "ajustes";

export type Rota =
  | { nome: Modulo }
  | { nome: "chamado"; id: number }
  | { nome: "chamado-novo" }
  | { nome: "reserva"; id: number }
  | { nome: "reserva-nova" }
  | { nome: "aviso"; id: number }
  | { nome: "aviso-novo" }
  | { nome: "morador"; id: number }
  | { nome: "morador-novo" }
  | { nome: "area"; id: number }
  | { nome: "area-nova" }
  | { nome: "mensagem"; id: number }
  | { nome: "mensagem-nova" };

export const MODULOS: { id: Modulo; nome: string }[] = [
  { id: "hoje", nome: "Hoje" },
  { id: "chamados", nome: "Chamados" },
  { id: "reservas", nome: "Reservas" },
  { id: "caixa", nome: "Caixa" },
  { id: "avisos", nome: "Avisos" },
  { id: "moradores", nome: "Moradores" },
  { id: "areas", nome: "Áreas comuns" },
  { id: "mensagens", nome: "Mensagens" },
  { id: "assembleia", nome: "Assembleia" },
  { id: "plano", nome: "Plano" },
  { id: "ajustes", nome: "Ajustes" },
];

export function moduloAtivo(rota: Rota): Modulo {
  switch (rota.nome) {
    case "chamado":
    case "chamado-novo":
      return "chamados";
    case "reserva":
    case "reserva-nova":
      return "reservas";
    case "aviso":
    case "aviso-novo":
      return "avisos";
    case "morador":
    case "morador-novo":
      return "moradores";
    case "area":
    case "area-nova":
      return "areas";
    case "mensagem":
    case "mensagem-nova":
      return "mensagens";
    default:
      return rota.nome;
  }
}
