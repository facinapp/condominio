import { api, type Morador } from "../api";
import { useRecurso } from "../lib/use-recurso";
import { Cartao, Lista } from "./ui/cartao";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { EstadoVazio } from "./ui/estado-vazio";
import { Pill } from "./ui/pill";
import { Tela } from "./ui/tela";

export function MoradorLista(props: { onAbrir: (id: number) => void; onNovo: () => void }) {
  const recurso = useRecurso(
    () => api<{ moradores: Morador[] }>("GET", "/api/owner/moradores").then((d) => d.moradores),
    [],
  );

  return (
    <Tela titulo="Moradores" subtitulo="Quem recebe aviso no WhatsApp e abre chamado.">
      {recurso.carregando && <Esqueleto />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {recurso.data && recurso.data.length === 0 && (
        <EstadoVazio
          titulo="Nenhum morador cadastrado"
          texto="Cadastre nome, bloco, apartamento e telefone. Sem telefone com DDD, o WhatsApp não abre."
          acao="Cadastrar morador"
          onAcao={props.onNovo}
        />
      )}
      {recurso.data && recurso.data.length > 0 && (
        <div>
          <button type="button" class="btn-primary" onClick={props.onNovo}>Cadastrar morador</button>
          <Lista>
            {recurso.data.map((morador) => (
              <Cartao key={morador.id} onClick={() => props.onAbrir(morador.id)}>
                <p class="titulo-item">{morador.name}</p>
                <p class="meta">Bloco {morador.bloco} apto {morador.apartamento}</p>
                <p class="font-mono meta">{morador.phone}</p>
                {morador.nao_receber_whatsapp === 1 && (
                  <div style={{ marginTop: 8 }}><Pill bg="#E7E2D7" color="#4A4640" label="Sem WhatsApp" /></div>
                )}
              </Cartao>
            ))}
          </Lista>
        </div>
      )}
    </Tela>
  );
}
