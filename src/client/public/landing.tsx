/** Landing do condomínio — avisos e entrada para o pedido. */
import { useEffect, useState } from "preact/hooks";
import { api, type Area, type Aviso } from "../api";
import { formatISODateBR } from "../../shared/format";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function Landing() {
  const [nome, setNome] = useState("Condomínio Piloto");
  const [areas, setAreas] = useState<Area[]>([]);
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [erro, setErro] = useState("");

  useEffect(() => {
    api<{ nome: string }>("GET", "/api/public/loja")
      .then((d) => setNome(d.nome || "Condomínio Piloto"))
      .catch(() => {});
    api<{ areas: Area[] }>("GET", "/api/public/areas")
      .then((d) => setAreas(d.areas))
      .catch((e) => setErro(e.message));
    api<{ avisos: Aviso[] }>("GET", "/api/public/avisos")
      .then((d) => setAvisos(d.avisos))
      .catch(() => {});
  }, []);

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px", minHeight: "100dvh" }}>
      <header style={{ padding: "24px 0 8px" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 28, color: "#12663D", letterSpacing: "-0.02em" }}>facin</p>
        <h1 style={{ margin: "12px 0 8px", fontSize: 32, lineHeight: 1.15, letterSpacing: "-0.02em" }}>{nome}</h1>
        <p style={{ margin: 0, color: "#4A4640", fontSize: 17 }}>
          Chamados, avisos e reservas de áreas comuns. No celular, sem aplicativo.
        </p>
      </header>

      <a href="/pedido" class="btn-primary" style={{ textDecoration: "none", margin: "20px 0" }}>
        Abrir chamado ou reservar
      </a>

      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}

      <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Avisos</h2>
      {avisos.length === 0 && <p style={{ color: "#57534C" }}>Nenhum aviso no momento.</p>}
      {avisos.map((a) => (
        <div key={a.id} class="card" style={{ marginBottom: 12, borderColor: a.fixado ? "#12663D" : undefined }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{a.titulo}</p>
            {a.fixado === 1 && <span class="pill" style={{ background: "#E3F1EA", color: "#0D4F2F" }}>Fixado</span>}
          </div>
          <p style={{ margin: "8px 0 0", color: "#4A4640", fontSize: 15 }}>{a.texto}</p>
          <p class="font-mono" style={{ margin: "8px 0 0", color: "#57534C", fontSize: 13 }}>{formatISODateBR(a.data)}</p>
        </div>
      ))}

      <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Áreas comuns</h2>
      {areas.map((area) => (
        <div key={area.id} class="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <div>
              <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{area.name}</p>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{area.description}</p>
              <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>
                {area.duration_min} min por reserva
              </p>
            </div>
            <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap" }}>
              {area.taxa > 0 ? formatBRL(area.taxa) : "Sem taxa"}
            </p>
          </div>
        </div>
      ))}

      <footer style={{ marginTop: 32, paddingTop: 16, borderTop: "1px solid #D4CEC2", color: "#57534C", fontSize: 14 }}>
        <p style={{ margin: 0 }}>condominio.facin.app. Chamados, avisos e reservas.</p>
        <p style={{ margin: "8px 0 0" }}>
          <a href="/privacidade" style={{ color: "#12663D" }}>Política de Privacidade</a>
          {" · "}
          <a href="/painel" style={{ color: "#12663D" }}>Painel do síndico</a>
        </p>
      </footer>
    </div>
  );
}
