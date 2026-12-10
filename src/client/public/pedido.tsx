/** Pedido público em 3 passos — reserva de área ou abertura de chamado. */
import { useEffect, useState } from "preact/hooks";
import { api, type Area, type Categoria } from "../api";
import { formatPhoneBR, parseDateBR, isValidPhoneBR } from "../../shared/format";
import { DateInput } from "../components/date-input";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function tenantQuery(): string {
  const params = new URLSearchParams(window.location.search);
  const fromPath = window.location.pathname.startsWith("/p/")
    ? window.location.pathname.split("/")[2]
    : "";
  const tenant = params.get("tenant") || fromPath || "";
  return tenant ? `?tenant=${encodeURIComponent(tenant)}` : "";
}

type Modo = "escolha" | "reserva" | "chamado";

export function Pedido() {
  const q = tenantQuery();
  const [modo, setModo] = useState<Modo>("escolha");
  const [passo, setPasso] = useState(1);
  const [areas, setAreas] = useState<Area[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [horarios, setHorarios] = useState<Array<{ hora: string }>>([]);
  const [areaId, setAreaId] = useState(0);
  const [categoria, setCategoria] = useState("");
  const [data, setData] = useState("");
  const [hora, setHora] = useState("");
  const [descricao, setDescricao] = useState("");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [bloco, setBloco] = useState("");
  const [apartamento, setApartamento] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState<{ tipo: string; identifier: string; pix?: string; taxa?: number } | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    api<{ areas: Area[] }>("GET", `/api/public/areas${q}`).then((d) => setAreas(d.areas)).catch(() => {});
    api<{ categorias: Categoria[] }>("GET", `/api/public/categorias${q}`).then((d) => setCategorias(d.categorias)).catch(() => {});
  }, []);

  useEffect(() => {
    if (modo !== "reserva" || !areaId || !data) return;
    const iso = parseDateBR(data) || data;
    api<{ horarios: Array<{ hora: string }> }>("GET", `/api/public/disponibilidade${q}${q ? "&" : "?"}area_id=${areaId}&data=${iso}`)
      .then((d) => setHorarios(d.horarios))
      .catch(() => setHorarios([]));
  }, [modo, areaId, data]);

  async function enviarReserva() {
    setErro("");
    setEnviando(true);
    try {
      const iso = parseDateBR(data);
      if (!iso) { setErro("Data inválida."); setEnviando(false); return; }
      const r = await api<{ identifier: string; pix_payload?: string; taxa?: number }>("POST", `/api/public/reservas${q}`, {
        nome, telefone, bloco, apartamento, area_id: areaId, data: iso, hora,
      });
      setOk({ tipo: "reserva", identifier: r.identifier, pix: r.pix_payload, taxa: r.taxa });
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  async function enviarChamado() {
    setErro("");
    setEnviando(true);
    try {
      const r = await api<{ identifier: string }>("POST", `/api/public/chamados${q}`, {
        nome, telefone, bloco, apartamento, categoria, descricao,
      });
      setOk({ tipo: "chamado", identifier: r.identifier });
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  if (ok) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
        <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D" }}>facin</p>
        <h1 style={{ fontSize: 28 }}>Pedido registrado</h1>
        <p style={{ color: "#4A4640" }}>
          {ok.tipo === "reserva" ? "Sua reserva" : "Seu chamado"}{" "}
          <span class="font-mono" style={{ fontWeight: 700 }}>{ok.identifier}</span>{" "}
          foi enviado à administração.
        </p>
        {ok.taxa && ok.taxa > 0 && (
          <div class="card" style={{ marginTop: 16 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>Taxa da reserva: {formatBRL(ok.taxa)}</p>
            {ok.pix ? (
              <p style={{ margin: "8px 0 0", fontSize: 13, wordBreak: "break-all" }} class="font-mono">{ok.pix}</p>
            ) : (
              <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>
                A administração confirma o Pix depois. Sem chave Pix configurada neste piloto.
              </p>
            )}
          </div>
        )}
        <a href={q ? `/p/${new URLSearchParams(q.slice(1)).get("tenant")}` : "/"} class="btn-secondary" style={{ textDecoration: "none", marginTop: 20 }}>
          Voltar
        </a>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px", minHeight: "100dvh" }}>
      <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D", margin: "12px 0 4px" }}>facin</p>
      <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>
        {modo === "escolha" && "O que você precisa"}
        {modo === "reserva" && "Reservar área comum"}
        {modo === "chamado" && "Abrir chamado"}
      </h1>
      {erro && (
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
          {erro}
        </p>
      )}

      {modo === "escolha" && (
        <div>
          <button class="btn-primary" style={{ marginBottom: 12 }} onClick={() => { setModo("reserva"); setPasso(1); }}>
            Reservar área comum
          </button>
          <button class="btn-secondary" onClick={() => { setModo("chamado"); setPasso(1); }}>
            Abrir chamado
          </button>
        </div>
      )}

      {modo === "reserva" && passo === 1 && (
        <div>
          <p style={{ color: "#57534C", marginBottom: 16 }}>Passo 1 de 3. Escolha a área</p>
          {areas.map((a) => (
            <button
              key={a.id}
              class="card"
              style={{
                display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer",
                borderColor: areaId === a.id ? "#12663D" : undefined,
              }}
              onClick={() => setAreaId(a.id)}
            >
              <p style={{ margin: 0, fontWeight: 600 }}>{a.name}</p>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
                {a.description} · {a.taxa > 0 ? formatBRL(a.taxa) : "Sem taxa"}
              </p>
            </button>
          ))}
          <button class="btn-primary" disabled={!areaId} onClick={() => setPasso(2)}>Continuar</button>
          <button style={{ background: "none", border: "none", color: "#12663D", marginTop: 12, width: "100%", fontWeight: 600 }} onClick={() => setModo("escolha")}>Voltar</button>
        </div>
      )}

      {modo === "reserva" && passo === 2 && (
        <div>
          <p style={{ color: "#57534C", marginBottom: 16 }}>Passo 2 de 3. Data e horário</p>
          <label class="label">Data</label>
          <DateInput
            value={data}
            onChange={(v) => { setData(v); setHora(""); }}
          />
          <div style={{ marginTop: 16 }}>
            <label class="label">Horário</label>
            {horarios.length === 0 && data && <p style={{ color: "#57534C" }}>Nenhum horário livre neste dia.</p>}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {horarios.map((h) => (
                <button
                  key={h.hora}
                  class="btn-secondary"
                  style={{
                    width: "auto", height: 44, padding: "0 14px",
                    background: hora === h.hora ? "#E3F1EA" : undefined,
                    borderColor: hora === h.hora ? "#12663D" : undefined,
                  }}
                  onClick={() => setHora(h.hora)}
                >
                  <span class="font-mono">{h.hora}</span>
                </button>
              ))}
            </div>
          </div>
          <button class="btn-primary" style={{ marginTop: 20 }} disabled={!hora} onClick={() => setPasso(3)}>Continuar</button>
          <button style={{ background: "none", border: "none", color: "#12663D", marginTop: 12, width: "100%", fontWeight: 600 }} onClick={() => setPasso(1)}>Voltar</button>
        </div>
      )}

      {modo === "chamado" && passo === 1 && (
        <div>
          <p style={{ color: "#57534C", marginBottom: 16 }}>Passo 1 de 3. Escolha a categoria</p>
          {categorias.map((c) => (
            <button
              key={c.id}
              class="card"
              style={{
                display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer",
                borderColor: categoria === c.id ? "#12663D" : undefined,
              }}
              onClick={() => setCategoria(c.id)}
            >
              <p style={{ margin: 0, fontWeight: 600 }}>{c.label}</p>
            </button>
          ))}
          <button class="btn-primary" disabled={!categoria} onClick={() => setPasso(2)}>Continuar</button>
          <button style={{ background: "none", border: "none", color: "#12663D", marginTop: 12, width: "100%", fontWeight: 600 }} onClick={() => setModo("escolha")}>Voltar</button>
        </div>
      )}

      {modo === "chamado" && passo === 2 && (
        <div>
          <p style={{ color: "#57534C", marginBottom: 16 }}>Passo 2 de 3. Descreva o problema</p>
          <label class="label">Descrição</label>
          <textarea
            class="field"
            style={{ height: 120, padding: 16, resize: "vertical" }}
            value={descricao}
            onInput={(e) => setDescricao((e.target as HTMLTextAreaElement).value)}
            placeholder="Ex.: vazamento no cano da área de serviço"
          />
          <button class="btn-primary" style={{ marginTop: 20 }} disabled={descricao.trim().length < 5} onClick={() => setPasso(3)}>Continuar</button>
          <button style={{ background: "none", border: "none", color: "#12663D", marginTop: 12, width: "100%", fontWeight: 600 }} onClick={() => setPasso(1)}>Voltar</button>
        </div>
      )}

      {passo === 3 && (
        <div>
          <p style={{ color: "#57534C", marginBottom: 16 }}>Passo 3 de 3. Seus dados</p>
          <label class="label">Nome</label>
          <input class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          <div style={{ marginTop: 12 }}>
            <label class="label">Telefone com DDD</label>
            <input
              class="field"
              inputMode="tel"
              value={telefone}
              onInput={(e) => setTelefone(formatPhoneBR((e.target as HTMLInputElement).value))}
              placeholder="(81) 99999-0000"
            />
          </div>
          <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
            <div style={{ flex: 1 }}>
              <label class="label">Bloco</label>
              <input class="field" value={bloco} onInput={(e) => setBloco((e.target as HTMLInputElement).value)} />
            </div>
            <div style={{ flex: 1 }}>
              <label class="label">Apartamento</label>
              <input class="field" value={apartamento} onInput={(e) => setApartamento((e.target as HTMLInputElement).value)} />
            </div>
          </div>
          <button
            class="btn-primary"
            style={{ marginTop: 20 }}
            disabled={enviando || nome.length < 2 || !isValidPhoneBR(telefone) || !bloco || !apartamento}
            onClick={() => modo === "reserva" ? enviarReserva() : enviarChamado()}
          >
            {enviando ? "Enviando..." : modo === "reserva" ? "Pedir reserva" : "Abrir chamado"}
          </button>
          <button style={{ background: "none", border: "none", color: "#12663D", marginTop: 12, width: "100%", fontWeight: 600 }} onClick={() => setPasso(2)}>Voltar</button>
        </div>
      )}
    </div>
  );
}
