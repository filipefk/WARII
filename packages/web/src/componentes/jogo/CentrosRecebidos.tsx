// Aviso individual, logo depois do sorteio do distribuidor: as cartas dos centros estratégicos que
// o próprio jogador recebeu (§4.2). Cada um vê só as suas. Fecha sozinho, como o de cartas usadas.
import { cartaDeTroca, type Evento, territorio } from "@warii/engine";
import type { Mesa } from "../../jogo/mesa";
import type { Geografia } from "../../mapa/geografia";
import type { SorteioConcluido } from "../../stores/partidas";
import { Botao } from "../basicos";
import { JanelaPopup } from "../JanelaPopup";
import { CartaTroca, LARGURA_CARTA_NA_JANELA } from "../tabuleiro/CartaTroca";

function lista(nomes: readonly string[]): string {
  if (nomes.length <= 1) return nomes.join("");
  return `${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1) ?? ""}`;
}

export function CentrosRecebidos({
  aviso,
  meus,
  mesa,
  geografia,
  onFechar,
}: {
  aviso: SorteioConcluido;
  meus: Extract<Evento, { tipo: "centrosDistribuidos" }>;
  mesa: Mesa;
  geografia: Geografia;
  onFechar: () => void;
}) {
  const nomes = meus.territorios.map((t) => territorio(t).nome);
  const distribuidor = aviso.distribuidor === meus.jogador ? "Você" : mesa.nome(aviso.distribuidor);
  return (
    <JanelaPopup
      fecharSozinha
      chave={`centrosRecebidos:${aviso.seq}`}
      titulo="Seus centros estratégicos"
      largura="max-w-[620px]"
      onEsc={onFechar}
    >
      <p className="dica">{distribuidor} distribuiu as cartas dos centros estratégicos.</p>
      <div className="mt-espaco-5 flex flex-wrap gap-espaco-6">
        {meus.cartas.map((id) => {
          const carta = cartaDeTroca(id);
          return carta ? (
            <CartaTroca
              key={id}
              carta={carta}
              geografia={geografia}
              largura={LARGURA_CARTA_NA_JANELA}
            />
          ) : null;
        })}
      </div>
      <p className="mt-espaco-5">
        Você recebeu {nomes.length === 1 ? "o centro estratégico" : "os centros estratégicos"}{" "}
        <b>{lista(nomes)}</b>, com 2 exércitos em cada.
      </p>
      <div className="mt-espaco-7 flex justify-end">
        {/* oxlint-disable-next-line jsx-a11y/no-autofocus -- o OK recebe o foco para fechar com Enter */}
        <Botao autoFocus onClick={onFechar}>
          OK
        </Botao>
      </div>
    </JanelaPopup>
  );
}
