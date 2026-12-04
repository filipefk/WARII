// Faz os robôs jogarem: quando quem deve agir é um jogador controlado pelo servidor (o da vez, ou
// o defensor que tem dados a rolar), espera um pouco (para quem acompanha ver o combate), pede a
// ação ao robô do engine (`decidirAcao`, que só vê a visão dele) e a aplica pelo mesmo caminho das
// ações humanas (`aplicarEGravar`, na fila da partida). Repete até a ação caber a um humano ou a
// partida acabar.
import { decidirAcao, jogadoresQueAgem, visaoDoJogador } from "@warii/engine";
import type { FastifyBaseLogger } from "fastify";
import { auditar } from "../auditoria.js";
import { config } from "../config.js";
import { contarErroInterno } from "../metricas.js";
import { rngCrypto } from "../partidas/rng.js";
import { aplicarEGravar } from "./acoes.js";
import { ErroDeTempoReal } from "./erros.js";
import { naFila, partidaAtiva } from "./partidasAtivas.js";
import type { ServidorIo } from "./tipos.js";

// Ações no máximo numa mesma vez de um robô; passou disso, ele é dado como travado.
export const LIMITE_ACOES_POR_VEZ = 400;

interface Piloto {
  readonly io: ServidorIo;
  readonly log: FastifyBaseLogger;
}

const PARTIDA_FORA_DE_JOGO = new Set(["PARTIDA_ENCERRADA", "PARTIDA_INEXISTENTE"]);

let piloto: Piloto | null = null;
const agendados = new Map<string, NodeJS.Timeout>();
// Contagem de ações da vez atual de cada partida ("rodada:vez" → quantidade).
const contagens = new Map<string, { vez: string; acoes: number }>();
const travadas = new Set<string>();
// Até quando os robôs de cada partida esperam antes de agir: depois do sorteio do distribuidor
// (a mesa ainda vê o resultado, ROBO_ESPERA_SORTEIO_MS) e depois de um empate nele, antes do dado
// do desempate (ROBO_ESPERA_EMPATE_MS) e depois que um combate tem todos os dados rolados
// (ROBO_ATRASO_MS + ROBO_ESPERA_COMBATE_MS, para a mesa ver o resultado).
const esperas = new Map<string, number>();

export function iniciarRobos(io: ServidorIo, log: FastifyBaseLogger): void {
  piloto = { io, log };
}

export function pararRobos(): void {
  piloto = null;
  for (const t of agendados.values()) clearTimeout(t);
  agendados.clear();
  contagens.clear();
  travadas.clear();
  esperas.clear();
}

// Esquece a partida (encerrada ou apagada pelo administrador): cancela a jogada agendada.
export function esquecerRobo(partidaId: string): void {
  clearTimeout(agendados.get(partidaId));
  agendados.delete(partidaId);
  contagens.delete(partidaId);
  travadas.delete(partidaId);
  esperas.delete(partidaId);
}

export function avisarSorteioConcluido(partidaId: string): void {
  esperas.set(partidaId, Date.now() + config.ROBO_ESPERA_SORTEIO_MS);
}

export function avisarEmpateNoSorteio(partidaId: string): void {
  esperas.set(partidaId, Date.now() + config.ROBO_ESPERA_EMPATE_MS);
}

export function avisarResultadoDoCombate(partidaId: string): void {
  esperas.set(partidaId, Date.now() + config.ROBO_ATRASO_MS + config.ROBO_ESPERA_COMBATE_MS);
}

// Tempo que ainda falta da espera (0 = pode jogar).
function espera(partidaId: string): number {
  const ate = esperas.get(partidaId);
  if (ate === undefined) return 0;
  const falta = ate - Date.now();
  if (falta <= 0) esperas.delete(partidaId);
  return Math.max(0, falta);
}

// Agenda a próxima jogada se a vez for de um robô. Pode ser chamada à vontade: há no máximo um
// agendamento por partida, e a conferência da vez é feita na hora de jogar.
export function agendarRobo(partidaId: string): void {
  if (piloto === null || agendados.has(partidaId) || travadas.has(partidaId)) return;
  const temporizador = setTimeout(
    () => {
      agendados.delete(partidaId);
      void jogar(partidaId);
    },
    Math.max(config.ROBO_ATRASO_MS, espera(partidaId)),
  );
  temporizador.unref();
  agendados.set(partidaId, temporizador);
}

function travar(partidaId: string, motivo: string, dados: Record<string, unknown> = {}): void {
  travadas.add(partidaId);
  if (piloto === null) return;
  contarErroInterno();
  auditar(piloto.log, "robo_travado", { partidaId, motivo, ...dados });
}

async function jogar(partidaId: string): Promise<void> {
  const atual = piloto;
  if (atual === null) return;
  const { io, log } = atual;
  try {
    const continuar = await naFila(partidaId, async () => {
      const partida = await partidaAtiva(partidaId);
      const estado = partida.estado;
      if (estado.fase === "FIM") return false;
      // Agendado antes do fim do sorteio ou de um empate nele: cumpre a espera.
      if (espera(partidaId) > 0) return true;
      // No sorteio do distribuidor vários podem agir; os robôs rolam um de cada vez.
      const roboId = jogadoresQueAgem(estado).find((id) => partida.robos.has(id));
      if (roboId === undefined) return false;

      const vez =
        estado.fase === "PREP_DISTRIBUIDOR"
          ? `sorteio:${estado.sorteioDistribuidor?.rodadas.length ?? 0}`
          : `${estado.rodada}:${estado.vez}`;
      const contagem = contagens.get(partidaId);
      const acoes = contagem?.vez === vez ? contagem.acoes + 1 : 1;
      contagens.set(partidaId, { vez, acoes });
      if (acoes > LIMITE_ACOES_POR_VEZ) {
        travar(partidaId, "limite de ações na vez", { roboId, acoes });
        return false;
      }

      const acao = decidirAcao(visaoDoJogador(estado, roboId), rngCrypto());
      const confirmacao = await aplicarEGravar(io, log, partidaId, roboId, acao);
      if (confirmacao.ok) return true;
      // O estado mudou por fora: foi recarregado, então tenta de novo.
      if (confirmacao.erro.codigo === "ESTADO_DESATUALIZADO") return true;
      // Encerrada ou apagada pelo administrador: não há mais o que jogar.
      if (PARTIDA_FORA_DE_JOGO.has(confirmacao.erro.codigo)) return false;
      travar(partidaId, "ação recusada", {
        roboId,
        acao: acao.tipo,
        erro: confirmacao.erro.codigo,
      });
      return false;
    });
    if (continuar) agendarRobo(partidaId);
    else contagens.delete(partidaId);
  } catch (erro) {
    // Apagada pelo administrador entre o agendamento e a jogada.
    if (erro instanceof ErroDeTempoReal && PARTIDA_FORA_DE_JOGO.has(erro.codigo)) return;
    log.error({ err: erro, partidaId }, "falha na jogada do robô");
    travar(partidaId, "erro na jogada");
  }
}
