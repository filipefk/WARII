// Gravações de um trecho da partida, feitas pelo anfitrião. Gravar é só marcar o intervalo do log
// (acoes_partida) — seq_inicio é o estado de onde a reprodução parte, seq_fim a última ação —; a
// reprodução (reproducao.ts) repete o log nesse intervalo na visão de quem gravou. Sem tempos de
// espera nem câmera: o log não os tem. Operações com a linha da partida travada, como no lobby.
import { visaoDoJogador } from "@warii/engine";
import {
  type AcessoGravacaoAdminDto,
  type AcessoGravacaoDto,
  CAMINHO_GRAVACAO,
  carregarGeografia,
  type GravacaoAdminDto,
  type GravacaoDto,
  type PaginaAcessosGravacoesDto,
  type StatusPartida,
} from "@warii/shared";
import { and, asc, desc, eq, gt, isNull, lte, sql } from "drizzle-orm";
import {
  antesDoCursor,
  LINHAS_POR_PAGINA_SEGURANCA,
  paginar,
  textoDoCursor,
} from "../auditoriaSeguranca.js";
import { config } from "../config.js";
import { colunasDoLocal, juntarLocal, localDaLinha } from "../dadosIp/local.js";
import { avisarIpNovo } from "../dadosIp/pesquisa.js";
import { db, type Executor, type Transacao } from "../db/index.js";
import {
  acessosGravacoes,
  acoesPartida,
  gravacoes,
  ipsPesquisados,
  nomeNaPartida,
  partidas,
  participantes,
  snapshots,
  usuarios,
} from "../db/schema.js";
import { repetirLog } from "../tempoReal/partidasAtivas.js";
import { montarSvgDaGravacao, renderizarPng } from "./imagem.js";
import { montarReproducao, type Reproducao } from "./reproducao.js";

export class ErroDeGravacao extends Error {
  constructor(
    readonly status: number,
    readonly codigo: string,
    mensagem: string,
  ) {
    super(mensagem);
    this.name = "ErroDeGravacao";
  }
}

const partidaInexistente = () =>
  new ErroDeGravacao(404, "PARTIDA_INEXISTENTE", "partida inexistente");
const gravacaoInexistente = () =>
  new ErroDeGravacao(404, "GRAVACAO_INEXISTENTE", "gravação inexistente");

export const urlDaGravacao = (id: string) => `${config.URL_PUBLICA}${CAMINHO_GRAVACAO}${id}`;

type LinhaGravacao = typeof gravacoes.$inferSelect;

function paraDto(g: LinhaGravacao, seqAtual: number): GravacaoDto {
  const fim = g.seqFim ?? seqAtual;
  return {
    id: g.id,
    url: urlDaGravacao(g.id),
    seqInicio: g.seqInicio,
    seqFim: g.seqFim,
    jogadas: Math.max(0, fim - g.seqInicio),
    criadaEm: g.criadaEm.toISOString(),
    encerradaEm: g.encerradaEm?.toISOString() ?? null,
  };
}

// Trava a partida e confere que quem pede é o anfitrião (quem não participa: 404).
async function travarComoAnfitriao(
  tx: Transacao,
  partidaId: string,
  usuarioId: string,
): Promise<{ status: StatusPartida; seq: number }> {
  const [partida] = await tx
    .select({ status: partidas.status, seq: partidas.seq, anfitriaoId: partidas.anfitriaoId })
    .from(partidas)
    .where(eq(partidas.id, partidaId))
    .for("update");
  if (!partida || partida.status === "cancelada") throw partidaInexistente();
  if (partida.anfitriaoId !== usuarioId) {
    const [participa] = await tx
      .select({ id: participantes.usuarioId })
      .from(participantes)
      .where(and(eq(participantes.partidaId, partidaId), eq(participantes.usuarioId, usuarioId)));
    if (!participa) throw partidaInexistente();
    throw new ErroDeGravacao(403, "SOMENTE_ANFITRIAO", "só o anfitrião pode gravar a partida");
  }
  return partida;
}

