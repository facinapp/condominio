import { useEffect, useState } from "preact/hooks";
import { api, mensagemDeErro, setToken } from "../api";

type Modo = "conta" | "pin" | "recuperar";

export function LoginView(props: { onLogin: (tenant: string) => void }) {
  const [modo, setModo] = useState<Modo>("conta");
  const [negocio, setNegocio] = useState("");
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nomeCondo, setNomeCondo] = useState("");
  const [cadastro, setCadastro] = useState(false);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [criarPin, setCriarPin] = useState(false);

  useEffect(() => {
    api<{ nome?: string }>("GET", "/api/public/loja")
      .then((loja) => setNegocio((loja.nome ?? "").trim()))
      .catch(() => setNegocio(""));
  }, []);

  async function entrarPin() {
    setErro("");
    setCarregando(true);
    try {
      if (criarPin) await api("POST", "/api/owner/setup", { pin });
      const sessao = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      setToken(sessao.token, sessao.tenant);
      props.onLogin(sessao.tenant);
    } catch (e) {
      const msg = mensagemDeErro(e);
      if (msg.includes("Nenhum PIN criado")) {
        setCriarPin(true);
        setErro("Crie o PIN de acesso do painel, de 4 a 8 dígitos. Só na primeira vez.");
      } else {
        setErro(msg);
      }
    } finally {
      setCarregando(false);
    }
  }

  async function entrarConta() {
    setErro("");
    setCarregando(true);
    try {
      const caminho = cadastro ? "/api/auth/cadastro" : "/api/auth/login";
      const corpo = cadastro ? { email, senha, nome_condominio: nomeCondo } : { email, senha };
      const sessao = await api<{ token: string; tenant: string }>("POST", caminho, corpo);
      setToken(sessao.token, sessao.tenant);
      props.onLogin(sessao.tenant);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div class="casca">
      <p class="marca">facin</p>
      <p class="kicker">Condomínio</p>
      {negocio ? <h1 class="login-nome">{negocio}</h1> : <div class="skeleton" style={{ height: 36, width: "70%" }} />}
      <p class="login-lead">Painel do síndico. Entre com a conta ou com o PIN do condomínio.</p>

      <div class="abas-login" role="tablist">
        <button type="button" role="tab" aria-selected={modo === "conta"} class={modo === "conta" ? "aba ativa" : "aba"} onClick={() => { setModo("conta"); setErro(""); }}>
          Conta
        </button>
        <button type="button" role="tab" aria-selected={modo === "pin"} class={modo === "pin" ? "aba ativa" : "aba"} onClick={() => { setModo("pin"); setErro(""); }}>
          PIN
        </button>
      </div>

      {erro && <p class="aviso-erro" role="alert">{erro}</p>}

      {modo === "conta" && (
        <form class="card" onSubmit={(e) => { e.preventDefault(); entrarConta(); }}>
          {cadastro && (
            <div class="campo">
              <label class="label" htmlFor="nome-condo">Nome do condomínio</label>
              <input id="nome-condo" class="field" placeholder="Residencial das Palmeiras" value={nomeCondo} onInput={(e) => setNomeCondo((e.target as HTMLInputElement).value)} />
            </div>
          )}
          <div class="campo">
            <label class="label" htmlFor="email">E-mail</label>
            <input id="email" class="field" inputMode="email" autoComplete="username" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          </div>
          <div class="campo">
            <label class="label" htmlFor="senha">Senha</label>
            <input id="senha" class="field" type="password" autoComplete={cadastro ? "new-password" : "current-password"} value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === "Enter") entrarConta(); }} />
          </div>
          <button type="submit" class="btn-primary" style={{ marginTop: 16 }} disabled={carregando || !email || !senha}>
            {carregando ? "Entrando..." : cadastro ? "Criar conta e entrar" : "Entrar"}
          </button>
          <button type="button" class="btn-text" onClick={() => { setCadastro(!cadastro); setErro(""); }}>
            {cadastro ? "Já tenho conta" : "Cadastrar condomínio"}
          </button>
        </form>
      )}

      {modo === "pin" && (
        <form class="card" onSubmit={(e) => { e.preventDefault(); entrarPin(); }}>
          <label class="label" htmlFor="pin">{criarPin ? "Crie o PIN de acesso" : "PIN do condomínio"}</label>
          <input
            id="pin"
            class="field pin-campo"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="••••"
            maxLength={8}
            value={pin}
            onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
            onKeyDown={(e) => { if (e.key === "Enter") entrarPin(); }}
          />
          <div class="teclado">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
              <button key={n} type="button" class="btn-secondary" onClick={() => setPin((p) => (p + String(n)).slice(0, 8))}>{n}</button>
            ))}
            <button type="button" class="btn-secondary" onClick={() => setPin("")}>Limpar</button>
            <button type="button" class="btn-secondary" onClick={() => setPin((p) => (p + "0").slice(0, 8))}>0</button>
            <button type="button" class="btn-secondary" onClick={() => setPin((p) => p.slice(0, -1))}>Apagar</button>
          </div>
          <button type="submit" class="btn-primary" style={{ marginTop: 16 }} disabled={carregando || pin.length < 4}>
            {carregando ? "Entrando..." : criarPin ? "Criar PIN e entrar" : "Entrar com PIN"}
          </button>
        </form>
      )}

      {modo === "recuperar" && (
        <div class="card">
          <p class="titulo-item">Esqueci a senha</p>
          <p class="meta" style={{ marginTop: 8 }}>
            A senha da conta não é enviada por e-mail. O PIN do condomínio abre o mesmo painel.
            Se você também não tem o PIN, fale com quem criou a conta do condomínio.
          </p>
          <button type="button" class="btn-primary" style={{ marginTop: 16 }} onClick={() => { setModo("pin"); setErro(""); }}>
            Entrar com o PIN
          </button>
        </div>
      )}

      <button type="button" class="btn-text" onClick={() => { setModo(modo === "recuperar" ? "conta" : "recuperar"); setErro(""); }}>
        {modo === "recuperar" ? "Voltar para a conta" : "Esqueci a senha"}
      </button>

      <p class="rodape-login">
        <a href="/">Voltar para a página do condomínio</a>
      </p>
    </div>
  );
}
