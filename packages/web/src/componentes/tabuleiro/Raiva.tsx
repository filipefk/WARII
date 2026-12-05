// "Raiva": a brincadeira de varrer o tabuleiro com o braço. Um braço entra pelo centro da borda de
// baixo e varre o mapa como um limpador de para-brisa (da esquerda para a direita); cada peça voa
// quando a mão passa por ela e fica espalhada; 5 s depois da varrida, tudo volta ao lugar. Só animação: nada muda na partida.
// O espalhamento é determinístico (id da peça + seq da raiva): todos veem a mesma cena.
import type { CSSProperties } from "react";
import type { Ponto } from "../../mapa/geografia";

// Varrida (~0,7 s) + 5 s com as peças espalhadas + 0,8 s de volta (ver .raiva-peca no index.css).
export const DURACAO_RAIVA_MS = 6600;

// Ângulos da varrida (graus a partir da vertical, positivo para a direita) e a parte da animação
// do braço (0–1) em que a mão os percorre. Iguais aos @keyframes raiva-braco do index.css.
const ANGULO_INICIAL = -70;
const ANGULO_FINAL = 70;
const DURACAO_BRACO_MS = 900;
const INICIO_VARRIDA = 0.2;
const FIM_VARRIDA = 0.75;

export interface RaivaNoMapa {
  // Seq da ação: identifica a raiva (toca uma vez por seq).
  seq: number;
}

// Ombro do braço: abaixo do centro da borda de baixo do tabuleiro.
export function ombroDaRaiva(largura: number, altura: number): Ponto {
  return [largura / 2, altura + 70];
}

// Pseudoaleatório estável em [0, 1) a partir de um texto.
function sorteio(texto: string): number {
  let h = 2166136261;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100_000) / 100_000;
}

// Estilo da peça em `ponto` (coordenadas do tabuleiro): para onde voa, quanto gira e quando a mão a
// alcança. Empurrada no sentido da varrida (tangente ao arco) e um pouco para fora.
export function vooDaPeca(
  chave: string,
  ponto: Ponto,
  ombro: Ponto,
  seq: number,
  forca = 1,
): CSSProperties & Record<"--dx" | "--dy" | "--giro" | "--atraso", string> {
  const [x, y] = ponto;
  const angulo = (Math.atan2(x - ombro[0], ombro[1] - y) * 180) / Math.PI;
  const limitado = Math.min(ANGULO_FINAL, Math.max(ANGULO_INICIAL, angulo));
  const fracao = (limitado - ANGULO_INICIAL) / (ANGULO_FINAL - ANGULO_INICIAL);
  const atraso = DURACAO_BRACO_MS * (INICIO_VARRIDA + fracao * (FIM_VARRIDA - INICIO_VARRIDA)) - 40;
  const a = (limitado * Math.PI) / 180;
  // Tangente do giro horário e direção radial (para fora do ombro).
  const tangente: Ponto = [Math.cos(a), Math.sin(a)];
  const radial: Ponto = [Math.sin(a), -Math.cos(a)];
  const s1 = sorteio(`${chave}:${seq}:a`);
  const s2 = sorteio(`${chave}:${seq}:b`);
  const s3 = sorteio(`${chave}:${seq}:c`);
  const empurrao = (90 + s1 * 170) * forca;
  const espalha = (s2 - 0.35) * 120 * forca;
  const dx = tangente[0] * empurrao + radial[0] * espalha;
  const dy = tangente[1] * empurrao + radial[1] * espalha;
  const giro = (s3 - 0.3) * 900;
  return {
    "--dx": `${dx.toFixed(1)}px`,
    "--dy": `${dy.toFixed(1)}px`,
    "--giro": `${giro.toFixed(0)}deg`,
    "--atraso": `${Math.max(0, atraso).toFixed(0)}ms`,
  };
}

