// Janela popup padrão do jogo (orientações e confirmações): no meio da tela, sem escurecer o fundo;
// uma camada transparente por trás só barra os cliques no resto da tela. O cabeçalho arrasta a
// janela (para ver o que está embaixo) e não há "X": fecha pelos botões ou pelo Esc.
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { mensagemDoErro } from "../api/cliente";
import { useArrastavel } from "./arrastavel";
import { Aviso, Botao } from "./basicos";

export function JanelaPopup({
  titulo,
  onEsc,
  largura = "max-w-[520px]",
  fundo = "bg-panel/80",
  children,
}: {
  titulo: string;
  // Classe de largura máxima (literal, para o Tailwind gerá-la).
  largura?: string;
  // Classe do fundo (a janela de combate, sobre o mapa, é opaca).
  fundo?: string;
  // Chamado com o Esc (o mesmo que o botão de sair da janela).
  onEsc: () => void;
  children: ReactNode;
}) {
  const { janela, estilo, alca } = useArrastavel<HTMLDivElement>();

  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === "Escape") onEsc();
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [onEsc]);

  // No body: dentro de um cartão com filtro de fundo, o `fixed` ficaria preso ao cartão.
  return createPortal(
    <div className="fixed inset-0 z-20 flex items-center justify-center p-espaco-7">
      <div
        ref={janela}
        role="dialog"
        aria-modal="true"
        aria-label={titulo}
        // Black Ops One só tem um peso: sem negrito sintético, os pesos maiores desenham como o 400.
        className={`w-full ${largura} max-h-full overflow-y-auto rounded-raio-xl border border-accent ${fundo} font-popup [font-synthesis-weight:none]`}
        style={estilo}
      >
        <div
          className="cursor-move touch-none border-b border-border px-espaco-7 pt-espaco-6 pb-espaco-4 select-none"
          {...alca}
        >
          <h2 className="text-titulo">{titulo}</h2>
        </div>
        <div className="px-espaco-7 pt-espaco-4 pb-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

// Confirmação de uma ação. A ação em destaque vem primeiro; o foco começa em "Voltar". Se a ação
// devolve uma Promise, a janela espera e, em caso de erro, mostra a mensagem e continua aberta.
export function Confirmar({
  titulo,
  rotulo,
  children,
  acao,
  onFechar,
}: {
  titulo: string;
  rotulo: string;
  children: ReactNode;
  acao: () => Promise<unknown> | void;
  onFechar: () => void;
}) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const confirmar = () => {
    const resultado = acao();
    if (!resultado) {
      onFechar();
      return;
    }
    setErro(null);
    setEnviando(true);
    resultado.then(onFechar).catch((falha: unknown) => {
      setErro(mensagemDoErro(falha));
      setEnviando(false);
    });
  };
  return (
    <JanelaPopup titulo={titulo} onEsc={onFechar}>
      <div className="space-y-espaco-7">
        <div>{children}</div>
        {erro && <Aviso>{erro}</Aviso>}
        <div className="flex flex-wrap gap-espaco-2">
          <Botao onClick={confirmar} ocupado={enviando}>
            {rotulo}
          </Botao>
          {/* oxlint-disable-next-line jsx-a11y/no-autofocus -- o foco começa na opção segura */}
          <Botao autoFocus onClick={onFechar}>
            Voltar
          </Botao>
        </div>
      </div>
    </JanelaPopup>
  );
}
