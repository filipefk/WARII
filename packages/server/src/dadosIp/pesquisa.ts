// Pesquisa dos IPs na DadosIpApi: cada IP novo de log_usuarios, acessos_gravacoes e
// auditoria_seguranca é consultado uma vez e o resultado vai para ips_pesquisados.
//
// Nada daqui afeta quem grava o registro: `avisarIpNovo` é chamada depois do insert, sem await, e
// qualquer falha (API fora do ar, erro, tempo esgotado, banco) só deixa o IP sem pesquisa. Não há
// retentativa automática: o botão do administrador (`iniciarPesquisaDosSemPesquisa`) refaz os que
// ficaram para trás.
//
// O resultado chega pelo webhook (rotas.ts) quando URL_PUBLICA é https; sem ele (dev), consultando
// o GET da consulta por alguns segundos. Uma consulta ao POST /consultaip por vez a cada
// `intervaloEntreIpsMs`, para não passar do limite da API (30 por minuto).
import type { PesquisaIpsDto } from "@warii/shared";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { config } from "../config.js";
import { db } from "../db/index.js";
import { ipsPesquisados } from "../db/schema.js";
import { type ClienteDadosIp, type ConsultaIp, criarClienteDadosIp } from "./cliente.js";
import { localizacaoDe } from "./localizacao.js";

export const CAMINHO_WEBHOOK = "/api/dados-ip/webhook";

// Pendente há mais que isto: o aviso se perdeu, o IP volta a contar como sem pesquisa.
const PENDENTE_VENCIDA = "10 minutes";
// IPs esperando a vez de consultar: além disso, os novos são deixados para o botão.
const MAXIMO_NA_ESPERA = 200;
// IPs já vistos (só para poupar o banco); esvaziado ao passar disto.
const MAXIMO_VISTOS = 10_000;
const TAMANHO_IP = 100;

export interface ConfiguracaoDadosIp {
  cliente: ClienteDadosIp;
  segredoWebhook: string;
  // Nula: sem webhook, o resultado é buscado pelo GET.
  urlWebhook: string | null;
  intervaloEntreIpsMs: number;
  esperaSemWebhook: { intervaloMs: number; maximoMs: number };
}

let log: FastifyBaseLogger | undefined;
let configuracao: ConfiguracaoDadosIp | null = configuracaoDoAmbiente();
const vistos = new Set<string>();
let proximaVez = 0;
let naEspera = 0;
let progresso: Omit<PesquisaIpsDto, "habilitada" | "semPesquisa"> = {
  emAndamento: false,
  total: 0,
  feitos: 0,
  gravados: 0,
};

function configuracaoDoAmbiente(): ConfiguracaoDadosIp | null {
  const { DADOS_IP_URL, DADOS_IP_APP_TOKEN, DADOS_IP_EMAIL, DADOS_IP_SENHA } = config;
  const segredo = config.DADOS_IP_WEBHOOK_SEGREDO;
  if (!DADOS_IP_URL || !DADOS_IP_APP_TOKEN || !DADOS_IP_EMAIL || !DADOS_IP_SENHA || !segredo) {
    return null;
  }
  return {
    cliente: criarClienteDadosIp(
      {
        url: DADOS_IP_URL,
        appToken: DADOS_IP_APP_TOKEN,
        email: DADOS_IP_EMAIL,
        senha: DADOS_IP_SENHA,
      },
      () => log,
    ),
    segredoWebhook: segredo,
    // A DadosIpApi só envia para https com IP público.
    urlWebhook: config.URL_PUBLICA.startsWith("https://")
      ? `${config.URL_PUBLICA}${CAMINHO_WEBHOOK}`
      : null,
    intervaloEntreIpsMs: 2_500,
    esperaSemWebhook: { intervaloMs: 3_000, maximoMs: 30_000 },
  };
}

// Chamada por criarApp: os avisos vão para o log do servidor.
export function definirLogDaPesquisaIp(logDoApp: FastifyBaseLogger): void {
  log = logDoApp;
}

// Só para os testes: troca a configuração (null desliga) e zera o estado na memória.
export function definirConfiguracaoDadosIp(nova: ConfiguracaoDadosIp | null): void {
  configuracao = nova;
  vistos.clear();
  proximaVez = 0;
  naEspera = 0;
  progresso = { emAndamento: false, total: 0, feitos: 0, gravados: 0 };
}

