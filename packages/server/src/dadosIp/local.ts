// Localização do IP nas listas do administrador: colunas de ips_pesquisados para um leftJoin pelo
// texto do IP e a conversão para o DTO (nula sem pesquisa concluída).
import type { LocalIpDto } from "@warii/shared";
import { type AnyColumn, eq } from "drizzle-orm";
import { ipsPesquisados } from "../db/schema.js";

export const colunasDoLocal = {
  localSituacao: ipsPesquisados.situacao,
  localCidade: ipsPesquisados.cidade,
  localPais: ipsPesquisados.pais,
  localLatitude: ipsPesquisados.latitude,
  localLongitude: ipsPesquisados.longitude,
};

export const juntarLocal = (colunaIp: AnyColumn) => eq(ipsPesquisados.ip, colunaIp);

export interface LinhaComLocal {
  localSituacao: string | null;
  localCidade: string | null;
  localPais: string | null;
  localLatitude: number | null;
  localLongitude: number | null;
}

export function localDaLinha(l: LinhaComLocal): LocalIpDto | null {
  if (l.localSituacao !== "concluida") return null;
  return {
    cidade: l.localCidade,
    pais: l.localPais,
    latitude: l.localLatitude,
    longitude: l.localLongitude,
  };
}