// Dedos da mão: posição em x e comprimento.
const DEDOS: readonly (readonly [number, number])[] = [
  [-18, 34],
  [-6, 44],
  [6, 42],
  [18, 32],
];

// O braço, fixo na tela (fora do zoom). Desenhado apontando para cima a partir do ombro (0, 0):
// manga de farda até o cotovelo, antebraço e a mão aberta.
export function BracoDaRaiva({ largura, altura }: { largura: number; altura: number }) {
  const [ox, oy] = ombroDaRaiva(largura, altura);
  const comprimento = altura * 0.82;
  const cotovelo = -comprimento * 0.48;
  const punho = -comprimento * 0.9;
  const ombro: CSSProperties & Record<"--ox" | "--oy", string> = {
    "--ox": `${ox}px`,
    "--oy": `${oy}px`,
  };
  return (
    // O ombro vai no próprio transform da animação (--ox/--oy): com um transform no grupo de fora, a
    // origem do giro (`transform-box: view-box`) ficaria ambígua entre os navegadores.
    <g pointerEvents="none" aria-hidden="true">
      <g className="raiva-braco" style={ombro}>
        {/* Sombra projetada no tabuleiro. */}
        <path
          d={`M-34,0 L-24,${punho} L30,${punho} L52,0 Z`}
          transform="translate(26 14)"
          fill="#000"
          opacity={0.28}
        />
        {/* Manga. */}
        <path
          d={`M-62,40 C-60,${cotovelo * 0.5} -50,${cotovelo} -44,${cotovelo - 10}
              L44,${cotovelo - 10} C50,${cotovelo} 60,${cotovelo * 0.5} 62,40 Z`}
          fill="var(--color-raiva-manga)"
          stroke="var(--color-board-frame)"
          strokeWidth={3}
        />
        <path
          d={`M-30,20 C-28,${cotovelo * 0.5} -22,${cotovelo} -18,${cotovelo - 8}`}
          fill="none"
          stroke="#000"
          strokeOpacity={0.25}
          strokeWidth={6}
        />
        {/* Punho da manga, dobrado. */}
        <rect
          x={-50}
          y={cotovelo - 30}
          width={100}
          height={26}
          rx={8}
          fill="var(--color-raiva-manga)"
          stroke="var(--color-board-frame)"
          strokeWidth={3}
        />
        {/* Antebraço. */}
        <path
          d={`M-38,${cotovelo - 26} C-40,${(cotovelo + punho) / 2} -30,${punho + 10} -26,${punho}
              L26,${punho} C30,${punho + 10} 40,${(cotovelo + punho) / 2} 38,${cotovelo - 26} Z`}
          fill="var(--color-raiva-pele)"
          stroke="var(--color-raiva-pele-sombra)"
          strokeWidth={3}
        />
        {/* Mão aberta, de lado para a varrida: palma e dedos. */}
        <g transform={`translate(0 ${punho})`}>
          <path
            d="M-30,4 C-38,-30 -34,-62 -20,-74 L24,-74 C36,-60 40,-28 30,4 Z"
            fill="var(--color-raiva-pele)"
            stroke="var(--color-raiva-pele-sombra)"
            strokeWidth={3}
          />
          {DEDOS.map(([dx, dedo]) => (
            <rect
              key={dx}
              x={dx - 6}
              y={-70 - dedo}
              width={12}
              height={dedo + 4}
              rx={6}
              fill="var(--color-raiva-pele)"
              stroke="var(--color-raiva-pele-sombra)"
              strokeWidth={2.5}
            />
          ))}
          {/* Polegar, aberto para a esquerda. */}
          <rect
            x={-62}
            y={-52}
            width={40}
            height={14}
            rx={7}
            transform="rotate(-28 -26 -45)"
            fill="var(--color-raiva-pele)"
            stroke="var(--color-raiva-pele-sombra)"
            strokeWidth={2.5}
          />
        </g>
      </g>
    </g>
  );
}
