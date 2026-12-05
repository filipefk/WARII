// Tocador de uma gravação de partida (rota pública /tabuleiro/:id): mostra, jogada a jogada, a
// visão de quem gravou com os mesmos componentes da tela do jogo (mapa com voo e explosões, sorteio
// do distribuidor, janela de combate, aviso de cartas usadas, mesa, vez e log), como a simulação do
// tabuleiro de ambientação. Sem o tempo que cada um levou para pensar: um intervalo curto e fixo
// entre as jogadas, maior quando há dados ou cartas para ver. Zoom e arrasto ficam livres.
import type { Evento, JogadorId, TerritorioId, VisaoPartida } from "@warii/engine";
import { ESPERA_APOS_SORTEIO_MS, type ReproducaoDto } from "@warii/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { animacoesDoMapa } from "../../jogo/animacoes";
import type { Mesa } from "../../jogo/mesa";
import { eu } from "../../jogo/previa";
import type { Geografia } from "../../mapa/geografia";
import { useJogo } from "../../stores/jogo";
import { acumularEventos, jogoInicial, type JogoRecebido } from "../../stores/partidas";
import { useSessao } from "../../stores/sessao";
import { Botao, BotaoIcone } from "../basicos";
import { Galeria } from "../guia/Galeria";
import { GuiaDeRegras } from "../guia/GuiaDeRegras";
import { Modal } from "../Modal";
import { DefsDoJogo } from "../tabuleiro/DefsDoJogo";
import { Tabuleiro } from "../tabuleiro/Tabuleiro";
import { CartasUsadas } from "./CartasUsadas";
import { InfoTerritorio } from "./InfoTerritorio";
import { combateNaTela, JanelaDeCombate } from "./JanelaDeCombate";
import { AvisoDaRaiva } from "./Raiva";
import { DURACAO_RAIVA_MS } from "../tabuleiro/Raiva";
import type { Envio } from "./PainelAcao";
import {
  Bloco,
  LogDaPartida,
  MeuObjetivo,
  MinhasCartas,
  PainelMesa,
  PainelRecebimento,
  PainelVez,
} from "./Paineis";
import { DadosDoSorteio, type SorteioNaTela } from "./SorteioDoDistribuidor";
import { TelaDeVitoria } from "./TelaDeVitoria";

// Ninguém age na reprodução: a janela de combate só mostra o que aconteceu.
const SEM_ENVIO: Envio = { ocupado: false, erro: null, enviar: () => Promise.resolve(false) };
const VAGO = { dono: null, exercitos: 0 } as const;
const SEM_MARCADAS: readonly string[] = [];

const VELOCIDADES = [1, 2, 4] as const;
type Velocidade = (typeof VELOCIDADES)[number];

// Intervalo depois de cada jogada (velocidade 1x): curto, mais longo quando há o que ver.
const INTERVALO_MS = 1000;
const INTERVALO_DADOS_MS = 2200;
const INTERVALO_CARTAS_MS = 3000;

const COM_DADOS = new Set<Evento["tipo"]>([
  "ataqueTerrestreIniciado",
  "ataqueAereoIniciado",
  "dadosDeAtaqueRolados",
  "ataqueTerrestre",
  "antiaereoRolado",
  "cicloAereo",
  "ataqueAereoEncerrado",
  "dadoDoDistribuidor",
  "empateNoSorteio",
]);
const COM_CARTAS = new Set<Evento["tipo"]>([
  "reforcoComCartas",
  "transporteComCartas",
  "cartasDescartadas",
]);

function duracaoDoQuadro(eventos: readonly Evento[]): number {
  if (eventos.some((e) => e.tipo === "distribuidorSorteado")) return ESPERA_APOS_SORTEIO_MS;
  if (eventos.some((e) => COM_CARTAS.has(e.tipo))) return INTERVALO_CARTAS_MS;
  if (eventos.some((e) => COM_DADOS.has(e.tipo))) return INTERVALO_DADOS_MS;
  return INTERVALO_MS;
}

