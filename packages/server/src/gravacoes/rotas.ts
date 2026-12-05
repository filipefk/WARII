// Rotas das gravações. Do anfitrião (com login), sob /api/partidas/:id/gravacoes: gravar, parar,
// listar e apagar. Pública (sem login), /api/gravacoes/:id: a reprodução, que o link
// /tabuleiro/:id do front mostra a qualquer pessoa.
import { esquemaIdGravacao, esquemaIdPartida } from "@warii/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { auditar } from "../auditoria.js";
import { exigirSessao, sessaoDa } from "../auth/plugin.js";
import { responderErro } from "../erros.js";
import {
  apagarGravacao,
  ErroDeGravacao,
  iniciarGravacao,
  listarGravacoes,
  obterImagem,
  obterReproducao,
  pararGravacao,
  registrarAcessoGravacao,
} from "./gravacoes.js";

const LIMITE_CORPO = 1024;
const LIMITE_LEITURA = { max: 240, timeWindow: "1 minute" };
const LIMITE_ESCRITA = { max: 60, timeWindow: "1 minute" };
// A reprodução repete um trecho da partida (com cache): poucos pedidos por minuto por IP.
const LIMITE_REPRODUCAO = { max: 20, timeWindow: "1 minute" };
// A imagem de prévia é buscada pelos robôs das redes (WhatsApp, Telegram…) e pela lista do admin.
const LIMITE_IMAGEM = { max: 60, timeWindow: "1 minute" };

const ParametroPartida = z.object({ id: esquemaIdPartida });
const ParametroGravacaoDaPartida = z.object({
  id: esquemaIdPartida,
  gravacaoId: esquemaIdGravacao,
});
const ParametroGravacao = z.object({ id: esquemaIdGravacao });

async function responder(
  resposta: FastifyReply,
  operacao: () => Promise<unknown>,
  status = 200,
): Promise<FastifyReply> {
  try {
    const corpo = await operacao();
    return corpo === undefined ? resposta.code(204).send() : resposta.code(status).send(corpo);
  } catch (erro) {
    if (erro instanceof ErroDeGravacao) {
      return responderErro(resposta, erro.status, erro.codigo, erro.message);
    }
    throw erro;
  }
}

const partidaInexistente = (resposta: FastifyReply) =>
  responderErro(resposta, 404, "PARTIDA_INEXISTENTE", "partida inexistente");
const gravacaoInexistente = (resposta: FastifyReply) =>
  responderErro(resposta, 404, "GRAVACAO_INEXISTENTE", "gravação inexistente");

// Registrada com o prefixo /api/partidas.
export async function rotasDeGravacoes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", exigirSessao);
  const leitura = { config: { rateLimit: LIMITE_LEITURA } };
  const escrita = { bodyLimit: LIMITE_CORPO, config: { rateLimit: LIMITE_ESCRITA } };

  app.get("/:id/gravacoes", leitura, async (requisicao, resposta) => {
    const params = ParametroPartida.safeParse(requisicao.params);
    if (!params.success) return partidaInexistente(resposta);
    const usuarioId = sessaoDa(requisicao).usuario.id;
    return responder(resposta, () => listarGravacoes(params.data.id, usuarioId));
  });

  app.post("/:id/gravacoes", escrita, async (requisicao, resposta) => {
    const params = ParametroPartida.safeParse(requisicao.params);
    if (!params.success) return partidaInexistente(resposta);
    const usuarioId = sessaoDa(requisicao).usuario.id;
    return responder(
      resposta,
      async () => {
        const gravacao = await iniciarGravacao(params.data.id, usuarioId);
        auditar(requisicao.log, "gravacao_iniciada", {
          partidaId: params.data.id,
          usuarioId,
          gravacaoId: gravacao.id,
        });
        return gravacao;
      },
      201,
    );
  });

  app.post("/:id/gravacoes/parar", escrita, async (requisicao, resposta) => {
    const params = ParametroPartida.safeParse(requisicao.params);
    if (!params.success) return partidaInexistente(resposta);
    const usuarioId = sessaoDa(requisicao).usuario.id;
    return responder(resposta, async () => {
      const gravacao = await pararGravacao(params.data.id, usuarioId);
      auditar(requisicao.log, "gravacao_encerrada", {
        partidaId: params.data.id,
        usuarioId,
        gravacaoId: gravacao.id,
        jogadas: gravacao.jogadas,
      });
      return gravacao;
    });
  });

  app.delete("/:id/gravacoes/:gravacaoId", escrita, async (requisicao, resposta) => {
    const params = ParametroGravacaoDaPartida.safeParse(requisicao.params);
    if (!params.success) return gravacaoInexistente(resposta);
    const usuarioId = sessaoDa(requisicao).usuario.id;
    return responder(resposta, async () => {
      await apagarGravacao(params.data.id, usuarioId, params.data.gravacaoId);
      auditar(requisicao.log, "gravacao_apagada", {
        partidaId: params.data.id,
        usuarioId,
        gravacaoId: params.data.gravacaoId,
      });
    });
  });
}

// Registrada com o prefixo /api/gravacoes. Sem login: quem tem o link assiste.
export async function rotasPublicasDeGravacoes(app: FastifyInstance): Promise<void> {
  // Imagem de prévia (urlDaImagemDaGravacao). Exibida por outros sites ao colar o link: não leva o
  // Cross-Origin-Resource-Policy same-origin do helmet.
  app.get(
    "/:id/imagem.png",
    { config: { rateLimit: LIMITE_IMAGEM } },
    async (requisicao, resposta) => {
      const params = ParametroGravacao.safeParse(requisicao.params);
      if (!params.success) return gravacaoInexistente(resposta);
      try {
        const png = await obterImagem(params.data.id);
        return resposta
          .header("content-type", "image/png")
          .header("cache-control", "public, max-age=86400")
          .header("cross-origin-resource-policy", "cross-origin")
          .send(png);
      } catch (erro) {
        if (erro instanceof ErroDeGravacao) {
          return responderErro(resposta, erro.status, erro.codigo, erro.message);
        }
        throw erro;
      }
    },
  );

  app.get("/:id", { config: { rateLimit: LIMITE_REPRODUCAO } }, async (requisicao, resposta) => {
    const params = ParametroGravacao.safeParse(requisicao.params);
    if (!params.success) return gravacaoInexistente(resposta);
    try {
      const reproducao = await obterReproducao(params.data.id);
      // Quem assistiu (um registro por IP a cada 5 h). Falha aqui não impede assistir.
      try {
        await registrarAcessoGravacao(params.data.id, requisicao.ip);
      } catch (erro) {
        requisicao.log.warn({ err: erro }, "falha ao registrar o acesso à gravação");
      }
      resposta.header("cache-control", "private, no-cache");
      const aceita = requisicao.headers["accept-encoding"] ?? "";
      if (/\bgzip\b/.test(aceita)) {
        return resposta
          .header("content-type", "application/json; charset=utf-8")
          .header("content-encoding", "gzip")
          .header("vary", "accept-encoding")
          .send(reproducao.gzip);
      }
      return resposta.send(reproducao.dto);
    } catch (erro) {
      if (erro instanceof ErroDeGravacao) {
        return responderErro(resposta, erro.status, erro.codigo, erro.message);
      }
      throw erro;
    }
  });
}
