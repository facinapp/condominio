export function statusReserva(status: string): { bg: string; color: string; label: string } {
  switch (status) {
    case "pendente": return { bg: "#FBF0D9", color: "#78440A", label: "Pendente" };
    case "aprovada": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Aprovada" };
    case "concluida": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Concluída" };
    case "recusada": return { bg: "#FBE6E4", color: "#8B1D1D", label: "Recusada" };
    case "cancelada": return { bg: "#FBE6E4", color: "#8B1D1D", label: "Cancelada" };
    default: return { bg: "#E7E2D7", color: "#4A4640", label: status };
  }
}

export function statusChamado(status: string): { bg: string; color: string; label: string } {
  switch (status) {
    case "aberto": return { bg: "#FBF0D9", color: "#78440A", label: "Aberto" };
    case "em_andamento": return { bg: "#FBF0D9", color: "#78440A", label: "Em andamento" };
    case "resolvido": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Resolvido" };
    case "fechado": return { bg: "#E7E2D7", color: "#4A4640", label: "Fechado" };
    default: return { bg: "#E7E2D7", color: "#4A4640", label: status };
  }
}

