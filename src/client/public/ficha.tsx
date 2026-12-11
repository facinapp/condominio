import type { Area, Aviso, Loja } from "../api";
import { formatISODateBR } from "../../shared/format";
import { formatBRL } from "../lib/dinheiro";
import { diasAbertos, temTelefone } from "../lib/horarios";
import { Esqueleto } from "../components/ui/esqueleto";
import { EstadoErro } from "../components/ui/estado-erro";

export function FichaPublica(props: {
  loja: Loja | null;
  areas: Area[];
  avisos: Aviso[];
  carregando: boolean;
  erro: string;
  onTentar: () => void;
}) {
  if (props.carregando) return <Esqueleto />;
  if (props.erro) return <EstadoErro mensagem={props.erro} onTentar={props.onTentar} />;

  const nome = (props.loja?.nome ?? "").trim();
  const endereco = (props.loja?.endereco ?? "").trim();
  const telefone = temTelefone(props.loja?.whatsapp) ? props.loja!.whatsapp.trim() : "";
  const horas = diasAbertos(props.loja?.horarios);

  return (
    <div>
      {nome && <h1 class="publico-nome">{nome}</h1>}
      {(endereco || telefone) && (
        <div class="card" style={{ marginTop: 16 }}>
          {endereco && (
            <p style={{ margin: 0 }}>
              <span class="meta">Endereço</span><br />
              <span style={{ fontWeight: 600 }}>{endereco}</span>
            </p>
          )}
          {telefone && (
            <p style={{ margin: endereco ? "12px 0 0" : 0 }}>
              <span class="meta">Telefone</span><br />
              <a class="font-mono" href={`tel:${telefone.replace(/\s/g, "")}`} style={{ color: "#12663D", fontWeight: 700 }}>{telefone}</a>
            </p>
          )}
        </div>
      )}

      {horas.length > 0 && (
        <section>
          <h2 class="secao">Horários</h2>
          <div class="card">
            {horas.map((hora) => (
              <div key={hora.dia} class="linha" style={{ marginBottom: 8 }}>
                <span>{hora.dia}</span>
                <span class="font-mono">{hora.texto}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {props.avisos.length > 0 && (
        <section>
          <h2 class="secao">Avisos</h2>
          {props.avisos.map((aviso) => (
            <article key={aviso.id} class="card">
              <div class="linha">
                <p class="titulo-item">{aviso.titulo}</p>
                {aviso.fixado === 1 && <span class="pill" style={{ background: "#E3F1EA", color: "#0D4F2F" }}>Fixado</span>}
              </div>
              <p class="meta">{aviso.texto}</p>
              <p class="font-mono meta">{formatISODateBR(aviso.data)}</p>
            </article>
          ))}
        </section>
      )}

      {props.areas.length > 0 && (
        <section>
          <h2 class="secao">Áreas e taxas</h2>
          {props.areas.map((area) => (
            <article key={area.id} class="card">
              <div class="linha">
                <div>
                  <p class="titulo-item">{area.name}</p>
                  {area.description && <p class="meta">{area.description}</p>}
                </div>
                <p class="font-mono" style={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                  {area.taxa > 0 ? formatBRL(area.taxa) : "Sem taxa"}
                </p>
              </div>
            </article>
          ))}
        </section>
      )}
      {props.loja?.marca && (
        <p class="assinatura">Atendimento do condomínio com o facin</p>
      )}
    </div>
  );
}
