import { useState } from "preact/hooks";
import { api, mensagemDeErro, type Area, type Aviso, type Loja } from "../api";
import { useRecurso } from "../lib/use-recurso";
import { FichaPublica } from "./ficha";

export function Landing() {
  const [tentativa, setTentativa] = useState(0);
  const recurso = useRecurso(async () => {
    const [loja, areas, avisos] = await Promise.all([
      api<Loja>("GET", "/api/public/loja"),
      api<{ areas: Area[] }>("GET", "/api/public/areas"),
      api<{ avisos: Aviso[] }>("GET", "/api/public/avisos"),
    ]);
    return { loja, areas: areas.areas, avisos: avisos.avisos };
  }, [tentativa]);

  return (
    <div class="casca">
      <header style={{ paddingTop: 12 }}>
        <p class="marca">facin</p>
        <p class="kicker">Condomínio</p>
        <p class="login-lead">Chamados, avisos e reservas de áreas comuns, no celular.</p>
      </header>
      <a href="/pedido" class="btn-primary" style={{ textDecoration: "none", margin: "8px 0 20px" }}>
        Abrir chamado ou reservar
      </a>
      <FichaPublica
        loja={recurso.data?.loja ?? null}
        areas={recurso.data?.areas ?? []}
        avisos={recurso.data?.avisos ?? []}
        carregando={recurso.carregando}
        erro={recurso.erro ? mensagemDeErro(new Error(recurso.erro)) : ""}
        onTentar={() => setTentativa((n) => n + 1)}
      />
      <footer class="rodape-publico">
        <a href="/privacidade">Política de Privacidade</a>
        {" · "}
        <a href="/painel">Painel do síndico</a>
      </footer>
    </div>
  );
}
