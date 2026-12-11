import type { PlanoEstado } from "../api";

export function FaixaPlano(props: { plano: PlanoEstado | null; onAbrir?: () => void }) {
  const plano = props.plano;
  if (!plano) return null;
  if (plano.plano === "pago" && !plano.carencia) return null;
  if (!plano.carencia && !plano.bloqueiaChamados && !plano.bloqueiaUnidades) return null;
  const titulo = plano.carencia ? "Aviso de 72 horas" : "Limite do grátis";
  const texto = plano.carencia
    ? `O condomínio passou do limite do grátis. Até ${plano.carenciaAteRotulo} tudo continua funcionando. Depois disso, só o que for novo pausa. Chamado aberto, reserva, caixa e histórico seguem.`
    : [
        plano.bloqueiaChamados ? "Chamado novo está pausado." : "",
        plano.bloqueiaUnidades ? "Unidade nova está pausada." : "",
        "O que já existe continua aberto.",
      ].filter(Boolean).join(" ");
  return (
    <div class={plano.carencia ? "faixa faixa-aviso" : "faixa faixa-pausa"} role="status">
      <p class="estado-titulo">{titulo}</p>
      <p class="estado-texto">{texto}</p>
      {props.onAbrir && (
        <button type="button" class="btn-secondary" onClick={props.onAbrir}>Ver o plano</button>
      )}
    </div>
  );
}
