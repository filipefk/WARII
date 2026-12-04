// Monta a reprodução de uma gravação a partir do log (sem banco: testável). Repete o log até o
// início da gravação e, dali até o fim, aplica ação a ação guardando o que quem gravou recebeu pelo
// socket: os eventos filtrados (eventosParaJogador) e a visão dele (visaoDoJogador). A resposta vai
// comprimida (gzip): cada quadro leva uma visão inteira.
import { gzipSync } from "node:zlib";
import { type EstadoPartida, eventosParaJogador, visaoDoJogador } from "@warii/engine";
import type { ReproducaoDto } from "@warii/shared";
import { aplicarLinha, type LinhaDoLog, repetirLog } from "../tempoReal/partidasAtivas.js";

export interface EntradaDaReproducao {
  id: string;
  partidaNome: string;
  gravador: { id: string; nome: string };
  participantes: { id: string; nome: string; robo: boolean }[];
  seqInicio: number;
  seqFim: number;
  // Snapshot mais recente com seq ≤ seqInicio (nulo: repete desde a criação).
  snapshot: { seq: number; estado: EstadoPartida } | null;
  // Linhas do log depois do snapshot até seqFim, em ordem.
  linhas: readonly LinhaDoLog[];
  criadaEm: Date;
}

export interface Reproducao {
  dto: ReproducaoDto;
  // O mesmo DTO em JSON, já comprimido.
  gzip: Buffer;
}

export function montarReproducaoDto(entrada: EntradaDaReproducao): ReproducaoDto {
  const { gravador, seqInicio, seqFim, snapshot, linhas } = entrada;
  const desde = snapshot?.seq ?? -1;
  const antes = linhas.filter((l) => l.seq <= seqInicio);
  const durante = linhas.filter((l) => l.seq > seqInicio && l.seq <= seqFim);
  let estado = repetirLog(snapshot?.estado ?? null, desde, antes, seqInicio);
  const inicial = { seq: seqInicio, visao: visaoDoJogador(estado, gravador.id) };

  const quadros: ReproducaoDto["quadros"] = [];
  let esperado = seqInicio + 1;
  for (const linha of durante) {
    if (linha.seq !== esperado) {
      throw new Error(`buraco no log: esperado seq ${esperado}, veio ${linha.seq}`);
    }
    const resultado = aplicarLinha(estado, linha);
    estado = resultado.estado;
    quadros.push({
      seq: linha.seq,
      eventos: eventosParaJogador(resultado.eventos, gravador.id),
      visao: visaoDoJogador(estado, gravador.id),
    });
    esperado++;
  }
  if (esperado !== seqFim + 1) {
    throw new Error(`o log termina no seq ${esperado - 1}, mas a gravação vai até o ${seqFim}`);
  }

  return {
    id: entrada.id,
    partida: { nome: entrada.partidaNome },
    gravador,
    participantes: entrada.participantes,
    inicial,
    quadros,
    criadaEm: entrada.criadaEm.toISOString(),
  };
}

export function montarReproducao(entrada: EntradaDaReproducao): Reproducao {
  const dto = montarReproducaoDto(entrada);
  return { dto, gzip: gzipSync(JSON.stringify(dto)) };
}