export const pesquisaIpHabilitada = (): boolean => configuracao !== null;

export const segredoDoWebhook = (): string | null => configuracao?.segredoWebhook ?? null;

const esperar = (ms: number) => new Promise<void>((resolver) => setTimeout(resolver, ms));

// Espera a vez de chamar o POST /consultaip (uma chamada a cada intervaloEntreIpsMs).
async function aguardarVez(c: ConfiguracaoDadosIp): Promise<void> {
  const agora = Date.now();
  const minha = Math.max(agora, proximaVez);
  proximaVez = minha + c.intervaloEntreIpsMs;
  if (minha > agora) await esperar(minha - agora);
}

// Reserva o IP: cria a linha pendente, ou retoma uma pendente vencida. False se já tem pesquisa
// (ou outra em curso).
async function reservar(ip: string): Promise<boolean> {
  const linhas = await db
    .insert(ipsPesquisados)
    .values({ ip, situacao: "pendente" })
    .onConflictDoUpdate({
      target: ipsPesquisados.ip,
      set: { consultaId: null, solicitadoEm: sql`now()` },
      setWhere: and(
        eq(ipsPesquisados.situacao, "pendente"),
        lt(ipsPesquisados.solicitadoEm, sql`now() - ${PENDENTE_VENCIDA}::interval`),
      ),
    })
    .returning({ ip: ipsPesquisados.ip });
  return linhas.length > 0;
}

async function desistir(ip: string): Promise<void> {
  await db
    .delete(ipsPesquisados)
    .where(and(eq(ipsPesquisados.ip, ip), eq(ipsPesquisados.situacao, "pendente")));
}

// Grava o resultado de uma consulta terminada (pelo webhook ou pelo GET). A linha é achada pelo id
// da consulta; se ele ainda não foi gravado (o aviso chegou antes), pelo IP pendente sem id.
// Devolve true se gravou dados. Consulta ainda em curso: nada muda.
export async function gravarResultado(consulta: ConsultaIp, ipEnviado?: string): Promise<boolean> {
  const ip = ipEnviado ?? consulta.ip ?? null;
  const daConsulta = or(
    eq(ipsPesquisados.consultaId, consulta.id),
    ip === null ? undefined : and(isNull(ipsPesquisados.consultaId), eq(ipsPesquisados.ip, ip)),
  );
  if (consulta.status === "Concluida" && consulta.resultado) {
    const linhas = await db
      .update(ipsPesquisados)
      .set({
        situacao: "concluida",
        consultaId: consulta.id,
        concluidoEm: sql`now()`,
        ...localizacaoDe(consulta.resultado),
        pesquisaIp: consulta.resultado,
      })
      .where(and(eq(ipsPesquisados.situacao, "pendente"), daConsulta))
      .returning({ ip: ipsPesquisados.ip });
    return linhas.length > 0;
  }
  if (consulta.status === "Concluida" || consulta.status === "Falhou") {
    await db.delete(ipsPesquisados).where(and(eq(ipsPesquisados.situacao, "pendente"), daConsulta));
  }
  return false;
}

// Sem webhook: busca a consulta até terminar ou o tempo acabar.
async function aguardarConclusao(
  c: ConfiguracaoDadosIp,
  id: string,
  jaConcluida: boolean,
): Promise<ConsultaIp | null> {
  const limite = Date.now() + c.esperaSemWebhook.maximoMs;
  for (let primeira = true; ; primeira = false) {
    if (!(primeira && jaConcluida)) await esperar(c.esperaSemWebhook.intervaloMs);
    const consulta = await c.cliente.buscarConsulta(id);
    if (!consulta) return null;
    if (consulta.status === "Concluida" || consulta.status === "Falhou") return consulta;
    if (Date.now() >= limite) return null;
  }
}

export type ResultadoDaPesquisa = "gravada" | "pendente" | "ignorada" | "falhou";

