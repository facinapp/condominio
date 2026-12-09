/** Mensagens manuais do síndico — template com {nome} e wa.me. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";

export function MessagesView() {
  const [lista, setLista] = useState<Array<{ id: number; titulo: string; mensagem: string; envios: number; enviados: number }>>([]);
  const [titulo, setTitulo] = useState("");
  const [mensagem, setMensagem] = useState("Oi, {nome}. Aqui é da administração.");
  const [detalhe, setDetalhe] = useState<null | {
    id: number; titulo: string;
    envios: Array<{ id: number; morador_name: string; mensagem: string; whatsapp_link: string; status: string }>;
  }>(null);
  const [erro, setErro] = useState("");

  async function carregar() {
    try {
      const d = await api<{ mensagens: typeof lista }>("GET", "/api/mensagens");
      setLista(d.mensagens);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function criar() {
    setErro("");
    try {
      await api("POST", "/api/mensagens", { titulo, mensagem });
      setTitulo("");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function abrir(id: number) {
    try {
      const d = await api<typeof detalhe>("GET", `/api/mensagens/${id}`);
      setDetalhe(d);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function marcarEnviado(mensagemId: number, envioId: number) {
    await api("POST", `/api/mensagens/${mensagemId}/envios/${envioId}/enviado`);
    await abrir(mensagemId);
    await carregar();
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Mensagens</h1>
      <p style={{ color: "#57534C", margin: "0 0 16px" }}>
        Escreva com {"{nome}"}. Um toque abre o WhatsApp no seu celular.
      </p>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}

      <div class="card" style={{ marginBottom: 16 }}>
        <label class="label">Título</label>
        <input class="field" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
        <div style={{ marginTop: 12 }}>
          <label class="label">Mensagem</label>
          <textarea
            class="field"
            style={{ height: 100, padding: 16, resize: "vertical" }}
            value={mensagem}
            onInput={(e) => setMensagem((e.target as HTMLTextAreaElement).value)}
          />
        </div>
        <button class="btn-primary" style={{ marginTop: 12 }} disabled={!titulo || !mensagem} onClick={criar}>
          Criar para moradores
        </button>
      </div>

      {lista.map((m) => (
        <button
          key={m.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer" }}
          onClick={() => abrir(m.id)}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>{m.titulo}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
            {m.enviados}/{m.envios} enviados
          </p>
        </button>
      ))}

      {detalhe && (
        <div class="card" style={{ marginTop: 16 }}>
          <p style={{ margin: 0, fontWeight: 700 }}>{detalhe.titulo}</p>
          {detalhe.envios.map((e) => (
            <div key={e.id} style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid #D4CEC2" }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{e.morador_name}</p>
              <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>{e.mensagem}</p>
              {e.status !== "enviado" && e.whatsapp_link && (
                <div style={{ display: "flex", gap: 8 }}>
                  <a href={e.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44, flex: 1 }}>
                    Enviar no WhatsApp
                  </a>
                  <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => marcarEnviado(detalhe.id, e.id)}>
                    Marcar enviado
                  </button>
                </div>
              )}
              {e.status === "enviado" && <span class="pill" style={{ background: "#E3F1EA", color: "#0D4F2F" }}>Enviado</span>}
            </div>
          ))}
          <button
            style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, marginTop: 12, cursor: "pointer" }}
            onClick={() => setDetalhe(null)}
          >
            Fechar
          </button>
        </div>
      )}
    </div>
  );
}
