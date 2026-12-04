// Imagem de prévia de uma gravação (Open Graph: WhatsApp, Telegram, Discord…): o tabuleiro no fim
// da gravação, 1200×630, com o nome da partida no rodapé e o logotipo cromado. montarSvgDaGravacao
// é pura (testável); renderizarPng passa o SVG para PNG com o resvg, sem navegador.
//
// O desenho segue o do front (componentes/tabuleiro/Tabuleiro.tsx e MarcadorTerritorio.tsx): o
// território tem a cor do dono (vago: a do continente, com o `tom` da geografia), fronteiras com
// contorno duplo e a pilha de fichas com os exércitos. As cores são os tokens de
// packages/web/src/index.css, repetidas aqui (o servidor não lê CSS): ao mudar lá, mudar aqui.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import {
  type ContinenteId,
  type CorId,
  TERRITORIOS,
  type TerritorioId,
  type VisaoPartida,
} from "@warii/engine";
import type { Geografia, ParteTerritorio } from "@warii/shared";
import { codificarPngRgb } from "./png.js";

export const LARGURA_IMAGEM = 1200;
export const ALTURA_IMAGEM = 630;

const COR = {
  bg: "#1b1410",
  texto: "#f3e9df",
  apagado: "#b9a797",
  tabuleiroBrilho: "#7a3417",
  tabuleiroMeio: "#4a1f10",
  tabuleiroBorda: "#2a120a",
  fronteira: "#fff6ea",
  fronteiraContorno: "#1a1410",
} as const;

const COR_DO_CONTINENTE: Readonly<Record<ContinenteId, string>> = {
  AN: "#f0821e",
  AS: "#4fb52f",
  EU: "#2f8fe0",
  AF: "#de3f96",
  ASI: "#f2be22",
  OC: "#e0462f",
};

const TOM_DO_JOGADOR: Readonly<Record<CorId, { fundo: string; texto: string }>> = {
  branco: { fundo: "#f5f5f5", texto: "#222222" },
  vermelho: { fundo: "#d62828", texto: "#ffffff" },
  azul: { fundo: "#1f6fe0", texto: "#ffffff" },
  preto: { fundo: "#222222", texto: "#ffffff" },
  verde: { fundo: "#2e9e3a", texto: "#ffffff" },
  amarelo: { fundo: "#ffd21f", texto: "#222222" },
};

const FONTE = "Segoe UI, DejaVu Sans, sans-serif";

// Trecho do mundo (1640×900) mostrado, na proporção da imagem: só a margem da moldura fica de fora.
const VISTA = { x: 10, y: 25, largura: 1620, altura: 1620 * (ALTURA_IMAGEM / LARGURA_IMAGEM) };
const ESCALA = LARGURA_IMAGEM / VISTA.largura;

// Fichas maiores que as do jogo: a prévia aparece pequena no celular.
const RX = 15;
const RY = 12;
const ESPESSURA = 5;

const ALTURA_RODAPE = 92;
const LARGURA_LOGO = 260;
const MAXIMO_NOME = 44;

