// Contrato das rotas /api/partidas (lobby): entradas validadas no servidor e DTOs de resposta.
import { type CorId, IDS_CORES, type Parametros } from "@warii/engine";
import { z } from "zod";
import type { VersaoAvatar } from "./avatar.js";
import { esquemaParametrosParciais } from "./parametros.js";

export const NOME_PARTIDA_MIN = 2;
export const NOME_PARTIDA_MAX = 40;

export const STATUS_PARTIDA = ["aguardando", "em_andamento", "encerrada", "cancelada"] as const;
export type StatusPartida = (typeof STATUS_PARTIDA)[number];

export const esquemaIdPartida = z.uuid({ error: "partida inexistente" });

// Token do convite: 32 bytes em base64url (mesmo formato dos tokens de sessão e de senha).
export const esquemaTokenConvite = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, "convite inválido ou expirado");

export const esquemaCor = z.enum(IDS_CORES, { error: "cor inválida" });

export const CriarPartidaEntrada = z.strictObject({
  nome: z
    .string()
    .trim()
    .min(NOME_PARTIDA_MIN, `o nome deve ter pelo menos ${NOME_PARTIDA_MIN} caracteres`)
    .max(NOME_PARTIDA_MAX, `o nome deve ter no máximo ${NOME_PARTIDA_MAX} caracteres`),
  // Pública: aparece na tela de partidas de todos enquanto aguarda e qualquer um entra sem convite.
  // Privada (padrão): só se entra pelo convite do anfitrião.
  publica: z.boolean({ error: "informe se a partida é pública" }).default(false),
});
export type CriarPartidaEntrada = z.input<typeof CriarPartidaEntrada>;

// O token vai no corpo, nunca na URL (o link do front leva o token no fragmento: /convite#token=…).
export const EntrarPartidaEntrada = z.strictObject({ token: esquemaTokenConvite });
export type EntrarPartidaEntrada = z.infer<typeof EntrarPartidaEntrada>;

// Iniciar a partida já gravando (gravações: o sorteio do distribuidor entra na gravação).
export const IniciarPartidaEntrada = z
  .strictObject({
    gravar: z.boolean({ error: "informe se a partida começa gravando" }).default(false),
  })
  .default({ gravar: false });
export type IniciarPartidaEntrada = z.input<typeof IniciarPartidaEntrada>;

export const EscolherCorEntrada = z.strictObject({ cor: esquemaCor });
export type EscolherCorEntrada = z.infer<typeof EscolherCorEntrada>;

// Só os parâmetros alterados; o servidor junta com os atuais e roda validarParametros().
export const ConfigurarPartidaEntrada = z.strictObject({ parametros: esquemaParametrosParciais });
export type ConfigurarPartidaEntrada = z.infer<typeof ConfigurarPartidaEntrada>;

// Quem aparece com nome e avatar (anfitrião, vencedor, usuários online, convites).
export interface UsuarioResumoDto {
  id: string;
  nome: string;
  avatar: VersaoAvatar;
}

export interface ParticipanteDto {
  usuarioId: string;
  nome: string;
  avatar: VersaoAvatar;
  cor: CorId | null;
  // Posição na mesa (0 = primeiro); sorteada ao iniciar, nula antes disso.
  assento: number | null;
  anfitriao: boolean;
  // Jogador controlado pelo servidor; o anfitrião escolhe a cor dele e pode removê-lo.
  robo: boolean;
}

export interface PartidaResumoDto {
  id: string;
  nome: string;
  status: StatusPartida;
  publica: boolean;
  anfitriao: UsuarioResumoDto;
  quantidadeParticipantes: number;
  criadaEm: string;
  iniciadaEm: string | null;
}

export interface PartidaLobbyDto extends PartidaResumoDto {
  participantes: ParticipanteDto[];
  parametros: Parametros;
  // Link de convite: só para o anfitrião e só enquanto a partida aguarda jogadores.
  convite: string | null;
}

// POST /api/partidas/:id/convidar: o anfitrião chama um usuário online para a sala de espera.
export const ConvidarEntrada = z.strictObject({
  usuarioId: z.uuid({ error: "usuário inexistente" }),
});
export type ConvidarEntrada = z.infer<typeof ConvidarEntrada>;

// Convite que chega na tela do usuário convidado (evento `convite` do socket). O token é o mesmo
// do link de convite: aceitar é entrar com ele (POST /api/partidas/entrar).
export interface ConviteDto {
  partidaId: string;
  partidaNome: string;
  anfitriao: UsuarioResumoDto;
  token: string;
}

// GET /api/partidas/:id/log-detalhado: o log da partida em texto, para baixar como .txt.
export interface LogDetalhadoDto {
  nomeArquivo: string;
  texto: string;
}

// Depois do último dado do sorteio do distribuidor, a janela com o resultado fica aberta este tempo
// para toda a mesa; os robôs também esperam por ele antes da primeira ocupação.
export const ESPERA_APOS_SORTEIO_MS = 5_000;
