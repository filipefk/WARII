// Pesquisa dos IPs na DadosIpApi: cada IP novo de log_usuarios, acessos_gravacoes e
// auditoria_seguranca é consultado uma vez e o resultado vai para ips_pesquisados.
//
// Nada daqui afeta quem grava o registro: `avisarIpNovo` é chamada depois do insert, sem await, e
// qualquer falha (API fora do ar, erro, tempo esgotado, banco) só deixa o IP sem pesquisa. Não há
// retentativa automática: o botão do administrador (`iniciarPesquisaDosSemPesquisa`) refaz os que
// ficaram para trás, com um log de cada IP (sucesso ou o motivo do erro) para a janela do front.
//
// O resultado chega pelo webhook (rotas.ts) quando URL_PUBLICA é https, assinado com o segredo que o
// servidor gera na API (segredo.ts); sem webhook (dev), consultando o GET da consulta por alguns
// segundos. Uma chamada ao POST /consultaip a cada `intervaloEntreIpsMs`, para não passar do limite
// da API (30 por minuto).
import type {
  ExecucaoPesquisaIpsDto,
  ItemPesquisaIpDto,
  LocalIpDto,
  PesquisaIpsDto,
  SituacaoItemPesquisaIp,
} from "@warii/shared";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { config } from "../config.js";
import { db } from "../db/index.js";
import { ipsPesquisados } from "../db/schema.js";
import {
  type ClienteDadosIp,
  type ConsultaIp,
  criarClienteDadosIp,
  type Resposta,
} from "./cliente.js";
import { localizacaoDe } from "./localizacao.js";
import {
  descartarSegredo,
  esquecerSegredoNaMemoria,
  garantirSegredo,
  segredoGuardado,
} from "./segredo.js";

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
  // Nula: sem webhook, o resultado é buscado pelo GET.
  urlWebhook: string | null;
  intervaloEntreIpsMs: number;
  esperaSemWebhook: { intervaloMs: number; maximoMs: number };
}

interface Execucao {
  emAndamento: boolean;
  iniciadaEm: Date;
  terminadaEm: Date | null;
  // Por IP, na ordem da pesquisa.
  itens: Map<string, ItemPesquisaIpDto>;
}

let log: FastifyBaseLogger | undefined;
let configuracao: ConfiguracaoDadosIp | null = configuracaoDoAmbiente();
const vistos = new Set<string>();
let proximaVez = 0;
let naEspera = 0;
let execucao: Execucao | null = null;

function configuracaoDoAmbiente(): ConfiguracaoDadosIp | null {
  const { DADOS_IP_URL, DADOS_IP_APP_TOKEN, DADOS_IP_EMAIL, DADOS_IP_SENHA } = config;
  if (!DADOS_IP_URL || !DADOS_IP_APP_TOKEN || !DADOS_IP_EMAIL || !DADOS_IP_SENHA) return null;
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
  execucao = null;
  esquecerSegredoNaMemoria();
}

export const pesquisaIpHabilitada = (): boolean => configuracao !== null;

// Segredo para conferir o webhook; null com o recurso desligado ou sem segredo gerado.
export async function segredoDoWebhook(): Promise<string | null> {
  return configuracao ? segredoGuardado() : null;
}

const esperar = (ms: number) => new Promise<void>((resolver) => setTimeout(resolver, ms));

// Espera a vez de chamar o POST /consultaip (uma chamada a cada intervaloEntreIpsMs).
async function aguardarVez(c: ConfiguracaoDadosIp): Promise<void> {
  const agora = Date.now();
  const minha = Math.max(agora, proximaVez);
  proximaVez = minha + c.intervaloEntreIpsMs;
  if (minha > agora) await esperar(minha - agora);
}

// ---- Log da execução do botão ----

function marcarItem(
  ip: string,
  situacao: SituacaoItemPesquisaIp,
  extra: { erro?: string | null; local?: LocalIpDto | null } = {},
): void {
  const item = execucao?.itens.get(ip);
  if (!item) return;
  item.situacao = situacao;
  item.erro = extra.erro ?? null;
  item.local = extra.local ?? null;
  item.atualizadoEm = new Date().toISOString();
}

// ---- Banco ----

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

export type ResultadoDoAviso =
  | { tipo: "gravado"; ip: string; local: LocalIpDto }
  | { tipo: "erro"; ip: string; erro: string }
  // Consulta desconhecida, já gravada ou ainda em curso.
  | { tipo: "nada" };

