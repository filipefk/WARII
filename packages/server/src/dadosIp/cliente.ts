// Cliente HTTP da DadosIpApi (https://dados-ip-api.sitedoboca.com): login (JWT de 60 min, guardado
// na memória e refeito ao receber 401) e as consultas de IP. Nunca lança: qualquer erro, tempo
// esgotado ou resposta inesperada vira `null` e uma linha de aviso no log. Quem chama só deixa de
// gravar os dados do IP.
import type { FastifyBaseLogger } from "fastify";
import { ehObjeto } from "./localizacao.js";

const TEMPO_LIMITE_MS = 10_000;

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

export interface ClienteDadosIp {
  // POST /consultaip. A resposta tem só `id` e `status`.
  solicitarConsulta(ip: string, urlWebhook: string | null): Promise<ConsultaIp | null>;
  // GET /consultaip/{id}, com o resultado.
  buscarConsulta(id: string): Promise<ConsultaIp | null>;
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

// Confere o formato mínimo de uma consulta vinda da API.
const ehStatus = (valor: unknown): valor is StatusConsultaIp =>
  STATUS.some((status) => status === valor);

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

export function criarClienteDadosIp(
  acesso: AcessoDadosIp,
  log: () => FastifyBaseLogger | undefined,
): ClienteDadosIp {
  let jwt: string | undefined;

  function avisar(mensagem: string, dados: Record<string, unknown> = {}): void {
    log()?.warn({ dadosIp: true, ...dados }, `DadosIpApi: ${mensagem}`);
  }

  async function chamar(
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

  async function entrar(): Promise<boolean> {
    const resposta = await chamar(
      "POST",
      "/login",
      { email: acesso.email, senha: acesso.senha },
      false,
    );
    if (!resposta.ok) {
      avisar("login recusado", { status: resposta.status });
      return false;
    }
    const corpo: unknown = await resposta.json();
    const tokens = ehObjeto(corpo) && ehObjeto(corpo.tokens) ? corpo.tokens : undefined;
    const token = tokens?.accessToken;
    if (typeof token !== "string" || token === "") {
      avisar("login sem token");
      return false;
    }
    jwt = token;
    return true;
  }

  // Chamada autenticada: entra se ainda não entrou e, com 401, entra de novo e repete uma vez.
  async function autenticada(
    metodo: "GET" | "POST",
    caminho: string,
    corpo?: unknown,
  ): Promise<ConsultaIp | null> {
    try {
      if (!jwt && !(await entrar())) return null;
      let resposta = await chamar(metodo, caminho, corpo);
      if (resposta.status === 401) {
        jwt = undefined;
        if (!(await entrar())) return null;
        resposta = await chamar(metodo, caminho, corpo);
      }
      if (!resposta.ok) {
        avisar("resposta de erro", { metodo, caminho, status: resposta.status });
        return null;
      }
      const consulta = lerConsulta(await resposta.json());
      if (!consulta) avisar("resposta em formato inesperado", { metodo, caminho });
      return consulta;
    } catch (erro) {
      avisar("falha na chamada", { metodo, caminho, err: erro });
      return null;
    }
  }

  return {
    solicitarConsulta: (ip, urlWebhook) =>
      autenticada("POST", "/consultaip", {
        ip,
        atualizar: false,
        ...(urlWebhook !== null && { urlWebhook }),
      }),
    buscarConsulta: (id) => autenticada("GET", `/consultaip/${encodeURIComponent(id)}`),
  };
}
