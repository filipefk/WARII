// Infraestrutura de autenticação do Fastify: cookie, rate limit, checagem de origem e
// `exigirSessao` (preHandler das rotas que pedem login, que preenche `requisicao.sessao`).
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { auditar } from "../auditoria.js";
import { registrarAcessoNegado } from "../auditoriaSeguranca.js";
import { config } from "../config.js";
import { responderErro } from "../erros.js";
import { origemPermitida } from "../origem.js";
import { type OrigemDaSessao, type SessaoValida, sessaoPorToken } from "./sessoes.js";

declare module "fastify" {
  interface FastifyRequest {
    sessao: SessaoValida | null;
  }
}

const emProducao = config.NODE_ENV === "production";

// Em produção o prefixo __Host- obriga Secure, Path=/ e nenhum Domain (o navegador recusa o cookie
// se faltar algo). Em dev roda em http://localhost, então vai sem Secure e sem o prefixo.
export const NOME_COOKIE_SESSAO = emProducao ? "__Host-warii_sessao" : "warii_sessao";

const OPCOES_COOKIE = {
  httpOnly: true,
  secure: emProducao,
  sameSite: "lax",
  path: "/",
} as const;

const METODOS_SEGUROS = new Set(["GET", "HEAD", "OPTIONS"]);

// Respostas que contam como acesso negado na auditoria de segurança.
const STATUS_NEGADOS = new Set([401, 403, 429]);

export function gravarCookieSessao(resposta: FastifyReply, token: string, expiraEm: Date): void {
  resposta.setCookie(NOME_COOKIE_SESSAO, token, { ...OPCOES_COOKIE, expires: expiraEm });
}

export function apagarCookieSessao(resposta: FastifyReply): void {
  resposta.clearCookie(NOME_COOKIE_SESSAO, OPCOES_COOKIE);
}

export function origemDaRequisicao(requisicao: FastifyRequest): OrigemDaSessao {
  return { ip: requisicao.ip, userAgent: requisicao.headers["user-agent"] };
}

export async function exigirSessao(
  requisicao: FastifyRequest,
  resposta: FastifyReply,
): Promise<void> {
  const token = requisicao.cookies[NOME_COOKIE_SESSAO];
  const sessao = token ? await sessaoPorToken(token) : undefined;
  if (!sessao) {
    if (token) apagarCookieSessao(resposta);
    await responderErro(resposta, 401, "NAO_AUTENTICADO", "faça login para continuar");
    return;
  }
  if (sessao.renovadaAte && token) gravarCookieSessao(resposta, token, sessao.renovadaAte);
  requisicao.sessao = sessao;
}

// Sessão de uma rota protegida por `exigirSessao` (que garante que ela existe).
export function sessaoDa(requisicao: FastifyRequest): SessaoValida {
  if (!requisicao.sessao) throw new Error("rota sem o preHandler exigirSessao");
  return requisicao.sessao;
}

export async function registrarAutenticacao(app: FastifyInstance): Promise<void> {
  await app.register(cookie);
  // Sem limite global: cada rota de /api/auth declara o seu em `config.rateLimit`.
  await app.register(rateLimit, { global: false });
  app.decorateRequest("sessao", null);

  // CSRF: além do SameSite=Lax, requisições que alteram dados precisam vir do próprio site
  // (regra em origem.ts, a mesma do handshake do socket).
  app.addHook("onRequest", async (requisicao, resposta) => {
    if (METODOS_SEGUROS.has(requisicao.method) || !requisicao.url.startsWith("/api/")) return;
    if (origemPermitida(requisicao.headers)) return;
    auditar(requisicao.log, "origem_recusada", {
      ip: requisicao.ip,
      metodo: requisicao.method,
      url: requisicao.url,
      origem: requisicao.headers.origin,
      site: requisicao.headers["sec-fetch-site"],
    });
    await responderErro(resposta, 403, "ORIGEM_RECUSADA", "origem da requisição não permitida");
  });

  app.addHook("onSend", async (requisicao, resposta, payload) => {
    await auditarAcessoNegado(requisicao, resposta, payload);
    return payload;
  });
}

// Código e mensagem de uma resposta de erro já serializada ({ codigo, mensagem }, erros.ts).
function erroDaResposta(payload: unknown): { codigo?: string; mensagem?: string } {
  if (typeof payload !== "string") return {};
  try {
    const corpo: unknown = JSON.parse(payload);
    if (typeof corpo !== "object" || corpo === null) return {};
    return {
      codigo: "codigo" in corpo && typeof corpo.codigo === "string" ? corpo.codigo : undefined,
      mensagem:
        "mensagem" in corpo && typeof corpo.mensagem === "string" ? corpo.mensagem : undefined,
    };
  } catch {
    return {};
  }
}

// E-mail digitado na tentativa de login, por extenso (a tabela só é lida pelo administrador; o log
// do container continua com ele mascarado). O resto do corpo nunca vai para a auditoria.
function emailDoLogin(requisicao: FastifyRequest): string | undefined {
  const corpo = requisicao.body;
  if (typeof corpo !== "object" || corpo === null || !("email" in corpo)) return undefined;
  return typeof corpo.email === "string" ? corpo.email.trim() : undefined;
}

// Toda resposta 401/403/429 da API vira uma linha de auditoria_seguranca, como o middleware de
// eventos de segurança. Exceção: o GET /api/auth/eu sem cookie, que toda visita sem login faz.
async function auditarAcessoNegado(
  requisicao: FastifyRequest,
  resposta: FastifyReply,
  payload: unknown,
): Promise<void> {
  const status = resposta.statusCode;
  if (!STATUS_NEGADOS.has(status) || !requisicao.url.startsWith("/api/")) return;
  const caminho = requisicao.url.split("?")[0];
  const temCookie = requisicao.cookies[NOME_COOKIE_SESSAO] !== undefined;
  if (requisicao.method === "GET" && caminho === "/api/auth/eu" && !temCookie) return;
  const { codigo, mensagem } = erroDaResposta(payload);
  const email = caminho === "/api/auth/login" ? emailDoLogin(requisicao) : undefined;
  await registrarAcessoNegado(requisicao.log, {
    canal: "http",
    status,
    codigo: codigo ?? String(status),
    usuarioId: requisicao.sessao?.usuario.id,
    ip: requisicao.ip,
    metodo: requisicao.method,
    caminho,
    userAgent: requisicao.headers["user-agent"],
    detalhes: [mensagem, email && `e-mail: ${email}`].filter(Boolean).join(" · "),
  });
}

// preHandler das rotas de administração, depois de `exigirSessao`.
export async function exigirAdmin(
  requisicao: FastifyRequest,
  resposta: FastifyReply,
): Promise<void> {
  if (requisicao.sessao?.usuario.admin === true) return;
  await responderErro(resposta, 403, "SOMENTE_ADMIN", "só o administrador pode fazer isso");
}