function escaparXml(texto: string): string {
  return texto
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function encurtar(texto: string, maximo: number): string {
  const limpo = texto.trim();
  return limpo.length <= maximo ? limpo : `${limpo.slice(0, maximo - 1).trimEnd()}…`;
}

// A mesma conta de corDoTerritorio (web/src/ui/tokens.ts): a luminosidade HSL da cor do continente
// deslocada por `tom`, limitada a [0,2; 0,8].
export function corDoTerritorio(continente: ContinenteId, tom: number): string {
  const hex = COR_DO_CONTINENTE[continente];
  const canalDoHex = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16) / 255;
  const r = canalDoHex(1);
  const g = canalDoHex(3);
  const b = canalDoHex(5);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  let l = (max + min) / 2;
  const d = max - min;
  if (d > 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  l = Math.max(0.2, Math.min(0.8, l + tom));
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const canal = (t0: number) => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const valores = s === 0 ? [l, l, l] : [canal(h + 1 / 3), canal(h), canal(h - 1 / 3)];
  return `#${valores
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function fichasDaPilha(exercitos: number): number {
  if (exercitos >= 10) return 3;
  if (exercitos >= 5) return 2;
  return 1;
}

function pilhaDeFichas(x: number, y: number, exercitos: number, cor: CorId): string {
  const tom = TOM_DO_JOGADOR[cor];
  const n = fichasDaPilha(exercitos);
  const yBase = y - 4;
  const partes: string[] = [];
  for (let k = 0; k < n; k++) {
    const cy = yBase - k * ESPESSURA;
    const lateral = `M${x - RX},${cy} v${ESPESSURA} a${RX},${RY} 0 0,0 ${2 * RX},0 v${-ESPESSURA} a${RX},${RY} 0 0,1 ${-2 * RX},0z`;
    partes.push(
      `<path d="${lateral}" fill="${tom.fundo}" stroke="${COR.bg}" stroke-width="1.2"/>`,
      `<path d="${lateral}" fill="url(#selo-lateral)"/>`,
      `<ellipse cx="${x}" cy="${cy}" rx="${RX}" ry="${RY}" fill="${tom.fundo}" stroke="${COR.bg}" stroke-width="1.6"/>`,
    );
  }
  const yTopo = yBase - (n - 1) * ESPESSURA;
  partes.push(
    `<ellipse cx="${x}" cy="${yTopo}" rx="${RX - 0.8}" ry="${RY - 0.7}" fill="url(#selo-brilho)"/>`,
    `<text x="${x}" y="${yTopo + 6}" fill="${tom.texto}" font-size="17" font-weight="800" text-anchor="middle">${exercitos}</text>`,
  );
  return `<g>${partes.join("")}</g>`;
}

function desenharParte(parte: ParteTerritorio, idRecorte: string): string {
  if ("d" in parte) return `<path d="${parte.d}"/>`;
  return `<use href="#${idDoPais(parte.pais)}" clip-path="url(#${idRecorte})"/>`;
}

const idDoPais = (pais: string) => `pais-${pais.replace(/\W/g, "")}`;

// O logotipo é o SVG de packages/web/public (copiado para a imagem do Docker no mesmo caminho
// relativo). Sem o arquivo, a prévia sai sem ele.
let logo: string | null | undefined;
function logotipo(): string | null {
  if (logo === undefined) {
    try {
      logo = readFileSync(resolve(process.cwd(), "../web/public/WARII-cromado.svg"), "utf8");
    } catch {
      logo = null;
    }
  }
  return logo;
}

function logotipoAninhado(x: number, y: number, largura: number): string {
  const svg = logotipo();
  if (!svg) return "";
  const caixa = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  if (!caixa) return "";
  const altura = (largura * Number(caixa[2])) / Number(caixa[1]);
  // Troca a abertura do <svg> por uma posicionada; ids prefixados para não colidir com os do mapa.
  const interno = svg
    .replace(/<\?xml[^>]*>/, "")
    .replace(/<title>[\s\S]*?<\/title>/, "")
    .replace(/<svg\b[^>]*>/, "")
    .replace(/<\/svg>\s*$/, "")
    .replaceAll(/id="([^"]+)"/g, 'id="logo-$1"')
    .replaceAll(/url\(#([^)]+)\)/g, "url(#logo-$1)")
    .replaceAll(/href="#([^"]+)"/g, 'href="#logo-$1"');
  return `<svg x="${x}" y="${y}" width="${largura}" height="${altura.toFixed(1)}" viewBox="0 0 ${caixa[1]} ${caixa[2]}">${interno}</svg>`;
}

export interface EntradaDaImagem {
  visao: VisaoPartida;
  partidaNome: string;
  jogadas: number;
  geografia: Geografia;
}

export function montarSvgDaGravacao({
  visao,
  partidaNome,
  jogadas,
  geografia,
}: EntradaDaImagem): string {
  const corDoJogador = new Map(visao.jogadores.map((j) => [j.id, j.cor]));
  const donoDe = (t: TerritorioId): CorId | undefined => {
    const dono = visao.territorios[t].dono;
    return dono === null ? undefined : corDoJogador.get(dono);
  };

  const defs: string[] = [];
  for (const [pais, d] of Object.entries(geografia.paisesDivididos)) {
    defs.push(`<path id="${idDoPais(pais)}" d="${d}"/>`);
  }
  const territorios: string[] = [];
  const marcadores: string[] = [];
  for (const te of TERRITORIOS) {
    const geo = geografia.territorios[te.id];
    const partes = geo.partes.map((parte, i) => {
      const idRecorte = `recorte-${te.id}-${i}`;
      if (!("d" in parte))
        defs.push(`<clipPath id="${idRecorte}"><path d="${parte.recorte}"/></clipPath>`);
      return desenharParte(parte, idRecorte);
    });
    const cor = donoDe(te.id);
    const preenchimento = cor ? TOM_DO_JOGADOR[cor].fundo : corDoTerritorio(te.continente, geo.tom);
    territorios.push(
      `<g fill="${preenchimento}" data-territorio="${te.id}">${partes.join("")}</g>`,
    );
    if (cor) {
      marcadores.push(
        pilhaDeFichas(geo.rotulo[0], geo.rotulo[1], visao.territorios[te.id].exercitos, cor),
      );
    }
  }
  const fronteiras = geografia.fronteiras.map((f) => `<path d="${f.d}"/>`).join("");

  const nome = escaparXml(encurtar(partidaNome, MAXIMO_NOME));
  const legenda = jogadas === 1 ? "1 jogada gravada" : `${jogadas} jogadas gravadas`;
  const yRodape = ALTURA_IMAGEM - ALTURA_RODAPE;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${LARGURA_IMAGEM}" height="${ALTURA_IMAGEM}" viewBox="0 0 ${LARGURA_IMAGEM} ${ALTURA_IMAGEM}" font-family="${FONTE}">
<defs>
<radialGradient id="tabuleiro-fundo" cx="50%" cy="48%" r="70%">
<stop offset="0%" stop-color="${COR.tabuleiroBrilho}"/><stop offset="55%" stop-color="${COR.tabuleiroMeio}"/><stop offset="100%" stop-color="${COR.tabuleiroBorda}"/>
</radialGradient>
<radialGradient id="selo-brilho" cx="35%" cy="30%" r="75%">
<stop offset="0" stop-color="#ffffff" stop-opacity="0.6"/><stop offset=".45" stop-color="#ffffff" stop-opacity="0"/><stop offset=".7" stop-color="#000000" stop-opacity="0"/><stop offset="1" stop-color="#000000" stop-opacity="0.45"/>
</radialGradient>
<linearGradient id="selo-lateral" x1="0" y1="0" x2="1" y2="0">
<stop offset="0" stop-color="#000000" stop-opacity="0.55"/><stop offset=".32" stop-color="#ffffff" stop-opacity="0.18"/><stop offset=".55" stop-color="#000000" stop-opacity="0.12"/><stop offset="1" stop-color="#000000" stop-opacity="0.6"/>
</linearGradient>
<linearGradient id="rodape" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="${COR.bg}" stop-opacity="0"/><stop offset=".35" stop-color="${COR.bg}" stop-opacity="0.85"/><stop offset="1" stop-color="${COR.bg}" stop-opacity="0.95"/>
</linearGradient>
${defs.join("\n")}
</defs>
<rect width="${LARGURA_IMAGEM}" height="${ALTURA_IMAGEM}" fill="url(#tabuleiro-fundo)"/>
<g transform="scale(${ESCALA.toFixed(5)}) translate(${-VISTA.x} ${-VISTA.y})">
<g>${territorios.join("")}</g>
<g fill="none" stroke="${COR.fronteiraContorno}" stroke-width="2.8" stroke-linejoin="round" opacity="0.55">${fronteiras}</g>
<g fill="none" stroke="${COR.fronteira}" stroke-width="1.1" stroke-linejoin="round" opacity="0.95">${fronteiras}</g>
<g>${marcadores.join("")}</g>
</g>
<rect y="${yRodape - 40}" width="${LARGURA_IMAGEM}" height="${ALTURA_RODAPE + 40}" fill="url(#rodape)"/>
<text x="32" y="${yRodape + 44}" fill="${COR.texto}" font-size="36" font-weight="800">${nome}</text>
<text x="32" y="${yRodape + 76}" fill="${COR.apagado}" font-size="22">Gravação da partida · ${legenda}</text>
${logotipoAninhado(24, 18, LARGURA_LOGO)}
</svg>`;
}

export function renderizarPng(svg: string): Buffer {
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: LARGURA_IMAGEM },
    font: { loadSystemFonts: true, defaultFontFamily: "DejaVu Sans" },
  });
  const imagem = resvg.render();
  // Os 2 bits menos significativos de cada canal não se notam e são os que mais pesam no deflate
  // (gradiente do fundo e bordas suavizadas): sem eles o PNG cai de ~320 para ~250 KB.
  const pixels = Uint8Array.from(imagem.pixels, (v) => v & 0xfc);
  return codificarPngRgb(pixels, imagem.width, imagem.height);
}
