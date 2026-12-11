import { useState } from "preact/hooks";
import { api, mensagemDeErro } from "../api";
import { formatBRL } from "../lib/dinheiro";
import { DateInput, formatDateInput, parseDateInput } from "./date-input";
import { Cartao, Lista } from "./ui/cartao";
import { Campo, Tela } from "./ui/tela";

interface Relatorio {
  chamadosPorCategoria: Array<{ categoria: string; total: number }>;
  horasMediasAteResolucao: number | null;
  reservasPorArea: Array<{ area: string; total: number }>;
  taxasRecebidas: number;
}

const CATEGORIA: Record<string, string> = {
  manutencao: "Manutenção",
  limpeza: "Limpeza",
  seguranca: "Segurança",
  barulho: "Barulho",
  outro: "Outro",
};

function inicioDoMes(): string {
  const agora = new Date();
  return `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, "0")}-01`;
}

export function AssembleiaView(props: { onPlano: () => void }) {
  const [de, setDe] = useState(formatDateInput(inicioDoMes()));
  const [ate, setAte] = useState(formatDateInput(new Date().toISOString().slice(0, 10)));
  const [dados, setDados] = useState<Relatorio | null>(null);
  const [erro, setErro] = useState("");
  const [travado, setTravado] = useState(false);
  const [carregando, setCarregando] = useState(false);

  async function ver() {
    const inicio = parseDateInput(de);
    const fim = parseDateInput(ate);
    if (!inicio || !fim) {
      setErro("Informe as duas datas.");
      return;
    }
    setErro("");
    setTravado(false);
    setCarregando(true);
    try {
      const relatorio = await api<Relatorio>("GET", `/api/owner/relatorio?de=${inicio}&ate=${fim}`);
      setDados(relatorio);
    } catch (e) {
      const msg = mensagemDeErro(e);
      setDados(null);
      if (msg.includes("plano pago")) setTravado(true);
      else setErro(msg);
    } finally {
      setCarregando(false);
    }
  }

  return (
    <Tela titulo="Assembleia" subtitulo="O que foi pedido, o que foi resolvido e o que entrou de taxa no período.">
      <div class="card">
        <div class="duas">
          <Campo id="de" rotulo="De">
            <DateInput id="de" value={de} onChange={setDe} />
          </Campo>
          <Campo id="ate" rotulo="Até">
            <DateInput id="ate" value={ate} onChange={setAte} />
          </Campo>
        </div>
        <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={carregando} onClick={ver}>
          {carregando ? "Montando..." : "Montar prestação"}
        </button>
      </div>
      {erro && <p class="aviso-erro">{erro}</p>}
      {travado && (
        <div class="card">
          <p class="titulo-item">Prestação do período</p>
          <p class="meta">Isso faz parte do plano pago. No grátis o dia a dia segue inteiro: chamado, aviso, reserva e caixa do dia.</p>
          <button type="button" class="btn-secondary" style={{ marginTop: 12 }} onClick={props.onPlano}>Ver o plano</button>
        </div>
      )}
      {dados && (
        <div>
          <Cartao>
            <p class="titulo-item">Tempo até resolver</p>
            <p class="font-mono" style={{ margin: "8px 0 0", fontSize: 28, fontWeight: 700 }}>
              {dados.horasMediasAteResolucao == null ? "Sem resolução no período" : `${dados.horasMediasAteResolucao} h`}
            </p>
          </Cartao>
          <h2 class="secao">Chamados por categoria</h2>
          {dados.chamadosPorCategoria.length === 0 ? <p class="meta">Nenhum chamado neste período.</p> : (
            <Lista>
              {dados.chamadosPorCategoria.map((item) => (
                <Cartao key={item.categoria}>
                  <div class="linha">
                    <span>{CATEGORIA[item.categoria] ?? item.categoria}</span>
                    <span class="font-mono" style={{ fontWeight: 700 }}>{item.total}</span>
                  </div>
                </Cartao>
              ))}
            </Lista>
          )}
          <h2 class="secao">Reservas por área</h2>
          {dados.reservasPorArea.length === 0 ? <p class="meta">Nenhuma reserva neste período.</p> : (
            <Lista>
              {dados.reservasPorArea.map((item) => (
                <Cartao key={item.area}>
                  <div class="linha">
                    <span>{item.area}</span>
                    <span class="font-mono" style={{ fontWeight: 700 }}>{item.total}</span>
                  </div>
                </Cartao>
              ))}
            </Lista>
          )}
          <h2 class="secao">Taxas recebidas</h2>
          <Cartao>
            <p class="font-mono" style={{ margin: 0, fontSize: 28, fontWeight: 700 }}>{formatBRL(dados.taxasRecebidas)}</p>
            <p class="meta">Entradas do caixa no período.</p>
          </Cartao>
        </div>
      )}
    </Tela>
  );
}