type Quadro = ReproducaoDto["quadros"][number];
const tem = (q: Quadro | undefined, tipo: Evento["tipo"]) =>
  q?.eventos.some((e) => e.tipo === tipo) ?? false;
const fechaRodada = (q: Quadro | undefined) =>
  tem(q, "empateNoSorteio") || tem(q, "distribuidorSorteado");
const soDado = (q: Quadro | undefined) => tem(q, "dadoDoDistribuidor") && !fechaRodada(q);

// Paradas da reprodução (valores de `indice`): uma por jogada, menos no sorteio do distribuidor,
// em que os dados de uma rodada (a primeira ou um desempate) caem todos juntos — a parada fica na
// jogada que fecha a rodada (empate ou distribuidor sorteado).
function paradasDaReproducao(quadros: readonly Quadro[]): number[] {
  const paradas = [0];
  let i = 0;
  while (i < quadros.length) {
    let j = i;
    while (j < quadros.length && soDado(quadros[j])) j++;
    if (j < quadros.length && (j === i || fechaRodada(quadros[j]))) j++;
    paradas.push(j);
    i = j;
  }
  return paradas;
}

function montarMesaDaGravacao(reproducao: ReproducaoDto, visao: VisaoPartida): Mesa {
  const nomes = new Map(reproducao.participantes.map((p) => [p.id, p.nome]));
  const robos = new Set(reproducao.participantes.filter((p) => p.robo).map((p) => p.id));
  const cores = new Map(visao.jogadores.map((j) => [j.id, j.cor]));
  return {
    nome: (id: JogadorId | null) => (id === null ? "—" : (nomes.get(id) ?? "?")),
    // A foto do avatar exige login: quem assiste vê o avatar padrão.
    avatar: () => null,
    cor: (id: JogadorId | null) => (id === null ? null : (cores.get(id) ?? null)),
    robo: (id: JogadorId | null) => id !== null && robos.has(id),
    jogadorDaVez: visao.jogadores[visao.vez],
  };
}

interface PropsDosControles {
  indice: number;
  anterior: number;
  proxima: number;
  total: number;
  ultimo: boolean;
  rodando: boolean;
  velocidade: Velocidade;
  onIr: (indice: number) => void;
  onAlternar: () => void;
  onVelocidade: (v: Velocidade) => void;
}

// Barra de jogadas, anterior/tocar/próxima e velocidade, no painel. As janelas de combate e de
// cartas usadas ficam sobre o mapa e deixam os cliques passarem: os controles seguem usáveis.
function ControlesDaReproducao({
  indice,
  anterior,
  proxima,
  total,
  ultimo,
  rodando,
  velocidade,
  onIr,
  onAlternar,
  onVelocidade,
}: PropsDosControles) {
  return (
    <>
      <input
        type="range"
        aria-label="Jogada"
        className="w-full accent-[var(--color-accent)]"
        min={0}
        max={total}
        value={indice}
        onChange={(e) => onIr(Number(e.target.value))}
      />
      <div className="mt-espaco-3 flex flex-wrap gap-espaco-2">
        <Botao
          aria-label="Jogada anterior"
          title="Jogada anterior (←)"
          disabled={indice === 0}
          onClick={() => onIr(anterior)}
        >
          ◀
        </Botao>
        <Botao destaque onClick={onAlternar} title="Espaço">
          {ultimo ? "Assistir de novo" : rodando ? "Pausar" : "Reproduzir"}
        </Botao>
        <Botao
          aria-label="Próxima jogada"
          title="Próxima jogada (→)"
          disabled={ultimo}
          onClick={() => onIr(proxima)}
        >
          ▶
        </Botao>
      </div>
      <div className="mt-espaco-3 flex flex-wrap items-center gap-espaco-2">
        <span className="dica">Velocidade</span>
        {VELOCIDADES.map((v) => (
          <Botao key={v} ativo={velocidade === v} onClick={() => onVelocidade(v)}>
            {v}x
          </Botao>
        ))}
      </div>
    </>
  );
}

