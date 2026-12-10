import { useEffect, useState } from "preact/hooks";
import { api, mensagemDeErro, type Area } from "../api";
import { useRecurso } from "../lib/use-recurso";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { Campo, Tela } from "./ui/tela";

export function AreaDetalhe(props: { id: number; onVoltar: () => void; onRemovida: () => void }) {
  const recurso = useRecurso(async () => {
    const lista = await api<{ areas_comuns: Area[] }>("GET", "/api/owner/areas");
    const area = lista.areas_comuns.find((item) => item.id === props.id);
    if (!area) throw new Error("Não encontrei esta área.");
    return area;
  }, [props.id]);
  const [nome, setNome] = useState("");
  const [descricao, setDescricao] = useState("");
  const [taxa, setTaxa] = useState("0");
  const [duracao, setDuracao] = useState("120");
  const [ativa, setAtiva] = useState(true);
  const [pronto, setPronto] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);

  useEffect(() => {
    if (recurso.data && !pronto) {
      setNome(recurso.data.name);
      setDescricao(recurso.data.description ?? "");
      setTaxa(String(recurso.data.taxa ?? 0));
      setDuracao(String(recurso.data.duration_min ?? 120));
      setAtiva(recurso.data.ativo !== 0);
    }
  }, [recurso.data, pronto]);

  async function salvar() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("PUT", `/api/owner/areas/${props.id}`, {
        name: nome,
        description: descricao,
        taxa: Number(taxa.replace(",", ".")) || 0,
        duration_min: Number(duracao) || 120,
        ativo: ativa ? 1 : 0,
      });
      setOk("Área atualizada.");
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
      await api("DELETE", `/api/owner/areas/${props.id}`);
      props.onRemovida();
    } catch (e) {
      setErro(mensagemDeErro(e));
      setSalvando(false);
    }
  }

  return (
    <Tela titulo="Área comum" subtitulo="Taxa, duração e se aparece na página." voltar={props.onVoltar}>
      {recurso.carregando && <Esqueleto linhas={2} />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {recurso.data && (
        <div class="card">
          <Campo id="nome" rotulo="Nome">
            <input id="nome" class="field" value={nome} onInput={(e) => { setPronto(true); setNome((e.target as HTMLInputElement).value); }} />
          </Campo>
          <Campo id="desc" rotulo="Descrição">
            <input id="desc" class="field" value={descricao} onInput={(e) => { setPronto(true); setDescricao((e.target as HTMLInputElement).value); }} />
          </Campo>
          <div class="duas">
            <Campo id="taxa" rotulo="Taxa (R$)">
              <input id="taxa" class="field" inputMode="decimal" value={taxa} onInput={(e) => { setPronto(true); setTaxa((e.target as HTMLInputElement).value); }} />
            </Campo>
            <Campo id="duracao" rotulo="Duração (min)">
              <input id="duracao" class="field" inputMode="numeric" value={duracao} onInput={(e) => { setPronto(true); setDuracao((e.target as HTMLInputElement).value); }} />
            </Campo>
          </div>
          <label class="check">
            <input type="checkbox" checked={ativa} onChange={(e) => { setPronto(true); setAtiva((e.target as HTMLInputElement).checked); }} />
            Aparece na página do condomínio
          </label>
          {erro && <p class="aviso-erro">{erro}</p>}
          {ok && <p class="aviso-ok">{ok}</p>}
          <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={salvando || !nome.trim()} onClick={salvar}>
            {salvando ? "Salvando..." : "Salvar área"}
          </button>
          {!confirmar ? (
            <button type="button" class="btn-text perigo" onClick={() => setConfirmar(true)}>Remover área</button>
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