// Começa a gravar no seq indicado (o atual da partida). Usada também ao iniciar a partida já
// gravando (seq 0: o sorteio do distribuidor entra na gravação).
export async function inserirGravacao(
  executor: Executor,
  partidaId: string,
  usuarioId: string,
  seqInicio: number,
): Promise<LinhaGravacao> {
  const [criada] = await executor
    .insert(gravacoes)
    .values({ partidaId, usuarioId, seqInicio })
    .returning();
  if (!criada) throw new Error("gravação não criada");
  return criada;
}

async function ativa(executor: Executor, partidaId: string): Promise<LinhaGravacao | undefined> {
  const [linha] = await executor
    .select()
    .from(gravacoes)
    .where(and(eq(gravacoes.partidaId, partidaId), isNull(gravacoes.seqFim)));
  return linha;
}

export async function iniciarGravacao(partidaId: string, usuarioId: string): Promise<GravacaoDto> {
  return db.transaction(async (tx) => {
    const partida = await travarComoAnfitriao(tx, partidaId, usuarioId);
    if (partida.status !== "em_andamento") {
      throw new ErroDeGravacao(409, "PARTIDA_NAO_EM_ANDAMENTO", "a partida não está em andamento");
    }
    if (await ativa(tx, partidaId)) {
      throw new ErroDeGravacao(409, "GRAVACAO_ATIVA", "a partida já está sendo gravada");
    }
    return paraDto(await inserirGravacao(tx, partidaId, usuarioId, partida.seq), partida.seq);
  });
}

export async function pararGravacao(partidaId: string, usuarioId: string): Promise<GravacaoDto> {
  // A gravação vazia é apagada e a recusa vem depois da transação (lançar dentro dela desfaria o
  // apagamento).
  const resultado = await db.transaction(async (tx) => {
    const partida = await travarComoAnfitriao(tx, partidaId, usuarioId);
    const atual = await ativa(tx, partidaId);
    if (!atual) throw new ErroDeGravacao(409, "SEM_GRAVACAO", "a partida não está sendo gravada");
    if (partida.seq <= atual.seqInicio) {
      await tx.delete(gravacoes).where(eq(gravacoes.id, atual.id));
      return null;
    }
    const [fechada] = await tx
      .update(gravacoes)
      .set({ seqFim: partida.seq, encerradaEm: new Date() })
      .where(eq(gravacoes.id, atual.id))
      .returning();
    if (!fechada) throw gravacaoInexistente();
    return paraDto(fechada, partida.seq);
  });
  if (resultado === null) {
    throw new ErroDeGravacao(
      409,
      "GRAVACAO_VAZIA",
      "nenhuma jogada foi feita durante a gravação; ela foi descartada",
    );
  }
  return resultado;
}

// Fecha a gravação ativa quando a partida termina (fim do jogo ou encerrada pelo administrador).
// Sem jogada gravada, ela é descartada.
export async function fecharGravacaoAtiva(
  tx: Transacao,
  partidaId: string,
  seq: number,
): Promise<void> {
  const atual = await ativa(tx, partidaId);
  if (!atual) return;
  if (seq <= atual.seqInicio) {
    await tx.delete(gravacoes).where(eq(gravacoes.id, atual.id));
    return;
  }
  await tx
    .update(gravacoes)
    .set({ seqFim: seq, encerradaEm: new Date() })
    .where(eq(gravacoes.id, atual.id));
}

export async function listarGravacoes(
  partidaId: string,
  usuarioId: string,
): Promise<GravacaoDto[]> {
  return db.transaction(async (tx) => {
    const partida = await travarComoAnfitriao(tx, partidaId, usuarioId);
    const linhas = await tx
      .select()
      .from(gravacoes)
      .where(eq(gravacoes.partidaId, partidaId))
      .orderBy(desc(gravacoes.criadaEm));
    return linhas.map((g) => paraDto(g, partida.seq));
  });
}

