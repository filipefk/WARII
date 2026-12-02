// Simulação do tabuleiro de ambientação (/tabuleiro, botão "Simular jogo"): uma demonstração fixa,
// sempre igual, de uma vez de jogo numa partida de 6 jogadores. Nada é animado "à mão": o estado
// inicial é montado aqui e cada passo do roteiro roda no próprio engine (aplicarAcao), com os dados
// roteirizados. Cada passo vira um quadro com a visão de espectador e os eventos, que o tocador
// (componentes/jogo/SimulacaoDoJogo.tsx) mostra com os mesmos componentes da tela do jogo.
import {
  type Acao,
  aplicarAcao,
  CARTAS_DE_TROCA,
  type CartaId,
  type CorId,
  criarPartida,
  type EstadoPartida,
  type Evento,
  eventosParaJogador,
  FACES_D6,
  IDS_TERRITORIOS,
  indiceDaFace,
  jogadorQueAge,
  PARAMETROS_PADRAO,
  rngComSemente,
  rngRoteirizado,
  territorio,
  type TerritorioId,
  type VisaoPartida,
  visaoDoJogador,
} from "@warii/engine";
import type { Mesa } from "./mesa";

export interface QuadroDaSimulacao {
  visao: VisaoPartida;
  // Eventos do passo, como um espectador os recebe (vazio nos passos só de narração).
  eventos: Evento[];
  seq: number;
  legenda: string;
  duracaoMs: number;
  // Esconde a janela de combate neste quadro (para o aviso das cartas usadas aparecer antes).
  semJanelaDeCombate: boolean;
}

export interface Simulacao {
  quadros: QuadroDaSimulacao[];
  mesa: (visao: VisaoPartida) => Mesa;
}

// Mesa: nomes fictícios, na ordem dos assentos.
const ANA = "sim-1";
const BRUNO = "sim-2";
const CARLA = "sim-3";
const DIEGO = "sim-4";
const ELISA = "sim-5";
const FABIO = "sim-6";
const JOGADORES: readonly { id: string; nome: string; cor: CorId }[] = [
  { id: ANA, nome: "Ana", cor: "vermelho" },
  { id: BRUNO, nome: "Bruno", cor: "azul" },
  { id: CARLA, nome: "Carla", cor: "verde" },
  { id: DIEGO, nome: "Diego", cor: "amarelo" },
  { id: ELISA, nome: "Elisa", cor: "preto" },
  { id: FABIO, nome: "Fábio", cor: "branco" },
];

// Donos de todos os territórios, em blocos coerentes, como numa partida já na 3ª rodada.
const DONOS: Record<TerritorioId, string> = {
  alasca: ELISA,
  mackenzie: BRUNO,
  groenlandia: CARLA,
  vancouver: BRUNO,
  ottawa: BRUNO,
  labrador: CARLA,
  california: BRUNO,
  novayork: BRUNO,
  mexico: FABIO,
  cuba: FABIO,
  venezuela: ANA,
  peru: ANA,
  brasil: ANA,
  argentina: BRUNO,
  islandia: CARLA,
  inglaterra: CARLA,
  suecia: DIEGO,
  moscou: DIEGO,
  alemanha: CARLA,
  franca: CARLA,
  polonia: CARLA,
  argelia: ANA,
  egito: ANA,
  sudao: FABIO,
  congo: DIEGO,
  africadosul: FABIO,
  madagascar: FABIO,
  orientemedio: DIEGO,
  aral: DIEGO,
  omsk: DIEGO,
  dudinka: ELISA,
  siberia: ELISA,
  tchita: ELISA,
  vladivostok: ELISA,
  mongolia: ELISA,
  china: ELISA,
  india: DIEGO,
  vietna: FABIO,
  japao: ELISA,
  sumatra: FABIO,
  borneu: FABIO,
  novaguine: FABIO,
  australia: FABIO,
};

