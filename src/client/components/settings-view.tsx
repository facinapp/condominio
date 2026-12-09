/** Ajustes — áreas, taxas, expediente e slug. */
import { useEffect, useState } from "preact/hooks";
import { api, type Area } from "../api";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function SettingsView() {
  const [nome, setNome] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [endereco, setEndereco] = useState("");
  const [antecedencia, setAntecedencia] = useState(60);
  const [intervalo, setIntervalo] = useState(60);
  const [areas, setAreas] = useState<Area[]>([]);
  const [novaArea, setNovaArea] = useState({ name: "", description: "", taxa: 0, duration_min: 120 });
  const [slug, setSlug] = useState("");
  const [tenant, setTenant] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");

  async function carregar() {
    try {
      const s = await api<{
        nome: string; whatsapp: string; endereco: string;
        antecedencia_minima_min: number; intervalo_min: number; tenant: string;
      }>("GET", "/api/settings");
      setNome(s.nome);
      setWhatsapp(s.whatsapp);
      setEndereco(s.endereco);
      setAntecedencia(s.antecedencia_minima_min);
      setIntervalo(s.intervalo_min);
      setTenant(s.tenant);
      setSlug(s.tenant === "default" ? "" : s.tenant);
      const a = await api<{ areas_comuns: Area[] }>("GET", "/api/owner/areas");
      setAreas(a.areas_comuns);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function salvar() {
    setErro("");
    setOk("");
    try {
      await api("PUT", "/api/settings", {
        nome, whatsapp, endereco,
        antecedencia_minima_min: antecedencia,
        intervalo_min: intervalo,
      });
      setOk("Configurações salvas.");
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function criarArea() {
    setErro("");
    try {
      await api("POST", "/api/owner/areas", { ...novaArea, ativo: 1 });
      setNovaArea({ name: "", description: "", taxa: 0, duration_min: 120 });
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function trocarSlug() {
    setErro("");
    setOk("");
    try {
      const r = await api<{ tenant: string }>("POST", "/api/auth/slug", { slug });
      setTenant(r.tenant);
      setOk(`Endereço público: /p/${r.tenant}`);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Ajustes</h1>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      {ok && <p style={{ color: "#0D4F2F", background: "#E3F1EA", borderRadius: 12, padding: 12 }}>{ok}</p>}

      <label class="label">Nome do condomínio</label>
      <input class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
      <div style={{ marginTop: 12 }}>
        <label class="label">WhatsApp da administração</label>
        <input class="field" value={whatsapp} onInput={(e) => setWhatsapp((e.target as HTMLInputElement).value)} placeholder="Piloto — sem número real" />
      </div>
      <div style={{ marginTop: 12 }}>
        <label class="label">Endereço</label>
        <input class="field" value={endereco} onInput={(e) => setEndereco((e.target as HTMLInputElement).value)} />
      </div>
      <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
        <div style={{ flex: 1 }}>
          <label class="label">Antecedência (min)</label>
          <input class="field" type="number" value={antecedencia} onInput={(e) => setAntecedencia(Number((e.target as HTMLInputElement).value))} />
        </div>
        <div style={{ flex: 1 }}>
          <label class="label">Intervalo (min)</label>
          <input class="field" type="number" value={intervalo} onInput={(e) => setIntervalo(Number((e.target as HTMLInputElement).value))} />
        </div>
      </div>
      <button class="btn-primary" style={{ marginTop: 16 }} onClick={salvar}>Salvar</button>

      <h2 style={{ fontSize: 18, margin: "28px 0 12px" }}>Áreas comuns</h2>
      {areas.map((a) => (
        <div key={a.id} class="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{a.name}</p>
            <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{a.taxa > 0 ? formatBRL(a.taxa) : "Sem taxa"}</p>
          </div>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{a.duration_min} min</p>
        </div>
      ))}
      <div class="card">
        <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Nova área</p>
        <label class="label">Nome</label>
        <input class="field" value={novaArea.name} onInput={(e) => setNovaArea({ ...novaArea, name: (e.target as HTMLInputElement).value })} />
        <div style={{ marginTop: 12 }}>
          <label class="label">Descrição</label>
          <input class="field" value={novaArea.description} onInput={(e) => setNovaArea({ ...novaArea, description: (e.target as HTMLInputElement).value })} />
        </div>
        <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
          <div style={{ flex: 1 }}>
            <label class="label">Taxa (R$)</label>
            <input class="field" type="number" value={novaArea.taxa} onInput={(e) => setNovaArea({ ...novaArea, taxa: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label">Duração (min)</label>
            <input class="field" type="number" value={novaArea.duration_min} onInput={(e) => setNovaArea({ ...novaArea, duration_min: Number((e.target as HTMLInputElement).value) })} />
          </div>
        </div>
        <button class="btn-secondary" style={{ marginTop: 16 }} disabled={!novaArea.name} onClick={criarArea}>Criar área</button>
      </div>

      <h2 style={{ fontSize: 18, margin: "28px 0 12px" }}>Endereço público</h2>
      <p style={{ color: "#57534C", fontSize: 14 }}>Atual: /p/{tenant}</p>
      <label class="label">Slug</label>
      <input class="field" value={slug} onInput={(e) => setSlug((e.target as HTMLInputElement).value.toLowerCase())} placeholder="residencial-palmeiras" />
      <button class="btn-secondary" style={{ marginTop: 12 }} disabled={!slug || slug === tenant} onClick={trocarSlug}>
        Trocar slug
      </button>
    </div>
  );
}
