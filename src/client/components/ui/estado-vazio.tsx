export function EstadoVazio(props: {
  titulo: string;
  texto: string;
  acao?: string;
  onAcao?: () => void;
}) {
  return (
    <div class="card estado">
      <p class="estado-titulo">{props.titulo}</p>
      <p class="estado-texto">{props.texto}</p>
      {props.acao && props.onAcao && (
        <button type="button" class="btn-primary" onClick={props.onAcao}>{props.acao}</button>
      )}
    </div>
  );
}