export async function apagarGravacao(
  partidaId: string,
  usuarioId: string,
  gravacaoId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await travarComoAnfitriao(tx, partidaId, usuarioId);
    const apagadas = await tx
      .delete(gravacoes)
      .where(and(eq(gravacoes.id, gravacaoId), eq(gravacoes.partidaId, partidaId)))
      .returning({ id: gravacoes.id });
    if (apagadas.length === 0) throw gravacaoInexistente();
  });
  esquecer(gravacaoId);
}

// Todas as gravações (administrador), das mais recentes para as mais antigas.
export async function listarTodasAsGravacoes(): Promise<GravacaoAdminDto[]> {
  const linhas = await db
    .select({
      gravacao: gravacoes,
      partidaNome: partidas.nome,
      partidaStatus: partidas.status,
      partidaSeq: partidas.seq,
      gravadorNome: usuarios.nome,
      gravadorAvatar: usuarios.avatarVersao,
      acessos: sql<number>`(select count(*)::int from ${acessosGravacoes} where ${acessosGravacoes.gravacaoId} = ${gravacoes.id})`,
    })
    .from(gravacoes)
    .innerJoin(partidas, eq(partidas.id, gravacoes.partidaId))
    .innerJoin(usuarios, eq(usuarios.id, gravacoes.usuarioId))
    .orderBy(desc(gravacoes.criadaEm));
  return linhas.map((l) => ({
    ...paraDto(l.gravacao, l.partidaSeq),
    partida: { id: l.gravacao.partidaId, nome: l.partidaNome, status: l.partidaStatus },
    gravador: { id: l.gravacao.usuarioId, nome: l.gravadorNome, avatar: l.gravadorAvatar },
    acessos: l.acessos,
  }));
}

// O mesmo IP assistindo a mesma gravação dentro desta janela conta um acesso só.
export const JANELA_ACESSO_GRAVACAO = "5 hours";

// Acesso pelo link público. Um insert só: não grava se o IP já tem acesso a esta gravação na janela.
export async function registrarAcessoGravacao(gravacaoId: string, ip: string): Promise<void> {
  await db.execute(sql`
    insert into ${acessosGravacoes} (gravacao_id, ip)
    select ${gravacaoId}, ${ip}
    where not exists (
      select 1 from ${acessosGravacoes}
      where ${acessosGravacoes.gravacaoId} = ${gravacaoId}
        and ${acessosGravacoes.ip} = ${ip}
        and ${acessosGravacoes.criadoEm} > now() - ${JANELA_ACESSO_GRAVACAO}::interval
    )`);
  avisarIpNovo(ip);
}

// Acessos a todas as gravações (administrador, aba Segurança), em páginas do mais recente ao mais
// antigo, antes do instante `antes` (o `proximo` da página anterior).
export async function listarAcessosDeTodasAsGravacoes(
  antes?: string,
): Promise<PaginaAcessosGravacoesDto> {
  const linhas = await db
    .select({
      id: acessosGravacoes.id,
      ip: acessosGravacoes.ip,
      criadoEm: acessosGravacoes.criadoEm,
      cursor: textoDoCursor(acessosGravacoes.criadoEm),
      gravacaoId: gravacoes.id,
      partidaId: partidas.id,
      partidaNome: partidas.nome,
      gravadorId: usuarios.id,
      gravadorNome: usuarios.nome,
      ...colunasDoLocal,
    })
    .from(acessosGravacoes)
    .innerJoin(gravacoes, eq(gravacoes.id, acessosGravacoes.gravacaoId))
    .innerJoin(partidas, eq(partidas.id, gravacoes.partidaId))
    .innerJoin(usuarios, eq(usuarios.id, gravacoes.usuarioId))
    .leftJoin(ipsPesquisados, juntarLocal(acessosGravacoes.ip))
    .where(antesDoCursor(acessosGravacoes.criadoEm, antes))
    .orderBy(desc(acessosGravacoes.criadoEm))
    .limit(LINHAS_POR_PAGINA_SEGURANCA + 1);
  const { pagina, proximo } = paginar(linhas);
  const dtos: AcessoGravacaoAdminDto[] = pagina.map((l) => ({
    id: l.id,
    ip: l.ip,
    local: localDaLinha(l),
    criadoEm: l.criadoEm.toISOString(),
    gravacao: { id: l.gravacaoId, url: urlDaGravacao(l.gravacaoId) },
    partida: { id: l.partidaId, nome: l.partidaNome },
    gravador: { id: l.gravadorId, nome: l.gravadorNome },
  }));
  return { linhas: dtos, proximo };
}

