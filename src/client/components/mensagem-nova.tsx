import { useState } from "preact/hooks";
import { api, mensagemDeErro } from "../api";
import { Campo, Tela } from "./ui/tela";

export function MensagemNova(props: { onVoltar: () => void; onCriada: (id: number) => void }) {
  const [titulo, setTitulo] = useState("");
  const [mensagem, setMensagem] = useState("Oi, {nome}. Aqui é da administração.");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function criar() {
    setErro("");
    setSalvando(true);
    try {
      const criada = await api<{ id: number }>("POST", "/api/mensagens", { titulo, mensagem });
      props.onCriada(criada.id);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Tela titulo="Nova mensagem" subtitulo="{nome} vira o primeiro nome de cada morador." voltar={props.onVoltar}>
      <div class="card">
        <Campo id="titulo" rotulo="Título, só para você">
          <input id="titulo" class="field" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
        </Campo>
        <Campo id="mensagem" rotulo="Mensagem">
          <textarea id="mensagem" class="field area-texto" value={mensagem} onInput={(e) => setMensagem((e.target as HTMLTextAreaElement).value)} />
        </Campo>
        {erro && <p class="aviso-erro">{erro}</p>}
        <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={salvando || !titulo.trim() || !mensagem.trim()} onClick={criar}>
          {salvando ? "Preparando..." : "Preparar para os moradores"}
        </button>
      </div>
    </Tela>
  );
}
