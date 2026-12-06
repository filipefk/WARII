// Segredo do webhook da DadosIpApi: gerado pelo próprio servidor (POST /usuario/segredo-webhook,
// que devolve o segredo uma vez só e invalida o anterior) e guardado em configuracoes_servidor, para
// não mudar a cada reinício. Gerado só quando é preciso (a primeira consulta com webhook) e de novo
// quando a API diz que não há segredo ou quando um aviso nosso chega com outra assinatura (alguém
// gerou outro segredo para o mesmo usuário).
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { configuracoesServidor } from "../db/schema.js";
import type { ClienteDadosIp, Resposta } from "./cliente.js";

const CHAVE = "dados_ip_segredo_webhook";

// undefined: ainda não lido do banco; null: não há segredo.
let emMemoria: string | null | undefined;
let gerando: Promise<Resposta<string>> | undefined;

// Só para os testes.
export function esquecerSegredoNaMemoria(): void {
  emMemoria = undefined;
  gerando = undefined;
}

// O segredo guardado, sem gerar (para conferir o webhook).
export async function segredoGuardado(): Promise<string | null> {
  if (emMemoria === undefined) {
    const [linha] = await db
      .select({ valor: configuracoesServidor.valor })
      .from(configuracoesServidor)
      .where(eq(configuracoesServidor.chave, CHAVE));
    emMemoria = linha?.valor ?? null;
  }
  return emMemoria;
}

async function gerar(cliente: ClienteDadosIp): Promise<Resposta<string>> {
  const gerado = await cliente.gerarSegredoWebhook();
  if (!gerado.ok) {
    return { ok: false, erro: `não foi possível gerar o segredo do webhook: ${gerado.erro}` };
  }
  await db
    .insert(configuracoesServidor)
    .values({ chave: CHAVE, valor: gerado.valor })
    .onConflictDoUpdate({
      target: configuracoesServidor.chave,
      set: { valor: gerado.valor, atualizadoEm: new Date() },
    });
  emMemoria = gerado.valor;
  return gerado;
}

// O segredo guardado ou, sem ele, um novo gerado na API. Pedidos ao mesmo tempo geram um só.
export async function garantirSegredo(cliente: ClienteDadosIp): Promise<Resposta<string>> {
  const guardado = await segredoGuardado();
  if (guardado !== null) return { ok: true, valor: guardado };
  gerando ??= gerar(cliente).finally(() => {
    gerando = undefined;
  });
  return gerando;
}

// O segredo guardado não vale mais: apaga, e a próxima consulta com webhook gera outro.
export async function descartarSegredo(): Promise<void> {
  emMemoria = null;
  await db.delete(configuracoesServidor).where(eq(configuracoesServidor.chave, CHAVE));
}