// Pesquisa um IP. Nunca lança.
export async function pesquisarIp(ip: string): Promise<ResultadoDaPesquisa> {
  const c = configuracao;
  if (!c) return "ignorada";
  let reservado = false;
  try {
    if (!(await reservar(ip))) return "ignorada";
    reservado = true;
    if (naEspera >= MAXIMO_NA_ESPERA) {
      await desistir(ip);
      return "falhou";
    }
    naEspera += 1;
    try {
      await aguardarVez(c);
    } finally {
      naEspera -= 1;
    }
    const solicitada = await c.cliente.solicitarConsulta(ip, c.urlWebhook);
    if (!solicitada || solicitada.status === "Falhou") {
      await desistir(ip);
      return "falhou";
    }
    await db
      .update(ipsPesquisados)
      .set({ consultaId: solicitada.id })
      .where(and(eq(ipsPesquisados.ip, ip), eq(ipsPesquisados.situacao, "pendente")));

    const jaConcluida = solicitada.status === "Concluida";
    // Com webhook e ainda em curso, o resultado chega pela rota.
    if (c.urlWebhook !== null && !jaConcluida) return "pendente";
    const final = await aguardarConclusao(c, solicitada.id, jaConcluida);
    if (!final) {
      await desistir(ip);
      return "falhou";
    }
    const gravada = await gravarResultado(final, ip);
    if (gravada) return "gravada";
    // Pode já ter sido gravada pelo webhook nesse meio tempo.
    const [linha] = await db
      .select({ situacao: ipsPesquisados.situacao })
      .from(ipsPesquisados)
      .where(eq(ipsPesquisados.ip, ip));
    return linha?.situacao === "concluida" ? "gravada" : "falhou";
  } catch (erro) {
    log?.warn({ err: erro, dadosIp: true }, "falha ao pesquisar o IP");
    if (reservado) await desistir(ip).catch(() => undefined);
    return "falhou";
  }
}

// Um registro com IP acabou de ser gravado. Não espera nem lança.
export function avisarIpNovo(ip: string | null | undefined): void {
  if (!configuracao || !ip) return;
  const texto = ip.slice(0, TAMANHO_IP);
  if (vistos.has(texto)) return;
  if (vistos.size >= MAXIMO_VISTOS) vistos.clear();
  vistos.add(texto);
  void pesquisarIp(texto);
}

// IPs das três tabelas sem pesquisa: sem linha em ips_pesquisados ou pendentes há muito tempo.
const ipsSemPesquisa = sql`
  from (
    select ip from log_usuarios where ip is not null
    union
    select ip from acessos_gravacoes
    union
    select ip from auditoria_seguranca where ip is not null
  ) t
  left join ${ipsPesquisados} p on p.ip = t.ip
  where p.ip is null
     or (p.situacao = 'pendente' and p.solicitado_em < now() - ${PENDENTE_VENCIDA}::interval)`;

export async function contarSemPesquisa(): Promise<number> {
  const resultado = await db.execute<{ total: string }>(
    sql`select count(*)::text as total ${ipsSemPesquisa}`,
  );
  return Number(resultado.rows[0]?.total ?? 0);
}

async function listarSemPesquisa(): Promise<string[]> {
  const resultado = await db.execute<{ ip: string }>(sql`select t.ip ${ipsSemPesquisa}`);
  return resultado.rows.map((linha) => linha.ip);
}

// Resultado completo de um IP (janela do administrador); null sem pesquisa concluída.
export async function obterPesquisaDoIp(ip: string): Promise<Record<string, unknown> | null> {
  const [linha] = await db
    .select({ pesquisaIp: ipsPesquisados.pesquisaIp })
    .from(ipsPesquisados)
    .where(and(eq(ipsPesquisados.ip, ip), eq(ipsPesquisados.situacao, "concluida")));
  return linha?.pesquisaIp ?? null;
}

export async function situacaoDaPesquisa(): Promise<PesquisaIpsDto> {
  return {
    habilitada: pesquisaIpHabilitada(),
    semPesquisa: await contarSemPesquisa(),
    ...progresso,
  };
}

// Botão do administrador: pesquisa em segundo plano todos os IPs sem pesquisa, um de cada vez. Com
// uma execução já em andamento, não começa outra. False se o recurso está desligado.
export async function iniciarPesquisaDosSemPesquisa(): Promise<boolean> {
  if (!configuracao) return false;
  if (progresso.emAndamento) return true;
  progresso = { emAndamento: true, total: 0, feitos: 0, gravados: 0 };
  try {
    const ips = await listarSemPesquisa();
    progresso.total = ips.length;
    void (async () => {
      for (const ip of ips) {
        if (!configuracao) break;
        const resultado = await pesquisarIp(ip);
        progresso.feitos += 1;
        if (resultado === "gravada") progresso.gravados += 1;
      }
      progresso.emAndamento = false;
    })();
  } catch (erro) {
    progresso.emAndamento = false;
    throw erro;
  }
  return true;
}
