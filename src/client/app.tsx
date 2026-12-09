/** Painel do síndico — hoje, chamados, reservas e caixa (4 abas). */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken, type Reserva, type Chamado, type Morador, type Aviso, type FilaItem } from "./api";
import { LoginView } from "./components/login-view";
import { SettingsView } from "./components/settings-view";
import { MessagesView } from "./components/messages-view";
import { DateInput, parseDateInput, formatDateInput } from "./components/date-input";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function hojeISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function statusReserva(status: string) {
  switch (status) {
    case "pendente": return { bg: "#FBF0D9", color: "#78440A", label: "Pendente" };
    case "aprovada": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Aprovada" };
    case "concluida": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Concluída" };
    case "recusada": return { bg: "#FBE6E4", color: "#8B1D1D", label: "Recusada" };
    case "cancelada": return { bg: "#FBE6E4", color: "#8B1D1D", label: "Cancelada" };
    default: return { bg: "#E7E2D7", color: "#4A4640", label: status };
  }
}

function statusChamado(status: string) {
  switch (status) {
    case "aberto": return { bg: "#FBF0D9", color: "#78440A", label: "Aberto" };
    case "em_andamento": return { bg: "#FBF0D9", color: "#78440A", label: "Em andamento" };
    case "resolvido": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Resolvido" };
    case "fechado": return { bg: "#E7E2D7", color: "#4A4640", label: "Fechado" };
    default: return { bg: "#E7E2D7", color: "#4A4640", label: status };
  }
}

const CAT: Record<string, string> = {
  manutencao: "Manutenção", limpeza: "Limpeza", seguranca: "Segurança", barulho: "Barulho", outro: "Outro",
};

type Aba = "hoje" | "chamados" | "reservas" | "caixa" | "mensagens" | "config" | "avisos" | "moradores";

