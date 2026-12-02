// Aviso do fim da vez: quantas cartas o jogador recebeu ao encerrar a jogada, e por quê (sem
// conquista ou limite da mão). Aparece uma vez por fim de vez, até o OK.
import { type CartasDoFimDaVez, textoDasCartasDoFimDaVez } from "../../jogo/cartasDoFimDaVez";
import { Botao } from "../basicos";
import { JanelaPopup } from "../JanelaPopup";

export function CartasRecebidas({
  aviso,
  onFechar,
}: {
  aviso: CartasDoFimDaVez;
  onFechar: () => void;
}) {
  return (
    <JanelaPopup
      fecharSozinha
      chave={`fimDaVez:${aviso.seq}`}
      titulo="Fim da vez: Cartas"
      onEsc={onFechar}
    >
      <p>{textoDasCartasDoFimDaVez(aviso)}</p>
      <div className="mt-espaco-7 flex justify-end">
        {/* oxlint-disable-next-line jsx-a11y/no-autofocus -- o OK recebe o foco para fechar com Enter */}
        <Botao autoFocus onClick={onFechar}>
          OK
        </Botao>
      </div>
    </JanelaPopup>
  );
}
