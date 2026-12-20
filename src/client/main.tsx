import { render } from "preact";
import { App } from "./app";
import { Landing } from "./public/landing";
import { Vitrine } from "./public/vitrine";
import { Pedido } from "./public/pedido";
import "./styles.css";
import { voltarDoThelinkpays } from "./components/assinar-thelinkpays";

void voltarDoThelinkpays();

// Superfícies:
//   /          landing do condomínio
//   /p/<slug>  página pública de um condomínio
//   /pedido    pedido público em 3 passos (reserva ou chamado)
//   /painel*   painel do síndico
const path = window.location.pathname;
if (path.startsWith("/pedido") || path.startsWith("/agendar")) {
  render(<Pedido />, document.getElementById("app")!);
} else if (path.startsWith("/p/")) {
  render(<Vitrine />, document.getElementById("app")!);
} else if (path === "/" || path === "") {
  render(<Landing />, document.getElementById("app")!);
} else {
  render(<App />, document.getElementById("app")!);
}
