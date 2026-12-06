// Pesquisa dos IPs na DadosIpApi (src/dadosIp/), com um cliente falso no lugar da API (sem rede):
// localização, gravação ao criar registros, falhas que não afetam nada, webhook assinado e o botão
// do administrador.
import { motivoSemBanco } from "./ambiente.js";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";

import type { ErroApi, PaginaAcessosNegadosDto, PesquisaIpsDto } from "@warii/shared";
import type { FastifyInstance } from "fastify";

import type { ClienteDadosIp, ConsultaIp } from "../src/dadosIp/cliente.js";
import { localizacaoDe } from "../src/dadosIp/localizacao.js";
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

// Cliente falso: guarda os IPs pedidos e responde conforme o modo.
function clienteFalso(modo: "concluida" | "pendente" | "falha") {
  const pedidos: string[] = [];
  const consultas = new Map<string, ConsultaIp>();
  const cliente: ClienteDadosIp = {
    solicitarConsulta: async (ip) => {
      pedidos.push(ip);
      if (modo === "falha") return null;
      const id = randomUUID();
      const consulta: ConsultaIp = {
        id,
        ip,
        status: "Concluida",
        resultado: { ...RESULTADO, ip },
      };
      consultas.set(id, consulta);
      return { id, status: modo === "concluida" ? "Concluida" : "Pendente" };
    },
    buscarConsulta: async (id) => consultas.get(id) ?? null,
  };
  return { cliente, pedidos, consultas };
}

function configurar(cliente: ClienteDadosIp, comWebhook = false) {
  definirConfiguracaoDadosIp({
    cliente,
    segredoWebhook: SEGREDO,
    urlWebhook: comWebhook ? "https://warii.exemplo/api/dados-ip/webhook" : null,
    intervaloEntreIpsMs: 0,
    esperaSemWebhook: { intervaloMs: 5, maximoMs: 200 },
  });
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
    { timestamp, segredo = SEGREDO } = {} as {
      timestamp?: number;
      segredo?: string;
    },
  ) {
    const bruto = Buffer.from(JSON.stringify(corpo));
    const ts = String(timestamp ?? Math.floor(Date.now() / 1000));
    return app.inject({
      method: "POST",
      url: "/api/dados-ip/webhook",
      remoteAddress: ipNovo(),
      headers: {
        "content-type": "application/json; charset=utf-8",
        "x-dadosip-timestamp": ts,
        "x-dadosip-assinatura": `sha256=${assinaturaDoWebhook(segredo, ts, bruto)}`,
      },
      payload: bruto,
    });
  }

  const pedir = (metodo: "GET" | "POST", url: string) =>
    requisitar(app, { metodo, url, sessao: admin.sessao, ip: ipNovo() });

  test("acesso negado grava a localização do IP", async () => {
    const { cliente, pedidos } = clienteFalso("concluida");
    configurar(cliente);
    const resposta = await negarAcesso("203.0.113.7");
    assert.equal(resposta.statusCode, 401);
    await esperarAte(async () => (await linhaDoIp("203.0.113.7"))?.situacao === "concluida");
    const linha = await linhaDoIp("203.0.113.7");
    assert.equal(linha?.cidade, "Porto Alegre");
    assert.equal(linha?.pais, "BR");
    assert.equal(linha?.latitude, -30.03);
    assert.deepEqual(pedidos, ["203.0.113.7"]);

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
    configurar({
      solicitarConsulta: () => Promise.reject(new Error("fora do ar")),
      buscarConsulta: () => Promise.reject(new Error("fora do ar")),
    });
    const conta = await criarContaAtiva(app, "outro@teste.local", "Outro");
    assert.ok(conta.sessao);
  });

  describe("webhook", () => {
    test("aviso assinado grava o resultado", async () => {
      const { cliente, consultas } = clienteFalso("pendente");
      configurar(cliente, true);
      await negarAcesso("203.0.113.20");
      await esperarAte(async () => Boolean((await linhaDoIp("203.0.113.20"))?.consulta_id));
      const linha = await linhaDoIp("203.0.113.20");
      assert.equal(linha?.situacao, "pendente");
      const consulta = consultas.get(linha?.consulta_id ?? "");
      assert.ok(consulta);

      const resposta = await enviarAviso(consulta);
      assert.equal(resposta.statusCode, 204, resposta.body);
      assert.equal((await linhaDoIp("203.0.113.20"))?.cidade, "Porto Alegre");
    });

    test("assinatura errada ou timestamp antigo: 401 sem gravar", async () => {
      const { cliente, consultas } = clienteFalso("pendente");
      configurar(cliente, true);
      await negarAcesso("203.0.113.21");
      await esperarAte(async () => Boolean((await linhaDoIp("203.0.113.21"))?.consulta_id));
      const consulta = consultas.get((await linhaDoIp("203.0.113.21"))?.consulta_id ?? "");

      const errada = await enviarAviso(consulta, { segredo: "whsec_outro-segredo-qualquer" });
      assert.equal(errada.statusCode, 401);
      assert.equal(errada.json<ErroApi>().codigo, "WEBHOOK_INVALIDO");
      const antiga = await enviarAviso(consulta, { timestamp: Date.now() / 1000 - 3600 });
      assert.equal(antiga.statusCode, 401);
      assert.equal((await linhaDoIp("203.0.113.21"))?.situacao, "pendente");
    });

    test("consulta desconhecida: 204 sem gravar nada", async () => {
      configurar(clienteFalso("pendente").cliente, true);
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
      const situacao = await pedir("GET", "/api/admin/ips/pesquisa");
      assert.equal(situacao.json<PesquisaIpsDto>().habilitada, false);
      const resposta = await pedir("POST", "/api/admin/ips/pesquisar");
      assert.equal(resposta.statusCode, 409);
      assert.equal(resposta.json<ErroApi>().codigo, "PESQUISA_IP_DESLIGADA");
    });

    test("pesquisa os IPs antigos sem pesquisa", async () => {
      // Registros gravados sem passar pelo aviso (como os de antes do recurso).
      await pool.query(
        "INSERT INTO auditoria_seguranca (canal, codigo, ip) VALUES ('http', 'X', '192.0.2.1'), ('http', 'X', '192.0.2.1'), ('http', 'X', '192.0.2.2')",
      );
      const { cliente, pedidos } = clienteFalso("concluida");
      configurar(cliente);

      const antes = (await pedir("GET", "/api/admin/ips/pesquisa")).json<PesquisaIpsDto>();
      // Os dois IPs da auditoria e o do login do administrador.
      assert.equal(antes.semPesquisa, 3);

      const resposta = await pedir("POST", "/api/admin/ips/pesquisar");
      assert.equal(resposta.statusCode, 202, resposta.body);
      assert.equal(resposta.json<PesquisaIpsDto>().total, 3);

      let depois = antes;
      await esperarAte(async () => {
        depois = (await pedir("GET", "/api/admin/ips/pesquisa")).json<PesquisaIpsDto>();
        return !depois.emAndamento;
      });
      assert.equal(depois.feitos, 3);
      assert.equal(depois.gravados, 3);
      assert.equal(depois.semPesquisa, 0);
      assert.equal(pedidos.length, 3);
    });
  });
});
