// Codifica pixels RGBA (como os devolve o resvg) num PNG RGB sem canal alfa, com o filtro de cada
// linha escolhido pela menor soma das diferenças (a heurística da libpng) e o deflate no nível
// máximo. Sai bem menor que o PNG RGBA do resvg: a prévia precisa caber nos ~300 KB que o WhatsApp
// aceita. A imagem é opaca, então o alfa é descartado.
import { crc32, deflateSync } from "node:zlib";

const ASSINATURA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function bloco(tipo: string, dados: Buffer): Buffer {
  const cabecalho = Buffer.alloc(8);
  cabecalho.writeUInt32BE(dados.length, 0);
  cabecalho.write(tipo, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(dados, crc32(cabecalho.subarray(4))), 0);
  return Buffer.concat([cabecalho, dados, crc]);
}

// Preditor de Paeth (especificação do PNG).
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

export function codificarPngRgb(rgba: Uint8Array, largura: number, altura: number): Buffer {
  const bytesDaLinha = largura * 3;
  const bruto = Buffer.alloc((bytesDaLinha + 1) * altura);
  let anterior = new Uint8Array(bytesDaLinha);
  let atual = new Uint8Array(bytesDaLinha);
  const candidatas: Uint8Array[] = [0, 1, 2, 3, 4].map(() => new Uint8Array(bytesDaLinha));

  for (let y = 0; y < altura; y++) {
    for (let x = 0; x < largura; x++) {
      const origem = (y * largura + x) * 4;
      atual[x * 3] = rgba[origem] ?? 0;
      atual[x * 3 + 1] = rgba[origem + 1] ?? 0;
      atual[x * 3 + 2] = rgba[origem + 2] ?? 0;
    }
    let melhor = 0;
    let menorSoma = Infinity;
    for (let filtro = 0; filtro < 5; filtro++) {
      const saida = candidatas[filtro];
      if (!saida) continue;
      let soma = 0;
      for (let i = 0; i < bytesDaLinha; i++) {
        const a = i >= 3 ? (atual[i - 3] ?? 0) : 0;
        const b = anterior[i] ?? 0;
        const c = i >= 3 ? (anterior[i - 3] ?? 0) : 0;
        let predito = 0;
        if (filtro === 1) predito = a;
        else if (filtro === 2) predito = b;
        else if (filtro === 3) predito = (a + b) >> 1;
        else if (filtro === 4) predito = paeth(a, b, c);
        const valor = ((atual[i] ?? 0) - predito) & 0xff;
        saida[i] = valor;
        soma += valor < 128 ? valor : 256 - valor;
      }
      if (soma < menorSoma) {
        menorSoma = soma;
        melhor = filtro;
      }
    }
    const inicio = y * (bytesDaLinha + 1);
    bruto[inicio] = melhor;
    bruto.set(candidatas[melhor] ?? new Uint8Array(bytesDaLinha), inicio + 1);
    [anterior, atual] = [atual, anterior];
  }

  const cabecalho = Buffer.alloc(13);
  cabecalho.writeUInt32BE(largura, 0);
  cabecalho.writeUInt32BE(altura, 4);
  cabecalho[8] = 8; // bits por canal
  cabecalho[9] = 2; // RGB
  return Buffer.concat([
    ASSINATURA,
    bloco("IHDR", cabecalho),
    bloco("IDAT", deflateSync(bruto, { level: 9, memLevel: 9 })),
    bloco("IEND", Buffer.alloc(0)),
  ]);
}
