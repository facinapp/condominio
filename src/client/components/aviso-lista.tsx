import { api, type Aviso } from "../api";
import { formatDateInput } from "./date-input";
import { useRecurso } from "../lib/use-recurso";
import { Cartao, Lista } from "./ui/cartao";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { EstadoVazio } from "./ui/estado-vazio";
import { Pill } from "./ui/pill";
import { Tela } from "./ui/tela";

export function AvisoLista(props: { onAbrir: (id: number) => void; onNovo: () => void }) {
  const recurso = useRecurso(
    () => api<{ avisos: Aviso[] }>("GET", "/api/owner/avisos").then((d) => d.avisos),
    [],
  );

  return (
    <Tela titulo="Avisos" subtitulo="O que os moradores leem na página do condomínio.">
      {recurso.carregando && <Esqueleto />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {recurso.data && recurso.data.length === 0 && (
        <EstadoVazio
          titulo="Quadro vazio"
          texto="Publique água, obras, assembleia ou a coleta. O aviso fixado fica no topo da página."
          acao="Publicar aviso"
          onAcao={props.onNovo}
        />
      )}
      {recurso.data && recurso.data.length > 0 && (
        <div>
          <button type="button" class="btn-primary" onClick={props.onNovo}>Publicar aviso</button>
          <Lista>
            {recurso.data.map((aviso) => (
              <Cartao key={aviso.id} onClick={() => props.onAbrir(aviso.id)}>
                <div class="linha">
                  <p class="titulo-item">{aviso.titulo}</p>
                  {aviso.fixado === 1 && <Pill bg="#E3F1EA" color="#0D4F2F" label="Fixado" />}
                </div>
                <p class="meta">{aviso.texto}</p>
                <p class="font-mono meta">{formatDateInput(aviso.data)}</p>
              </Cartao>
            ))}
          </Lista>
        </div>
      )}
    </Tela>
  );
}
