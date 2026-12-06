// Auditoria de segurança no banco (tabela auditoria_seguranca): todo acesso negado — respostas
// 401/403/429 da API (hook em auth/plugin.ts) e recusas de conexão e de sessão do socket. Soma-se
// ao `auditar()` (log do container); o administrador consulta em /admin/seguranca. Nada apaga as
// linhas. Nunca levar corpo de requisição, senha, token nem cookie.
import type { AcessoNegadoDto, PaginaAcessosNegadosDto } from "@warii/shared";
import { type AnyColumn, desc, type SQL, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { colunasDoLocal, juntarLocal, localDaLinha } from "./dadosIp/local.js";
import { avisarIpNovo } from "./dadosIp/pesquisa.js";
import { db } from "./db/index.js";
import { auditoriaSeguranca, type CanalAuditoria, ipsPesquisados, usuarios } from "./db/schema.js";

export const LINHAS_POR_PAGINA_SEGURANCA = 200;

// Cursor das listas em páginas da aba Segurança: o instante em ISO UTC com os microssegundos (que
// o Date perderia), comparado no próprio Postgres. A rota confere o formato com FORMATO_CURSOR.
export const FORMATO_CURSOR = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

export const textoDoCursor = (coluna: AnyColumn): SQL<string> =>
  sql<string>`to_char(${coluna} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export const antesDoCursor = (coluna: AnyColumn, antes: string | undefined): SQL | undefined =>
  antes ? sql`${coluna} < ${antes}::timestamptz` : undefined;

// Corta a página (buscada com uma linha a mais) e diz o cursor da próxima.
export function paginar<T extends { cursor: string }>(
  linhas: T[],
): { pagina: T[]; proximo: string | null } {
  const pagina = linhas.slice(0, LINHAS_POR_PAGINA_SEGURANCA);
  const ultima = pagina.at(-1);
  return {
    pagina,
    proximo: linhas.length > LINHAS_POR_PAGINA_SEGURANCA && ultima ? ultima.cursor : null,
  };
}

// Limites de tamanho do que vem do cliente (cabeçalhos e caminho).
const TAMANHO_MAXIMO_TEXTO = 500;

export interface AcessoNegado {
  canal: CanalAuditoria;
  status?: number;
  codigo: string;
  usuarioId?: string;
  ip?: string;
  metodo?: string;
  caminho?: string;
  userAgent?: string;
  detalhes?: string;
}

const cortar = (valor: string | undefined): string | null =>
  valor === undefined || valor === "" ? null : valor.slice(0, TAMANHO_MAXIMO_TEXTO);

// Grava a linha. Falha no banco só vai para o log: a resposta ao cliente não depende disso.
export async function registrarAcessoNegado(
  log: FastifyBaseLogger,
  dados: AcessoNegado,
): Promise<void> {
  try {
    const usuarioId = dados.usuarioId ?? null;
    await db.insert(auditoriaSeguranca).values({
      canal: dados.canal,
      status: dados.status ?? null,
      codigo: dados.codigo.slice(0, 100),
      usuarioId,
      // Nome copiado do cadastro no momento da recusa.
      usuarioNome:
        usuarioId === null
          ? null
          : sql`(select ${usuarios.nome} from ${usuarios} where ${usuarios.id} = ${usuarioId})`,
      ip: cortar(dados.ip),
      metodo: cortar(dados.metodo),
      caminho: cortar(dados.caminho),
      userAgent: cortar(dados.userAgent),
      detalhes: cortar(dados.detalhes),
    });
    avisarIpNovo(cortar(dados.ip));
  } catch (erro) {
    log.warn({ err: erro, codigo: dados.codigo }, "falha ao gravar a auditoria de segurança");
  }
}

// Página de acessos negados, do mais recente ao mais antigo, antes do instante `antes` (o `proximo`
// da página anterior).
export async function listarAcessosNegados(antes?: string): Promise<PaginaAcessosNegadosDto> {
  const linhas = await db
    .select({
      linha: auditoriaSeguranca,
      cursor: textoDoCursor(auditoriaSeguranca.criadoEm),
      ...colunasDoLocal,
    })
    .from(auditoriaSeguranca)
    .leftJoin(ipsPesquisados, juntarLocal(auditoriaSeguranca.ip))
    .where(antesDoCursor(auditoriaSeguranca.criadoEm, antes))
    .orderBy(desc(auditoriaSeguranca.criadoEm))
    .limit(LINHAS_POR_PAGINA_SEGURANCA + 1);
  const { pagina, proximo } = paginar(linhas);
  const dtos: AcessoNegadoDto[] = pagina.map(({ linha: l, ...local }) => ({
    id: l.id,
    canal: l.canal,
    status: l.status,
    codigo: l.codigo,
    usuario:
      l.usuarioId === null && l.usuarioNome === null
        ? null
        : { id: l.usuarioId, nome: l.usuarioNome ?? "(conta apagada)" },
    ip: l.ip,
    local: localDaLinha(local),
    metodo: l.metodo,
    caminho: l.caminho,
    userAgent: l.userAgent,
    detalhes: l.detalhes,
    criadoEm: l.criadoEm.toISOString(),
  }));
  return { linhas: dtos, proximo };
}
