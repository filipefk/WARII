// Rotas das gravações: as do anfitrião (/api/partidas/:id/gravacoes) e a reprodução pública
// (/api/gravacoes/:id, sem login).
import type { GravacaoDto, ReproducaoDto } from "@warii/shared";
import { requisitar } from "./cliente";

const caminho = (id: string, resto = "") => `/partidas/${encodeURIComponent(id)}/gravacoes${resto}`;

export const apiGravacoes = {
  listar: (partidaId: string) => requisitar<GravacaoDto[]>("GET", caminho(partidaId)),
  gravar: (partidaId: string) => requisitar<GravacaoDto>("POST", caminho(partidaId)),
  parar: (partidaId: string) => requisitar<GravacaoDto>("POST", caminho(partidaId, "/parar")),
  apagar: (partidaId: string, gravacaoId: string) =>
    requisitar<void>("DELETE", caminho(partidaId, `/${encodeURIComponent(gravacaoId)}`)),
  reproducao: (gravacaoId: string) =>
    requisitar<ReproducaoDto>("GET", `/gravacoes/${encodeURIComponent(gravacaoId)}`),
};
