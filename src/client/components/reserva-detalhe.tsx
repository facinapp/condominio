import { useState } from "preact/hooks";
import { api, mensagemDeErro, type Reserva } from "../api";
import { formatDateInput } from "./date-input";
import { formatBRL } from "../lib/dinheiro";
import { statusReserva } from "../lib/status";
import { useRecurso } from "../lib/use-recurso";
import { Cartao } from "./ui/cartao";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { Pill } from "./ui/pill";
import { Tela } from "./ui/tela";

export function ReservaDetalhe(props: { id: number; onVoltar: () => void }) {
  const recurso = useRecurso(() => api<Reserva>("GET", `/api/owner/reservas/${props.id}`), [props.id]);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function mudar(status: string) {
    setErro("");
    setSalvando(true);
    try {
      await api("PATCH", `/api/owner/reservas/${props.id}/status`, { status });
      recurso.recarregar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  async function confirmarTaxa() {
    setErro("");
    setSalvando(true);
    try {
      await api("POST", `/api/owner/reservas/${props.id}/taxa-confirmada`, { forma_pagamento: "pix" });
      recurso.recarregar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  const reserva = recurso.data;

  return (
    <Tela titulo={reserva?.identifier ?? "Reserva"} subtitulo="Aprove, recuse ou confirme a taxa." voltar={props.onVoltar}>
      {recurso.carregando && <Esqueleto linhas={2} />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {reserva && (
        <Cartao>
          <div class="linha">
            <p class="titulo-item">{reserva.area_name}</p>
            <Pill {...statusReserva(reserva.status)} />
          </div>
          <p class="meta" style={{ marginTop: 8 }}>{reserva.morador_name}</p>
          <p class="font-mono meta">
            {formatDateInput(reserva.scheduled_date)} · {reserva.start_time} às {reserva.end_time}
          </p>
          <p class="meta">Bloco {reserva.morador_bloco} apto {reserva.morador_apartamento}</p>
          {reserva.taxa > 0 && (
            <p class="meta">
              Taxa {formatBRL(reserva.taxa)} · {reserva.taxa_status === "confirmado" ? "confirmada" : "pendente"}
            </p>
          )}
          {erro && <p class="aviso-erro">{erro}</p>}
          <div class="acoes">
            {reserva.status === "pendente" && (
              <>
                <button type="button" class="btn-primary acao" disabled={salvando} onClick={() => mudar("aprovada")}>Aprovar</button>
                <button type="button" class="btn-secondary acao" disabled={salvando} onClick={() => mudar("recusada")}>Recusar</button>
              </>
            )}
            {reserva.status === "aprovada" && (
              <>
                <button type="button" class="btn-primary acao" disabled={salvando} onClick={() => mudar("concluida")}>Concluir</button>
                <button type="button" class="btn-secondary acao" disabled={salvando} onClick={() => mudar("cancelada")}>Cancelar</button>
              </>
            )}
          </div>
          {reserva.taxa > 0 && reserva.taxa_status !== "confirmado" && reserva.status === "aprovada" && (
            <button type="button" class="btn-secondary" style={{ marginTop: 12 }} disabled={salvando} onClick={confirmarTaxa}>
              Confirmar Pix da taxa
            </button>
          )}
        </Cartao>
      )}
    </Tela>
  );
}
