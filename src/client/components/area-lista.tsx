import { api, type Area } from "../api";
import { formatBRL } from "../lib/dinheiro";
import { useRecurso } from "../lib/use-recurso";
import { Cartao, Lista } from "./ui/cartao";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { EstadoVazio } from "./ui/estado-vazio";
import { Pill } from "./ui/pill";
import { Tela } from "./ui/tela";

export function AreaLista(props: { onAbrir: (id: number) => void; onNova: () => void }) {
  const recurso = useRecurso(
    () => api<{ areas_comuns: Area[] }>("GET", "/api/owner/areas").then((d) => d.areas_comuns),
    [],
  );

  return (
    <Tela titulo="Áreas comuns" subtitulo="O que pode ser reservado e quanto custa.">
      {recurso.carregando && <Esqueleto />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {recurso.data && recurso.data.length === 0 && (
        <EstadoVazio
          titulo="Nenhuma área cadastrada"
          texto="Inclua salão, churrasqueira, quadra ou piscina, com a taxa e o tempo de cada reserva."
          acao="Nova área"
          onAcao={props.onNova}
        />
      )}
      {recurso.data && recurso.data.length > 0 && (
        <div>
          <button type="button" class="btn-primary" onClick={props.onNova}>Nova área</button>
          <Lista>
            {recurso.data.map((area) => (
              <Cartao key={area.id} onClick={() => props.onAbrir(area.id)}>
                <div class="linha">
                  <p class="titulo-item">{area.name}</p>
                  <p class="font-mono" style={{ fontWeight: 700 }}>{area.taxa > 0 ? formatBRL(area.taxa) : "Sem taxa"}</p>
                </div>
                {area.description && <p class="meta">{area.description}</p>}
                <p class="meta">{area.duration_min} min por reserva</p>
                {area.ativo === 0 && <div style={{ marginTop: 8 }}><Pill bg="#E7E2D7" color="#4A4640" label="Oculta na página" /></div>}
              </Cartao>
            ))}
          </Lista>
        </div>
      )}
    </Tela>
  );
}