export function TocadorDeGravacao({
  reproducao,
  geografia,
  jogadaInicial = 0,
}: {
  reproducao: ReproducaoDto;
  geografia: Geografia;
  // Jogada em que a reprodução começa (`?j=N` na URL); além do fim, a última.
  jogadaInicial?: number;
}) {
  const { quadros, inicial } = reproducao;
  const total = quadros.length;
  // Quantas jogadas já foram mostradas (0 = o estado de onde a gravação parte).
  const [indice, setIndice] = useState(() => Math.max(0, Math.min(total, jogadaInicial)));
  const [tocando, setTocando] = useState(true);
  const [velocidade, setVelocidade] = useState<Velocidade>(1);
  const [cartasFechadasNoSeq, setCartasFechadasNoSeq] = useState(-1);
  const [vitoriaFechada, setVitoriaFechada] = useState(false);
  // Conta os retrocessos: os dados do sorteio remontam, e os que voltarem a cair rolam de novo
  // (o componente guarda, ao montar, os dados que já estavam na mesa e não os anima).
  const [retrocessos, setRetrocessos] = useState(0);
  const [janela, setJanela] = useState<"galeria" | "guia" | "cartas" | null>(null);
  const [selecionado, setSelecionado] = useState<TerritorioId | null>(null);
  const abrirPartida = useJogo((s) => s.abrirPartida);
  const rebobinar = useJogo((s) => s.rebobinar);
  const logado = useSessao((s) => s.usuario !== null);

  useEffect(() => {
    abrirPartida(`gravacao:${reproducao.id}`, inicial.seq);
  }, [abrirPartida, reproducao.id, inicial.seq]);

  // O jogo "recebido" até a jogada atual, como a store montaria com os lotes do socket.
  const jogo = useMemo(
    () =>
      quadros
        .slice(0, indice)
        .reduce<JogoRecebido>(
          (j, q) => acumularEventos(j, q.eventos, q.visao, q.seq),
          jogoInicial(inicial.visao, inicial.seq),
        ),
    [quadros, inicial, indice],
  );
  const ultimo = indice >= total;
  const paradas = useMemo(() => paradasDaReproducao(quadros), [quadros]);
  const proxima = paradas.find((p) => p > indice) ?? total;
  const anterior = paradas.findLast((p) => p < indice) ?? 0;

  // Avança sozinho enquanto toca; para na última jogada.
  const rodando = tocando && !ultimo;
  // A jogada atual é uma "raiva": a animação dura o mesmo em qualquer velocidade.
  const raiva = indice > 0 && jogo.raiva?.seq === jogo.seq ? jogo.raiva : null;
  const duracao = indice === 0 ? INTERVALO_MS : duracaoDoQuadro(jogo.ultimos);
  const espera = raiva ? DURACAO_RAIVA_MS + 200 : duracao / velocidade;
  useEffect(() => {
    if (!rodando) return undefined;
    const id = window.setTimeout(() => setIndice(proxima), espera);
    return () => window.clearTimeout(id);
  }, [rodando, espera, proxima]);

  const irPara = (i: number) => {
    const destino = Math.max(0, Math.min(total, i));
    // Voltando, as jogadas seguintes ainda não foram "vistas": os dados delas rolam de novo.
    if (destino < indice) {
      rebobinar(destino === 0 ? inicial.seq : (quadros[destino - 1]?.seq ?? 0));
      setRetrocessos((n) => n + 1);
    }
    setIndice(destino);
    setVitoriaFechada(false);
  };
  const alternar = () => {
    if (ultimo) {
      irPara(0);
      setTocando(true);
    } else setTocando(!rodando);
  };

  // Espaço: tocar/pausar; setas: uma jogada (fora dos campos, que usam as teclas).
  const teclas = useRef({ alternar, irPara, anterior, proxima });
  useEffect(() => {
    teclas.current = { alternar, irPara, anterior, proxima };
  });
  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      const alvo = e.target;
      if (alvo instanceof HTMLInputElement || alvo instanceof HTMLButtonElement) return;
      const t = teclas.current;
      if (e.key === " ") {
        e.preventDefault();
        t.alternar();
      } else if (e.key === "ArrowRight") {
        setTocando(false);
        t.irPara(t.proxima);
      } else if (e.key === "ArrowLeft") {
        setTocando(false);
        t.irPara(t.anterior);
      }
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, []);

  const visao = jogo.visao;
  const mesa = useMemo(() => montarMesaDaGravacao(reproducao, visao), [reproducao, visao]);
  const presenca = useMemo(() => reproducao.participantes.map((p) => p.id), [reproducao]);
  const animacoes = animacoesDoMapa(visao, jogo, mesa);
  const combate = combateNaTela(visao, jogo);
  // Durante a raiva a janela de combate sai da frente (volta na jogada seguinte).
  const combateVisivel = combate !== null && raiva === null;
  const usoDeCartas =
    jogo.cartasUsadas !== null &&
    jogo.cartasUsadas.seq === jogo.seqEventos &&
    jogo.cartasUsadas.seq !== cartasFechadasNoSeq &&
    !combateVisivel &&
    raiva === null
      ? jogo.cartasUsadas
      : null;
  // Sorteio do distribuidor: os dados na mesa durante a fase e na jogada que o conclui.
  const sorteio: SorteioNaTela | null =
    visao.fase === "PREP_DISTRIBUIDOR"
      ? { rodadas: visao.sorteioDistribuidor?.rodadas ?? [], distribuidor: null }
      : jogo.sorteio && jogo.sorteio.seq === jogo.seqEventos
        ? { rodadas: jogo.sorteio.rolagens, distribuidor: jogo.sorteio.distribuidor }
        : null;
  const marcados = new Set(
    combate === null
      ? []
      : combate.tipo === "terrestre"
        ? [combate.origem, combate.alvo]
        : [combate.alvo],
  );
  const fim = visao.fase === "FIM";
  const controles: PropsDosControles = {
    indice,
    anterior,
    proxima,
    total,
    ultimo,
    rodando,
    velocidade,
    onIr: (i) => {
      setTocando(false);
      irPara(i);
    },
    onAlternar: alternar,
    onVelocidade: setVelocidade,
  };
  // Mão de quem gravou (nula se ele só assistia).
  const minhasCartas = eu(visao)?.cartas;

  return (
    <div className="flex flex-col overflow-hidden rounded-raio-tabuleiro border border-border bg-bg min-[861px]:h-[calc(100vh-84px)] min-[861px]:flex-row">
      <DefsDoJogo geografia={geografia} />
      <div className="relative h-[62vh] min-w-0 flex-1 min-[861px]:h-full">
        <Tabuleiro
          geografia={geografia}
          territorio={(t) =>
            sorteio
              ? VAGO
              : {
                  dono: mesa.cor(visao.territorios[t].dono),
                  exercitos: visao.territorios[t].exercitos,
                }
          }
          bases={visao.jogadores.map((j) =>
            j.eliminado ? null : { dono: j.cor, bombardeiros: j.bombardeirosBase },
          )}
          selecionado={selecionado}
          marcados={sorteio ? undefined : marcados}
          voo={animacoes.voo}
          volta={animacoes.volta}
          explosoes={animacoes.explosoes}
          raiva={raiva ? { seq: raiva.seq } : null}
          onClicar={(t) => setSelecionado(t === selecionado ? null : t)}
          cantoInferiorEsquerdo={<PainelMesa visao={visao} mesa={mesa} presenca={presenca} />}
          sobreAMesa={
            sorteio ? (
              <DadosDoSorteio
                key={retrocessos}
                geografia={geografia}
                sorteio={sorteio}
                visao={visao}
                mesa={mesa}
                ocupado
              />
            ) : raiva ? (
              <AvisoDaRaiva jogador={raiva.jogador} mesa={mesa} />
            ) : undefined
          }
        />
      </div>
      <aside className="w-full shrink-0 overflow-y-auto border-t border-border bg-panel p-espaco-7 min-[861px]:w-[340px] min-[861px]:border-t-0 min-[861px]:border-l">
        <h1 className="text-titulo">{reproducao.partida.nome}</h1>
        <p className="dica">
          Gravação feita por {reproducao.gravador.nome}. A partida aparece como estava na tela de
          quem gravou, com a mão de cartas e o objetivo dessa pessoa.
        </p>

        <Bloco titulo={`Jogada ${indice} de ${total}`}>
          <ControlesDaReproducao {...controles} />
        </Bloco>

        <PainelVez visao={visao} mesa={mesa} presenca={presenca} />
        {fim && (
          <div className="mt-espaco-3">
            <Botao onClick={() => setVitoriaFechada(false)}>Ver resultado</Botao>
          </div>
        )}
        <PainelRecebimento visao={visao} />

        <Bloco titulo="Território">
          <InfoTerritorio territorio={selecionado} visao={visao} mesa={mesa} />
        </Bloco>

        <div className="mt-5 flex flex-wrap gap-espaco-2">
          <BotaoIcone dica="Regras" onClick={() => setJanela("guia")}>
            📖
          </BotaoIcone>
          <BotaoIcone dica="Todas cartas e dados" onClick={() => setJanela("galeria")}>
            🎲
          </BotaoIcone>
          {minhasCartas && (
            <BotaoIcone
              dica={`Cartas e objetivo de ${reproducao.gravador.nome}`}
              onClick={() => setJanela("cartas")}
            >
              🃏 <span className="tabular-nums">{minhasCartas.length}</span>
            </BotaoIcone>
          )}
        </div>

        <LogDaPartida eventos={jogo.eventos} mesa={mesa} />

        <p className="mt-espaco-5">
          <Link to={logado ? "/partidas" : "/entrar"} className="link">
            {logado ? "Voltar às partidas" : "Entrar para jogar"}
          </Link>
        </p>
      </aside>
      {janela === "galeria" && (
        <Galeria
          geografia={geografia}
          parametros={visao.parametros}
          onFechar={() => setJanela(null)}
        />
      )}
      {janela === "cartas" && (
        <Modal
          titulo={`Cartas e objetivo de ${reproducao.gravador.nome}`}
          estreito
          larguraEstreita="max-w-[740px]"
          onFechar={() => setJanela(null)}
        >
          <div className="px-espaco-8 pb-[50px]">
            <MinhasCartas visao={visao} geografia={geografia} marcadas={SEM_MARCADAS} />
            <MeuObjetivo visao={visao} />
          </div>
        </Modal>
      )}
      {janela === "guia" && (
        <GuiaDeRegras
          visao={visao}
          geografia={geografia}
          onFechar={() => setJanela(null)}
          onVerNoMapa={(t) => {
            setJanela(null);
            setSelecionado(t);
          }}
        />
      )}
      {combate && combateVisivel && (
        <JanelaDeCombate
          key={combate.chave}
          combate={combate}
          visao={visao}
          mesa={mesa}
          geografia={geografia}
          jogo={jogo}
          etapa={{ tipo: "espera" }}
          envio={SEM_ENVIO}
          animacoes={animacoes}
          naReproducao
        />
      )}
      {usoDeCartas && !fim && (
        <CartasUsadas
          aviso={{ seq: usoDeCartas.seq, eventos: usoDeCartas.eventos }}
          mesa={mesa}
          geografia={geografia}
          onFechar={() => setCartasFechadasNoSeq(jogo.seqEventos)}
          naReproducao
        />
      )}
      {fim && ultimo && !vitoriaFechada && (
        <TelaDeVitoria visao={visao} mesa={mesa} onFechar={() => setVitoriaFechada(true)} />
      )}
    </div>
  );
}