// Exércitos dos territórios que entram na história; os outros saem de um sorteio fixo.
const EXERCITOS: Partial<Record<TerritorioId, number>> = {
  venezuela: 2,
  peru: 3,
  brasil: 8,
  argentina: 8,
  argelia: 2,
  egito: 5,
};

// Bombardeiros na base de cada jogador (o resto, até 10, fica na caixa).
const NA_BASE = [4, 3, 5, 2, 6, 3] as const;

// Mão de Ana: carta do Brasil + numérica para o reforço; Peru/Argentina + numérica para o ataque
// aéreo com bombardeiros da caixa.
const MAO_DA_ANA: CartaId[] = ["brasil", "num3-01", "peru-argentina", "num2-01"];

function estadoInicial(): EstadoPartida {
  let sorteio = 0;
  const criada = criarPartida(
    JOGADORES.map(({ id, cor }) => ({ id, cor })),
    PARAMETROS_PADRAO,
    { inteiro: (maximo) => sorteio++ % maximo },
  );
  if (!criada.ok) throw new Error(criada.erro.mensagem);
  const estado = structuredClone(criada.estado);
  const rng = rngComSemente(1942);
  for (const t of IDS_TERRITORIOS) {
    const centro = territorio(t).centroEstrategico;
    estado.territorios[t] = {
      dono: DONOS[t],
      exercitos: EXERCITOS[t] ?? 1 + rng.inteiro(4) + (centro ? 2 : 0),
      chegaramNoTurno: 0,
    };
  }
  const bombardeiros = estado.parametros.bombardeirosPorJogador;
  estado.jogadores.forEach((j, i) => {
    j.objetivoId = "obj13";
    j.objetivoOriginalId = "obj13";
    j.cartas = j.id === ANA ? [...MAO_DA_ANA] : [];
    j.bombardeirosBase = NA_BASE[i] ?? 0;
    j.bombardeirosCaixa = bombardeiros - j.bombardeirosBase;
    j.eliminado = false;
    j.eliminadoPor = null;
  });
  estado.monte = CARTAS_DE_TROCA.map((c) => c.id).filter((id) => !MAO_DA_ANA.includes(id));
  estado.descarte = [];
  estado.rodada = 3;
  estado.etapaPrimeiraRodada = null;
  estado.primeiroJogador = 0;
  estado.distribuidor = JOGADORES.length - 1;
  // Fábio acaba de deslocar; o primeiro passo encerra a jogada dele e começa a vez de Ana.
  estado.vez = JOGADORES.length - 1;
  estado.fase = "DESLOCAR";
  estado.turno = {
    conquistou: false,
    recebimento: null,
    ataqueTerrestre: null,
    conflitoTerrestre: null,
    ataqueAereo: null,
    conquistaPendente: null,
  };
  estado.vencedor = null;
  return estado;
}

interface Passo {
  // Sem ação: só narração (o mapa fica como está).
  acao?: Acao;
  // Faces que os dados da ação mostram, na ordem em que são rolados.
  dados?: readonly number[];
  legenda: string;
  duracaoMs?: number;
  semJanelaDeCombate?: boolean;
}

