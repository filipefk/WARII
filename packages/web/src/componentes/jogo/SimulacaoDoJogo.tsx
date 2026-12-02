// Tocador da simulação do tabuleiro de ambientação: mostra, quadro a quadro, a vez de jogo
// roteirizada em jogo/simulacao.ts com os mesmos componentes da tela do jogo (mapa com voo e
// explosões, janela de combate, aviso de cartas usadas, mesa, vez e log). A legenda de cada passo
// fica no painel lateral; Esc ou o botão do painel encerram a simulação.
import { useEffect, useMemo, useRef, useState } from "react";
import { animacoesDoMapa } from "../../jogo/animacoes";
import { JOGADORES_DA_SIMULACAO, montarSimulacao, type Simulacao } from "../../jogo/simulacao";
import type { Geografia } from "../../mapa/geografia";
import { useJogo } from "../../stores/jogo";
import { acumularEventos, jogoInicial } from "../../stores/partidas";
import { Aviso, Botao } from "../basicos";
import { DefsDoJogo } from "../tabuleiro/DefsDoJogo";
import { Tabuleiro } from "../tabuleiro/Tabuleiro";
import { CartasUsadas } from "./CartasUsadas";
import { combateNaTela, JanelaDeCombate } from "./JanelaDeCombate";
import type { Envio } from "./PainelAcao";
import { Bloco, LogDaPartida, PainelMesa, PainelRecebimento, PainelVez } from "./Paineis";

// Ninguém age na simulação: a janela de combate só mostra o que acontece.
const SEM_ENVIO: Envio = { ocupado: false, erro: null, enviar: () => Promise.resolve(false) };

function carregar(): { simulacao: Simulacao } | { erro: string } {
  try {
    return { simulacao: montarSimulacao() };
  } catch (e) {
    return { erro: e instanceof Error ? e.message : String(e) };
  }
}

export function SimulacaoDoJogo({ geografia, onFim }: { geografia: Geografia; onFim: () => void }) {
  const [carregada] = useState(carregar);
  if ("erro" in carregada) {
    return (
      <div className="space-y-espaco-5">
        <Aviso>Não foi possível montar a simulação: {carregada.erro}</Aviso>
        <Botao onClick={onFim}>Voltar ao tabuleiro</Botao>
      </div>
    );
  }
  return <Tocador simulacao={carregada.simulacao} geografia={geografia} onFim={onFim} />;
}

