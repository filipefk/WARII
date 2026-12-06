// Cliente HTTP da DadosIpApi (https://dados-ip-api.sitedoboca.com): login (JWT de 60 min, guardado
// na memória e refeito ao receber 401), as consultas de IP e a geração do segredo do webhook.
// Nunca lança: qualquer erro, tempo esgotado ou resposta inesperada vira `{ ok: false, erro }`, com
// o motivo em texto (vai para o log do servidor e para a janela de log do administrador).
import type { FastifyBaseLogger } from "fastify";
import { ehObjeto } from "./localizacao.js";

const TEMPO_LIMITE_MS = 10_000;
const TAMANHO_MENSAGEM = 300;

export type StatusConsultaIp = "Pendente" | "Processando" | "Concluida" | "Falhou";

// O que interessa do ResponseConsultaIp da DadosIpApi (corpo do GET /consultaip/{id} e do webhook).
export interface ConsultaIp {
  id: string;
  // O IP como a API o normalizou (pode diferir do texto enviado, ex.: "::ffff:").
  ip?: string | null;
  status: StatusConsultaIp;
  erro?: string | null;
  // ResponseDadosIp; só vem em Concluida.
  resultado?: Record<string, unknown> | null;
}

export type Resposta<T> =
  | { ok: true; valor: T }
  // `semSegredo`: a API recusou a URL de webhook porque o usuário não tem segredo gerado.
  | { ok: false; erro: string; semSegredo?: boolean };

export interface ClienteDadosIp {
  // POST /consultaip. A resposta tem só `id` e `status`.
  solicitarConsulta(ip: string, urlWebhook: string | null): Promise<Resposta<ConsultaIp>>;
  // GET /consultaip/{id}, com o resultado.
  buscarConsulta(id: string): Promise<Resposta<ConsultaIp>>;
  // POST /usuario/segredo-webhook: gera um segredo novo (o anterior deixa de valer).
  gerarSegredoWebhook(): Promise<Resposta<string>>;
}

export interface AcessoDadosIp {
  url: string;
  appToken: string;
  email: string;
  senha: string;
}

const STATUS: readonly StatusConsultaIp[] = ["Pendente", "Processando", "Concluida", "Falhou"];
// O id é um Guid (vai para a coluna uuid consulta_id).
const FORMATO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ehStatus = (valor: unknown): valor is StatusConsultaIp =>
  STATUS.some((status) => status === valor);

// Confere o formato mínimo de uma consulta vinda da API.
export function lerConsulta(corpo: unknown): ConsultaIp | null {
  if (!ehObjeto(corpo)) return null;
  const { id, ip, status, erro, resultado } = corpo;
  if (typeof id !== "string" || !FORMATO_ID.test(id) || !ehStatus(status)) return null;
  return {
    id,
    ip: typeof ip === "string" ? ip : null,
    status,
    erro: typeof erro === "string" ? erro : null,
    resultado: ehObjeto(resultado) ? resultado : null,
  };
}

const falha = (erro: string, semSegredo = false): Resposta<never> => ({
  ok: false,
  erro: erro.slice(0, TAMANHO_MENSAGEM),
  ...(semSegredo && { semSegredo }),
});

// Mensagens do ResponseErro da API ({ mensagensDeErro: [...] }), ou o começo do corpo.
async function mensagensDoErro(resposta: Response): Promise<string> {
  const texto = await resposta.text().catch(() => "");
  try {
    const corpo: unknown = JSON.parse(texto);
    if (ehObjeto(corpo) && Array.isArray(corpo.mensagensDeErro)) {
      const mensagens = corpo.mensagensDeErro.filter((m) => typeof m === "string");
      if (mensagens.length > 0) return mensagens.join("; ");
    }
  } catch {
    // Não é JSON: usa o texto.
  }
  return texto.trim().slice(0, 150);
}

// Motivo de uma chamada que nem chegou a ter resposta.
function motivoDaFalha(erro: unknown): string {
  if (erro instanceof Error) {
    if (erro.name === "TimeoutError") {
      return `a DadosIpApi não respondeu em ${TEMPO_LIMITE_MS / 1000} s`;
    }
    const causa: unknown = "cause" in erro ? erro.cause : undefined;
    const detalhe =
      causa instanceof Error
        ? `${"code" in causa && typeof causa.code === "string" ? `${causa.code}: ` : ""}${causa.message}`
        : erro.message;
    return `não foi possível chamar a DadosIpApi (${detalhe})`;
  }
  return "não foi possível chamar a DadosIpApi";
}

