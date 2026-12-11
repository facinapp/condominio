import { useState } from "preact/hooks";
import { api, mensagemDeErro, type CaixaDia } from "../api";
import { DateInput, formatDateInput, parseDateInput } from "./date-input";
import { formatBRL } from "../lib/dinheiro";
import { useRecurso } from "../lib/use-recurso";
import { Cartao, Lista } from "./ui/cartao";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { EstadoVazio } from "./ui/estado-vazio";
import { Campo, Tela } from "./ui/tela";

function FechamentoPeriodo() {
  const [de, setDe] = useState(formatDateInput(hojeISO().slice(0, 8) + "01"));
  const [ate, setAte] = useState(formatDateInput(hojeISO()));
  const [saldo, setSaldo] = useState<null | { entradas: number; saidas: number; saldo: number }>(null);
  const [erro, setErro] = useState("");
  const [travado, setTravado] = useState(false);

  async function ver() {
    const inicio = parseDateInput(de);
    const fim = parseDateInput(ate);
    if (!inicio || !fim) {
      setErro("Informe as duas datas.");
      return;
    }
    setErro("");
    setTravado(false);
    try {
      const periodo = await api<{ entradas: number; saidas: number; saldo: number }>(
        "GET",
        `/api/owner/caixa/periodo?de=${inicio}&ate=${fim}`,
      );
      setSaldo(periodo);
    } catch (e) {
      const msg = mensagemDeErro(e);
      setSaldo(null);
      if (msg.includes("plano pago")) setTravado(true);
      else setErro(msg);
    }
  }

  return (
    <div>
      <h2 class="secao">Fechamento do período</h2>
      <div class="card">
        <div class="duas">
          <Campo id="caixa-de" rotulo="De">
            <DateInput id="caixa-de" value={de} onChange={setDe} />
          </Campo>
          <Campo id="caixa-ate" rotulo="Até">
            <DateInput id="caixa-ate" value={ate} onChange={setAte} />
          </Campo>
        </div>
        <button type="button" class="btn-secondary" style={{ marginTop: 12 }} onClick={ver}>Ver o período</button>
        {erro && <p class="aviso-erro">{erro}</p>}
        {travado && <p class="meta">O fechamento por período faz parte do plano pago. O caixa do dia continua aqui.</p>}
        {saldo && (
          <p class="meta">
            Entradas {formatBRL(saldo.entradas)} · saídas {formatBRL(saldo.saidas)} · saldo {formatBRL(saldo.saldo)}
          </p>
        )}
      </div>
    </div>
  );
}

function hojeISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function CaixaView() {
  const [data, setData] = useState(hojeISO());
  const [tipo, setTipo] = useState("entrada");
  const [valor, setValor] = useState("");
  const [forma, setForma] = useState("pix");
  const [descricao, setDescricao] = useState("");
  const [erroAcao, setErroAcao] = useState("");
  const [salvando, setSalvando] = useState(false);
  const recurso = useRecurso(() => api<CaixaDia>("GET", `/api/owner/caixa?data=${data}`), [data]);

  async function lancar() {
    setErroAcao("");
    setSalvando(true);
    try {
      await api("POST", "/api/owner/caixa", {
        data,
        tipo,
        valor: Number(valor.replace(",", ".")),
        forma_pagamento: forma,
        descricao,
      });
      setValor("");
      setDescricao("");
      recurso.recarregar();
    } catch (e) {
      setErroAcao(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  const caixa = recurso.data;

  return (
    <Tela titulo="Caixa" subtitulo="Taxas das áreas e o que entrou ou saiu no dia.">
      <DateInput
        value={formatDateInput(data)}
        onChange={(valorData) => {
          const iso = parseDateInput(valorData);
          if (iso) setData(iso);
        }}
      />
      {recurso.carregando && <div style={{ marginTop: 16 }}><Esqueleto /></div>}
      {recurso.erro && <div style={{ marginTop: 16 }}><EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} /></div>}
      {caixa && (
        <div style={{ marginTop: 16 }}>
          <Cartao>
            <p class="font-mono" style={{ margin: 0, fontSize: 32, fontWeight: 700 }}>{formatBRL(caixa.total)}</p>
            <p class="meta">entradas {formatBRL(caixa.entradas)} · saídas {formatBRL(caixa.saidas)}</p>
          </Cartao>

          <h2 class="secao">Por forma de pagamento</h2>
          {Object.keys(caixa.por_forma).length === 0 ? (
            <EstadoVazio
              titulo="Nenhuma entrada neste dia"
              texto="Quando uma taxa for confirmada, o valor aparece separado por Pix, dinheiro ou cartão."
            />
          ) : (
            <Lista>
              {Object.entries(caixa.por_forma).map(([nome, quantia]) => (
                <Cartao key={nome}>
                  <div class="linha">
                    <span style={{ textTransform: "capitalize" }}>{nome}</span>
                    <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(quantia)}</span>
                  </div>
                </Cartao>
              ))}
            </Lista>
          )}

          <h2 class="secao">Lançar movimento</h2>
          <div class="card">
            <Campo id="tipo" rotulo="Tipo">
              <select id="tipo" class="field" value={tipo} onChange={(e) => setTipo((e.target as HTMLSelectElement).value)}>
                <option value="entrada">Entrada</option>
                <option value="saida">Saída</option>
              </select>
            </Campo>
            <Campo id="valor" rotulo="Valor (R$)">
              <input id="valor" class="field" inputMode="decimal" value={valor} onInput={(e) => setValor((e.target as HTMLInputElement).value)} />
            </Campo>
            <Campo id="forma" rotulo="Forma">
              <select id="forma" class="field" value={forma} onChange={(e) => setForma((e.target as HTMLSelectElement).value)}>
                <option value="pix">Pix</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="cartao">Cartão</option>
              </select>
            </Campo>
            <Campo id="desc" rotulo="Descrição">
              <input id="desc" class="field" value={descricao} onInput={(e) => setDescricao((e.target as HTMLInputElement).value)} />
            </Campo>
            {erroAcao && <p class="aviso-erro">{erroAcao}</p>}
            <button
              type="button"
              class="btn-secondary"
              style={{ marginTop: 16 }}
              disabled={salvando || !descricao.trim() || !(Number(valor.replace(",", ".")) > 0)}
              onClick={lancar}
            >
              {salvando ? "Lançando..." : "Lançar"}
            </button>
          </div>

          <FechamentoPeriodo />

          <h2 class="secao">Movimentos</h2>
          {caixa.movimentos.length === 0 ? (
            <EstadoVazio
              titulo="Dia sem movimentos"
              texto="Taxas confirmadas e lançamentos avulsos ficam listados aqui."
            />
          ) : (
            <Lista>
              {caixa.movimentos.map((movimento) => (
                <Cartao key={movimento.id}>
                  <div class="linha">
                    <span>{movimento.descricao}</span>
                    <span class="font-mono" style={{ fontWeight: 700, color: movimento.tipo === "saida" ? "#8B1D1D" : "#0D4F2F" }}>
                      {movimento.tipo === "saida" ? "-" : "+"}{formatBRL(movimento.valor)}
                    </span>
                  </div>
                  <p class="meta">{movimento.forma_pagamento}</p>
                </Cartao>
              ))}
            </Lista>
          )}
        </div>
      )}
    </Tela>
  );
}
