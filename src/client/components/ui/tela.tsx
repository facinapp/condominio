import type { ComponentChildren } from "preact";

export function Tela(props: {
  titulo: string;
  subtitulo?: string;
  voltar?: () => void;
  children: ComponentChildren;
}) {
  return (
    <section>
      {props.voltar && (
        <button type="button" class="btn-text" onClick={props.voltar}>Voltar</button>
      )}
      <header class="tela-cabeca">
        <h1>{props.titulo}</h1>
        {props.subtitulo && <p>{props.subtitulo}</p>}
      </header>
      {props.children}
    </section>
  );
}

export function Campo(props: { id: string; rotulo: string; children: ComponentChildren }) {
  return (
    <div class="campo">
      <label class="label" htmlFor={props.id}>{props.rotulo}</label>
      {props.children}
    </div>
  );
}
