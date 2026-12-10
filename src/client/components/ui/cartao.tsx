import type { ComponentChildren } from "preact";

export function Cartao(props: { children: ComponentChildren; onClick?: () => void }) {
  if (props.onClick) {
    return (
      <button type="button" class="card card-button" onClick={props.onClick}>
        {props.children}
      </button>
    );
  }
  return <article class="card">{props.children}</article>;
}

export function Lista(props: { children: ComponentChildren }) {
  return <div class="lista" role="list">{props.children}</div>;
}
