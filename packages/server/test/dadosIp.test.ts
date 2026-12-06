// Pesquisa dos IPs na DadosIpApi (src/dadosIp/), com um cliente falso no lugar da API (sem rede):
// localização, gravação ao criar registros, falhas que não afetam nada, segredo do webhook gerado e
// guardado pelo servidor, webhook assinado e o botão do administrador com o log da execução.
import { motivoSemBanco } from "./ambiente.js";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";

import type { ErroApi, PaginaAcessosNegadosDto, PesquisaIpsDto } from "@warii/shared";
import type { FastifyInstance } from "fastify";

import type { ClienteDadosIp, ConsultaIp } from "../src/dadosIp/cliente.js";
import { ehObjeto, localizacaoDe } from "../src/dadosIp/localizacao.js";
import { definirConfiguracaoDadosIp } from "../src/dadosIp/pesquisa.js";
import { assinaturaDoWebhook } from "../src/dadosIp/rotas.js";
import { pool } from "../src/db/index.js";
import {
  criarContaAtiva,
  encerrarAppDeTeste,
  iniciarAppDeTeste,
  ipNovo,
  limparBanco,
  requisitar,
} from "./apoio.js";

const SEGREDO = "whsec_segredo-dos-testes-automatizados";

const RESULTADO = {
  ip: "203.0.113.7",
  geolocalizacao: { pais: "BR", cidade: "Porto Alegre", latitude: -30.03, longitude: -51.23 },
  registro: { pais: "US" },
  asn: { numero: 64500, pais: "AR" },
};

describe("localização do IP", () => {
  test("país da geolocalização, depois do registro e do ASN", () => {
    assert.deepEqual(localizacaoDe(RESULTADO), {
      cidade: "Porto Alegre",
      pais: "BR",
      latitude: -30.03,
      longitude: -51.23,
    });
    assert.equal(localizacaoDe({ registro: { pais: "US" }, asn: { pais: "AR" } }).pais, "US");
    assert.equal(localizacaoDe({ geolocalizacao: { pais: " " }, asn: { pais: "AR" } }).pais, "AR");
  });

  test("campos ausentes ou inválidos viram nulos", () => {
    assert.deepEqual(localizacaoDe({ tipo: "loopback" }), {
      cidade: null,
      pais: null,
      latitude: null,
      longitude: null,
    });
    const fora = localizacaoDe({ geolocalizacao: { latitude: 200, longitude: "x" } });
    assert.equal(fora.latitude, null);
    assert.equal(fora.longitude, null);
  });
});

// Cliente falso: guarda os IPs pedidos e os segredos gerados e responde conforme o modo.
// `semSegredoNaPrimeira` faz a primeira consulta ser recusada como se não houvesse segredo.
function clienteFalso(
  modo: "concluida" | "pendente" | "falha",
  { semSegredoNaPrimeira = false } = {},
) {
  const pedidos: string[] = [];
  const segredos: string[] = [];
  const consultas = new Map<string, ConsultaIp>();
  let recusarSemSegredo = semSegredoNaPrimeira;
  const cliente: ClienteDadosIp = {
    solicitarConsulta: async (ip) => {
      pedidos.push(ip);
      if (modo === "falha") {
        return { ok: false, erro: "POST /consultaip respondeu HTTP 500: falhou" };
      }
      if (recusarSemSegredo) {
        recusarSemSegredo = false;
        return {
          ok: false,
          erro: "POST /consultaip respondeu HTTP 400: Gere o segredo",
          semSegredo: true,
        };
      }
      const id = randomUUID();
      consultas.set(id, { id, ip, status: "Concluida", resultado: { ...RESULTADO, ip } });
      return { ok: true, valor: { id, status: modo === "concluida" ? "Concluida" : "Pendente" } };
    },
    buscarConsulta: async (id) => {
      const consulta = consultas.get(id);
      return consulta ? { ok: true, valor: consulta } : { ok: false, erro: "inexistente" };
    },
    gerarSegredoWebhook: async () => {
      const segredo = segredos.length === 0 ? SEGREDO : `${SEGREDO}-${segredos.length}`;
      segredos.push(segredo);
      return { ok: true, valor: segredo };
    },
  };
  return { cliente, pedidos, consultas, segredos };
}

function configurar(cliente: ClienteDadosIp, comWebhook = false) {
  definirConfiguracaoDadosIp({
    cliente,
    urlWebhook: comWebhook ? "https://warii.exemplo/api/dados-ip/webhook" : null,
    intervaloEntreIpsMs: 0,
    esperaSemWebhook: { intervaloMs: 5, maximoMs: 200 },
  });
}

