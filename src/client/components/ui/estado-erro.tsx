export function EstadoErro(props: { mensagem: string; onTentar: () => void }) {
  return (
    <div role="alert" class="card estado estado-erro">
      <p class="estado-titulo">Não deu para carregar</p>
      <p class="estado-texto">{props.mensagem}</p>
      <button type="button" class="btn-secondary" onClick={props.onTentar}>Tentar de novo</button>
    </div>
  );
}
