// Contrato das gravações de partida: o anfitrião grava um trecho (rotas /api/partidas/:id/gravacoes)
// e qualquer pessoa, mesmo sem login, assiste pelo link /tabuleiro/:id (rota pública
// GET /api/gravacoes/:id). A reprodução é a visão de quem gravou, ação por ação, sem os tempos.
import type { Evento, VisaoPartida } from "@warii/engine";
import type { LocalIpDto } from "./admin.js";
import type { VersaoAvatar } from "./avatar.js";
import type { StatusPartida } from "./partidas.js";
import { z } from "zod";

export const esquemaIdGravacao = z.uuid({ error: "gravação inexistente" });

// Caminho do link público no front (seguido do id).
export const CAMINHO_GRAVACAO = "/tabuleiro/";

// Imagem de prévia da gravação (PNG 1200×630, pública): o tabuleiro no fim do trecho. É a
// og:image do link /tabuleiro/:id (trocada pelo nginx, packages/web/nginx.conf) e a miniatura
// da aba Gravações do administrador. Só existe depois que a gravação termina.
export const urlDaImagemDaGravacao = (id: string): string => `/api/gravacoes/${id}/imagem.png`;

export interface GravacaoDto {
  id: string;
  url: string;
  // Último seq antes da gravação (o estado de onde a reprodução parte) e último gravado
  // (nulo enquanto grava).
  seqInicio: number;
  seqFim: number | null;
  // Jogadas gravadas (até agora, se ainda grava).
  jogadas: number;
  criadaEm: string;
  encerradaEm: string | null;
}

// Todas as gravações, vistas pelo administrador (/api/admin/gravacoes).
export interface GravacaoAdminDto extends GravacaoDto {
  partida: { id: string; nome: string; status: StatusPartida };
  gravador: { id: string; nome: string; avatar: VersaoAvatar };
  // Acessos pelo link público (um por IP a cada 5 h).
  acessos: number;
}

// Acessos a uma gravação (GET /api/admin/gravacoes/:id/acessos), do mais recente ao mais antigo.
export interface AcessoGravacaoDto {
  ip: string;
  local: LocalIpDto | null;
  criadoEm: string;
}

// Acessos a todas as gravações (GET /api/admin/seguranca/gravacoes?antes=<iso>, aba Segurança), do
// mais recente ao mais antigo, em páginas como os acessos negados.
export interface AcessoGravacaoAdminDto extends AcessoGravacaoDto {
  id: string;
  gravacao: { id: string; url: string };
  partida: { id: string; nome: string };
  gravador: { id: string; nome: string };
}

export interface PaginaAcessosGravacoesDto {
  linhas: AcessoGravacaoAdminDto[];
  // Valor de `antes` para a próxima página; nulo quando acabou.
  proximo: string | null;
}

export interface QuadroDaReproducaoDto {
  seq: number;
  // Eventos da ação como quem gravou os recebeu e a visão dele depois dela.
  eventos: Evento[];
  visao: VisaoPartida;
}

export interface ReproducaoDto {
  id: string;
  partida: { nome: string };
  gravador: { id: string; nome: string };
  // Nomes dos jogadores (a cor e a ordem vêm da visão).
  participantes: { id: string; nome: string; robo: boolean }[];
  inicial: { seq: number; visao: VisaoPartida };
  quadros: QuadroDaReproducaoDto[];
  criadaEm: string;
}