// Acessos de uma gravação (administrador), do mais recente ao mais antigo.
export async function listarAcessosDaGravacao(gravacaoId: string): Promise<AcessoGravacaoDto[]> {
  const [existe] = await db
    .select({ id: gravacoes.id })
    .from(gravacoes)
    .where(eq(gravacoes.id, gravacaoId));
  if (!existe) throw gravacaoInexistente();
  const linhas = await db
    .select({ ip: acessosGravacoes.ip, criadoEm: acessosGravacoes.criadoEm, ...colunasDoLocal })
    .from(acessosGravacoes)
    .leftJoin(ipsPesquisados, juntarLocal(acessosGravacoes.ip))
    .where(eq(acessosGravacoes.gravacaoId, gravacaoId))
    .orderBy(desc(acessosGravacoes.criadoEm));
  return linhas.map((l) => ({
    ip: l.ip,
    local: localDaLinha(l),
    criadoEm: l.criadoEm.toISOString(),
  }));
}

// Apagada pelo administrador (também a que está gravando: a partida segue sem gravar).
export async function apagarGravacaoPeloAdmin(gravacaoId: string): Promise<void> {
  const apagadas = await db
    .delete(gravacoes)
    .where(eq(gravacoes.id, gravacaoId))
    .returning({ id: gravacoes.id });
  if (apagadas.length === 0) throw gravacaoInexistente();
  esquecer(gravacaoId);
}

// Reproduções já montadas (o resultado não muda: o log é só de inclusão). Poucas, as mais recentes.
const MAXIMO_NO_CACHE = 8;
const cache = new Map<string, Reproducao>();
// Imagens de prévia (PNG), pelo mesmo motivo; menores, cabem mais.
const MAXIMO_IMAGENS_NO_CACHE = 16;
const cacheDeImagens = new Map<string, Buffer>();

function lembrar<T>(mapa: Map<string, T>, chave: string, valor: T, maximo: number): void {
  mapa.set(chave, valor);
  while (mapa.size > maximo) {
    const maisAntiga = mapa.keys().next().value;
    if (maisAntiga === undefined) break;
    mapa.delete(maisAntiga);
  }
}

function lembrada<T>(mapa: Map<string, T>, chave: string): T | undefined {
  const valor = mapa.get(chave);
  if (valor !== undefined) {
    mapa.delete(chave);
    mapa.set(chave, valor);
  }
  return valor;
}

function esquecer(gravacaoId: string): void {
  cache.delete(gravacaoId);
  cacheDeImagens.delete(gravacaoId);
}