const ROTEIRO: readonly Passo[] = [
  {
    legenda:
      "Partida em andamento: 6 jogadores dividem o mundo. Cada base aérea mostra os bombardeiros do seu dono.",
    duracaoMs: 4500,
  },
  {
    acao: { tipo: "encerrarJogada" },
    legenda:
      "Fábio encerra a jogada. Começa a vez de Ana: cada centro estratégico dela ganha 1 exército e manda 1 bombardeiro para a base.",
    duracaoMs: 4500,
  },
  {
    acao: {
      tipo: "reforcarComCartas",
      carta: "brasil",
      territorio: "brasil",
      numericas: ["num3-01"],
    },
    legenda: "Ana troca a carta do Brasil com uma numérica +3: 4 exércitos a mais no Brasil.",
    duracaoMs: 4000,
  },
  {
    acao: { tipo: "posicionar", territorio: "brasil", quantidade: 2 },
    legenda:
      "Ana tem a maioria da América do Sul: os 2 exércitos do bônus do continente vão para o Brasil…",
    duracaoMs: 3200,
  },
  {
    acao: { tipo: "posicionar", territorio: "venezuela", quantidade: 3 },
    legenda: "…e os 3 exércitos livres, para a Venezuela.",
    duracaoMs: 2600,
  },
  {
    acao: { tipo: "encerrarRecebimento" },
    legenda: "Recebimento encerrado: hora de atacar.",
    duracaoMs: 2200,
  },
  {
    acao: {
      tipo: "iniciarAtaqueAereo",
      alvo: "argentina",
      daBase: 3,
      cartas: { carta: "peru-argentina", numericas: ["num2-01"] },
    },
    legenda:
      "Ataque aéreo sobre a Argentina: 3 bombardeiros da base e mais 3 da caixa, pela carta Argentina + numérica +2.",
    duracaoMs: 4200,
    semJanelaDeCombate: true,
  },
  {
    acao: { tipo: "rolarAntiaereo" },
    dados: [1],
    legenda: "Bruno rola a antiaérea e derruba 1 bombardeiro.",
    duracaoMs: 3200,
  },
  {
    acao: { tipo: "rolarAtaqueAereo" },
    dados: [2],
    legenda: "Ana rola o ataque aéreo: 2 exércitos da Argentina abatidos.",
    duracaoMs: 3200,
  },
  {
    acao: { tipo: "continuarAtaqueAereo" },
    legenda: "Ana decide continuar: começa um novo ciclo.",
    duracaoMs: 1800,
  },
  {
    acao: { tipo: "rolarAntiaereo" },
    dados: [0],
    legenda: "A antiaérea erra: nenhum bombardeiro abatido.",
    duracaoMs: 3000,
  },
  {
    acao: { tipo: "rolarAtaqueAereo" },
    dados: [3],
    legenda: "Ataque certeiro: mais 3 exércitos abatidos.",
    duracaoMs: 3200,
  },
  {
    acao: { tipo: "encerrarAtaqueAereo" },
    legenda: "Ana encerra o ataque aéreo: os 5 sobreviventes voltam para a base.",
    duracaoMs: 3800,
  },
  {
    // Sem ação: a janela do ataque aéreo fecha antes de a do terrestre abrir.
    legenda: "Com a Argentina enfraquecida, Ana prepara o ataque por terra.",
    duracaoMs: 2200,
  },
  {
    acao: { tipo: "iniciarAtaqueTerrestre", origem: "brasil", alvo: "argentina" },
    legenda: "Agora por terra: Ana ataca a Argentina a partir do Brasil.",
    duracaoMs: 2600,
  },
  {
    acao: { tipo: "atacar", origem: "brasil", alvo: "argentina", dados: 3 },
    dados: [4, 3, 2],
    legenda: "Ana ataca com 3 dados.",
    duracaoMs: 2600,
  },
  {
    acao: { tipo: "rolarDefesa" },
    dados: [6, 5, 1],
    legenda: "Bruno defende bem: Ana perde 2 exércitos e a Argentina perde 1.",
    duracaoMs: 3600,
  },
  {
    acao: { tipo: "atacar", origem: "brasil", alvo: "argentina", dados: 3 },
    dados: [6, 2, 1],
    legenda: "Ana insiste e ataca de novo.",
    duracaoMs: 2600,
  },
  {
    acao: { tipo: "rolarDefesa" },
    dados: [4, 3],
    legenda: "Empate na troca: cada lado perde 1 exército.",
    duracaoMs: 3600,
  },
  {
    acao: { tipo: "atacar", origem: "brasil", alvo: "argentina", dados: 3 },
    dados: [6, 5, 3],
    legenda: "Último ataque…",
    duracaoMs: 2600,
  },
  {
    acao: { tipo: "rolarDefesa" },
    dados: [2],
    legenda: "…e a Argentina cai! Ana conquista o território.",
    duracaoMs: 3600,
  },
  {
    acao: { tipo: "moverAposConquista", quantidade: 3 },
    legenda: "Ana move 3 exércitos para a Argentina e domina toda a América do Sul.",
    duracaoMs: 3400,
  },
  {
    acao: { tipo: "encerrarAtaqueTerrestre" },
    legenda: "Combate encerrado.",
    duracaoMs: 2000,
  },
  {
    acao: { tipo: "encerrarAtaques" },
    legenda: "Ana encerra os ataques e passa ao deslocamento.",
    duracaoMs: 2400,
  },
  {
    acao: { tipo: "deslocar", origem: "egito", destino: "brasil", quantidade: 3 },
    legenda: "Aerotransporte entre centros estratégicos: 3 exércitos voam do Egito para o Brasil.",
    duracaoMs: 3400,
  },
  {
    acao: { tipo: "encerrarJogada" },
    legenda:
      "Ana encerra a jogada e, por ter conquistado um território, compra 3 cartas. A vez passa a Bruno.",
    duracaoMs: 4000,
  },
  {
    legenda: "Fim da simulação. O tabuleiro volta a ficar vazio.",
    duracaoMs: 3000,
  },
];

