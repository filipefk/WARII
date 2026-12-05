// Uma ação do jogo pelo socket: aplica no engine com a RNG crypto, grava ação + sorteios (e o
// snapshot, quando for a hora) numa transação que confere o seq, e emite a cada jogador os eventos filtrados e a sua visão.
import {
  type Acao,
  aplicarAcao,
  type EstadoPartida,
  eventosParaJogador,
  gravarRng,
  visaoDoJogador,
} from "@warii/engine";
import type { Confirmacao, StatusPartida } from "@warii/shared";
import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { auditar } from "../auditoria.js";
import { db } from "../db/index.js";
import { acoesPartida, partidas, snapshots } from "../db/schema.js";
import { fecharGravacaoAtiva } from "../gravacoes/gravacoes.js";
import { contarAcao } from "../metricas.js";
import { rngCrypto } from "../partidas/rng.js";
import { emitirEstado } from "./emissao.js";
import {
  descartarPartida,
  escolhaAtual,
  guardarEscolha,
  guardarPartida,
  naFila,
  partidaAtiva,
} from "./partidasAtivas.js";
import {
  agendarRobo,
  avisarEmpateNoSorteio,
  avisarResultadoDoCombate,
  avisarSorteioConcluido,
} from "./robos.js";
import { salaDaPartida, salaDoJogador, type ServidorIo } from "./tipos.js";

// Ações no máximo entre dois snapshots (além dos gravados a cada nova vez e no fim).
export const INTERVALO_SNAPSHOT = 50;

export function precisaDeSnapshot(
  antes: EstadoPartida,
  depois: EstadoPartida,
  acoesDesdeOUltimo: number,
): boolean {
  const comecouUmaVez = depois.fase === "RECEBER" && antes.fase !== "RECEBER";
  return depois.fase === "FIM" || comecouUmaVez || acoesDesdeOUltimo >= INTERVALO_SNAPSHOT;
}

// Ação de um jogador conectado: entra na fila da partida e, se aceita, chama o robô que tiver a
// vez em seguida.
export async function processarAcao(
  io: ServidorIo,
  log: FastifyBaseLogger,
  partidaId: string,
  usuarioId: string,
  acao: Acao,
): Promise<Confirmacao> {
  // Zerar as raivas é só do administrador, pela rota REST (admin/rotas.ts).
  if (acao.tipo === "zerarRaivas") {
    return {
      ok: false,
      erro: { codigo: "ACAO_BLOQUEADA", mensagem: "só o administrador" },
    };
  }
  const confirmacao = await naFila(partidaId, () =>
    aplicarEGravar(io, log, partidaId, usuarioId, acao),
  );
  if (confirmacao.ok) agendarRobo(partidaId);
  return confirmacao;
}

// Aplica e grava a ação. Chamar sempre de dentro da fila da partida.
export async function aplicarEGravar(
  io: ServidorIo,
  log: FastifyBaseLogger,
  partidaId: string,
  usuarioId: string,
  acao: Acao,
): Promise<Confirmacao> {
  const atual = await partidaAtiva(partidaId);
  // Robôs nunca sentem raiva (a IA não a escolhe; isto só garante).
  if (acao.tipo === "raiva" && atual.robos.has(usuarioId)) {
    return { ok: false, erro: { codigo: "ACAO_BLOQUEADA", mensagem: "robôs não sentem raiva" } };
  }
  const { rng, sorteios } = gravarRng(rngCrypto());
  const resultado = aplicarAcao(atual.estado, usuarioId, acao, rng);
  contarAcao(resultado.ok);
  if (!resultado.ok) return { ok: false, erro: resultado.erro };

  const seq = atual.seq + 1;
  const novo = resultado.estado;
  const comSnapshot = precisaDeSnapshot(atual.estado, novo, seq - atual.seqSnapshot);
  const terminou = novo.fase === "FIM";

  const gravou = await db.transaction(async (tx): Promise<"ok" | "seq" | "status" | "sumiu"> => {
    const [linha] = await tx
      .select({ seq: partidas.seq, status: partidas.status })
      .from(partidas)
      .where(eq(partidas.id, partidaId))
      .for("update");
    // Apagada ou encerrada pelo administrador (admin/partidas.ts).
    if (!linha) return "sumiu";
    if (linha.status !== "em_andamento") return "status";
    // Outro processo (ou um estado antigo na memória) mexeu na partida: não grava nada.
    if (linha.seq !== atual.seq) return "seq";
    await tx
      .insert(acoesPartida)
      .values({ partidaId, seq, usuarioId, tipo: acao.tipo, acao, sorteios });
    if (comSnapshot) await tx.insert(snapshots).values({ partidaId, seq, estado: novo });
    const agora = new Date();
    await tx
      .update(partidas)
      .set({
        seq,
        atualizadaEm: agora,
        ...(terminou && {
          status: "encerrada" satisfies StatusPartida,
          vencedorId: novo.vencedor,
          encerradaEm: agora,
        }),
      })
      .where(eq(partidas.id, partidaId));
    if (terminou) await fecharGravacaoAtiva(tx, partidaId, seq);
    return "ok";
  });

  if (gravou === "sumiu" || gravou === "status") {
    descartarPartida(partidaId);
    return {
      ok: false,
      erro:
        gravou === "sumiu"
          ? { codigo: "PARTIDA_INEXISTENTE", mensagem: "partida inexistente" }
          : { codigo: "PARTIDA_ENCERRADA", mensagem: "a partida foi encerrada" },
    };
  }
  if (gravou === "seq") {
    descartarPartida(partidaId);
    emitirEstado(io, partidaId, await partidaAtiva(partidaId));
    return {
      ok: false,
      erro: {
        codigo: "ESTADO_DESATUALIZADO",
        mensagem: "a partida mudou enquanto a ação era processada; o estado foi reenviado",
      },
    };
  }

  if (terminou) auditar(log, "partida_encerrada", { partidaId, vencedorId: novo.vencedor, seq });
  if (resultado.eventos.some((e) => e.tipo === "distribuidorSorteado")) {
    avisarSorteioConcluido(partidaId);
  } else if (resultado.eventos.some((e) => e.tipo === "empateNoSorteio")) {
    avisarEmpateNoSorteio(partidaId);
  } else if (
    resultado.eventos.some((e) => e.tipo === "ataqueTerrestre" || e.tipo === "cicloAereo")
  ) {
    // Todos os dados do combate na mesa: os robôs esperam um pouco mais antes de seguir.
    avisarResultadoDoCombate(partidaId);
  }
  guardarPartida(partidaId, {
    estado: novo,
    seq,
    seqSnapshot: comSnapshot ? seq : atual.seqSnapshot,
    robos: atual.robos,
  });
  for (const jogador of novo.jogadores) {
    io.to(salaDoJogador(partidaId, jogador.id)).emit(
      "eventos",
      partidaId,
      eventosParaJogador(resultado.eventos, jogador.id),
      visaoDoJogador(novo, jogador.id),
      seq,
    );
  }
  // A raiva (e zerar as raivas) não muda nada da vez: a escolha em andamento de quem age continua valendo no seq novo
  // (senão quem acompanha perderia o espelho até a próxima mudança).
  if (acao.tipo === "raiva" || acao.tipo === "zerarRaivas") {
    const escolha = escolhaAtual(partidaId, atual.seq);
    if (escolha) {
      const nova = { ...escolha, seq };
      guardarEscolha(partidaId, nova);
      io.to(salaDaPartida(partidaId)).emit("escolha", partidaId, nova);
    }
  }
  return { ok: true };
}