// Grava o resultado de uma consulta terminada (pelo webhook ou pelo GET). A linha é achada pelo id
// da consulta; se ele ainda não foi gravado (o aviso chegou antes), pelo IP pendente sem id.
async function gravarResultado(
  consulta: ConsultaIp,
  ipEnviado?: string,
): Promise<ResultadoDoAviso> {
  const ip = ipEnviado ?? consulta.ip ?? null;
  const daConsulta = and(
    eq(ipsPesquisados.situacao, "pendente"),
    or(
      eq(ipsPesquisados.consultaId, consulta.id),
      ip === null ? undefined : and(isNull(ipsPesquisados.consultaId), eq(ipsPesquisados.ip, ip)),
    ),
  );
  if (consulta.status === "Concluida" && consulta.resultado) {
    const local = localizacaoDe(consulta.resultado);
    const [linha] = await db
      .update(ipsPesquisados)
      .set({
        situacao: "concluida",
        consultaId: consulta.id,
        concluidoEm: sql`now()`,
        ...local,
        pesquisaIp: consulta.resultado,
      })
      .where(daConsulta)
      .returning({ ip: ipsPesquisados.ip });
    return linha ? { tipo: "gravado", ip: linha.ip, local } : { tipo: "nada" };
  }
  if (consulta.status === "Concluida" || consulta.status === "Falhou") {
    const [linha] = await db
      .delete(ipsPesquisados)
      .where(daConsulta)
      .returning({ ip: ipsPesquisados.ip });
    if (!linha) return { tipo: "nada" };
    const erro =
      consulta.status === "Falhou"
        ? `a DadosIpApi não conseguiu pesquisar o IP${consulta.erro ? `: ${consulta.erro}` : ""}`
        : "a DadosIpApi concluiu a consulta sem resultado";
    return { tipo: "erro", ip: linha.ip, erro };
  }
  return { tipo: "nada" };
}

// Aviso de consulta terminada (webhook ou recuperação pelo GET): grava e atualiza o log do botão.
export async function receberAviso(consulta: ConsultaIp): Promise<ResultadoDoAviso> {
  const resultado = await gravarResultado(consulta);
  if (resultado.tipo === "gravado") marcarItem(resultado.ip, "gravado", { local: resultado.local });
  if (resultado.tipo === "erro") marcarItem(resultado.ip, "erro", { erro: resultado.erro });
  return resultado;
}

// Aviso com assinatura que não confere. Se for de uma consulta nossa pendente, o segredo guardado
// ficou velho (outro foi gerado para o usuário): descarta (a próxima consulta gera outro) e busca o
// resultado pelo GET, autenticado, em vez de confiar no corpo recebido.
export async function avisoComAssinaturaInvalida(consultaId: string | undefined): Promise<void> {
  const c = configuracao;
  if (!c || !consultaId || !/^[0-9a-f-]{36}$/i.test(consultaId)) return;
  const [nossa] = await db
    .select({ ip: ipsPesquisados.ip })
    .from(ipsPesquisados)
    .where(and(eq(ipsPesquisados.consultaId, consultaId), eq(ipsPesquisados.situacao, "pendente")));
  if (!nossa) return;
  log?.warn({ dadosIp: true }, "DadosIpApi: segredo do webhook não confere; será gerado outro");
  await descartarSegredo();
  const consulta = await c.cliente.buscarConsulta(consultaId);
  if (consulta.ok) await receberAviso(consulta.valor);
}

// Sem webhook: busca a consulta até terminar ou o tempo acabar.
async function aguardarConclusao(
  c: ConfiguracaoDadosIp,
  id: string,
  jaConcluida: boolean,
): Promise<Resposta<ConsultaIp>> {
  const limite = Date.now() + c.esperaSemWebhook.maximoMs;
  for (let primeira = true; ; primeira = false) {
    if (!(primeira && jaConcluida)) await esperar(c.esperaSemWebhook.intervaloMs);
    const consulta = await c.cliente.buscarConsulta(id);
    if (!consulta.ok) return consulta;
    const { status } = consulta.valor;
    if (status === "Concluida" || status === "Falhou") return consulta;
    if (Date.now() >= limite) {
      return {
        ok: false,
        erro: `a DadosIpApi não terminou a pesquisa em ${c.esperaSemWebhook.maximoMs / 1000} s`,
      };
    }
  }
}

// POST /consultaip; com webhook, garante o segredo antes e, se a API disser que ele não existe,
// gera outro e repete uma vez.
async function solicitar(c: ConfiguracaoDadosIp, ip: string): Promise<Resposta<ConsultaIp>> {
  if (c.urlWebhook === null) return c.cliente.solicitarConsulta(ip, null);
  const segredo = await garantirSegredo(c.cliente);
  if (!segredo.ok) return segredo;
  const pedido = await c.cliente.solicitarConsulta(ip, c.urlWebhook);
  if (pedido.ok || !pedido.semSegredo) return pedido;
  await descartarSegredo();
  const novo = await garantirSegredo(c.cliente);
  if (!novo.ok) return novo;
  return c.cliente.solicitarConsulta(ip, c.urlWebhook);
}

export type ResultadoDaPesquisa =
  | { situacao: "gravado"; local: LocalIpDto }
  | { situacao: "aguardando" | "ignorado" }
  | { situacao: "erro"; erro: string };