async function segredoNoBanco(): Promise<string | undefined> {
  const { rows } = await pool.query<{ valor: string }>(
    "SELECT valor FROM configuracoes_servidor WHERE chave = 'dados_ip_segredo_webhook'",
  );
  return rows[0]?.valor;
}

async function linhaDoIp(ip: string) {
  const { rows } = await pool.query<{
    situacao: string;
    consulta_id: string | null;
    cidade: string | null;
    pais: string | null;
    latitude: number | null;
  }>("SELECT situacao, consulta_id, cidade, pais, latitude FROM ips_pesquisados WHERE ip = $1", [
    ip,
  ]);
  return rows[0];
}

// Espera a pesquisa (em segundo plano) chegar a uma condição.
async function esperarAte(condicao: () => Promise<boolean>, limiteMs = 2_000): Promise<void> {
  const fim = Date.now() + limiteMs;
  while (!(await condicao())) {
    if (Date.now() > fim) throw new Error("tempo esgotado esperando a pesquisa");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const inserirAuditoria = (ip: string) =>
  pool.query("INSERT INTO auditoria_seguranca (canal, codigo, ip) VALUES ('http', 'X', $1)", [ip]);

describe("pesquisa dos IPs", { skip: motivoSemBanco, concurrency: false }, () => {
  let app: FastifyInstance;
  let admin: { id: string; sessao: string };

  before(async () => {
    app = await iniciarAppDeTeste();
  });
  after(async () => {
    definirConfiguracaoDadosIp(null);
    await encerrarAppDeTeste(app);
  });
  beforeEach(async () => {
    definirConfiguracaoDadosIp(null);
    await limparBanco();
    admin = await criarContaAtiva(app, "chefe@teste.local", "Chefe");
    await pool.query("UPDATE usuarios SET admin = true WHERE id = $1", [admin.id]);
  });

  // Uma linha de auditoria_seguranca: acesso negado à área do admin, sem sessão.
  const negarAcesso = (ip: string) => requisitar(app, { url: "/api/admin/usuarios", ip });

  function enviarAviso(
    corpo: unknown,
    { timestamp, segredo = SEGREDO }: { timestamp?: number; segredo?: string } = {},
  ) {
    const bruto = Buffer.from(JSON.stringify(corpo));
    const ts = String(Math.floor(timestamp ?? Date.now() / 1000));
    return app.inject({
      method: "POST",
      url: "/api/dados-ip/webhook",
      remoteAddress: ipNovo(),
      headers: {
        "content-type": "application/json; charset=utf-8",
        "x-dadosip-timestamp": ts,
        "x-dadosip-assinatura": `sha256=${assinaturaDoWebhook(segredo, ts, bruto)}`,
        ...(ehObjeto(corpo) &&
          typeof corpo.id === "string" && { "x-dadosip-id-consulta": corpo.id }),
      },
      payload: bruto,
    });
  }

  const pedir = (metodo: "GET" | "POST", url: string) =>
    requisitar(app, { metodo, url, sessao: admin.sessao, ip: ipNovo() });

  const situacao = async () =>
    (await pedir("GET", "/api/admin/ips/pesquisa")).json<PesquisaIpsDto>();

  const itemDe = async (ip: string) => (await situacao()).execucao?.itens.find((i) => i.ip === ip);

  async function esperarFimDoBotao(): Promise<PesquisaIpsDto> {
    let atual = await situacao();
    await esperarAte(async () => {
      atual = await situacao();
      return atual.execucao?.emAndamento === false;
    });
    return atual;
  }

  test("acesso negado grava a localização do IP", async () => {
    const { cliente, pedidos, segredos } = clienteFalso("concluida");
    configurar(cliente);
    const resposta = await negarAcesso("203.0.113.7");
    assert.equal(resposta.statusCode, 401);
    await esperarAte(async () => (await linhaDoIp("203.0.113.7"))?.situacao === "concluida");
    const linha = await linhaDoIp("203.0.113.7");
    assert.equal(linha?.cidade, "Porto Alegre");
    assert.equal(linha?.pais, "BR");
    assert.equal(linha?.latitude, -30.03);
    assert.deepEqual(pedidos, ["203.0.113.7"]);
    // Sem webhook, nenhum segredo é gerado.
    assert.equal(segredos.length, 0);

    const pagina = await requisitar(app, { url: "/api/admin/seguranca", sessao: admin.sessao });
    const negado = pagina.json<PaginaAcessosNegadosDto>().linhas[0];
    assert.equal(negado?.local?.cidade, "Porto Alegre");

    const completa = await requisitar(app, {
      url: `/api/admin/ips/${encodeURIComponent("203.0.113.7")}`,
      sessao: admin.sessao,
    });
    assert.equal(completa.statusCode, 200);
    assert.equal(completa.json<{ ip: string }>().ip, "203.0.113.7");
  });

  test("o mesmo IP em vários registros gera uma consulta só", async () => {
    const { cliente, pedidos } = clienteFalso("concluida");
    configurar(cliente);
    for (let i = 0; i < 3; i++) await negarAcesso("198.51.100.9");
    await esperarAte(async () => (await linhaDoIp("198.51.100.9"))?.situacao === "concluida");
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(pedidos, ["198.51.100.9"]);
  });

  test("falha da API não afeta o registro e não deixa linha", async () => {
    const { cliente, pedidos } = clienteFalso("falha");
    configurar(cliente);
    const resposta = await negarAcesso("192.0.2.44");
    assert.equal(resposta.statusCode, 401);
    await esperarAte(async () => pedidos.length === 1);
    await esperarAte(async () => (await linhaDoIp("192.0.2.44")) === undefined);
    const { rows } = await pool.query("SELECT 1 FROM auditoria_seguranca WHERE ip = $1", [
      "192.0.2.44",
    ]);
    assert.equal(rows.length, 1);
  });

  test("cliente que lança não derruba o login", async () => {
    configurar(
      {
        solicitarConsulta: () => Promise.reject(new Error("fora do ar")),
        buscarConsulta: () => Promise.reject(new Error("fora do ar")),
        gerarSegredoWebhook: () => Promise.reject(new Error("fora do ar")),
      },
      true,
    );
    const conta = await criarContaAtiva(app, "outro@teste.local", "Outro");
    assert.ok(conta.sessao);
  });

  describe("webhook", () => {
    test("o segredo é gerado na API, guardado e confere o aviso", async () => {
      const { cliente, consultas, segredos } = clienteFalso("pendente");
      configurar(cliente, true);
      await negarAcesso("203.0.113.20");
      await esperarAte(async () => Boolean((await linhaDoIp("203.0.113.20"))?.consulta_id));
      const linha = await linhaDoIp("203.0.113.20");
      assert.equal(linha?.situacao, "pendente");
      assert.deepEqual(segredos, [SEGREDO]);
      assert.equal(await segredoNoBanco(), SEGREDO);

      const resposta = await enviarAviso(consultas.get(linha?.consulta_id ?? ""));
      assert.equal(resposta.statusCode, 204, resposta.body);
      assert.equal((await linhaDoIp("203.0.113.20"))?.cidade, "Porto Alegre");

      // A próxima consulta usa o segredo guardado, sem gerar outro.
      await negarAcesso("203.0.113.22");
      await esperarAte(async () => Boolean((await linhaDoIp("203.0.113.22"))?.consulta_id));
      assert.equal(segredos.length, 1);
    });

    test("API sem segredo: gera outro e repete a consulta", async () => {
      const { cliente, pedidos, segredos } = clienteFalso("pendente", {
        semSegredoNaPrimeira: true,
      });
      configurar(cliente, true);
      await negarAcesso("203.0.113.30");
      await esperarAte(async () => Boolean((await linhaDoIp("203.0.113.30"))?.consulta_id));
      assert.equal(segredos.length, 2);
      assert.equal(pedidos.length, 2);
      assert.equal(await segredoNoBanco(), segredos[1]);
    });

    test("aviso nosso com outro segredo: descarta o guardado e busca pelo GET", async () => {
      const { cliente, consultas } = clienteFalso("pendente");
      configurar(cliente, true);
      await negarAcesso("203.0.113.31");
      await esperarAte(async () => Boolean((await linhaDoIp("203.0.113.31"))?.consulta_id));
      const consulta = consultas.get((await linhaDoIp("203.0.113.31"))?.consulta_id ?? "");

      const resposta = await enviarAviso(consulta, { segredo: "whsec_gerado-em-outro-lugar" });
      assert.equal(resposta.statusCode, 401);
      await esperarAte(async () => (await linhaDoIp("203.0.113.31"))?.situacao === "concluida");
      // O guardado foi descartado (o 401 do aviso vira uma linha de auditoria, cuja pesquisa pode
      // já ter gerado outro).
      assert.notEqual(await segredoNoBanco(), SEGREDO);
    });

    test("assinatura errada ou timestamp antigo: 401 sem gravar", async () => {
      const { cliente, consultas } = clienteFalso("pendente");
      configurar(cliente, true);
      await negarAcesso("203.0.113.21");
      await esperarAte(async () => Boolean((await linhaDoIp("203.0.113.21"))?.consulta_id));
      const consulta = consultas.get((await linhaDoIp("203.0.113.21"))?.consulta_id ?? "");

      // Corpo forjado com um id que não é nosso: nada é recuperado.
      const errada = await enviarAviso(
        { ...consulta, id: randomUUID() },
        { segredo: "whsec_outro-segredo-qualquer" },
      );
      assert.equal(errada.statusCode, 401);
      assert.equal(errada.json<ErroApi>().codigo, "WEBHOOK_INVALIDO");
      const antiga = await enviarAviso(consulta, { timestamp: Date.now() / 1000 - 3600 });
      assert.equal(antiga.statusCode, 401);
      await new Promise((r) => setTimeout(r, 50));
      assert.equal((await linhaDoIp("203.0.113.21"))?.situacao, "pendente");
      assert.equal(await segredoNoBanco(), SEGREDO);
    });

    test("consulta desconhecida: 204 sem gravar nada", async () => {
      const { cliente } = clienteFalso("pendente");
      configurar(cliente, true);
      // Gera o segredo com uma consulta.
      await negarAcesso("203.0.113.40");
      await esperarAte(async () => (await segredoNoBanco()) !== undefined);
      const resposta = await enviarAviso({
        id: randomUUID(),
        ip: "203.0.113.99",
        status: "Concluida",
        resultado: RESULTADO,
      });
      assert.equal(resposta.statusCode, 204);
      assert.equal(await linhaDoIp("203.0.113.99"), undefined);
    });

    test("desligado: a rota não existe", async () => {
      const resposta = await enviarAviso({ id: randomUUID(), status: "Concluida" });
      assert.equal(resposta.statusCode, 404);
    });
  });

  describe("botão do administrador", () => {
    test("desligado: 409 e habilitada falsa", async () => {
      assert.equal((await situacao()).habilitada, false);
      const resposta = await pedir("POST", "/api/admin/ips/pesquisar");
      assert.equal(resposta.statusCode, 409);
      assert.equal(resposta.json<ErroApi>().codigo, "PESQUISA_IP_DESLIGADA");
    });

    test("pesquisa os IPs antigos sem pesquisa, com o log de cada um", async () => {
      // Registros gravados sem passar pelo aviso (como os de antes do recurso).
      await inserirAuditoria("192.0.2.1");
      await inserirAuditoria("192.0.2.1");
      await inserirAuditoria("192.0.2.2");
      const { cliente, pedidos } = clienteFalso("concluida");
      configurar(cliente);

      // Os dois IPs da auditoria e o do login do administrador.
      assert.equal((await situacao()).semPesquisa, 3);

      const resposta = await pedir("POST", "/api/admin/ips/pesquisar");
      assert.equal(resposta.statusCode, 202, resposta.body);
      assert.equal(resposta.json<PesquisaIpsDto>().execucao?.itens.length, 3);

      const depois = await esperarFimDoBotao();
      const itens = depois.execucao?.itens ?? [];
      assert.deepEqual(
        itens.map((i) => i.situacao),
        ["gravado", "gravado", "gravado"],
      );
      assert.equal(itens[0]?.local?.cidade, "Porto Alegre");
      assert.equal(depois.semPesquisa, 0);
      assert.equal(pedidos.length, 3);
    });

    test("o log mostra o motivo do erro", async () => {
      await inserirAuditoria("192.0.2.5");
      configurar(clienteFalso("falha").cliente);
      await pedir("POST", "/api/admin/ips/pesquisar");
      const depois = await esperarFimDoBotao();
      const item = depois.execucao?.itens.find((i) => i.ip === "192.0.2.5");
      assert.equal(item?.situacao, "erro");
      assert.match(item?.erro ?? "", /HTTP 500/);
      // Continua sem pesquisa (este e o do login do administrador).
      assert.equal(depois.semPesquisa, 2);
    });

    test("com webhook, o item fica aguardando até o aviso", async () => {
      await inserirAuditoria("192.0.2.6");
      const { cliente, consultas } = clienteFalso("pendente");
      configurar(cliente, true);
      await pedir("POST", "/api/admin/ips/pesquisar");
      await esperarAte(async () => (await itemDe("192.0.2.6"))?.situacao === "aguardando");
      const consulta = consultas.get((await linhaDoIp("192.0.2.6"))?.consulta_id ?? "");
      assert.equal((await enviarAviso(consulta)).statusCode, 204);
      const item = await itemDe("192.0.2.6");
      assert.equal(item?.situacao, "gravado");
      assert.equal(item?.local?.cidade, "Porto Alegre");
    });
  });
});
