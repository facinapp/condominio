import { useState } from "preact/hooks";
import { api, mensagemDeErro } from "../api";
import { Campo, Tela } from "./ui/tela";

export function AvisoNovo(props: { onVoltar: () => void; onCriado: () => void }) {
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [fixado, setFixado] = useState(false);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function criar() {
    setErro("");
    setSalvando(true);
    try {
      await api("POST", "/api/owner/avisos", { titulo, texto, fixado });
      props.onCriado();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Tela titulo="Novo aviso" subtitulo="Quem abre a página do condomínio lê isto." voltar={props.onVoltar}>
      <div class="card">
        <Campo id="titulo" rotulo="Título">
          <input id="titulo" class="field" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
        </Campo>
        <Campo id="texto" rotulo="Texto">
          <textarea id="texto" class="field area-texto" value={texto} onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)} />
        </Campo>
        <label class="check">
          <input type="checkbox" checked={fixado} onChange={(e) => setFixado((e.target as HTMLInputElement).checked)} />
          Fixar no topo da página
        </label>
        {erro && <p class="aviso-erro">{erro}</p>}
        <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={salvando || !titulo.trim() || !texto.trim()} onClick={criar}>
          {salvando ? "Publicando..." : "Publicar aviso"}
        </button>
      </div>
    </Tela>
  );
}
