import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken, type PlanoEstado } from "./api";
import { LoginView } from "./components/login-view";
import { Hoje } from "./components/hoje";
import { ChamadoLista } from "./components/chamado-lista";
import { ChamadoDetalhe } from "./components/chamado-detalhe";
import { ChamadoNovo } from "./components/chamado-novo";
import { ReservaLista } from "./components/reserva-lista";
import { ReservaDetalhe } from "./components/reserva-detalhe";
import { ReservaNova } from "./components/reserva-nova";
import { CaixaView } from "./components/caixa-view";
import { AvisoLista } from "./components/aviso-lista";
import { AvisoDetalhe } from "./components/aviso-detalhe";
import { AvisoNovo } from "./components/aviso-novo";
import { MoradorLista } from "./components/morador-lista";
import { MoradorDetalhe } from "./components/morador-detalhe";
import { MoradorNovo } from "./components/morador-novo";
import { AreaLista } from "./components/area-lista";
import { AreaDetalhe } from "./components/area-detalhe";
import { AreaNova } from "./components/area-nova";
import { MensagemLista } from "./components/mensagem-lista";
import { MensagemDetalhe } from "./components/mensagem-detalhe";
import { MensagemNova } from "./components/mensagem-nova";
import { SettingsView } from "./components/settings-view";
import { PlanoView } from "./components/plano-view";
import { AssembleiaView } from "./components/assembleia-view";
import { FaixaPlano } from "./components/faixa-plano";
import { Esqueleto } from "./components/ui/esqueleto";
import { MODULOS, moduloAtivo, type Rota } from "./lib/modulos";

