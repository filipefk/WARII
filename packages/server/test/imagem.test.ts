// Imagem de prévia das gravações (gravacoes/imagem.ts e png.ts): o SVG do tabuleiro no fim da
// gravação e o PNG que sai dele. Sem banco.
import "./ambiente.js";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { inflateSync } from "node:zlib";

import {
  aplicarAcao,
  criarPartida,
  decidirAcao,
  IDS_CORES,
  IDS_TERRITORIOS,
  jogadorQueAge,
  PARAMETROS_PADRAO,
  rngComSemente,
  visaoDoJogador,
} from "@warii/engine";
import { carregarGeografia } from "@warii/shared";

import {
  ALTURA_IMAGEM,
  corDoTerritorio,
  LARGURA_IMAGEM,
  montarSvgDaGravacao,
  renderizarPng,
} from "../src/gravacoes/imagem.js";
import { codificarPngRgb } from "../src/gravacoes/png.js";

function partidaJogada(acoes: number) {
  const rng = rngComSemente(5);
  const jogadores = IDS_CORES.slice(0, 4).map((cor, i) => ({ id: `j${i}`, cor }));
  const criada = criarPartida(jogadores, PARAMETROS_PADRAO, rng);
  if (!criada.ok) throw new Error(criada.erro.mensagem);
  let estado = criada.estado;
  for (let i = 0; i < acoes; i++) {
    const quem = jogadorQueAge(visaoDoJogador(estado, null));
    if (!quem) break;
    const resultado = aplicarAcao(
      estado,
      quem,
      decidirAcao(visaoDoJogador(estado, quem), rng),
      rng,
    );
    if (!resultado.ok) throw new Error(resultado.erro.mensagem);
    estado = resultado.estado;
  }
  return estado;
}

describe("imagem de prévia das gravações", () => {
  test("o SVG tem os 43 territórios na cor do dono e o nome da partida escapado", async () => {
    const estado = partidaJogada(200);
    const visao = visaoDoJogador(estado, "j0");
    const svg = montarSvgDaGravacao({
      visao,
      partidaNome: 'Noite <de> "guerra" & cia',
      jogadas: 1,
      geografia: await carregarGeografia(),
    });
    for (const id of IDS_TERRITORIOS) assert.ok(svg.includes(`data-territorio="${id}"`), id);
    assert.ok(svg.includes("Noite &lt;de&gt; &quot;guerra&quot; &amp; cia"));
    assert.ok(!svg.includes("<de>"));
    assert.ok(svg.includes("1 jogada gravada"));
    // Os donos aparecem com a cor deles (vermelho: #d62828).
    const vermelho = visao.jogadores.find((j) => j.cor === "vermelho");
    const temTerritorio = Object.values(visao.territorios).some((t) => t.dono === vermelho?.id);
    assert.equal(svg.includes('fill="#d62828"'), temTerritorio);
  });

  test("a cor do território vago segue a conta do front (luminosidade + tom)", () => {
    assert.equal(corDoTerritorio("EU", 0), "#2f8fe0");
    // Limitada a [0,2; 0,8].
    assert.equal(corDoTerritorio("EU", 5), corDoTerritorio("EU", 0.8));
  });

  test("o PNG é RGB, 1200×630, e os pixels voltam iguais", async () => {
    const png = renderizarPng(
      montarSvgDaGravacao({
        visao: visaoDoJogador(partidaJogada(50), "j0"),
        partidaNome: "Teste",
        jogadas: 10,
        geografia: await carregarGeografia(),
      }),
    );
    assert.equal(png.readUInt32BE(16), LARGURA_IMAGEM);
    assert.equal(png.readUInt32BE(20), ALTURA_IMAGEM);
    assert.equal(png[25], 2);
    assert.ok(png.length < 300 * 1024, `${Math.round(png.length / 1024)} KB`);

    // Codificador: 2×2 sem filtro reconstrói os mesmos bytes.
    const rgba = Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 9, 9, 9, 255]);
    const pequeno = codificarPngRgb(rgba, 2, 2);
    const idat = pequeno.indexOf("IDAT");
    const tamanho = pequeno.readUInt32BE(idat - 4);
    const bruto = inflateSync(pequeno.subarray(idat + 4, idat + 4 + tamanho));
    const linhas = [bruto.subarray(1, 7), bruto.subarray(8, 14)];
    const filtros = [bruto[0], bruto[7]];
    // Reverte os filtros para conferir.
    let anterior = Buffer.alloc(6);
    const pixels: number[] = [];
    linhas.forEach((linha, y) => {
      const atual = Buffer.alloc(6);
      for (let i = 0; i < 6; i++) {
        const a = i >= 3 ? (atual[i - 3] ?? 0) : 0;
        const b = anterior[i] ?? 0;
        const c = i >= 3 ? (anterior[i - 3] ?? 0) : 0;
        const f = filtros[y];
        let p = 0;
        if (f === 1) p = a;
        else if (f === 2) p = b;
        else if (f === 3) p = (a + b) >> 1;
        else if (f === 4) {
          const q = a + b - c;
          const [pa, pb, pc] = [Math.abs(q - a), Math.abs(q - b), Math.abs(q - c)];
          p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        atual[i] = ((linha[i] ?? 0) + p) & 0xff;
      }
      pixels.push(...atual);
      anterior = atual;
    });
    assert.deepEqual(pixels, [255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9]);
  });
});
