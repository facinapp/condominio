import { useEffect, useState } from "preact/hooks";
import { api, mensagemDeErro, setToken, type DiaHorario } from "../api";
import { DIAS_CURTOS } from "../lib/horarios";
import { useRecurso } from "../lib/use-recurso";
import { Esqueleto } from "./ui/esqueleto";
import { EstadoErro } from "./ui/estado-erro";
import { Campo, Tela } from "./ui/tela";

interface Ajustes {
  nome: string;
  whatsapp: string;
  endereco: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Record<string, DiaHorario>;
  pix_chave?: string;
  pix_nome?: string;
  pix_cidade?: string;
  tenant: string;
  dias_semana?: string[];
}

export function SettingsView() {
  const recurso = useRecurso(() => api<Ajustes>("GET", "/api/settings"), []);
  const [nome, setNome] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [endereco, setEndereco] = useState("");
  const [antecedencia, setAntecedencia] = useState(60);
  const [intervalo, setIntervalo] = useState(60);
  const [horarios, setHorarios] = useState<Record<string, DiaHorario>>({});
  const [pixChave, setPixChave] = useState("");
  const [pixNome, setPixNome] = useState("");
  const [pixCidade, setPixCidade] = useState("");
  const [slug, setSlug] = useState("");
  const [tenant, setTenant] = useState("");
  const [pronto, setPronto] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (recurso.data && !pronto) {
      setNome(recurso.data.nome);
      setWhatsapp(recurso.data.whatsapp);
      setEndereco(recurso.data.endereco);
      setAntecedencia(recurso.data.antecedencia_minima_min);
      setIntervalo(recurso.data.intervalo_min);
      setHorarios(recurso.data.horarios);
      setPixChave(recurso.data.pix_chave ?? "");
      setPixNome(recurso.data.pix_nome ?? "");
      setPixCidade(recurso.data.pix_cidade ?? "");
      setTenant(recurso.data.tenant);
      setSlug(recurso.data.tenant === "default" ? "" : recurso.data.tenant);
    }
  }, [recurso.data, pronto]);

  function mudarDia(indice: number, patch: Partial<DiaHorario>) {
    setPronto(true);
    setHorarios((atual) => ({
      ...atual,
      [String(indice)]: { ...atual[String(indice)], ...patch },
    }));
  }

  async function salvar() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("PUT", "/api/settings", {
        nome,
        whatsapp,
        endereco,
        antecedencia_minima_min: antecedencia,
        intervalo_min: intervalo,
        horarios,
        pix_chave: pixChave.trim(),
        pix_nome: pixNome.trim(),
        pix_cidade: pixCidade.trim(),
      });
      setOk("Ajustes salvos.");
      recurso.recarregar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  async function trocarEndereco() {
    setErro("");
    setOk("");
    try {
      const resposta = await api<{ tenant: string; token?: string }>("POST", "/api/auth/slug", { slug });
      // O token antigo carrega o endereço antigo: guarda o novo.
      if (resposta.token) setToken(resposta.token, resposta.tenant);
      setTenant(resposta.tenant);
      setOk(`Página do condomínio: /p/${resposta.tenant}`);
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }

  const dias = recurso.data?.dias_semana ?? DIAS_CURTOS;

  return (
    <Tela titulo="Ajustes" subtitulo="Nome, telefone, endereço e o horário da administração.">
      {recurso.carregando && <Esqueleto />}
      {recurso.erro && <EstadoErro mensagem={recurso.erro} onTentar={recurso.recarregar} />}
      {recurso.data && (
        <div>
          <div class="card">
            <Campo id="nome" rotulo="Nome do condomínio">
              <input id="nome" class="field" value={nome} onInput={(e) => { setPronto(true); setNome((e.target as HTMLInputElement).value); }} />
            </Campo>
            <Campo id="whats" rotulo="Telefone da administração">
              <input id="whats" class="field" inputMode="tel" placeholder="(81) 99999-0000" value={whatsapp} onInput={(e) => { setPronto(true); setWhatsapp((e.target as HTMLInputElement).value); }} />
            </Campo>
            <Campo id="endereco" rotulo="Endereço">
              <input id="endereco" class="field" value={endereco} onInput={(e) => { setPronto(true); setEndereco((e.target as HTMLInputElement).value); }} />
            </Campo>
            <div class="duas">
              <Campo id="antecedencia" rotulo="Antecedência (min)">
                <input id="antecedencia" class="field" inputMode="numeric" value={antecedencia} onInput={(e) => { setPronto(true); setAntecedencia(Number((e.target as HTMLInputElement).value)); }} />
              </Campo>
              <Campo id="intervalo" rotulo="Intervalo (min)">
                <input id="intervalo" class="field" inputMode="numeric" value={intervalo} onInput={(e) => { setPronto(true); setIntervalo(Number((e.target as HTMLInputElement).value)); }} />
              </Campo>
            </div>
            <h2 class="secao">Pix do condomínio</h2>
            <p class="meta" style={{ marginTop: 0 }}>A taxa de reserva cai nesta chave. Sem chave, a página não mostra Pix.</p>
            <Campo id="pix-chave" rotulo="Chave Pix">
              <input id="pix-chave" class="field" placeholder="CPF/CNPJ, +55 celular, e-mail ou chave aleatória" value={pixChave} onInput={(e) => { setPronto(true); setPixChave((e.target as HTMLInputElement).value); }} />
            </Campo>
            <div class="duas">
              <Campo id="pix-nome" rotulo="Nome no Pix">
                <input id="pix-nome" class="field" maxLength={25} value={pixNome} onInput={(e) => { setPronto(true); setPixNome((e.target as HTMLInputElement).value); }} />
              </Campo>
              <Campo id="pix-cidade" rotulo="Cidade">
                <input id="pix-cidade" class="field" maxLength={15} value={pixCidade} onInput={(e) => { setPronto(true); setPixCidade((e.target as HTMLInputElement).value); }} />
              </Campo>
            </div>
            <h2 class="secao">Horário da administração</h2>
            {dias.map((dia, indice) => {
              const item = horarios[String(indice)] ?? { aberto: false, inicio: "08:00", fim: "18:00" };
              return (
                <div key={dia} class="dia">
                  <div class="linha">
                    <span style={{ fontWeight: 600 }}>{dia}</span>
                    <button type="button" class="btn-secondary dia-toggle" onClick={() => mudarDia(indice, { aberto: !item.aberto })}>
                      {item.aberto ? "Aberto" : "Fechado"}
                    </button>
                  </div>
                  {item.aberto && (
                    <div class="duas">
                      <Campo id={`ini-${indice}`} rotulo="Abre">
                        <input id={`ini-${indice}`} class="field" value={item.inicio} onInput={(e) => mudarDia(indice, { inicio: (e.target as HTMLInputElement).value })} />
                      </Campo>
                      <Campo id={`fim-${indice}`} rotulo="Fecha">
                        <input id={`fim-${indice}`} class="field" value={item.fim} onInput={(e) => mudarDia(indice, { fim: (e.target as HTMLInputElement).value })} />
                      </Campo>
                    </div>
                  )}
                </div>
              );
            })}
            {erro && <p class="aviso-erro">{erro}</p>}
            {ok && <p class="aviso-ok">{ok}</p>}
            <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={salvando} onClick={salvar}>
              {salvando ? "Salvando..." : "Salvar ajustes"}
            </button>
          </div>

          <AcessoView />

          <h2 class="secao">Endereço da página</h2>
          <div class="card">
            <p class="meta">Atual: /p/{tenant || "…"}</p>
            <p class="meta">Dá para trocar uma vez só, antes do plano pago. Depois, fale com o suporte.</p>
            <Campo id="endereco-pagina" rotulo="Endereço curto">
              <input id="endereco-pagina" class="field" value={slug} placeholder="residencial-palmeiras" onInput={(e) => setSlug((e.target as HTMLInputElement).value.toLowerCase())} />
            </Campo>
            <button type="button" class="btn-secondary" style={{ marginTop: 12 }} disabled={!slug || slug === tenant} onClick={trocarEndereco}>
              Salvar endereço
            </button>
          </div>
        </div>
      )}
    </Tela>
  );
}

