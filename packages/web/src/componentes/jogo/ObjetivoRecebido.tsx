// Aviso do objetivo recebido: a carta-objetivo do jogador com "Este é o seu objetivo", no começo da
// partida e de novo se o objetivo mudar (troca automática da §10.2, objetivo substituto ao
// destruir ou "3 CE"). Aparece uma vez por partida e objetivo, até o OK (lembrado no localStorage, para não
// voltar ao recarregar a página nem em outra aba).
import type { VisaoPartida } from "@warii/engine";
import { useState } from "react";
import { eu } from "../../jogo/previa";
import { Botao } from "../basicos";
import { JanelaPopup } from "../JanelaPopup";
import { CartaObjetivo } from "../tabuleiro/CartaObjetivo";

interface ObjetivoRecebido {
  objetivoId: string;
  trocado: boolean;
}

const vistos = new Set<string>();

function jaVisto(chave: string): boolean {
  if (vistos.has(chave)) return true;
  try {
    return localStorage.getItem(`objetivo:${chave}`) !== null;
  } catch {
    return false;
  }
}

function marcarVisto(chave: string) {
  vistos.add(chave);
  try {
    localStorage.setItem(`objetivo:${chave}`, "1");
  } catch {
    // Sem armazenamento, vale só a memória desta aba.
  }
}

export function useObjetivoRecebido(
  partidaId: string,
  visao: VisaoPartida | undefined,
  ativa: boolean,
): { aviso: ObjetivoRecebido | null; fechar: () => void } {
  // Só para redesenhar depois do OK (o que já foi visto fica em `vistos`).
  const [, setVistos] = useState(0);
  const meu = visao && ativa && visao.fase !== "FIM" ? eu(visao) : null;
  const objetivoId = meu?.objetivoId ?? null;
  const chave = objetivoId !== null ? `${partidaId}:${objetivoId}` : null;
  const aviso =
    meu && objetivoId !== null && chave !== null && !jaVisto(chave)
      ? {
          objetivoId,
          trocado: meu.objetivoOriginalId !== null && meu.objetivoOriginalId !== objetivoId,
        }
      : null;
  const fechar = () => {
    if (chave !== null) marcarVisto(chave);
    setVistos((n) => n + 1);
  };
  return { aviso, fechar };
}

export function AvisoObjetivoRecebido({
  aviso,
  onFechar,
}: {
  aviso: ObjetivoRecebido;
  onFechar: () => void;
}) {
  return (
    <JanelaPopup
      fecharSozinha
      chave={`objetivo:${aviso.objetivoId}`}
      titulo="Seu objetivo"
      onEsc={onFechar}
    >
      <p>
        Este é o seu objetivo. Pode ser visualizado no botão <b>Minhas cartas e objetivo</b> (🃏).
      </p>
      <div className="mt-espaco-5 flex justify-center">
        <CartaObjetivo id={aviso.objetivoId} largura={220} />
      </div>
      {aviso.trocado && (
        <p className="dica mt-espaco-5">
          O objetivo sorteado foi trocado automaticamente por este, pelas regras do jogo.
        </p>
      )}
      <div className="mt-espaco-7 flex justify-end">
        {/* oxlint-disable-next-line jsx-a11y/no-autofocus -- o OK recebe o foco para fechar com Enter */}
        <Botao autoFocus onClick={onFechar}>
          OK
        </Botao>
      </div>
    </JanelaPopup>
  );
}
