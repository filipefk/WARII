// "Raiva": o botão em chamas do painel, a faixa que avisa a mesa e o tempo em que a animação fica
// na tela. A animação do tabuleiro está em componentes/tabuleiro/Raiva.tsx.
import type { VisaoPartida } from "@warii/engine";
import { useEffect, useState } from "react";
import { BotaoIcone, CorJogador } from "../basicos";
import { enviarAcao } from "../../jogo/enviarAcao";
import { eu, validar } from "../../jogo/previa";
import type { Mesa } from "../../jogo/mesa";
import type { RaivaRecebida } from "../../stores/partidas";
import { DURACAO_RAIVA_MS } from "../tabuleiro/Raiva";

// A raiva recebida enquanto a animação dela (DURACAO_RAIVA_MS) não acabou (null fora disso). Quem abre a tela depois
// não vê a animação de novo.
export function useRaivaNaTela(raiva: RaivaRecebida | null): RaivaRecebida | null {
  // Seq da última raiva cujo tempo já passou (no molde de useSorteioNaTela).
  const [acabouNoSeq, setAcabouNoSeq] = useState<number | null>(null);
  useEffect(() => {
    if (!raiva) return undefined;
    const falta = raiva.recebidaEm + DURACAO_RAIVA_MS - Date.now();
    const t = window.setTimeout(() => setAcabouNoSeq(raiva.seq), Math.max(0, falta));
    return () => window.clearTimeout(t);
  }, [raiva]);
  return raiva && acabouNoSeq !== raiva.seq ? raiva : null;
}

// Faixa em chamas no alto do tabuleiro (dentro de `sobreAMesa`), enquanto a raiva toca: entra
// com um tranco, o texto é fogo (gradiente que sobe), a borda arde e labaredas sobem do pé.
export function AvisoDaRaiva({ jogador, mesa }: { jogador: string; mesa: Mesa }) {
  const cor = mesa.cor(jogador);
  return (
    <div className="raiva-aviso absolute left-1/2" style={{ top: 70 }} role="status">
      <div className="raiva-aviso-caixa flex items-center gap-espaco-5 rounded-raio-lg px-espaco-8 py-espaco-4">
        <span className="raiva-aviso-chama" aria-hidden="true">
          🔥
        </span>
        {cor && <CorJogador cor={cor} tamanho="w-6 h-6" />}
        <span className="raiva-aviso-texto font-popup">{mesa.nome(jogador)} ficou com raiva!</span>
        <span className="raiva-aviso-chama raiva-aviso-chama-2" aria-hidden="true">
          🔥
        </span>
      </div>
    </div>
  );
}

// Botão 🔥 do painel: só para quem joga (não eliminado), uma vez por partida, depois que todos
// posicionaram. Quem decide se vale é o próprio engine (validar).
export function BotaoRaiva({
  partidaId,
  visao,
  tocando,
}: {
  partidaId: string;
  visao: VisaoPartida;
  tocando: boolean;
}) {
  // Enviando: evita o clique duplo enquanto o servidor não responde.
  const [enviando, setEnviando] = useState(false);
  const meu = eu(visao);
  if (!meu || meu.eliminado || visao.fase === "FIM") return null;
  // Quem decide se ainda vale é o engine (inclusive o "uma vez por partida").
  const vale = validar(visao, { tipo: "raiva" }).tipo !== "recusada";
  const usada = !vale && meu.raivaUsada;
  const dica = usada
    ? "Raiva: você já usou a sua nesta partida"
    : vale
      ? "Raiva: varrer o tabuleiro (uma vez por partida)"
      : "Raiva: liberada depois que todos posicionarem os exércitos";
  return (
    <BotaoIcone
      dica={dica}
      className="botao-raiva"
      disabled={!vale || tocando || enviando}
      onClick={() => {
        setEnviando(true);
        void enviarAcao(partidaId, { tipo: "raiva" }).finally(() => setEnviando(false));
      }}
    >
      <span className="raiva-chama">🔥</span>
    </BotaoIcone>
  );
}