// Corpo do POST /usuario/segredo-webhook ({ segredo }).
const lerSegredo = (corpo: unknown): string | null =>
  ehObjeto(corpo) && typeof corpo.segredo === "string" && corpo.segredo !== ""
    ? corpo.segredo
    : null;

export function criarClienteDadosIp(
  acesso: AcessoDadosIp,
  log: () => FastifyBaseLogger | undefined,
): ClienteDadosIp {
  let jwt: string | undefined;

  function chamar(
    metodo: "GET" | "POST",
    caminho: string,
    corpo?: unknown,
    comJwt = true,
  ): Promise<Response> {
    const cabecalhos: Record<string, string> = {
      "x-app-token": acesso.appToken,
      accept: "application/json",
    };
    if (corpo !== undefined) cabecalhos["content-type"] = "application/json";
    if (comJwt && jwt) cabecalhos.authorization = `Bearer ${jwt}`;
    return fetch(`${acesso.url}${caminho}`, {
      method: metodo,
      headers: cabecalhos,
      ...(metodo === "POST" && corpo !== undefined && { body: JSON.stringify(corpo) }),
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      redirect: "error",
    });
  }

  // Erro de uma chamada: vai para o log do servidor e volta para quem chamou.
  function registrar<T>(resposta: Resposta<T>, operacao: string): Resposta<T> {
    if (!resposta.ok) {
      log()?.warn({ dadosIp: true, operacao }, `DadosIpApi: ${resposta.erro}`);
    }
    return resposta;
  }

  async function entrar(): Promise<Resposta<true>> {
    const resposta = await chamar(
      "POST",
      "/login",
      { email: acesso.email, senha: acesso.senha },
      false,
    );
    if (!resposta.ok) {
      const mensagens = await mensagensDoErro(resposta);
      return falha(
        `login recusado pela DadosIpApi (HTTP ${resposta.status}${mensagens ? `: ${mensagens}` : ""}); confira DADOS_IP_EMAIL, DADOS_IP_SENHA e DADOS_IP_APP_TOKEN`,
      );
    }
    const corpo: unknown = await resposta.json();
    const tokens = ehObjeto(corpo) && ehObjeto(corpo.tokens) ? corpo.tokens : undefined;
    const token = tokens?.accessToken;
    if (typeof token !== "string" || token === "") {
      return falha("o login na DadosIpApi não devolveu o token");
    }
    jwt = token;
    return { ok: true, valor: true };
  }

  // Chamada autenticada: entra se ainda não entrou e, com 401, entra de novo e repete uma vez.
  async function autenticada<T>(
    metodo: "GET" | "POST",
    caminho: string,
    corpo: unknown,
    ler: (corpo: unknown) => T | null,
  ): Promise<Resposta<T>> {
    const operacao = `${metodo} ${caminho.replace(/\/[0-9a-f-]{36}$/i, "/{id}")}`;
    try {
      if (!jwt) {
        const login = await entrar();
        if (!login.ok) return registrar(login, operacao);
      }
      let resposta = await chamar(metodo, caminho, corpo);
      if (resposta.status === 401) {
        jwt = undefined;
        const login = await entrar();
        if (!login.ok) return registrar(login, operacao);
        resposta = await chamar(metodo, caminho, corpo);
      }
      if (!resposta.ok) {
        const mensagens = await mensagensDoErro(resposta);
        return registrar(
          falha(
            `${operacao} respondeu HTTP ${resposta.status}${mensagens ? `: ${mensagens}` : ""}`,
            resposta.status === 400 && /segredo/i.test(mensagens),
          ),
          operacao,
        );
      }
      const valor = ler(await resposta.json());
      if (valor === null) {
        return registrar(falha(`${operacao} devolveu uma resposta inesperada`), operacao);
      }
      return { ok: true, valor };
    } catch (erro) {
      return registrar(falha(motivoDaFalha(erro)), operacao);
    }
  }

  return {
    solicitarConsulta: (ip, urlWebhook) =>
      autenticada(
        "POST",
        "/consultaip",
        { ip, atualizar: false, ...(urlWebhook !== null && { urlWebhook }) },
        lerConsulta,
      ),
    buscarConsulta: (id) =>
      autenticada("GET", `/consultaip/${encodeURIComponent(id)}`, undefined, lerConsulta),
    gerarSegredoWebhook: () => autenticada("POST", "/usuario/segredo-webhook", {}, lerSegredo),
  };
}
