// Bandeja de cartas encaixada no pé do mapa, nas etapas que usam cartas (reforço, transporte,
// descarte e a carta do alvo no ataque aéreo): a mão em tamanho de leitura, com o mapa visível
// acima para conferir os territórios. Quem joga marca as cartas aqui; quem assiste vê só os versos
// das cartas marcadas (a mão é oculta). Dicas e botões de confirmação ficam no painel lateral.
import { cartaDeTroca, type CartaId } from "@warii/engine";
import { useState } from "react";
import type { Geografia } from "../../mapa/geografia";
import { useJogo } from "../../stores/jogo";
import { Botao } from "../basicos";
import { CartaTroca } from "../tabuleiro/CartaTroca";

// As cartas desenham com 104px; abaixo de 861px (mapa com 62vh) o CSS as reduz para 72px.
const LARGURA = 104;
const TAMANHO =
  "[&_svg]:h-auto [&_svg]:w-[72px] min-[861px]:[&_svg]:w-[104px] [&_.verso]:h-[107px] [&_.verso]:w-[72px] min-[861px]:[&_.verso]:h-[155px] min-[861px]:[&_.verso]:w-[104px]";

function VersoDeCarta() {
  return (
    <div
      aria-label="Carta oculta"
      role="img"
      className="verso flex items-center justify-center rounded-raio-sm border border-accent bg-panel-2 text-destaque text-muted shadow-sombra-carta"
    >
      ?
    </div>
  );
}

type Conteudo =
  { tipo: "mao"; cartas: readonly CartaId[] } | { tipo: "versos"; quantidade: number };

interface Props {
  titulo: string;
  geografia: Geografia;
  conteudo: Conteudo;
}

export function BandejaDeCartas({ titulo, geografia, conteudo }: Props) {
  const marcadas = useJogo((s) => s.cartas);
  const alternarCarta = useJogo((s) => s.alternarCarta);
  const [recolhida, setRecolhida] = useState(false);
  const nMarcadas = conteudo.tipo === "mao" ? marcadas.length : conteudo.quantidade;
  return (
    <div
      // No canto inferior direito, só do tamanho das cartas (no máximo a largura do mapa).
      className="absolute right-0 bottom-0 z-10 w-fit max-w-full rounded-tl-raio-md border-t border-l border-border bg-panel/90"
      // Arrastar ou girar a roda sobre a bandeja não mexe no mapa por baixo.
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-espaco-3 px-espaco-5 pt-espaco-3 pb-espaco-2">
        <b>{titulo}</b>
        <span className="dica tabular-nums">
          {nMarcadas === 1 ? "1 marcada" : `${nMarcadas} marcadas`}
        </span>
        <Botao className="ml-auto shrink-0" onClick={() => setRecolhida((r) => !r)}>
          {recolhida ? "Mostrar cartas" : "Recolher"}
        </Botao>
      </div>
      {!recolhida && (
        <div
          // Sem rolagem, para o zoom do hover não ser cortado: se não couberem, quebram a linha.
          className={`flex flex-wrap justify-end gap-espaco-3 px-espaco-5 pt-espaco-1 pb-espaco-4 ${TAMANHO}`}
        >
          {conteudo.tipo === "versos" ? (
            Array.from({ length: conteudo.quantidade }, (_, k) => (
              <div key={k} className="bandeja-carta shrink-0">
                <VersoDeCarta />
              </div>
            ))
          ) : conteudo.cartas.length === 0 ? (
            <p className="dica">Você não tem cartas.</p>
          ) : (
            conteudo.cartas.map((id) => {
              const carta = cartaDeTroca(id);
              if (!carta) return null;
              return (
                <div key={id} className="bandeja-carta shrink-0">
                  <CartaTroca
                    carta={carta}
                    geografia={geografia}
                    largura={LARGURA}
                    marcada={marcadas.includes(id)}
                    onClick={() => alternarCarta(id)}
                  />
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
