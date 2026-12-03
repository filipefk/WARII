// Criação da partida (WARII.md §4.1–4.3): sorteio do distribuidor, distribuição das cartas de CE
// e, com 5 jogadores, a fase de escolha. As cores já vêm escolhidas do lobby, na ordem da mesa.

import { CARTAS_DE_TROCA, type CartaId } from "../data/cartas.js";
import { IDS_CORES, type CorId } from "../data/cores.js";
import { FACES_D6 } from "../data/dados.js";
import type { TerritorioId } from "../data/territorios.js";
import { type Contexto, emitir } from "./contexto.js";
import { type EstadoPartida, type EstadoTerritorio, type JogadorId, turnoVazio } from "./estado.js";
import { type Parametros, validarParametros } from "./parametros.js";
import { iniciarOcupacao } from "./preparacao.js";
import { exigir, RecusaRegra, type Resultado } from "./resultado.js";
import { embaralhar, rolar, type Rng } from "./rng.js";
import { copiaJson, porTerritorio } from "./util.js";

export interface JogadorInicial {
  readonly id: JogadorId;
  readonly cor: CorId;
}

// `sorteioPelosJogadores`: o distribuidor sai dos dados que cada jogador rola na fase
// PREP_DISTRIBUIDOR (ação rolarDistribuidor), em vez de ser sorteado aqui. As partidas antigas não
// têm a opção e são repetidas do log com o sorteio automático.
export interface OpcoesDaCriacao {
  readonly sorteioPelosJogadores?: boolean;
}

export const MINIMO_JOGADORES = 3;
export const MAXIMO_JOGADORES = 6;

export function criarPartida(
  jogadores: readonly JogadorInicial[],
  parametros: Parametros,
  rng: Rng,
  opcoes: OpcoesDaCriacao = {},
): Resultado {
  try {
    validarEntrada(jogadores, parametros);
    const ctx: Contexto = { estado: estadoInicial(jogadores, parametros), eventos: [], rng };
    if (opcoes.sorteioPelosJogadores === true) {
      iniciarSorteio(ctx);
    } else {
      sortearDistribuidor(ctx);
      distribuirCentros(ctx);
    }
    return { ok: true, estado: ctx.estado, eventos: ctx.eventos };
  } catch (e) {
    if (e instanceof RecusaRegra)
      return { ok: false, erro: { codigo: e.codigo, mensagem: e.message } };
    throw e;
  }
}

function validarEntrada(jogadores: readonly JogadorInicial[], parametros: Parametros): void {
  exigir(
    jogadores.length >= MINIMO_JOGADORES && jogadores.length <= MAXIMO_JOGADORES,
    "JOGADORES_INVALIDOS",
    `A partida precisa de ${MINIMO_JOGADORES} a ${MAXIMO_JOGADORES} jogadores`,
  );
  const ids = jogadores.map((j) => j.id);
  exigir(
    ids.every((id) => typeof id === "string" && id.length > 0) && new Set(ids).size === ids.length,
    "JOGADORES_INVALIDOS",
    "Ids de jogador vazios ou repetidos",
  );
  const cores = jogadores.map((j) => j.cor);
  exigir(
    cores.every((c) => (IDS_CORES as readonly string[]).includes(c)) &&
      new Set(cores).size === cores.length,
    "JOGADORES_INVALIDOS",
    "Cores inválidas ou repetidas",
  );
  const erros = validarParametros(parametros);
  exigir(erros.length === 0, "PARAMETROS_INVALIDOS", `Parâmetros inválidos: ${erros.join("; ")}`);
}

function estadoInicial(
  jogadores: readonly JogadorInicial[],
  parametros: Parametros,
): EstadoPartida {
  const territorios = porTerritorio<EstadoTerritorio>(() => ({
    dono: null,
    exercitos: 0,
    chegaramNoTurno: 0,
  }));
  return {
    versao: 1,
    fase: "PREP_OCUPACAO",
    rodada: 0,
    etapaPrimeiraRodada: null,
    jogadores: jogadores.map((j) => ({
      id: j.id,
      cor: j.cor,
      objetivoId: null,
      objetivoOriginalId: null,
      cartas: [],
      bombardeirosBase: 0,
      bombardeirosCaixa: parametros.bombardeirosPorJogador,
      eliminado: false,
      eliminadoPor: null,
    })),
    vez: 0,
    distribuidor: 0,
    primeiroJogador: -1,
    territorios,
    monte: [],
    descarte: [],
    turno: turnoVazio(),
    vencedor: null,
    // Cópia, para o estado não compartilhar arrays com quem chamou.
    parametros: copiaJson(parametros),
  };
}

// Cada um rola um dado; empatados no maior valor rolam de novo (§4.1).
function sortearDistribuidor(ctx: Contexto): void {
  const estado = ctx.estado;
  let candidatos = estado.jogadores.map((_, i) => i);
  const rolagens: { jogador: JogadorId; valor: number }[][] = [];
  while (candidatos.length > 1) {
    const rodada = candidatos.map((i) => ({ i, valor: rolar(ctx.rng, FACES_D6) }));
    rolagens.push(
      rodada.map((r) => ({ jogador: estado.jogadores[r.i]?.id ?? "", valor: r.valor })),
    );
    const maior = Math.max(...rodada.map((r) => r.valor));
    candidatos = rodada.filter((r) => r.valor === maior).map((r) => r.i);
  }
  estado.distribuidor = candidatos[0] ?? 0;
  estado.vez = estado.distribuidor;
  emitir(ctx, {
    tipo: "distribuidorSorteado",
    rolagens,
    distribuidor: estado.jogadores[estado.distribuidor]?.id ?? "",
  });
}

