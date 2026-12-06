// Log simples por jogador (tabela log_usuarios), visto pelo administrador em /admin/log: entradas
// (cada sessão criada), partidas criadas e partidas jogadas (ao iniciar, com os adversários).
// As linhas são gravadas na mesma transação da operação que as gera.
import type { LogUsuarioDto, PaginaLogUsuariosDto } from "@warii/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  antesDoCursor,
  LINHAS_POR_PAGINA_SEGURANCA,
  paginar,
  textoDoCursor,
} from "./auditoriaSeguranca.js";
import { colunasDoLocal, juntarLocal, type LinhaComLocal, localDaLinha } from "./dadosIp/local.js";
import { avisarIpNovo } from "./dadosIp/pesquisa.js";
import { db, type Executor } from "./db/index.js";
import {
  ipsPesquisados,
  logUsuarios,
  nomeNaPartida,
  participantes,
  usuarios,
} from "./db/schema.js";

// Linhas devolvidas ao administrador por usuário (as mais recentes).
export const LIMITE_LOG_USUARIO = 300;

export async function registrarLogin(
  usuarioId: string,
  ip: string | undefined,
  executor: Executor = db,
): Promise<void> {
  await executor.insert(logUsuarios).values({ usuarioId, tipo: "login", ip: ip ?? null });
  avisarIpNovo(ip);
}

export async function registrarPartidaCriada(
  usuarioId: string,
  partida: { id: string; nome: string },
  executor: Executor = db,
): Promise<void> {
  await executor.insert(logUsuarios).values({
    usuarioId,
    tipo: "partida_criada",
    partidaId: partida.id,
    partidaNome: partida.nome,
  });
}

// Uma linha por jogador humano da partida, com os demais da mesa como adversários.
export async function registrarPartidaIniciada(
  partida: { id: string; nome: string },
  jogadoresIds: string[],
  executor: Executor = db,
): Promise<void> {
  if (jogadoresIds.length === 0) return;
  const encontrados = await executor
    .select({ id: usuarios.id, nome: nomeNaPartida, robo: usuarios.robo })
    .from(participantes)
    .innerJoin(usuarios, eq(usuarios.id, participantes.usuarioId))
    .where(and(eq(participantes.partidaId, partida.id), inArray(usuarios.id, jogadoresIds)));
  // Na ordem recebida (a da mesa).
  const porId = new Map(encontrados.map((j) => [j.id, j]));
  const jogadores = jogadoresIds.flatMap((id) => porId.get(id) ?? []);
  const linhas = jogadores
    .filter((j) => !j.robo)
    .map((j) => ({
      usuarioId: j.id,
      tipo: "partida_iniciada" as const,
      partidaId: partida.id,
      partidaNome: partida.nome,
      adversarios: jogadores
        .filter((outro) => outro.id !== j.id)
        .map(({ nome, robo }) => ({ nome, robo })),
    }));
  if (linhas.length > 0) await executor.insert(logUsuarios).values(linhas);
}

type LinhaLog = typeof logUsuarios.$inferSelect;

const paraDto = (l: LinhaLog, local: LinhaComLocal): LogUsuarioDto => ({
  id: l.id,
  tipo: l.tipo,
  criadoEm: l.criadoEm.toISOString(),
  partida: l.partidaNome === null ? null : { id: l.partidaId, nome: l.partidaNome },
  adversarios: l.adversarios ?? [],
  ip: l.ip,
  local: localDaLinha(local),
});

export async function listarLogDoUsuario(usuarioId: string): Promise<LogUsuarioDto[]> {
  const linhas = await db
    .select({ linha: logUsuarios, ...colunasDoLocal })
    .from(logUsuarios)
    .leftJoin(ipsPesquisados, juntarLocal(logUsuarios.ip))
    .where(eq(logUsuarios.usuarioId, usuarioId))
    .orderBy(desc(logUsuarios.criadoEm))
    .limit(LIMITE_LOG_USUARIO);
  return linhas.map(({ linha, ...local }) => paraDto(linha, local));
}

// Log de todos os jogadores (aba Segurança), em páginas do mais recente ao mais antigo, antes do
// instante `antes` (o `proximo` da página anterior).
export async function listarLogDeTodos(antes?: string): Promise<PaginaLogUsuariosDto> {
  const linhas = await db
    .select({
      linha: logUsuarios,
      nome: usuarios.nome,
      cursor: textoDoCursor(logUsuarios.criadoEm),
      ...colunasDoLocal,
    })
    .from(logUsuarios)
    .innerJoin(usuarios, eq(usuarios.id, logUsuarios.usuarioId))
    .leftJoin(ipsPesquisados, juntarLocal(logUsuarios.ip))
    .where(antesDoCursor(logUsuarios.criadoEm, antes))
    .orderBy(desc(logUsuarios.criadoEm))
    .limit(LINHAS_POR_PAGINA_SEGURANCA + 1);
  const { pagina, proximo } = paginar(linhas);
  return {
    linhas: pagina.map((l) => ({
      ...paraDto(l.linha, l),
      usuario: { id: l.linha.usuarioId, nome: l.nome },
    })),
    proximo,
  };
}
