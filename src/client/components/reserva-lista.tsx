import { api, type Reserva } from "../api";
import { formatDateInput } from "./date-input";
import { formatBRL } from "../lib/dinheiro";
import { statusReserva } from "../lib/status";
import { useRecurso } from "../lib/use-recurso";
import { Cartao, Lista } from "./ui/cartao";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { EstadoVazio } from "./ui/estado-vazio";
import { Pill } from "./ui/pill";
import { Tela } from "./ui/tela";

export function ReservaLista(props: { onAbrir: (id: number) => void; onNova: () => void }) {
  const recurso = useRecurso(
    () => api<{ reservas: Reserva[] }>("GET", "/api/owner/reservas").then((d) => d.reservas),
    [],
  );

  return (
    <Tela titulo="Reservas" subtitulo="Salão, churrasqueira, quadra e o que mais o condomínio libera.">
      {recurso.carregando && <Esqueleto />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {recurso.data && recurso.data.length === 0 && (
        <EstadoVazio
          titulo="Nenhuma reserva"
          texto="As reservas feitas na página do condomínio caem aqui para aprovação. Você também pode lançar uma agora."
          acao="Nova reserva"
          onAcao={props.onNova}
        />
      )}
      {recurso.data && recurso.data.length > 0 && (
        <div>
          <button type="button" class="btn-primary" onClick={props.onNova}>Nova reserva</button>
          <Lista>
            {recurso.data.map((reserva) => {
              const pill = statusReserva(reserva.status);
              return (
                <Cartao key={reserva.id} onClick={() => props.onAbrir(reserva.id)}>
                  <div class="linha">
                    <p class="titulo-item">{reserva.identifier}</p>
                    <Pill {...pill} />
                  </div>
                  <p class="meta">{reserva.area_name} · {reserva.morador_name}</p>
                  <p class="font-mono meta">
                    {formatDateInput(reserva.scheduled_date)} · {reserva.start_time} às {reserva.end_time}
                  </p>
                  {reserva.taxa > 0 && (
                    <p class="meta">Taxa {formatBRL(reserva.taxa)} · {reserva.taxa_status === "confirmado" ? "confirmada" : "pendente"}</p>
                  )}
                </Cartao>
              );
            })}
          </Lista>
        </div>
      )}
    </Tela>
  );
}
