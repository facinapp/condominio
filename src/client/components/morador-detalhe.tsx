import { useEffect, useState } from "preact/hooks";
import { api, mensagemDeErro, type Morador } from "../api";
import { useRecurso } from "../lib/use-recurso";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { Campo, Tela } from "./ui/tela";

export function MoradorDetalhe(props: { id: number; onVoltar: () => void; onRemovido: () => void }) {
  const recurso = useRecurso(async () => {
    const lista = await api<{ moradores: Morador[] }>("GET", "/api/owner/moradores");
    const morador = lista.moradores.find((item) => item.id === props.id);
    if (!morador) throw new Error("Não encontrei este morador.");
    return morador;
  }, [props.id]);
  const [nome, setNome] = useState("");
  const [bloco, setBloco] = useState("");
  const [apartamento, setApartamento] = useState("");
  const [telefone, setTelefone] = useState("");
  const [semWhats, setSemWhats] = useState(false);
  const [pronto, setPronto] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);

  useEffect(() => {
    if (recurso.data && !pronto) {
      setNome(recurso.data.name);
      setBloco(recurso.data.bloco);
      setApartamento(recurso.data.apartamento);
      setTelefone(recurso.data.phone);
      setSemWhats(recurso.data.nao_receber_whatsapp === 1);
    }
  }, [recurso.data, pronto]);

  async function salvar() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("PUT", `/api/owner/moradores/${props.id}`, {
        name: nome, bloco, apartamento, phone: telefone, nao_receber_whatsapp: semWhats ? 1 : 0,
      });
      await api("POST", `/api/owner/moradores/${props.id}/opt-out`, { nao_receber_whatsapp: semWhats });
      setOk("Morador atualizado.");
      recurso.recarregar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  async function remover() {
    setErro("");
    setSalvando(true);
    try {
      await api("DELETE", `/api/owner/moradores/${props.id}`);
      props.onRemovido();
    } catch (e) {
      setErro(mensagemDeErro(e));
      setSalvando(false);
    }
  }

  return (
    <Tela titulo="Morador" subtitulo="Unidade, telefone e se recebe mensagem." voltar={props.onVoltar}>
      {recurso.carregando && <Esqueleto linhas={2} />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {recurso.data && (
        <div class="card">
          <Campo id="nome" rotulo="Nome">
            <input id="nome" class="field" value={nome} onInput={(e) => { setPronto(true); setNome((e.target as HTMLInputElement).value); }} />
          </Campo>
          <div class="duas">
            <Campo id="bloco" rotulo="Bloco">
              <input id="bloco" class="field" value={bloco} onInput={(e) => { setPronto(true); setBloco((e.target as HTMLInputElement).value); }} />
            </Campo>
            <Campo id="apto" rotulo="Apartamento">
              <input id="apto" class="field" value={apartamento} onInput={(e) => { setPronto(true); setApartamento((e.target as HTMLInputElement).value); }} />
            </Campo>
          </div>
          <Campo id="tel" rotulo="Telefone com DDD">
            <input id="tel" class="field" inputMode="tel" value={telefone} onInput={(e) => { setPronto(true); setTelefone((e.target as HTMLInputElement).value); }} />
          </Campo>
          <label class="check">
            <input type="checkbox" checked={semWhats} onChange={(e) => { setPronto(true); setSemWhats((e.target as HTMLInputElement).checked); }} />
            Não receber WhatsApp
          </label>
          {erro && <p class="aviso-erro">{erro}</p>}
          {ok && <p class="aviso-ok">{ok}</p>}
          <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={salvando} onClick={salvar}>
            {salvando ? "Salvando..." : "Salvar morador"}
          </button>
          {!confirmar ? (
            <button type="button" class="btn-text perigo" onClick={() => setConfirmar(true)}>Remover morador</button>
          ) : (
            <div class="acoes">
              <button type="button" class="btn-secondary acao" disabled={salvando} onClick={remover}>Confirmar remoção</button>
              <button type="button" class="btn-text" onClick={() => setConfirmar(false)}>Cancelar</button>
            </div>
          )}
        </div>
      )}
    </Tela>
  );
}