// Uma gravação encerrada com o log necessário para repeti-la: o snapshot mais recente com
// seq ≤ `snapshotAte` e as ações depois dele até o fim da gravação. Ativa ou inexistente: 404.
async function carregarGravacaoEncerrada(
  gravacaoId: string,
  snapshotAte: (g: { seqInicio: number; seqFim: number }) => number,
) {
  const [linha] = await db
    .select({ gravacao: gravacoes, partidaNome: partidas.nome, gravadorNome: usuarios.nome })
    .from(gravacoes)
    .innerJoin(partidas, eq(partidas.id, gravacoes.partidaId))
    .innerJoin(usuarios, eq(usuarios.id, gravacoes.usuarioId))
    .where(eq(gravacoes.id, gravacaoId));
  const seqFim = linha?.gravacao.seqFim;
  if (!linha || seqFim === null || seqFim === undefined) throw gravacaoInexistente();
  const { gravacao } = linha;

  const [snapshot] = await db
    .select({ seq: snapshots.seq, estado: snapshots.estado })
    .from(snapshots)
    .where(
      and(
        eq(snapshots.partidaId, gravacao.partidaId),
        lte(snapshots.seq, snapshotAte({ seqInicio: gravacao.seqInicio, seqFim })),
      ),
    )
    .orderBy(desc(snapshots.seq))
    .limit(1);
  const desde = snapshot?.seq ?? -1;
  const linhas = await db
    .select({
      seq: acoesPartida.seq,
      usuarioId: acoesPartida.usuarioId,
      tipo: acoesPartida.tipo,
      acao: acoesPartida.acao,
      sorteios: acoesPartida.sorteios,
    })
    .from(acoesPartida)
    .where(
      and(
        eq(acoesPartida.partidaId, gravacao.partidaId),
        gt(acoesPartida.seq, desde),
        lte(acoesPartida.seq, seqFim),
      ),
    )
    .orderBy(asc(acoesPartida.seq));
  return {
    gravacao,
    seqFim,
    partidaNome: linha.partidaNome,
    gravadorNome: linha.gravadorNome,
    snapshot: snapshot ? { seq: snapshot.seq, estado: snapshot.estado } : null,
    linhas,
  };
}

// Reprodução pública (sem login). Gravação em andamento ou inexistente: 404.
export async function obterReproducao(gravacaoId: string): Promise<Reproducao> {
  const guardada = lembrada(cache, gravacaoId);
  if (guardada) return guardada;
  const { gravacao, seqFim, partidaNome, gravadorNome, snapshot, linhas } =
    await carregarGravacaoEncerrada(gravacaoId, (g) => g.seqInicio);
  const lista = await db
    .select({ id: participantes.usuarioId, nome: nomeNaPartida, robo: usuarios.robo })
    .from(participantes)
    .innerJoin(usuarios, eq(usuarios.id, participantes.usuarioId))
    .where(eq(participantes.partidaId, gravacao.partidaId))
    .orderBy(asc(participantes.assento));

  const reproducao = montarReproducao({
    id: gravacao.id,
    partidaNome,
    gravador: { id: gravacao.usuarioId, nome: gravadorNome },
    participantes: lista,
    seqInicio: gravacao.seqInicio,
    seqFim,
    snapshot,
    linhas,
    criadaEm: gravacao.criadaEm,
  });
  lembrar(cache, gravacaoId, reproducao, MAXIMO_NO_CACHE);
  return reproducao;
}

// Imagem de prévia (PNG, pública): o tabuleiro no fim da gravação, na visão de quem gravou (o
// tabuleiro é público; só a visão sai do servidor). Em andamento ou inexistente: 404.
export async function obterImagem(gravacaoId: string): Promise<Buffer> {
  const guardada = lembrada(cacheDeImagens, gravacaoId);
  if (guardada) return guardada;
  const { gravacao, seqFim, partidaNome, snapshot, linhas } = await carregarGravacaoEncerrada(
    gravacaoId,
    (g) => g.seqFim,
  );
  const estado = repetirLog(snapshot?.estado ?? null, snapshot?.seq ?? -1, linhas, seqFim);
  const svg = montarSvgDaGravacao({
    visao: visaoDoJogador(estado, gravacao.usuarioId),
    partidaNome,
    jogadas: seqFim - gravacao.seqInicio,
    geografia: await carregarGeografia(),
  });
  const png = renderizarPng(svg);
  lembrar(cacheDeImagens, gravacaoId, png, MAXIMO_IMAGENS_NO_CACHE);
  return png;
}

// Esquece as reproduções guardadas de uma partida apagada.
export function esquecerReproducoes(): void {
  cache.clear();
  cacheDeImagens.clear();
}
