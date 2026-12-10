import { useEffect, useState } from "preact/hooks";
import { api, mensagemDeErro, type Aviso } from "../api";
import { useRecurso } from "../lib/use-recurso";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { Campo, Tela } from "./ui/tela";

export function AvisoDetalhe(props: { id: number; onVoltar: () => void; onRemovido: () => void }) {
  const recurso = useRecurso(async () => {
    const lista = await api<{ avisos: Aviso[] }>("GET", "/api/owner/avisos");
    const aviso = lista.avisos.find((item) => item.id === props.id);
    if (!aviso) throw new Error("Não encontrei este aviso.");
    return aviso;
  }, [props.id]);
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [fixado, setFixado] = useState(false);
  const [pronto, setPronto] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);

  useEffect(() => {
    if (recurso.data && !pronto) {
      setTitulo(recurso.data.titulo);
      setTexto(recurso.data.texto);
      setFixado(recurso.data.fixado === 1);
    }
  }, [recurso.data, pronto]);

  async function salvar() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("PUT", `/api/owner/avisos/${props.id}`, { titulo, texto, fixado });
      setOk("Aviso atualizado.");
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
      await api("DELETE", `/api/owner/avisos/${props.id}`);
      props.onRemovido();
    } catch (e) {
      setErro(mensagemDeErro(e));
      setSalvando(false);
    }
  }

  return (
    <Tela titulo="Editar aviso" subtitulo="O texto novo aparece na página do condomínio." voltar={props.onVoltar}>
      {recurso.carregando && <Esqueleto linhas={2} />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {recurso.data && (
        <div class="card">
          <Campo id="titulo" rotulo="Título">
            <input id="titulo" class="field" value={titulo} onInput={(e) => { setPronto(true); setTitulo((e.target as HTMLInputElement).value); }} />
          </Campo>
          <Campo id="texto" rotulo="Texto">
            <textarea id="texto" class="field area-texto" value={texto} onInput={(e) => { setPronto(true); setTexto((e.target as HTMLTextAreaElement).value); }} />
          </Campo>
          <label class="check">
            <input type="checkbox" checked={fixado} onChange={(e) => { setPronto(true); setFixado((e.target as HTMLInputElement).checked); }} />
            Fixar no topo da página
          </label>
          {erro && <p class="aviso-erro">{erro}</p>}
          {ok && <p class="aviso-ok">{ok}</p>}
          <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={salvando || !titulo.trim() || !texto.trim()} onClick={salvar}>
            {salvando ? "Salvando..." : "Salvar aviso"}
          </button>
          {!confirmar ? (
            <button type="button" class="btn-text perigo" onClick={() => setConfirmar(true)}>Remover aviso</button>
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
