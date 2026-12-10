import { useState } from "preact/hooks";
import { api, type FilaItem, type Reserva } from "../api";
import { formatDateInput, parseDateInput, DateInput } from "./date-input";
import { formatBRL } from "../lib/dinheiro";
import { statusReserva } from "../lib/status";
import { useRecurso } from "../lib/use-recurso";
import { Cartao, Lista } from "./ui/cartao";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { EstadoVazio } from "./ui/estado-vazio";
import { Pill } from "./ui/pill";
import { Tela } from "./ui/tela";
import { mensagemDeErro } from "../api";

function hojeISO(): string {
  return new Date().toISOString().slice(0, 10);
}

interface Resumo {
  chamados_abertos: number;
  reservas_do_dia: number;
  caixa: number;
  proximas_reservas: Reserva[];
  shopName?: string;
}

export function Hoje(props: {
  onReserva: (id: number) => void;
  onChamados: () => void;
  onReservas: () => void;
}) {
  const [data, setData] = useState(hojeISO());
  const [aviso, setAviso] = useState("");
  const recurso = useRecurso(async () => {
    const resumo = await api<Resumo>("GET", `/api/owner/resumo?data=${data}`);
    const fila = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
    return { resumo, fila: fila.fila.filter((item) => item.status === "pendente") };
  }, [data]);

  async function marcar(id: number) {
    setAviso("");
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      recurso.recarregar();
    } catch (e) {
      setAviso(mensagemDeErro(e));
    }
  }

  return (
    <Tela titulo="Hoje" subtitulo="Chamados abertos, reservas e o que falta mandar no WhatsApp.">
      <DateInput
        value={formatDateInput(data)}
        onChange={(valor) => {
          const iso = parseDateInput(valor);
          if (iso) setData(iso);
        }}
      />
      {recurso.carregando && <div style={{ marginTop: 16 }}><Esqueleto /></div>}
      {recurso.erro && <div style={{ marginTop: 16 }}><EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} /></div>}
      {aviso && <p class="aviso-erro" style={{ marginTop: 12 }}>{aviso}</p>}
      {recurso.data && (
        <div>
          <div class="metricas">
            <button type="button" class="card metrica" onClick={props.onChamados}>
              <p class="font-mono metrica-num">{recurso.data.resumo.chamados_abertos}</p>
              <p class="metrica-leg">chamados abertos</p>
            </button>
            <div class="card metrica">
              <p class="font-mono metrica-num">{recurso.data.resumo.reservas_do_dia}</p>
              <p class="metrica-leg">reservas no dia</p>
            </div>
            <div class="card metrica">
              <p class="font-mono metrica-num">{formatBRL(recurso.data.resumo.caixa)}</p>
              <p class="metrica-leg">caixa</p>
            </div>
          </div>

          <h2 class="secao">Reservas do dia</h2>
          {recurso.data.resumo.proximas_reservas.length === 0 ? (
            <EstadoVazio
              titulo="Nenhuma reserva neste dia"
              texto="Quando um morador reservar uma área, ela aparece aqui para você aprovar."
              acao="Ver reservas"
              onAcao={props.onReservas}
            />
          ) : (
            <Lista>
              {recurso.data.resumo.proximas_reservas.map((reserva) => {
                const pill = statusReserva(reserva.status);
                return (
                  <Cartao key={reserva.id} onClick={() => props.onReserva(reserva.id)}>
                    <div class="linha">
                      <p class="titulo-item">{reserva.morador_name}</p>
                      <Pill {...pill} />
                    </div>
                    <p class="meta">{reserva.area_name}</p>
                    <p class="font-mono meta">{reserva.start_time} às {reserva.end_time}</p>
                  </Cartao>
                );
              })}
            </Lista>
          )}

          <h2 class="secao">WhatsApp para enviar</h2>
          {recurso.data.fila.length === 0 ? (
            <EstadoVazio
              titulo="Nada para enviar agora"
              texto="Avisos de reserva e de chamado resolvido entram nesta fila. Você manda no seu celular, um toque de cada vez."
            />
          ) : (
            <Lista>
              {recurso.data.fila.map((item) => (
                <Cartao key={item.id}>
                  <p class="titulo-item">{item.morador_name}</p>
                  <p class="font-mono meta">{item.identifier}</p>
                  <p class="meta">{item.mensagem}</p>
                  <div class="acoes">
                    {item.whatsapp_link && (
                      <a href={item.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary acao">
                        Enviar no WhatsApp
                      </a>
                    )}
                    <button type="button" class="btn-secondary acao" onClick={() => marcar(item.id)}>
                      Marcar enviado
                    </button>
                  </div>
                </Cartao>
              ))}
            </Lista>
          )}
        </div>
      )}
    </Tela>
  );
}
