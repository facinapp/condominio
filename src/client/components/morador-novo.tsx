import { useState } from "preact/hooks";
import { api, mensagemDeErro } from "../api";
import { Campo, Tela } from "./ui/tela";

export function MoradorNovo(props: { onVoltar: () => void; onCriado: () => void }) {
  const [nome, setNome] = useState("");
  const [bloco, setBloco] = useState("");
  const [apartamento, setApartamento] = useState("");
  const [telefone, setTelefone] = useState("");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function criar() {
    setErro("");
    setSalvando(true);
    try {
      await api("POST", "/api/owner/moradores", {
        name: nome, bloco, apartamento, phone: telefone, nao_receber_whatsapp: 0,
      });
      props.onCriado();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  const pronto = nome.trim() && bloco.trim() && apartamento.trim() && telefone.trim();

  return (
    <Tela titulo="Novo morador" subtitulo="O telefone precisa ter DDD para o WhatsApp." voltar={props.onVoltar}>
      <div class="card">
        <Campo id="nome" rotulo="Nome">
          <input id="nome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
        </Campo>
        <div class="duas">
          <Campo id="bloco" rotulo="Bloco">
            <input id="bloco" class="field" value={bloco} onInput={(e) => setBloco((e.target as HTMLInputElement).value)} />
          </Campo>
          <Campo id="apto" rotulo="Apartamento">
            <input id="apto" class="field" value={apartamento} onInput={(e) => setApartamento((e.target as HTMLInputElement).value)} />
          </Campo>
        </div>
        <Campo id="tel" rotulo="Telefone com DDD">
          <input id="tel" class="field" inputMode="tel" value={telefone} onInput={(e) => setTelefone((e.target as HTMLInputElement).value)} />
        </Campo>
        {erro && <p class="aviso-erro">{erro}</p>}
        <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={!pronto || salvando} onClick={criar}>
          {salvando ? "Salvando..." : "Cadastrar morador"}
        </button>
      </div>
    </Tela>
  );
}
