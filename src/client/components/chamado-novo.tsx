import { useState } from "preact/hooks";
import { api, mensagemDeErro, type Categoria } from "../api";
import { useRecurso } from "../lib/use-recurso";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { Campo, Tela } from "./ui/tela";

export function ChamadoNovo(props: { onVoltar: () => void; onCriado: (id: number) => void }) {
  const categorias = useRecurso(
    () => api<{ categorias: Categoria[] }>("GET", "/api/public/categorias").then((d) => d.categorias),
    [],
  );
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [bloco, setBloco] = useState("");
  const [apartamento, setApartamento] = useState("");
  const [categoria, setCategoria] = useState("manutencao");
  const [descricao, setDescricao] = useState("");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function criar() {
    setErro("");
    setSalvando(true);
    try {
      const criado = await api<{ chamadoId: number }>("POST", "/api/owner/chamados", {
        nome, telefone, bloco, apartamento, categoria, descricao,
      });
      props.onCriado(criado.chamadoId);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  const pronto = nome.trim() && telefone.trim() && bloco.trim() && apartamento.trim() && descricao.trim().length >= 8;

  return (
    <Tela titulo="Novo chamado" subtitulo="Registre um pedido da administração ou de um morador." voltar={props.onVoltar}>
      {categorias.carregando && <Esqueleto linhas={2} />}
      {categorias.erro && <EstadoErro mensagem={categorias.erro} onTentar={categorias.recarregar} />}
      {categorias.data && (
        <div class="card">
          <Campo id="cat" rotulo="Categoria">
            <select id="cat" class="field" value={categoria} onChange={(e) => setCategoria((e.target as HTMLSelectElement).value)}>
              {categorias.data.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </Campo>
          <Campo id="desc" rotulo="O que aconteceu">
            <textarea id="desc" class="field area-texto" value={descricao} onInput={(e) => setDescricao((e.target as HTMLTextAreaElement).value)} />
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
          <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={!pronto || salvando} onClick={criar}>
            {salvando ? "Abrindo..." : "Abrir chamado"}
          </button>
        </div>
      )}
    </Tela>
  );
}
