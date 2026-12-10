import { api, type Chamado } from "../api";
import { statusChamado } from "../lib/status";
import { useRecurso } from "../lib/use-recurso";
import { Cartao, Lista } from "./ui/cartao";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { EstadoVazio } from "./ui/estado-vazio";
import { Pill } from "./ui/pill";
import { Tela } from "./ui/tela";

const CAT: Record<string, string> = {
  manutencao: "Manutenção",
  limpeza: "Limpeza",
  seguranca: "Segurança",
  barulho: "Barulho",
  outro: "Outro",
};

export function ChamadoLista(props: { onAbrir: (id: number) => void; onNovo: () => void }) {
  const recurso = useRecurso(
    () => api<{ chamados: Chamado[] }>("GET", "/api/owner/chamados").then((d) => d.chamados),
    [],
  );

  return (
    <Tela titulo="Chamados" subtitulo="O que os moradores pediram e o que ainda está em aberto.">
      {recurso.carregando && <Esqueleto />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {recurso.data && recurso.data.length === 0 && (
        <EstadoVazio
          titulo="Nenhum chamado ainda"
          texto="Abra o primeiro chamado da administração ou espere um morador pedir pela página do condomínio."
          acao="Abrir chamado"
          onAcao={props.onNovo}
        />
      )}
      {recurso.data && recurso.data.length > 0 && (
        <div>
          <button type="button" class="btn-primary" onClick={props.onNovo}>Abrir chamado</button>
          <Lista>
            {recurso.data.map((chamado) => {
              const pill = statusChamado(chamado.status);
              return (
                <Cartao key={chamado.id} onClick={() => props.onAbrir(chamado.id)}>
                  <div class="linha">
                    <p class="titulo-item">{chamado.identifier}</p>
                    <Pill {...pill} />
                  </div>
                  <p class="meta">{CAT[chamado.categoria] ?? chamado.categoria}</p>
                  <p class="meta">{chamado.descricao}</p>
                  <p class="meta">{chamado.morador_name} · Bloco {chamado.bloco} apto {chamado.apartamento}</p>
                </Cartao>
              );
            })}
          </Lista>
        </div>
      )}
    </Tela>
  );
}