export function App() {
  const [logado, setLogado] = useState(false);
  const [checando, setChecando] = useState(true);
  const [rota, setRota] = useState<Rota>({ nome: "hoje" });
  const [nome, setNome] = useState("");
  const [plano, setPlano] = useState<PlanoEstado | null>(null);

  useEffect(() => {
    if (!getToken()) {
      setChecando(false);
      return;
    }
    api<{ tenant: string }>("GET", "/api/owner/me")
      .then(() => setLogado(true))
      .catch(() => {
        setToken(null);
        setLogado(false);
      })
      .finally(() => setChecando(false));
  }, []);

  useEffect(() => {
    if (!logado) return;
    api<{ nome: string }>("GET", "/api/settings")
      .then((ajustes) => setNome(ajustes.nome))
      .catch(() => setNome(""));
    api<PlanoEstado>("GET", "/api/owner/plano")
      .then(setPlano)
      .catch(() => setPlano(null));
  }, [logado, rota.nome]);

  function ir(proxima: Rota) {
    setRota(proxima);
    window.scrollTo(0, 0);
  }

  if (checando) {
    return (
      <div class="casca">
        <Esqueleto linhas={2} />
      </div>
    );
  }

  if (!logado) return <LoginView onLogin={() => setLogado(true)} />;

  const ativo = moduloAtivo(rota);

  return (
    <div class="casca">
      <header class="topo">
        <div>
          <p class="marca">facin</p>
          {nome && <p class="topo-nome">{nome}</p>}
        </div>
        <button
          type="button"
          class="btn-text"
          onClick={() => {
            setToken(null);
            setLogado(false);
            setRota({ nome: "hoje" });
          }}
        >
          Sair
        </button>
      </header>

      <nav class="modulos" aria-label="Módulos do condomínio">
        {MODULOS.map((modulo) => (
          <button
            key={modulo.id}
            type="button"
            class="modulo"
            aria-current={ativo === modulo.id ? "page" : undefined}
            onClick={() => ir({ nome: modulo.id })}
          >
            {modulo.nome}
          </button>
        ))}
      </nav>

      {rota.nome !== "plano" && <FaixaPlano plano={plano} onAbrir={() => ir({ nome: "plano" })} />}

      {rota.nome === "hoje" && (
        <Hoje
          onChamados={() => ir({ nome: "chamados" })}
          onReservas={() => ir({ nome: "reservas" })}
          onReserva={(id) => ir({ nome: "reserva", id })}
        />
      )}
      {rota.nome === "chamados" && (
        <ChamadoLista onAbrir={(id) => ir({ nome: "chamado", id })} onNovo={() => ir({ nome: "chamado-novo" })} />
      )}
      {rota.nome === "chamado" && <ChamadoDetalhe id={rota.id} onVoltar={() => ir({ nome: "chamados" })} />}
      {rota.nome === "chamado-novo" && (
        <ChamadoNovo onVoltar={() => ir({ nome: "chamados" })} onCriado={(id) => ir({ nome: "chamado", id })} />
      )}
      {rota.nome === "reservas" && (
        <ReservaLista onAbrir={(id) => ir({ nome: "reserva", id })} onNova={() => ir({ nome: "reserva-nova" })} />
      )}
      {rota.nome === "reserva" && <ReservaDetalhe id={rota.id} onVoltar={() => ir({ nome: "reservas" })} />}
      {rota.nome === "reserva-nova" && (
        <ReservaNova
          onVoltar={() => ir({ nome: "reservas" })}
          onCriada={() => ir({ nome: "reservas" })}
          onAreas={() => ir({ nome: "areas" })}
        />
      )}
      {rota.nome === "caixa" && <CaixaView />}
      {rota.nome === "avisos" && (
        <AvisoLista onAbrir={(id) => ir({ nome: "aviso", id })} onNovo={() => ir({ nome: "aviso-novo" })} />
      )}
      {rota.nome === "aviso" && (
        <AvisoDetalhe id={rota.id} onVoltar={() => ir({ nome: "avisos" })} onRemovido={() => ir({ nome: "avisos" })} />
      )}
      {rota.nome === "aviso-novo" && (
        <AvisoNovo onVoltar={() => ir({ nome: "avisos" })} onCriado={() => ir({ nome: "avisos" })} />
      )}
      {rota.nome === "moradores" && (
        <MoradorLista onAbrir={(id) => ir({ nome: "morador", id })} onNovo={() => ir({ nome: "morador-novo" })} />
      )}
      {rota.nome === "morador" && (
        <MoradorDetalhe id={rota.id} onVoltar={() => ir({ nome: "moradores" })} onRemovido={() => ir({ nome: "moradores" })} />
      )}
      {rota.nome === "morador-novo" && (
        <MoradorNovo onVoltar={() => ir({ nome: "moradores" })} onCriado={() => ir({ nome: "moradores" })} />
      )}
      {rota.nome === "areas" && (
        <AreaLista onAbrir={(id) => ir({ nome: "area", id })} onNova={() => ir({ nome: "area-nova" })} />
      )}
      {rota.nome === "area" && (
        <AreaDetalhe id={rota.id} onVoltar={() => ir({ nome: "areas" })} onRemovida={() => ir({ nome: "areas" })} />
      )}
      {rota.nome === "area-nova" && (
        <AreaNova onVoltar={() => ir({ nome: "areas" })} onCriada={() => ir({ nome: "areas" })} />
      )}
      {rota.nome === "mensagens" && (
        <MensagemLista onAbrir={(id) => ir({ nome: "mensagem", id })} onNova={() => ir({ nome: "mensagem-nova" })} />
      )}
      {rota.nome === "mensagem" && <MensagemDetalhe id={rota.id} onVoltar={() => ir({ nome: "mensagens" })} />}
      {rota.nome === "mensagem-nova" && (
        <MensagemNova onVoltar={() => ir({ nome: "mensagens" })} onCriada={(id) => ir({ nome: "mensagem", id })} />
      )}
      {rota.nome === "assembleia" && <AssembleiaView onPlano={() => ir({ nome: "plano" })} />}
      {rota.nome === "plano" && <PlanoView />}
      {rota.nome === "ajustes" && <SettingsView />}
    </div>
  );
}
