// Animações do mapa a partir da visão e do último lote de eventos: a esquadrilha em voo no ataque
// aéreo, a volta dos sobreviventes e as explosões dos bombardeiros e exércitos abatidos. Usada pela
// tela do jogo e pela simulação do tabuleiro de ambientação.
import type { VisaoPartida } from "@warii/engine";
import type { AnimacoesDoMapa } from "../componentes/jogo/JanelaDeCombate";
import type { JogoRecebido } from "../stores/partidas";
import type { Mesa } from "./mesa";

export function animacoesDoMapa(
  visao: VisaoPartida,
  jogo: JogoRecebido,
  mesa: Mesa,
): AnimacoesDoMapa {
  // Fim de ataque aéreo no último lote: os sobreviventes voltam voando para a base.
  const encerrado = jogo.ultimos.find((e) => e.tipo === "ataqueAereoEncerrado");
  const iniciado = jogo.ultimos.find((e) => e.tipo === "ataqueAereoIniciado");
  const ciclo = jogo.ultimos.find((e) => e.tipo === "cicloAereo");
  const antiaereo = jogo.ultimos.find((e) => e.tipo === "antiaereoRolado");
  const assentoDoAtacante = encerrado
    ? visao.jogadores.findIndex((j) => j.id === encerrado.jogador)
    : -1;
  const atacante = visao.jogadores[assentoDoAtacante];
  // Perdas do último lote: os bombardeiros caem quando o defensor rola a antiaérea e os exércitos
  // quando o atacante rola o ataque (cada um num lote). Se o ataque começou neste lote, espera a
  // esquadrilha chegar: 1,5 s no voo ou 1,37 s na ida e volta (ataque que já acabou).
  const perdas =
    antiaereo?.tipo === "antiaereoRolado"
      ? {
          jogador: antiaereo.jogador,
          alvo: antiaereo.alvo,
          avioes: antiaereo.bombardeirosAbatidos,
          exercitos: 0,
        }
      : ciclo?.tipo === "cicloAereo"
        ? {
            jogador: ciclo.jogador,
            alvo: ciclo.alvo,
            avioes: ciclo.dadoAtaque === null ? ciclo.bombardeirosAbatidos : 0,
            exercitos: ciclo.exercitosAbatidos,
          }
        : null;
  const atacanteDoCiclo = perdas ? visao.jogadores.findIndex((j) => j.id === perdas.jogador) : -1;
  const explosoes =
    perdas && atacanteDoCiclo >= 0 && (perdas.avioes > 0 || perdas.exercitos > 0)
      ? {
          seq: jogo.seqEventos,
          base: atacanteDoCiclo,
          alvo: perdas.alvo,
          restantes:
            visao.turno.ataqueAereo?.emCombate ??
            (encerrado?.tipo === "ataqueAereoEncerrado" ? encerrado.sobreviventes : 0),
          avioes: perdas.avioes,
          exercitos: perdas.exercitos,
          atraso: iniciado ? (encerrado ? 1370 : 1500) : 0,
        }
      : null;
  const volta =
    encerrado?.tipo === "ataqueAereoEncerrado" &&
    (encerrado.sobreviventes > 0 || iniciado) &&
    atacante
      ? {
          base: assentoDoAtacante,
          cor: atacante.cor,
          alvo: encerrado.alvo,
          bombardeiros: encerrado.sobreviventes,
          seq: jogo.seqEventos,
          saida:
            iniciado?.tipo === "ataqueAereoIniciado" ? iniciado.daBase + iniciado.daCaixa : null,
        }
      : null;

  return {
    voo:
      visao.turno.ataqueAereo && mesa.jogadorDaVez
        ? {
            base: visao.vez,
            cor: mesa.jogadorDaVez.cor,
            alvo: visao.turno.ataqueAereo.alvo,
            bombardeiros: visao.turno.ataqueAereo.emCombate,
            abatidosNaChegada: iniciado && perdas ? perdas.avioes : 0,
          }
        : null,
    volta,
    explosoes,
  };
}
