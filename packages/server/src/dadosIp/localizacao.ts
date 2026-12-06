// A localização mais provável de um IP no resultado da DadosIpApi (a mesma regra do
// LocalizacaoProvavel de lá): país da geolocalização (RIPEstat); sem ele, o do registro (RDAP) e,
// por último, o do ASN (Team Cymru). Cidade e coordenadas só da geolocalização.

export interface LocalizacaoIp {
  cidade: string | null;
  pais: string | null;
  latitude: number | null;
  longitude: number | null;
}

const TAMANHO_PAIS = 100;
const TAMANHO_CIDADE = 200;

export function ehObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

const objeto = (valor: unknown): Record<string, unknown> | undefined =>
  ehObjeto(valor) ? valor : undefined;

function texto(valor: unknown, tamanho: number): string | null {
  if (typeof valor !== "string") return null;
  const limpo = valor.trim();
  return limpo === "" ? null : limpo.slice(0, tamanho);
}

function coordenada(valor: unknown, limite: number): number | null {
  return typeof valor === "number" && Number.isFinite(valor) && Math.abs(valor) <= limite
    ? valor
    : null;
}

export function localizacaoDe(resultado: Record<string, unknown>): LocalizacaoIp {
  const geo = objeto(resultado.geolocalizacao);
  const pais =
    texto(geo?.pais, TAMANHO_PAIS) ??
    texto(objeto(resultado.registro)?.pais, TAMANHO_PAIS) ??
    texto(objeto(resultado.asn)?.pais, TAMANHO_PAIS);
  return {
    cidade: texto(geo?.cidade, TAMANHO_CIDADE),
    pais,
    latitude: coordenada(geo?.latitude, 90),
    longitude: coordenada(geo?.longitude, 180),
  };
}