// Sorteio pelos jogadores: todos rolam a primeira rodada, em qualquer ordem.
function iniciarSorteio(ctx: Contexto): void {
  const estado = ctx.estado;
  estado.fase = "PREP_DISTRIBUIDOR";
  estado.distribuidor = -1;
  estado.vez = 0;
  estado.sorteioDistribuidor = {
    rodadas: [estado.jogadores.map((j) => ({ jogador: j.id, valor: null }))],
  };
}

// O dado de um jogador no sorteio (§4.1). Quando todos da rodada rolaram, empatados no maior
// valor rolam de novo; sem empate, o maior vira o distribuidor e os CEs são distribuídos.
export function rolarDistribuidor(ctx: Contexto, jogadorId: JogadorId): void {
  const estado = ctx.estado;
  const rodadas = estado.sorteioDistribuidor?.rodadas;
  const rodada = rodadas?.at(-1);
  exigir(rodadas !== undefined && rodada !== undefined, "FASE_ERRADA", "Não há sorteio em curso");
  const minha = rodada.find((r) => r.jogador === jogadorId);
  exigir(minha !== undefined, "NAO_E_SUA_VEZ", "Você não está nesta rodada do sorteio");
  exigir(minha.valor === null, "NAO_E_SUA_VEZ", "Você já rolou o seu dado");
  const valor = rolar(ctx.rng, FACES_D6);
  minha.valor = valor;
  emitir(ctx, {
    tipo: "dadoDoDistribuidor",
    jogador: jogadorId,
    valor,
    rodada: rodadas.length - 1,
  });

  const pendente = rodada.find((r) => r.valor === null);
  if (pendente !== undefined) {
    estado.vez = indiceDe(estado, pendente.jogador);
    return;
  }
  const maior = Math.max(...rodada.map((r) => r.valor ?? 0));
  const empatados = rodada.filter((r) => r.valor === maior).map((r) => r.jogador);
  if (empatados.length > 1) {
    rodadas.push(empatados.map((jogador) => ({ jogador, valor: null })));
    estado.vez = indiceDe(estado, empatados[0] ?? "");
    emitir(ctx, { tipo: "empateNoSorteio", jogadores: empatados, valor: maior });
    return;
  }
  const vencedor = empatados[0] ?? "";
  estado.distribuidor = indiceDe(estado, vencedor);
  estado.vez = estado.distribuidor;
  emitir(ctx, {
    tipo: "distribuidorSorteado",
    rolagens: rodadas.map((r) => r.map((x) => ({ jogador: x.jogador, valor: x.valor ?? 0 }))),
    distribuidor: vencedor,
  });
  distribuirCentros(ctx);
}

function indiceDe(estado: EstadoPartida, id: JogadorId): number {
  const i = estado.jogadores.findIndex((j) => j.id === id);
  if (i < 0) throw new Error(`Jogador ${id} fora da partida`);
  return i;
}

// As cartas de CE são distribuídas uma a uma a partir do distribuidor, 2 exércitos em cada CE
// (§4.2). Com 5 jogadores só 10 são distribuídas; os 2 CEs restantes ficam vagos e são ocupados
// na ocupação, como os demais territórios (§4.3).
function distribuirCentros(ctx: Contexto): void {
  const estado = ctx.estado;
  const n = estado.jogadores.length;
  const cartasCe = embaralhar(
    ctx.rng,
    CARTAS_DE_TROCA.filter((c) => c.tipo === "territorio" && c.centro !== undefined),
  );
  const aDistribuir = n === 5 ? 10 : cartasCe.length;
  const recebidas = new Map<number, { cartas: CartaId[]; territorios: TerritorioId[] }>();
  cartasCe.slice(0, aDistribuir).forEach((carta, k) => {
    const i = (estado.distribuidor + k) % n;
    const ce = carta.tipo === "territorio" ? carta.centro : undefined;
    const j = estado.jogadores[i];
    if (ce === undefined || j === undefined) throw new Error("Carta de CE sem centro");
    estado.territorios[ce] = { dono: j.id, exercitos: 2, chegaramNoTurno: 0 };
    const r = recebidas.get(i) ?? { cartas: [], territorios: [] };
    r.cartas.push(carta.id);
    r.territorios.push(ce);
    recebidas.set(i, r);
  });
  for (let k = 0; k < n; k++) {
    const i = (estado.distribuidor + k) % n;
    const r = recebidas.get(i);
    const j = estado.jogadores[i];
    if (r !== undefined && j !== undefined) {
      emitir(ctx, { tipo: "centrosDistribuidos", jogador: j.id, ...r });
    }
  }
  iniciarOcupacao(ctx);
}
