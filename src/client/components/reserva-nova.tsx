import { useState } from "preact/hooks";
import { api, mensagemDeErro, type Area } from "../api";
import { DateInput, parseDateInput } from "./date-input";
import { useRecurso } from "../lib/use-recurso";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { EstadoVazio } from "./ui/estado-vazio";
import { Campo, Tela } from "./ui/tela";

export function ReservaNova(props: {
  onVoltar: () => void;
  onCriada: () => void;
  onAreas: () => void;
}) {
  const areas = useRecurso(
    () => api<{ areas_comuns: Area[] }>("GET", "/api/owner/areas").then((d) => d.areas_comuns.filter((a) => a.ativo !== 0)),
    [],
  );
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [bloco, setBloco] = useState("");
  const [apartamento, setApartamento] = useState("");
  const [areaId, setAreaId] = useState(0);
  const [data, setData] = useState("");
  const [hora, setHora] = useState("");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function criar() {
    const iso = parseDateInput(data);
    if (!iso) {
      setErro("Informe a data no formato DD/MM/AAAA.");
      return;
    }
    setErro("");
    setSalvando(true);
    try {
      await api("POST", "/api/owner/reservas", {
        nome, telefone, bloco, apartamento,
        area_id: areaId || areas.data?.[0]?.id,
        data: iso,
        hora,
      });
      props.onCriada();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Tela titulo="Nova reserva" subtitulo="Escolha a área, o dia e quem vai usar." voltar={props.onVoltar}>
      {areas.carregando && <Esqueleto linhas={2} />}
      {areas.erro && <EstadoErro mensagem={areas.erro} onTentar={areas.recarregar} />}
      {areas.data && areas.data.length === 0 && (
        <EstadoVazio
          titulo="Nenhuma área comum"
          texto="Cadastre o salão, a churrasqueira ou a quadra antes de reservar."
          acao="Cadastrar área"
          onAcao={props.onAreas}
        />
      )}
      {areas.data && areas.data.length > 0 && (
        <div class="card">
          <Campo id="area" rotulo="Área">
            <select
              id="area"
              class="field"
              value={areaId || areas.data[0].id}
              onChange={(e) => setAreaId(Number((e.target as HTMLSelectElement).value))}
            >
              {areas.data.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
            </select>
          </Campo>
          <Campo id="data" rotulo="Data">
            <DateInput id="data" value={data} onChange={setData} />
          </Campo>
          <Campo id="hora" rotulo="Horário de início">
            <input id="hora" class="field" inputMode="numeric" placeholder="10:00" value={hora} onInput={(e) => setHora((e.target as HTMLInputElement).value)} />
          </Campo>
          <Campo id="nome" rotulo="Nome do morador">
            <input id="nome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          </Campo>
          <Campo id="tel" rotulo="Telefone com DDD">
            <input id="tel" class="field" inputMode="tel" value={telefone} onInput={(e) => setTelefone((e.target as HTMLInputElement).value)} />
          </Campo>
          <div class="duas">
            <Campo id="bloco" rotulo="Bloco">
              <input id="bloco" class="field" value={bloco} onInput={(e) => setBloco((e.target as HTMLInputElement).value)} />
            </Campo>
            <Campo id="apto" rotulo="Apartamento">
              <input id="apto" class="field" value={apartamento} onInput={(e) => setApartamento((e.target as HTMLInputElement).value)} />
            </Campo>
          </div>
          {erro && <p class="aviso-erro">{erro}</p>}
          <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={salvando} onClick={criar}>
            {salvando ? "Reservando..." : "Criar reserva"}
          </button>
        </div>
      )}
    </Tela>
  );
}