// Pesquisa um IP. Nunca lança. `aoComecar` é chamado quando chega a vez de chamar a API.
export async function pesquisarIp(
  ip: string,
  aoComecar?: () => void,
): Promise<ResultadoDaPesquisa> {
  const c = configuracao;
  if (!c) return { situacao: "ignorado" };
  let reservado = false;
  const erro = async (motivo: string): Promise<ResultadoDaPesquisa> => {
    await desistir(ip);
    return { situacao: "erro", erro: motivo };
  };
  try {
    if (!(await reservar(ip))) return { situacao: "ignorado" };
    reservado = true;
    if (naEspera >= MAXIMO_NA_ESPERA) {
      return await erro("muitos IPs esperando a vez; use o botão de pesquisar depois");
    }
    naEspera += 1;
    try {
      await aguardarVez(c);
    } finally {
      naEspera -= 1;
    }
    aoComecar?.();

    const pedido = await solicitar(c, ip);
    if (!pedido.ok) return await erro(pedido.erro);
    const solicitada = pedido.valor;
    if (solicitada.status === "Falhou") {
      return await erro(
        `a DadosIpApi não conseguiu pesquisar o IP${solicitada.erro ? `: ${solicitada.erro}` : ""}`,
      );
    }
    await db
      .update(ipsPesquisados)
      .set({ consultaId: solicitada.id })
      .where(and(eq(ipsPesquisados.ip, ip), eq(ipsPesquisados.situacao, "pendente")));

    const jaConcluida = solicitada.status === "Concluida";
    // Com webhook e ainda em curso, o resultado chega pela rota.
    if (c.urlWebhook !== null && !jaConcluida) return { situacao: "aguardando" };
    const final = await aguardarConclusao(c, solicitada.id, jaConcluida);
    if (!final.ok) return await erro(final.erro);
    const gravado = await gravarResultado(final.valor, ip);
    if (gravado.tipo === "gravado") return { situacao: "gravado", local: gravado.local };
    if (gravado.tipo === "erro") return { situacao: "erro", erro: gravado.erro };
    // Pode já ter sido gravado pelo webhook nesse meio tempo.
    const [linha] = await db
      .select({ situacao: ipsPesquisados.situacao, cidade: ipsPesquisados.cidade })
      .from(ipsPesquisados)
      .where(eq(ipsPesquisados.ip, ip));
    if (linha?.situacao === "concluida" && final.valor.resultado) {
      return { situacao: "gravado", local: localizacaoDe(final.valor.resultado) };
    }
    return await erro("o resultado da DadosIpApi não pôde ser gravado");
  } catch (falha) {
    log?.warn({ err: falha, dadosIp: true }, "falha ao pesquisar o IP");
    if (reservado) await desistir(ip).catch(() => undefined);
    const mensagem = falha instanceof Error ? falha.message : String(falha);
    return { situacao: "erro", erro: `falha no servidor do WARII: ${mensagem}`.slice(0, 300) };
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

// ---- Botão do administrador ----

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

function execucaoDto(): ExecucaoPesquisaIpsDto | null {
  if (!execucao) return null;
  return {
    emAndamento: execucao.emAndamento,
    iniciadaEm: execucao.iniciadaEm.toISOString(),
    terminadaEm: execucao.terminadaEm?.toISOString() ?? null,
    itens: [...execucao.itens.values()].map((item) => ({ ...item })),
  };
}

export async function situacaoDaPesquisa(): Promise<PesquisaIpsDto> {
  return {
    habilitada: pesquisaIpHabilitada(),
    semPesquisa: await contarSemPesquisa(),
    execucao: execucaoDto(),
  };
}

// Botão do administrador: pesquisa em segundo plano todos os IPs sem pesquisa, um de cada vez,
// registrando cada um no log da execução. Com uma execução já em andamento, não começa outra.
// False se o recurso está desligado.
export async function iniciarPesquisaDosSemPesquisa(): Promise<boolean> {
  if (!configuracao) return false;
  if (execucao?.emAndamento) return true;
  const ips = await listarSemPesquisa();
  const agora = new Date().toISOString();
  const atual: Execucao = {
    emAndamento: true,
    iniciadaEm: new Date(),
    terminadaEm: null,
    itens: new Map(
      ips.map((ip) => [
        ip,
        { ip, situacao: "esperando", erro: null, local: null, atualizadoEm: agora },
      ]),
    ),
  };
  execucao = atual;
  void (async () => {
    for (const ip of ips) {
      if (!configuracao || execucao !== atual) break;
      const resultado = await pesquisarIp(ip, () => marcarItem(ip, "pesquisando"));
      if (execucao !== atual) break;
      // O webhook pode ter chegado antes do fim do pedido: não volta de "gravado" para "aguardando".
      if (resultado.situacao === "aguardando" && atual.itens.get(ip)?.situacao !== "pesquisando") {
        continue;
      }
      if (resultado.situacao === "gravado") marcarItem(ip, "gravado", { local: resultado.local });
      else if (resultado.situacao === "erro") marcarItem(ip, "erro", { erro: resultado.erro });
      else marcarItem(ip, resultado.situacao);
    }
    atual.emAndamento = false;
    atual.terminadaEm = new Date();
  })();
  return true;
}
