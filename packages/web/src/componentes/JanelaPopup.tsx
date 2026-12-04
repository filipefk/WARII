// Janela popup padrão do jogo (orientações e confirmações): no meio da tela, sem escurecer o fundo;
// uma camada transparente por trás só barra os cliques no resto da tela. O cabeçalho arrasta a
// janela (para ver o que está embaixo) e não há "X": fecha pelos botões ou pelo Esc. Os avisos
// (`fecharSozinha`) também fecham sozinhos 10 s depois de surgirem, com o tempo parado enquanto o
// mouse está sobre a janela; com `chave`, o tempo continua correndo enquanto outra janela os encobre.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { mensagemDoErro } from "../api/cliente";
import { useArrastavel } from "./arrastavel";
import { Aviso, Botao } from "./basicos";

export const ESPERA_DO_AVISO_MS = 10_000;

// Prazo (instante em ms) de cada aviso com `chave`, fora do componente para sobreviver à desmontagem.
const prazos = new Map<string, number>();

type PropsDaJanela = Parameters<typeof Janela>[0];

// Aviso novo (outra `chave`) no mesmo lugar recomeça a janela, com o prazo dele.
export function JanelaPopup(props: PropsDaJanela) {
  return <Janela key={props.chave} {...props} />;
}

function Janela({
  titulo,
  onEsc,
  largura = "max-w-[520px]",
  fundo = "bg-panel/80",
  fecharSozinha = false,
  chave,
  deixarClicarFora = false,
  sobreOMapa = false,
  children,
}: {
  titulo: string;
  // Classe de largura máxima (literal, para o Tailwind gerá-la).
  largura?: string;
  // Classe do fundo (a janela de combate, sobre o mapa, é opaca).
  fundo?: string;
  // Chamado com o Esc (o mesmo que o botão de sair da janela).
  onEsc: () => void;
  // Aviso: fecha sozinho (como o Esc) depois de `ESPERA_DO_AVISO_MS`.
  fecharSozinha?: boolean;
  // Identifica o aviso, para o prazo seguir correndo se a janela sumir e voltar.
  chave?: string;
  // Os cliques fora da janela chegam ao que está atrás (reprodução de gravação: ninguém age).
  deixarClicarFora?: boolean;
  // No desktop, centrada sobre o mapa: não cobre o painel lateral de 340px da tela do jogo.
  sobreOMapa?: boolean;
  children: ReactNode;
}) {
  const { janela, estilo, alca } = useArrastavel<HTMLDivElement>();
  const [mouseSobre, setMouseSobre] = useState(false);
  // Instante em que o aviso fecha. Com `chave`, vem do registro: o prazo conta desde o surgimento,
  // também enquanto a janela esteve desmontada (encoberta pela janela de combate, por exemplo).
  const [inicial] = useState(() => {
    const agora = Date.now();
    const prazo =
      (chave !== undefined ? prazos.get(chave) : undefined) ?? agora + ESPERA_DO_AVISO_MS;
    if (chave !== undefined) prazos.set(chave, prazo);
    return { prazo, vencido: prazo <= agora };
  });
  const prazo = useRef(inicial.prazo);
  const aoFechar = useRef(onEsc);
  useEffect(() => {
    aoFechar.current = onEsc;
  });

  useEffect(() => {
    if (!fecharSozinha) return undefined;
    if (mouseSobre) {
      // O tempo para enquanto o mouse está sobre a janela: o prazo anda o que durou a pausa.
      const inicio = Date.now();
      return () => {
        prazo.current += Date.now() - inicio;
        if (chave !== undefined) prazos.set(chave, prazo.current);
      };
    }
    const id = window.setTimeout(
      () => {
        if (chave !== undefined) prazos.delete(chave);
        aoFechar.current();
      },
      Math.max(0, prazo.current - Date.now()),
    );
    return () => window.clearTimeout(id);
  }, [fecharSozinha, mouseSobre, chave]);

  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === "Escape") onEsc();
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [onEsc]);

  // Aviso que já venceu enquanto estava encoberto: não reaparece, o efeito acima já o fecha.
  if (fecharSozinha && inicial.vencido) return null;

  // No body: dentro de um cartão com filtro de fundo, o `fixed` ficaria preso ao cartão.
  return createPortal(
    <div
      className={`fixed inset-0 z-20 flex items-center justify-center p-espaco-7 ${deixarClicarFora ? "pointer-events-none" : ""} ${sobreOMapa ? "min-[861px]:right-[340px]" : ""}`}
    >
      <div
        ref={janela}
        role="dialog"
        aria-modal={!deixarClicarFora}
        aria-label={titulo}
        // Black Ops One só tem um peso: sem negrito sintético, os pesos maiores desenham como o 400.
        className={`pointer-events-auto w-full ${largura} max-h-full overflow-y-auto rounded-raio-xl border border-accent ${fundo} font-popup [font-synthesis-weight:none]`}
        style={estilo}
        onMouseEnter={() => setMouseSobre(true)}
        onMouseLeave={() => setMouseSobre(false)}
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