export function App() {
  const [logado, setLogado] = useState(false);
  const [checando, setChecando] = useState(true);
  const [aba, setAba] = useState<Aba>("hoje");

  useEffect(() => {
    const token = getToken();
    if (!token) {
      api<{ hasPin: boolean; accessConfigured?: boolean }>("GET", "/api/owner/status")
        .then((s) => {
          if (!s.hasPin && !s.accessConfigured) setLogado(true);
          setChecando(false);
        })
        .catch(() => setChecando(false));
    } else {
      setLogado(true);
      setChecando(false);
    }
  }, []);

  if (checando) return <p style={{ padding: 20, color: "#57534C" }}>Carregando...</p>;
  if (!logado) return <LoginView onLogin={() => setLogado(true)} />;

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px 20px 96px", minHeight: "100dvh" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 0", flexWrap: "wrap", gap: 8 }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 24, color: "#12663D" }}>facin</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("avisos")}>Avisos</button>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("moradores")}>Moradores</button>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("mensagens")}>Mensagens</button>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("config")}>Ajustes</button>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => { setToken(null); setLogado(false); }}>Sair</button>
        </div>
      </header>

      {aba === "hoje" && <Hoje />}
      {aba === "chamados" && <ChamadosTab />}
      {aba === "reservas" && <ReservasTab />}
      {aba === "caixa" && <CaixaTab />}
      {aba === "avisos" && <AvisosTab />}
      {aba === "moradores" && <MoradoresTab />}
      {aba === "mensagens" && <MessagesView />}
      {aba === "config" && <SettingsView />}

      <nav style={{
        position: "fixed", left: 0, right: 0, bottom: 0, background: "#FAF8F4",
        borderTop: "1px solid #D4CEC2", display: "flex", zIndex: 10, maxWidth: 480, margin: "0 auto",
      }}>
        {(["hoje", "chamados", "reservas", "caixa"] as Aba[]).map((t) => (
          <button
            key={t}
            style={{
              flex: 1, height: 64, border: "none", cursor: "pointer", minWidth: 48,
              background: "none", color: aba === t ? "#12663D" : "#57534C",
              fontWeight: aba === t ? 700 : 500, fontSize: 14,
            }}
            onClick={() => setAba(t)}
          >
            {t === "hoje" && "Hoje"}
            {t === "chamados" && "Chamados"}
            {t === "reservas" && "Reservas"}
            {t === "caixa" && "Caixa"}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Hoje() {
  const [data, setData] = useState(hojeISO());
  const [resumo, setResumo] = useState<null | {
    chamados_abertos: number; reservas_do_dia: number; caixa: number; proximas_reservas: Reserva[];
  }>(null);
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [erro, setErro] = useState("");

  async function carregar(d: string) {
    try {
      const r = await api<typeof resumo & object>("GET", `/api/owner/resumo?data=${d}`);
      setResumo(r);
      const f = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
      setFila(f.fila);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Dia organizado</h1>
      <div style={{ marginBottom: 16 }}>
        <DateInput value={formatDateInput(data)} onChange={(v) => { const iso = parseDateInput(v); if (iso) setData(iso); }} />
      </div>
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
      {resumo && (
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{resumo.chamados_abertos}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>chamados abertos</p>
          </div>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{resumo.reservas_do_dia}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>reservas no dia</p>
          </div>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{formatBRL(resumo.caixa)}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>caixa</p>
          </div>
        </div>
      )}

      <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Reservas do dia</h2>
      {resumo?.proximas_reservas.length === 0 && <p style={{ color: "#57534C" }}>Nenhuma reserva neste dia.</p>}
      {resumo?.proximas_reservas.map((r) => {
        const pill = statusReserva(r.status);
        return (
          <div key={r.id} class="card" style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{r.morador_name}</p>
              <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
            </div>
            <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>{r.area_name}</p>
            <p class="font-mono" style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {r.start_time} às {r.end_time} · Bloco {r.morador_bloco} apto {r.morador_apartamento}
            </p>
          </div>
        );
      })}

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Fila do WhatsApp</h2>
      {fila.filter((f) => f.status === "pendente").length === 0 && (
        <p style={{ color: "#57534C" }}>Nada para enviar agora.</p>
      )}
      {fila.filter((f) => f.status === "pendente").map((f) => (
        <div key={f.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{f.morador_name} — {f.identifier}</p>
          <p style={{ margin: "6px 0", color: "#4A4640", fontSize: 14 }}>{f.mensagem}</p>
          <div style={{ display: "flex", gap: 8 }}>
            {f.whatsapp_link && (
              <a href={f.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44, flex: 1 }}>
                Enviar no WhatsApp
              </a>
            )}
            <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={async () => {
              await api("POST", `/api/lembretes/${f.id}/enviado`);
              await carregar(data);
            }}>
              Marcar enviado
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function ChamadosTab() {
  const [chamados, setChamados] = useState<Chamado[]>([]);
  const [erro, setErro] = useState("");
  const [resposta, setResposta] = useState<Record<number, string>>({});

  async function carregar() {
    try {
      const d = await api<{ chamados: Chamado[] }>("GET", "/api/owner/chamados");
      setChamados(d.chamados);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function mudar(id: number, status: string) {
    try {
      await api("PATCH", `/api/owner/chamados/${id}/status`, { status, resposta: resposta[id] ?? "" });
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Chamados</h1>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      {chamados.map((c) => {
        const pill = statusChamado(c.status);
        return (
          <div key={c.id} class="card" style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{c.identifier} · {CAT[c.categoria] ?? c.categoria}</p>
              <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
            </div>
            <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>{c.descricao}</p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>
              {c.morador_name} · Bloco {c.bloco} apto {c.apartamento}
            </p>
            {(c.status === "aberto" || c.status === "em_andamento") && (
              <div style={{ marginTop: 12 }}>
                <label class="label">Resposta</label>
                <input class="field" value={resposta[c.id] ?? c.resposta} onInput={(e) => setResposta({ ...resposta, [c.id]: (e.target as HTMLInputElement).value })} />
                <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                  {c.status === "aberto" && (
                    <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudar(c.id, "em_andamento")}>Em andamento</button>
                  )}
                  {c.status === "em_andamento" && (
                    <button class="btn-primary" style={{ height: 44, flex: 1 }} onClick={() => mudar(c.id, "resolvido")}>Resolver</button>
                  )}
                  <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudar(c.id, "fechado")}>Fechar</button>
                </div>
              </div>
            )}
            {c.status === "resolvido" && (
              <button class="btn-secondary" style={{ height: 44, marginTop: 12 }} onClick={() => mudar(c.id, "fechado")}>Fechar</button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ReservasTab() {
  const [reservas, setReservas] = useState<Reserva[]>([]);
  const [erro, setErro] = useState("");

  async function carregar() {
    try {
      const d = await api<{ reservas: Reserva[] }>("GET", "/api/owner/reservas");
      setReservas(d.reservas);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function mudar(id: number, status: string) {
    try {
      await api("PATCH", `/api/owner/reservas/${id}/status`, { status });
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function confirmarTaxa(id: number) {
    try {
      await api("POST", `/api/owner/reservas/${id}/taxa-confirmada`, { forma_pagamento: "pix" });
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Reservas</h1>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      {reservas.map((r) => {
        const pill = statusReserva(r.status);
        return (
          <div key={r.id} class="card" style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{r.identifier}</p>
              <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
            </div>
            <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
              {r.area_name} · {r.morador_name}
            </p>
            <p class="font-mono" style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {formatDateInput(r.scheduled_date)} · {r.start_time} às {r.end_time}
            </p>
            {r.taxa > 0 && (
              <p style={{ margin: "8px 0 0", fontSize: 14, color: r.taxa_status === "confirmado" ? "#0D4F2F" : "#78440A" }}>
                Taxa {formatBRL(r.taxa)} · {r.taxa_status === "confirmado" ? "confirmada" : "pendente"}
                {r.taxa_status === "pendente" && (
                  <button
                    style={{ background: "none", border: "none", color: "#78440A", fontWeight: 700, marginLeft: 8, cursor: "pointer" }}
                    onClick={() => confirmarTaxa(r.id)}
                  >
                    Confirmar Pix
                  </button>
                )}
              </p>
            )}
            <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
              {r.status === "pendente" && (
                <>
                  <button class="btn-primary" style={{ height: 44, flex: 1 }} onClick={() => mudar(r.id, "aprovada")}>Aprovar</button>
                  <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudar(r.id, "recusada")}>Recusar</button>
                </>
              )}
              {r.status === "aprovada" && (
                <>
                  <button class="btn-primary" style={{ height: 44, flex: 1 }} onClick={() => mudar(r.id, "concluida")}>Concluir</button>
                  <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudar(r.id, "cancelada")}>Cancelar</button>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function CaixaTab() {
  const [data, setData] = useState(hojeISO());
  const [caixa, setCaixa] = useState<null | {
    total: number; entradas: number; saidas: number; por_forma: Record<string, number>;
    movimentos: Array<{ id: number; tipo: string; valor: number; forma_pagamento: string; descricao: string }>;
  }>(null);
  const [novo, setNovo] = useState({ tipo: "entrada", valor: 0, forma_pagamento: "pix", descricao: "" });
  const [erro, setErro] = useState("");

  async function carregar(d: string) {
    try {
      setCaixa(await api("GET", `/api/owner/caixa?data=${d}`));
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  async function lancar() {
    try {
      await api("POST", "/api/owner/caixa", { ...novo, data });
      setNovo({ tipo: "entrada", valor: 0, forma_pagamento: "pix", descricao: "" });
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Caixa fechado</h1>
      <div style={{ marginBottom: 16 }}>
        <DateInput value={formatDateInput(data)} onChange={(v) => { const iso = parseDateInput(v); if (iso) setData(iso); }} />
      </div>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      {caixa && (
        <div>
          <div class="card" style={{ textAlign: "center", marginBottom: 12 }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 32, fontWeight: 700 }}>{formatBRL(caixa.total)}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>
              entradas {formatBRL(caixa.entradas)} · saídas {formatBRL(caixa.saidas)}
            </p>
          </div>
          <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Por forma de pagamento</h2>
          {Object.keys(caixa.por_forma).length === 0 && <p style={{ color: "#57534C" }}>Nenhuma entrada neste dia.</p>}
          {Object.entries(caixa.por_forma).map(([forma, valor]) => (
            <div key={forma} class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
              <span style={{ textTransform: "capitalize" }}>{forma}</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(valor)}</span>
            </div>
          ))}
          <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Lançamento avulso</h2>
          <div class="card">
            <label class="label">Tipo</label>
            <select class="field" value={novo.tipo} onChange={(e) => setNovo({ ...novo, tipo: (e.target as HTMLSelectElement).value })}>
              <option value="entrada">Entrada</option>
              <option value="saida">Saída</option>
            </select>
            <div style={{ marginTop: 12 }}>
              <label class="label">Valor (R$)</label>
              <input class="field" type="number" value={novo.valor} onInput={(e) => setNovo({ ...novo, valor: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div style={{ marginTop: 12 }}>
              <label class="label">Forma</label>
              <select class="field" value={novo.forma_pagamento} onChange={(e) => setNovo({ ...novo, forma_pagamento: (e.target as HTMLSelectElement).value })}>
                <option value="pix">Pix</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="cartao">Cartão</option>
              </select>
            </div>
            <div style={{ marginTop: 12 }}>
              <label class="label">Descrição</label>
              <input class="field" value={novo.descricao} onInput={(e) => setNovo({ ...novo, descricao: (e.target as HTMLInputElement).value })} />
            </div>
            <button class="btn-secondary" style={{ marginTop: 12 }} disabled={!novo.descricao || !(novo.valor > 0)} onClick={lancar}>
              Lançar
            </button>
          </div>
          <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Movimentos</h2>
          {caixa.movimentos.map((m) => (
            <div key={m.id} class="card" style={{ marginBottom: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>{m.descricao}</span>
                <span class="font-mono" style={{ fontWeight: 700, color: m.tipo === "saida" ? "#8B1D1D" : "#0D4F2F" }}>
                  {m.tipo === "saida" ? "-" : "+"}{formatBRL(m.valor)}
                </span>
              </div>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>{m.forma_pagamento}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function AvisosTab() {
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [fixado, setFixado] = useState(false);
  const [erro, setErro] = useState("");

  async function carregar() {
    const d = await api<{ avisos: Aviso[] }>("GET", "/api/owner/avisos");
    setAvisos(d.avisos);
  }

  useEffect(() => { carregar().catch((e) => setErro(e.message)); }, []);

  async function criar() {
    try {
      await api("POST", "/api/owner/avisos", { titulo, texto, fixado });
      setTitulo("");
      setTexto("");
      setFixado(false);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Avisos</h1>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      <div class="card" style={{ marginBottom: 16 }}>
        <label class="label">Título</label>
        <input class="field" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
        <div style={{ marginTop: 12 }}>
          <label class="label">Texto</label>
          <textarea class="field" style={{ height: 100, padding: 16, resize: "vertical" }} value={texto} onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)} />
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, fontSize: 14 }}>
          <input type="checkbox" checked={fixado} onChange={(e) => setFixado((e.target as HTMLInputElement).checked)} />
          Fixar no topo
        </label>
        <button class="btn-primary" style={{ marginTop: 12 }} disabled={!titulo || !texto} onClick={criar}>Publicar aviso</button>
      </div>
      {avisos.map((a) => (
        <div key={a.id} class="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{a.titulo}</p>
            {a.fixado === 1 && <span class="pill" style={{ background: "#E3F1EA", color: "#0D4F2F" }}>Fixado</span>}
          </div>
          <p style={{ margin: "8px 0 0", color: "#4A4640", fontSize: 14 }}>{a.texto}</p>
          <button
            style={{ background: "none", border: "none", color: "#8B1D1D", fontWeight: 600, marginTop: 8, cursor: "pointer", padding: 0 }}
            onClick={async () => { await api("DELETE", `/api/owner/avisos/${a.id}`); await carregar(); }}
          >
            Remover
          </button>
        </div>
      ))}
    </div>
  );
}

function MoradoresTab() {
  const [moradores, setMoradores] = useState<Morador[]>([]);
  const [erro, setErro] = useState("");

  useEffect(() => {
    api<{ moradores: Morador[] }>("GET", "/api/owner/moradores")
      .then((d) => setMoradores(d.moradores))
      .catch((e) => setErro(e.message));
  }, []);

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Moradores</h1>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      {moradores.map((m) => (
        <div key={m.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{m.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
            Bloco {m.bloco} apto {m.apartamento} · {m.phone}
          </p>
          {m.nao_receber_whatsapp === 1 && (
            <span class="pill" style={{ background: "#E7E2D7", color: "#4A4640", marginTop: 8 }}>Sem WhatsApp</span>
          )}
          <button
            style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, marginTop: 8, cursor: "pointer", padding: 0 }}
            onClick={async () => {
              await api("POST", `/api/owner/moradores/${m.id}/opt-out`, {
                nao_receber_whatsapp: m.nao_receber_whatsapp !== 1,
              });
              const d = await api<{ moradores: Morador[] }>("GET", "/api/owner/moradores");
              setMoradores(d.moradores);
            }}
          >
            {m.nao_receber_whatsapp === 1 ? "Reativar WhatsApp" : "Opt-out WhatsApp"}
          </button>
        </div>
      ))}
    </div>
  );
}
