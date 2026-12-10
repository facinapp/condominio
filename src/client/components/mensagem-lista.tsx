import { api, type MensagemResumo } from "../api";
import { useRecurso } from "../lib/use-recurso";
import { Cartao, Lista } from "./ui/cartao";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { EstadoVazio } from "./ui/estado-vazio";
import { Tela } from "./ui/tela";

export function MensagemLista(props: { onAbrir: (id: number) => void; onNova: () => void }) {
  const recurso = useRecurso(
    () => api<{ mensagens: MensagemResumo[] }>("GET", "/api/mensagens").then((d) => d.mensagens),
    [],
  );

  return (
    <Tela titulo="Mensagens" subtitulo="Escreva com {nome}. Um toque abre o WhatsApp no seu celular.">
      {recurso.carregando && <Esqueleto />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {recurso.data && recurso.data.length === 0 && (
        <EstadoVazio
          titulo="Nenhuma mensagem"
          texto="Monte um recado para os moradores que aceitam WhatsApp. O envio continua manual, no seu aparelho."
          acao="Nova mensagem"
          onAcao={props.onNova}
        />
      )}
      {recurso.data && recurso.data.length > 0 && (
        <div>
          <button type="button" class="btn-primary" onClick={props.onNova}>Nova mensagem</button>
          <Lista>
            {recurso.data.map((mensagem) => (
              <Cartao key={mensagem.id} onClick={() => props.onAbrir(mensagem.id)}>
                <p class="titulo-item">{mensagem.titulo}</p>
                <p class="meta">{Number(mensagem.enviados)} de {Number(mensagem.envios)} enviados</p>
              </Cartao>
            ))}
          </Lista>
        </div>
      )}
    </Tela>
  );
}