/**
 * Senha da conta e PIN do condomínio. A senha: cada pessoa troca a sua,
 * com a atual. O PIN: o síndico cria (com a senha da conta) ou troca (com o
 * PIN atual); PIN novo tem de 6 a 8 dígitos.
 */
function AcessoView() {
  const [temPin, setTemPin] = useState<boolean | null>(null);
  const [senhaAtual, setSenhaAtual] = useState("");
  const [senhaNova, setSenhaNova] = useState("");
  const [pinAtual, setPinAtual] = useState("");
  const [pinNovo, setPinNovo] = useState("");
  const [senhaConta, setSenhaConta] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");

  useEffect(() => {
    api<{ hasPin: boolean }>("GET", "/api/owner/status")
      .then((s) => setTemPin(Boolean(s.hasPin)))
      .catch(() => setTemPin(null));
  }, []);

  const soDigitos = (v: string) => v.replace(/\D/g, "").slice(0, 8);

  async function trocarSenha() {
    setErro("");
    setOk("");
    try {
      const r = await api<{ token: string }>("POST", "/api/auth/senha", { senha_atual: senhaAtual, senha_nova: senhaNova });
      if (r.token) setToken(r.token);
      setSenhaAtual("");
      setSenhaNova("");
      setOk("Senha trocada. Quem estava com a sua senha em outro aparelho saiu.");
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }

  async function salvarPin() {
    setErro("");
    setOk("");
    try {
      if (temPin) {
        const r = await api<{ token: string }>("POST", "/api/owner/pin", { pin_atual: pinAtual, pin_novo: pinNovo });
        if (r.token) setToken(r.token);
        setOk("PIN trocado. Todos os aparelhos precisam entrar de novo.");
      } else {
        await api("POST", "/api/owner/setup", { pin: pinNovo, senha: senhaConta });
        setTemPin(true);
        setOk("PIN criado.");
      }
      setPinAtual("");
      setPinNovo("");
      setSenhaConta("");
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }

  return (
    <>
      <h2 class="secao">Acesso</h2>
      <div class="card">
        <p class="titulo-item">Minha senha</p>
        <Campo id="senha-atual" rotulo="Senha atual">
          <input id="senha-atual" class="field" type="password" autoComplete="current-password" value={senhaAtual} onInput={(e) => setSenhaAtual((e.target as HTMLInputElement).value)} />
        </Campo>
        <Campo id="senha-nova" rotulo="Senha nova (6 ou mais caracteres)">
          <input id="senha-nova" class="field" type="password" autoComplete="new-password" value={senhaNova} onInput={(e) => setSenhaNova((e.target as HTMLInputElement).value)} />
        </Campo>
        <button type="button" class="btn-secondary" style={{ marginTop: 12 }} disabled={senhaNova.length < 6} onClick={trocarSenha}>
          Trocar senha
        </button>

        <p class="titulo-item" style={{ marginTop: 24 }}>PIN do condomínio</p>
        <p class="meta">
          {temPin ? "O PIN abre o painel inteiro. Para trocar, informe o atual." : "Sem PIN, o painel abre só pela conta. O PIN tem de 6 a 8 dígitos."}
        </p>
        {temPin ? (
          <Campo id="pin-atual" rotulo="PIN atual">
            <input id="pin-atual" class="field" type="password" inputMode="numeric" value={pinAtual} onInput={(e) => setPinAtual(soDigitos((e.target as HTMLInputElement).value))} />
          </Campo>
        ) : (
          <Campo id="senha-conta" rotulo="Senha da sua conta">
            <input id="senha-conta" class="field" type="password" autoComplete="current-password" value={senhaConta} onInput={(e) => setSenhaConta((e.target as HTMLInputElement).value)} />
          </Campo>
        )}
        <Campo id="pin-novo" rotulo="PIN novo (6 a 8 dígitos)">
          <input id="pin-novo" class="field" type="password" inputMode="numeric" value={pinNovo} onInput={(e) => setPinNovo(soDigitos((e.target as HTMLInputElement).value))} />
        </Campo>
        <button type="button" class="btn-secondary" style={{ marginTop: 12 }} disabled={pinNovo.length < 6 || temPin === null} onClick={salvarPin}>
          {temPin ? "Trocar PIN" : "Criar PIN"}
        </button>
        {erro && <p class="aviso-erro">{erro}</p>}
        {ok && <p class="aviso-ok">{ok}</p>}
      </div>
    </>
  );
}