function Tocador({
  simulacao,
  geografia,
  onFim,
}: {
  simulacao: Simulacao;
  geografia: Geografia;
  onFim: () => void;
}) {
  const { quadros } = simulacao;
  const [indice, setIndice] = useState(0);
  // Identifica esta execução: os dados voltam a rolar e os avisos reaparecem a cada simulação.
  const [execucao] = useState(() => Date.now());
  const [cartasFechadasNoSeq, setCartasFechadasNoSeq] = useState(-1);
  const abrirPartida = useJogo((s) => s.abrirPartida);
  // Os temporizadores não recomeçam se quem monta a simulação passar outra função a cada render.
  const terminar = useRef(onFim);
  useEffect(() => {
    terminar.current = onFim;
  });

  useEffect(() => {
    abrirPartida(`simulacao:${execucao}`, 0);
  }, [abrirPartida, execucao]);

  const quadro = quadros[indice] ?? quadros[0];
  useEffect(() => {
    if (!quadro) return undefined;
    const id = window.setTimeout(() => {
      if (indice + 1 < quadros.length) setIndice(indice + 1);
      else terminar.current();
    }, quadro.duracaoMs);
    return () => window.clearTimeout(id);
  }, [indice, quadro, quadros.length]);

  // Esc encerra a simulação (também com uma janela aberta, que barra os cliques).
  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === "Escape") terminar.current();
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, []);

  // O jogo "recebido" até o quadro atual, como a store montaria com os lotes do socket.
  const jogo = useMemo(() => {
    const [primeiro, ...resto] = quadros.slice(0, indice + 1);
    if (!primeiro) return null;
    return resto.reduce(
      (j, q) => acumularEventos(j, q.eventos, q.visao, q.seq),
      jogoInicial(primeiro.visao, primeiro.seq),
    );
  }, [quadros, indice]);

  if (!quadro || !jogo) return null;
  const visao = jogo.visao;
  const mesa = simulacao.mesa(visao);
  const animacoes = animacoesDoMapa(visao, jogo, mesa);
  const combate = combateNaTela(visao, jogo);
  const combateVisivel = combate !== null && !quadro.semJanelaDeCombate;
  const usoDeCartas =
    jogo.cartasUsadas !== null &&
    jogo.cartasUsadas.seq === jogo.seqEventos &&
    jogo.cartasUsadas.seq !== cartasFechadasNoSeq &&
    !combateVisivel
      ? jogo.cartasUsadas
      : null;
  const marcados = new Set(
    combate === null
      ? []
      : combate.tipo === "terrestre"
        ? [combate.origem, combate.alvo]
        : [combate.alvo],
  );

  return (
    <div className="flex flex-col overflow-hidden rounded-raio-tabuleiro border border-border bg-bg min-[861px]:h-[calc(100vh-84px)] min-[861px]:flex-row">
      <DefsDoJogo geografia={geografia} />
      <div className="relative h-[62vh] min-w-0 flex-1 min-[861px]:h-full">
        <Tabuleiro
          geografia={geografia}
          territorio={(t) => ({
            dono: mesa.cor(visao.territorios[t].dono),
            exercitos: visao.territorios[t].exercitos,
          })}
          bases={visao.jogadores.map((j) =>
            j.eliminado ? null : { dono: j.cor, bombardeiros: j.bombardeirosBase },
          )}
          marcados={marcados}
          voo={animacoes.voo}
          volta={animacoes.volta}
          explosoes={animacoes.explosoes}
          cantoInferiorEsquerdo={
            <PainelMesa visao={visao} mesa={mesa} presenca={[...JOGADORES_DA_SIMULACAO]} />
          }
        />
      </div>
      <aside className="w-full shrink-0 overflow-y-auto border-t border-border bg-panel p-espaco-7 min-[861px]:w-[340px] min-[861px]:border-t-0 min-[861px]:border-l">
        <h1 className="text-titulo">Simulação</h1>
        <p className="dica">
          Uma vez de jogo numa partida fictícia, sempre a mesma: recebimento, cartas, ataque aéreo,
          ataque terrestre e deslocamento.
        </p>
        <Bloco titulo={`Passo ${indice + 1} de ${quadros.length}`}>
          <p aria-live="polite">{quadro.legenda}</p>
          <div className="mt-espaco-3">
            <Botao onClick={() => terminar.current()}>Encerrar simulação</Botao>
          </div>
        </Bloco>
        <PainelVez visao={visao} mesa={mesa} presenca={[...JOGADORES_DA_SIMULACAO]} />
        <PainelRecebimento visao={visao} />
        <LogDaPartida eventos={jogo.eventos} mesa={mesa} />
      </aside>
      {combate && combateVisivel && (
        <JanelaDeCombate
          // Combate novo, janela nova (o aéreo fecha antes de o terrestre abrir).
          key={combate.chave}
          combate={combate}
          visao={visao}
          mesa={mesa}
          geografia={geografia}
          jogo={jogo}
          etapa={{ tipo: "espera" }}
          envio={SEM_ENVIO}
          animacoes={animacoes}
        />
      )}
      {usoDeCartas && (
        <CartasUsadas
          // Seq próprio da execução: o prazo do aviso de uma simulação anterior não vale aqui.
          aviso={{ seq: execucao + usoDeCartas.seq, eventos: usoDeCartas.eventos }}
          mesa={mesa}
          geografia={geografia}
          onFechar={() => setCartasFechadasNoSeq(usoDeCartas.seq)}
        />
      )}
    </div>
  );
}
