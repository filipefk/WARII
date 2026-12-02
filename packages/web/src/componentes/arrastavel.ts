// Arrasto de janelas pelo cabeçalho (JanelaPopup e Modal). A janela pode sair em parte da tela,
// mas o cabeçalho continua visível: no alto não passa da borda e sobram ao menos VISIVEL px dele.
import { type PointerEvent, useRef, useState } from "react";

const VISIVEL = 80;

// Controles do cabeçalho (abas, fechar) continuam clicáveis: não começam arrasto.
const INTERATIVO = "button, a, input, select, textarea, [role='tab']";

export function useArrastavel<T extends HTMLElement>() {
  const [deslocamento, setDeslocamento] = useState({ x: 0, y: 0 });
  const janela = useRef<T>(null);
  const arrasto = useRef<{
    x: number;
    y: number;
    dx: number;
    dy: number;
    esquerda: number;
    topo: number;
    largura: number;
  } | null>(null);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !janela.current) return;
    if (e.target instanceof Element && e.target.closest(INTERATIVO)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const caixa = janela.current.getBoundingClientRect();
    // Posição sem o deslocamento atual, para os limites valerem a partir do lugar original.
    arrasto.current = {
      x: e.clientX,
      y: e.clientY,
      dx: deslocamento.x,
      dy: deslocamento.y,
      esquerda: caixa.left - deslocamento.x,
      topo: caixa.top - deslocamento.y,
      largura: caixa.width,
    };
  };
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const a = arrasto.current;
    if (!a) return;
    const x = a.dx + e.clientX - a.x;
    const y = a.dy + e.clientY - a.y;
    const minX = VISIVEL - a.largura - a.esquerda;
    const maxX = window.innerWidth - VISIVEL - a.esquerda;
    const minY = -a.topo;
    const maxY = window.innerHeight - VISIVEL / 2 - a.topo;
    setDeslocamento({
      x: Math.min(maxX, Math.max(minX, x)),
      y: Math.min(maxY, Math.max(minY, y)),
    });
  };
  const soltar = () => {
    arrasto.current = null;
  };

  return {
    janela,
    estilo: { transform: `translate(${deslocamento.x}px, ${deslocamento.y}px)` },
    // Espalhar no cabeçalho, junto com a classe `cursor-move touch-none select-none`.
    alca: { onPointerDown, onPointerMove, onPointerUp: soltar, onPointerCancel: soltar },
  };
}
