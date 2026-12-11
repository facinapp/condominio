import { useState } from "preact/hooks";
import { api, mensagemDeErro, type Chamado } from "../api";
import { statusChamado } from "../lib/status";
import { useRecurso } from "../lib/use-recurso";
import { Cartao } from "./ui/cartao";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { Pill } from "./ui/pill";
import { Campo, Tela } from "./ui/tela";

const CAT: Record<string, string> = {
  manutencao: "Manutenção",
  limpeza: "Limpeza",
  seguranca: "Segurança",
  barulho: "Barulho",
  outro: "Outro",
};

export function RetornoChamado(props: { id: number }) {
  const [link, setLink] = useState("");
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function preparar() {
    setErro("");
    setSalvando(true);
    try {
      const resposta = await api<{ mensagem: string; whatsapp_link: string }>("POST", `/api/owner/chamados/${props.id}/retorno`);
      setTexto(resposta.mensagem);
      setLink(resposta.whatsapp_link);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div style={{ marginTop: 16 }}>
      <button type="button" class="btn-secondary" disabled={salvando} onClick={preparar}>
        {salvando ? "Preparando..." : "Preparar retorno no WhatsApp"}
      </button>
      {erro && <p class="aviso-erro">{erro}</p>}
      {texto && <p class="meta">{texto}</p>}
      {link && (
        <a class="btn-primary" style={{ textDecoration: "none", marginTop: 12 }} href={link} target="_blank" rel="noreferrer">
          Abrir no WhatsApp
        </a>
      )}
    </div>
  );
}

export function ChamadoDetalhe(props: { id: number; onVoltar: () => void }) {
  const recurso = useRecurso(() => api<Chamado>("GET", `/api/owner/chamados/${props.id}`), [props.id]);
  const [resposta, setResposta] = useState("");
  const [pronto, setPronto] = useState(false);
  const [erroAcao, setErroAcao] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function mudar(status: string) {
    setErroAcao("");
    setSalvando(true);
    try {
      await api("PATCH", `/api/owner/chamados/${props.id}/status`, {
        status,
        resposta: resposta || recurso.data?.resposta || "",
      });
      setPronto(true);
      recurso.recarregar();
    } catch (e) {
      setErroAcao(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  const chamado = recurso.data;
  const texto = pronto ? resposta : (resposta || chamado?.resposta || "");

  return (
    <Tela titulo={chamado?.identifier ?? "Chamado"} subtitulo="Acompanhe e responda o morador." voltar={props.onVoltar}>
      {recurso.carregando && <Esqueleto linhas={2} />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {chamado && (
        <Cartao>
          <div class="linha">
            <p class="titulo-item">{CAT[chamado.categoria] ?? chamado.categoria}</p>
            <Pill {...statusChamado(chamado.status)} />
          </div>
          <p class="meta" style={{ marginTop: 8 }}>{chamado.descricao}</p>
          <p class="meta">{chamado.morador_name} · Bloco {chamado.bloco} apto {chamado.apartamento}</p>
          {chamado.morador_phone && <p class="font-mono meta">{chamado.morador_phone}</p>}
          {(chamado.status === "aberto" || chamado.status === "em_andamento" || chamado.status === "resolvido") && (
            <div style={{ marginTop: 16 }}>
              <Campo id="resposta" rotulo="Resposta para o morador">
                <textarea
                  id="resposta"
                  class="field area-texto"
                  value={texto}
                  onInput={(e) => {
                    setPronto(true);
                    setResposta((e.target as HTMLTextAreaElement).value);
                  }}
                />
              </Campo>
              {erroAcao && <p class="aviso-erro">{erroAcao}</p>}
              <div class="acoes">
                {chamado.status === "aberto" && (
                  <button type="button" class="btn-secondary acao" disabled={salvando} onClick={() => mudar("em_andamento")}>
                    Em andamento
                  </button>
                )}
                {chamado.status === "em_andamento" && (
                  <button type="button" class="btn-primary acao" disabled={salvando} onClick={() => mudar("resolvido")}>
                    Resolver
                  </button>
                )}
                <button type="button" class="btn-secondary acao" disabled={salvando} onClick={() => mudar("fechado")}>
                  Fechar
                </button>
              </div>
            </div>
          )}
          {chamado.status === "fechado" && chamado.resposta && (
            <p class="meta" style={{ marginTop: 12 }}>{chamado.resposta}</p>
          )}
          <RetornoChamado id={props.id} />
        </Cartao>
      )}
    </Tela>
  );
}
