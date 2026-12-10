import { useState } from "preact/hooks";
import { api, mensagemDeErro } from "../api";
import { Campo, Tela } from "./ui/tela";

export function AreaNova(props: { onVoltar: () => void; onCriada: () => void }) {
  const [nome, setNome] = useState("");
  const [descricao, setDescricao] = useState("");
  const [taxa, setTaxa] = useState("0");
  const [duracao, setDuracao] = useState("120");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function criar() {
    setErro("");
    setSalvando(true);
    try {
      await api("POST", "/api/owner/areas", {
        name: nome,
        description: descricao,
        taxa: Number(taxa.replace(",", ".")) || 0,
        duration_min: Number(duracao) || 120,
        ativo: 1,
      });
      props.onCriada();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Tela titulo="Nova área" subtitulo="Nome, taxa e quanto tempo dura cada reserva." voltar={props.onVoltar}>
      <div class="card">
        <Campo id="nome" rotulo="Nome">
          <input id="nome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
        </Campo>
        <Campo id="desc" rotulo="Descrição">
          <input id="desc" class="field" value={descricao} onInput={(e) => setDescricao((e.target as HTMLInputElement).value)} />
        </Campo>
        <div class="duas">
          <Campo id="taxa" rotulo="Taxa (R$)">
            <input id="taxa" class="field" inputMode="decimal" value={taxa} onInput={(e) => setTaxa((e.target as HTMLInputElement).value)} />
          </Campo>
          <Campo id="duracao" rotulo="Duração (min)">
            <input id="duracao" class="field" inputMode="numeric" value={duracao} onInput={(e) => setDuracao((e.target as HTMLInputElement).value)} />
          </Campo>
        </div>
        {erro && <p class="aviso-erro">{erro}</p>}
        <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={salvando || !nome.trim()} onClick={criar}>
          {salvando ? "Salvando..." : "Criar área"}
        </button>
      </div>
    </Tela>
  );
}
