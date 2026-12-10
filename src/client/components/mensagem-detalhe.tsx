import { useState } from "preact/hooks";
import { api, mensagemDeErro, type MensagemDetalhe } from "../api";
import { useRecurso } from "../lib/use-recurso";
import { Cartao } from "./ui/cartao";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { EstadoVazio } from "./ui/estado-vazio";
import { Pill } from "./ui/pill";
import { Tela } from "./ui/tela";

export function MensagemDetalhe(props: { id: number; onVoltar: () => void }) {
  const recurso = useRecurso(
    () => api<MensagemDetalhe>("GET", `/api/mensagens/${props.id}`),
    [props.id],
  );
  const [erro, setErro] = useState("");

  async function marcar(envioId: number) {
    setErro("");
    try {
      await api("POST", `/api/mensagens/${props.id}/envios/${envioId}/enviado`);
      recurso.recarregar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }

  const detalhe = recurso.data;

  return (
    <Tela titulo={detalhe?.titulo ?? "Mensagem"} subtitulo="Abra o WhatsApp, envie e marque aqui." voltar={props.onVoltar}>
      {recurso.carregando && <Esqueleto />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {erro && <p class="aviso-erro">{erro}</p>}
      {detalhe && detalhe.envios.length === 0 && (
        <EstadoVazio
          titulo="Ninguém para receber"
          texto="Os moradores que pediram para não receber WhatsApp ficam de fora. Cadastre um telefone ou reative o envio."
        />
      )}
      {detalhe && detalhe.envios.map((envio) => (
        <Cartao key={envio.id}>
          <div class="linha">
            <p class="titulo-item">{envio.morador_name}</p>
            {envio.status === "enviado" && <Pill bg="#E3F1EA" color="#0D4F2F" label="Enviado" />}
          </div>
          <p class="meta">{envio.mensagem}</p>
          {envio.status !== "enviado" && (
            <div class="acoes">
              {envio.whatsapp_link && (
                <a href={envio.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary acao">
                  Enviar no WhatsApp
                </a>
              )}
              <button type="button" class="btn-secondary acao" onClick={() => marcar(envio.id)}>Marcar enviado</button>
            </div>
          )}
        </Cartao>
      ))}
    </Tela>
  );
}