// Faces do dado que a ação rola (para converter o valor desejado no índice do sorteio).
function facesDe(acao: Acao, estado: EstadoPartida): readonly number[] {
  switch (acao.tipo) {
    case "rolarAntiaereo":
      return estado.parametros.facesAntiaereo;
    case "rolarAtaqueAereo":
      return estado.parametros.facesAtaqueAereo;
    default:
      return FACES_D6;
  }
}

let cache: QuadroDaSimulacao[] | null = null;

export function montarSimulacao(): Simulacao {
  cache ??= montarQuadros();
  return { quadros: cache, mesa: mesaDaSimulacao };
}

function montarQuadros(): QuadroDaSimulacao[] {
  let estado = estadoInicial();
  return ROTEIRO.map((passo, seq) => {
    let eventos: Evento[] = [];
    if (passo.acao) {
      const acao = passo.acao;
      const faces = facesDe(acao, estado);
      const rng = rngRoteirizado((passo.dados ?? []).map((v) => indiceDaFace(faces, v)));
      const r = aplicarAcao(estado, jogadorQueAge(estado), acao, rng);
      if (!r.ok) throw new Error(`Simulação: ${acao.tipo} recusada — ${r.erro.mensagem}`);
      if (rng.restantes() !== 0) throw new Error(`Simulação: ${acao.tipo} sobrou dado roteirizado`);
      estado = r.estado;
      eventos = eventosParaJogador(r.eventos, null);
    }
    return {
      visao: visaoDoJogador(estado, null),
      eventos,
      seq,
      legenda: passo.legenda,
      duracaoMs: passo.duracaoMs ?? 2600,
      semJanelaDeCombate: passo.semJanelaDeCombate ?? false,
    };
  });
}

const NOMES = new Map(JOGADORES.map((j) => [j.id, j.nome]));
const CORES = new Map(JOGADORES.map((j) => [j.id, j.cor]));

function mesaDaSimulacao(visao: VisaoPartida): Mesa {
  return {
    nome: (id) => (id === null ? "—" : (NOMES.get(id) ?? "?")),
    avatar: () => null,
    cor: (id) => (id === null ? null : (CORES.get(id) ?? null)),
    robo: () => false,
    jogadorDaVez: visao.jogadores[visao.vez],
  };
}

// Ids dos jogadores da simulação (todos "acompanhando" a partida).
export const JOGADORES_DA_SIMULACAO: readonly string[] = JOGADORES.map((j) => j.id);
