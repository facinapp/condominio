import { useEffect, useState } from "preact/hooks";
import { mensagemDeErro } from "../api";

export function useRecurso<T>(carregar: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let vivo = true;
    setCarregando(true);
    setErro("");
    carregar()
      .then((valor) => {
        if (vivo) setData(valor);
      })
      .catch((e: unknown) => {
        if (vivo) setErro(mensagemDeErro(e));
      })
      .finally(() => {
        if (vivo) setCarregando(false);
      });
    return () => {
      vivo = false;
    };
    // carregar é lido do render que mudou as deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  return {
    data,
    setData,
    erro,
    carregando,
    recarregar: () => setTick((n) => n + 1),
  };
}
