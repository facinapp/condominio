import { api, type PlanoEstado } from "../api";
import { useRecurso } from "../lib/use-recurso";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { Tela } from "./ui/tela";
import { AssinarThelinkpays, useThelinkpays } from "./assinar-thelinkpays";

function barra(uso: number, teto: number | null, ilimitado: boolean): number {
  if (ilimitado || !teto) return 100;
  if (teto <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((uso / teto) * 100)));
}

function Medidor(props: {
  rotulo: string;
  uso: number;
  teto: number | null;
  ilimitado: boolean;
  pausado: boolean;
  complemento: string;
}) {
  const cheio = !props.ilimitado && props.teto != null && props.uso >= props.teto;
  const classe = props.pausado ? "trilho-cheio pausa" : cheio ? "trilho-cheio aviso" : "trilho-cheio";
  return (
    <div class="card">
      <div class="linha">
        <p class="titulo-item">{props.rotulo}</p>
        <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>
          {props.ilimitado ? "Sem limite" : `${props.uso} de ${props.teto}`}
        </p>
      </div>
      <div class="trilho" aria-hidden="true">
        <div class={classe} style={{ width: `${barra(props.uso, props.teto, props.ilimitado)}%` }} />
      </div>
      <p class="meta">{props.complemento}</p>
    </div>
  );
}

export function PlanoView() {
  const tlp = useThelinkpays();
  const recurso = useRecurso(() => api<PlanoEstado>("GET", "/api/owner/plano"), []);
  const plano = recurso.data;

  return (
    <Tela
      titulo="Plano"
      subtitulo="O grátis cabe no condomínio pequeno. O pago é por condomínio, nunca por morador."
    >
      {recurso.carregando && <Esqueleto />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {plano && (
        <div>
          <div class="card">
            <div class="linha">
              <p class="titulo-item">{plano.plano === "pago" ? "Plano pago" : "Plano grátis"}</p>
              <span class="pill" style={{ background: plano.plano === "pago" ? "#E3F1EA" : "#FBF0D9", color: plano.plano === "pago" ? "#0D4F2F" : "#78440A" }}>
                {plano.plano === "pago" ? "Pago" : "Grátis"}
              </span>
            </div>
            <p class="meta">
              {tlp?.ligado
                ? (plano.plano === "pago" ? "Assinatura ativa no thelinkpays." : "O plano pago é assinado no thelinkpays.")
                : plano.plano === "pago"
                ? `Ativado pelo suporte do facin${plano.ativadoEmRotulo ? ` em ${plano.ativadoEmRotulo}` : ""}.`
                : "O plano pago é ativado pela assinatura no thelinkpays ou pelo suporte do facin."}
            </p>
            <p class="meta">Pessoas no painel: {plano.usuarios} de {plano.tetoUsuarios}.</p>
          </div>

          <Medidor
            rotulo="Chamados resolvidos no mês"
            uso={plano.chamadosMes}
            teto={plano.tetoChamados}
            ilimitado={plano.chamadosIlimitados}
            pausado={plano.bloqueiaChamados}
            complemento={plano.chamadosIlimitados
              ? "No plano pago o atendimento do mês não tem teto."
              : "Conta quando o chamado é resolvido, não quando abre. O mês vira no horário de São Paulo."}
          />
          <Medidor
            rotulo="Unidades cadastradas"
            uso={plano.unidades}
            teto={plano.tetoUnidades}
            ilimitado={plano.unidadesIlimitadas}
            pausado={plano.bloqueiaUnidades}
            complemento={plano.faixasUnidades > 0
              ? `${plano.faixasUnidades} faixa(s) extra registrada(s) no grátis.`
              : "Unidade é bloco e apartamento. Morador não entra na conta."}
          />

          {plano.carencia && (
            <div class="faixa faixa-aviso">
              <p class="estado-titulo">Aviso de 72 horas</p>
              <p class="estado-texto">
                Até {plano.carenciaAteRotulo} chamado novo e unidade nova continuam. Depois, só o que passou do teto pausa. Reserva, caixa e histórico não param.
              </p>
            </div>
          )}
          {(plano.bloqueiaChamados || plano.bloqueiaUnidades) && (
            <div class="faixa faixa-pausa">
              <p class="estado-titulo">O aviso terminou</p>
              <p class="estado-texto">
                {plano.bloqueiaChamados ? "Chamado novo está pausado. " : ""}
                {plano.bloqueiaUnidades ? "Unidade nova está pausada. " : ""}
                Chamado aberto, reserva marcada e o caixa do dia seguem.
              </p>
            </div>
          )}

          <h2 class="secao">No plano pago</h2>
          {plano.recursos.map((recurso) => (
            <div key={recurso.id} class="card linha">
              <span>{recurso.nome}</span>
              <span class="pill" style={{ background: recurso.incluso ? "#E3F1EA" : "#E7E2D7", color: recurso.incluso ? "#0D4F2F" : "#4A4640" }}>
                {recurso.incluso ? "Incluso" : "No pago"}
              </span>
            </div>
          ))}

<AssinarThelinkpays estado={tlp} />
          {!tlp?.ligado && (<>
          <h2 class="secao">Proposta de valor</h2>
          <div class="card">
            <p class="titulo-item">{plano.proposta.aviso}</p>
            <p class="meta">Plano pago: {plano.proposta.planoMensal}.</p>
            <p class="meta">Doze meses: {plano.proposta.planoAnual}.</p>
            <p class="meta">Unidades a mais: {plano.proposta.faixaUnidades}.</p>
            <p class="meta">Pessoa a mais no painel: {plano.proposta.usuarioExtra}.</p>
          </div>

          <div class="card">
            <p class="meta" style={{ margin: 0 }}>O plano pago é ativado pela assinatura no thelinkpays ou pelo suporte do facin. O painel não marca o plano sozinho.</p>
          </div>
          </>)}
        </div>
      )}
    </Tela>
  );
}
