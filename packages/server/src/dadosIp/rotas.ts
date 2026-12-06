// POST /api/dados-ip/webhook: aviso da DadosIpApi de que uma consulta de IP terminou. Sem sessão;
// vale só com a assinatura HMAC-SHA256 de "{timestamp}.{corpo bruto}" com o segredo do webhook (gerado pelo servidor, segredo.ts) e
// timestamp recente. A regra de origem deixa passar (servidor a servidor: sem Origin nem
// Sec-Fetch-Site). Recusas (401) entram na auditoria de segurança como qualquer outra.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { responderErro } from "../erros.js";
import { lerConsulta } from "./cliente.js";
import {
  avisoComAssinaturaInvalida,
  pesquisaIpHabilitada,
  receberAviso,
  segredoDoWebhook,
} from "./pesquisa.js";

// O corpo traz o resultado completo do IP: maior que o limite global (16 KB).
const LIMITE_CORPO_WEBHOOK = 64 * 1024;
// Avisos mais antigos que isto (ou do futuro) são recusados: um aviso copiado não serve depois.
const TOLERANCIA_SEGUNDOS = 5 * 60;
const LIMITE_WEBHOOK = { max: 120, timeWindow: "1 minute" };

export function assinaturaDoWebhook(segredo: string, timestamp: string, corpo: Buffer): string {
  return createHmac("sha256", segredo).update(`${timestamp}.`).update(corpo).digest("hex");
}

function assinaturaConfere(recebida: string, esperada: string): boolean {
  const a = Buffer.from(recebida);
  const b = Buffer.from(`sha256=${esperada}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

const recusar = (resposta: FastifyReply) =>
  responderErro(resposta, 401, "WEBHOOK_INVALIDO", "aviso sem assinatura válida");

export async function rotasDeDadosIp(app: FastifyInstance): Promise<void> {
  // Só neste plugin: o JSON chega como Buffer, para conferir a assinatura sobre os bytes recebidos.
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer", bodyLimit: LIMITE_CORPO_WEBHOOK },
    (_requisicao, corpo, pronto) => pronto(null, corpo),
  );

  app.post(
    "/webhook",
    { bodyLimit: LIMITE_CORPO_WEBHOOK, config: { rateLimit: LIMITE_WEBHOOK } },
    async (requisicao, resposta) => {
      if (!pesquisaIpHabilitada()) {
        return responderErro(resposta, 404, "NAO_ENCONTRADO", "rota inexistente");
      }

      const timestamp = requisicao.headers["x-dadosip-timestamp"];
      const assinatura = requisicao.headers["x-dadosip-assinatura"];
      const corpo = requisicao.body;
      if (
        typeof timestamp !== "string" ||
        typeof assinatura !== "string" ||
        !/^\d{1,12}$/.test(timestamp) ||
        !Buffer.isBuffer(corpo)
      ) {
        return recusar(resposta);
      }
      if (Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCIA_SEGUNDOS) {
        return recusar(resposta);
      }
      const segredo = await segredoDoWebhook();
      if (
        segredo === null ||
        !assinaturaConfere(assinatura, assinaturaDoWebhook(segredo, timestamp, corpo))
      ) {
        // Aviso recente de uma consulta nossa com outra assinatura: o segredo guardado ficou velho.
        // O resultado é buscado pelo GET, sem confiar neste corpo.
        const consultaId = requisicao.headers["x-dadosip-id-consulta"];
        void avisoComAssinaturaInvalida(
          typeof consultaId === "string" ? consultaId : undefined,
        ).catch((erro: unknown) =>
          requisicao.log.warn({ err: erro, dadosIp: true }, "falha ao recuperar a consulta"),
        );
        return recusar(resposta);
      }

      let consulta;
      try {
        consulta = lerConsulta(JSON.parse(corpo.toString("utf8")));
      } catch {
        consulta = null;
      }
      if (!consulta) {
        return responderErro(resposta, 400, "ENTRADA_INVALIDA", "aviso em formato inesperado");
      }
      try {
        await receberAviso(consulta);
      } catch (erro) {
        // Falha ao gravar só vai para o log: o IP fica sem pesquisa.
        requisicao.log.warn({ err: erro, dadosIp: true }, "falha ao gravar o aviso da DadosIpApi");
      }
      return resposta.code(204).send();
    },
  );
}
