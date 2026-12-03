// Sorteio do distribuidor (WARII.md §4.1) sobre o tabuleiro ainda vazio, para toda a mesa: cada
// jogador joga o seu dado, na cor do seu exército, quando quiser; o dado sai da base aérea dele
// (o lugar dele à mesa) e cai num ponto ao acaso de uma área perto do centro (o mesmo para toda a
// mesa: sai de um hash da rodada e do jogador). O botão de jogar fica embaixo, no centro do
// tabuleiro, no mesmo lugar para todos. Empate no maior valor: os empatados pegam o dado de
// volta e jogam de novo, e os outros assistem. Terminado o sorteio, os dados ficam mais
// ESPERA_APOS_SORTEIO_MS na mesa, com o vencedor destacado, e somem.
import type { Evento, JogadorId, VisaoPartida } from "@warii/engine";
import { ESPERA_APOS_SORTEIO_MS } from "@warii/shared";
import { type CSSProperties, useEffect, useState } from "react";
import type { Mesa } from "../../jogo/mesa";
import type { JogoRecebido } from "../../stores/partidas";
import { Dado } from "../tabuleiro/Dado";
import type { Geografia } from "../../mapa/geografia";
import { geometriaDaMesa } from "../tabuleiro/Tabuleiro";

type Rodadas = readonly (readonly { jogador: JogadorId; valor: number | null }[])[];

export interface SorteioNaTela {
  rodadas: Rodadas;
  // Quem venceu, depois do último dado.
  distribuidor: JogadorId | null;
}

// O que a mesa mostra agora: o sorteio em curso (pela visão) ou, por alguns segundos depois do
// último dado, o resultado recebido ao vivo. null = janela fechada.
export function useSorteioNaTela(
  visao: VisaoPartida | undefined,
  jogo: JogoRecebido | null,
): SorteioNaTela | null {
  const concluido = jogo?.sorteio ?? null;
  // Seq do último resultado cuja espera já passou (a janela dele fecha).
  const [fechadoNoSeq, setFechadoNoSeq] = useState<number | null>(null);
  useEffect(() => {
    if (!concluido) return undefined;
    const falta = concluido.recebidoEm + ESPERA_APOS_SORTEIO_MS - Date.now();
    const t = window.setTimeout(() => setFechadoNoSeq(concluido.seq), Math.max(0, falta));
    return () => window.clearTimeout(t);
  }, [concluido]);

  if (!visao) return null;
  if (visao.fase === "PREP_DISTRIBUIDOR") {
    return { rodadas: visao.sorteioDistribuidor?.rodadas ?? [], distribuidor: null };
  }
  if (concluido && fechadoNoSeq !== concluido.seq) {
    return { rodadas: concluido.rolagens, distribuidor: concluido.distribuidor };
  }
  return null;
}

// Lado do dado na mesa (unidades do SVG do tabuleiro) e quanto do caminho até a base ele percorre
// a partir do centro ao pousar.
const LADO = 54;
const AFASTAMENTO = 0.32;
// Desempate: o dado que provocou o empate fica à mostra, e depois os empatados o recolhem.
const MOSTRA_EMPATE_MS = 1400;
const RECOLHE_MS = 450;
// Área em volta do lugar do assento onde o dado pode cair (raio, unidades do SVG) e inclinação
// máxima dele ao parar. Com 6 jogadores, dados de assentos vizinhos podem às vezes se encostar.
const RAIO_POUSO = 80;
const GIRO_MAXIMO = 25;
// Altura do botão de jogar, acima da base aérea do meio de baixo.
const BOTAO_ACIMA_DO_PE = 110;

// Ponto e inclinação em que o dado para: pseudoaleatórios, mas fixos pela chave (rodada e jogador),
// para todos verem o dado no mesmo lugar, inclusive depois de recarregar a página.
function pousoAleatorio(chave: string, [x, y]: readonly [number, number]) {
  let h = 2166136261;
  for (let i = 0; i < chave.length; i++) h = Math.imul(h ^ chave.charCodeAt(i), 16777619);
  const proximo = () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const angulo = proximo() * 2 * Math.PI;
  const distancia = RAIO_POUSO * Math.sqrt(proximo());
  return {
    ponto: [x + distancia * Math.cos(angulo), y + distancia * Math.sin(angulo)] as const,
    giro: (proximo() * 2 - 1) * GIRO_MAXIMO,
  };
}

const chaveDe = (k: number, j: JogadorId) => `${k}:${j}`;

type EstadoDoDado = "aguardando" | "lancado" | "parado" | "recolhido" | "vencedor" | "fora";

export function DadosDoSorteio({
  geografia,
  sorteio,
  visao,
  mesa,
  ultimos,
  seqEventos,
  ocupado,
  onJogar,
}: {
  geografia: Geografia;
  sorteio: SorteioNaTela;
  visao: VisaoPartida;
  mesa: Mesa;
  // Lote mais recente de eventos (para o empate que acabou de acontecer).
  ultimos: readonly Evento[];
  seqEventos: number;
  ocupado: boolean;
  onJogar: () => void;
}) {
  const { rodadas, distribuidor } = sorteio;
  const ultima = rodadas.length - 1;
  // Dados já na mesa quando ela apareceu (entrou no meio do sorteio): ficam parados.
  const [iniciais] = useState(
    () =>
      new Set(
        rodadas.flatMap((r, k) =>
          r.filter((x) => x.valor !== null).map((x) => chaveDe(k, x.jogador)),
        ),
      ),
  );

  // Etapas do empate que acabou de chegar: mostra o dado que empatou, recolhe e libera.
  const empate = ultimos.find((e) => e.tipo === "empateNoSorteio");
  const [etapaDoEmpate, setEtapaDoEmpate] = useState<{ seq: number; etapa: string } | null>(null);
  const temEmpate = empate !== undefined;
  useEffect(() => {
    if (!temEmpate) return undefined;
    const recolhe = window.setTimeout(
      () => setEtapaDoEmpate({ seq: seqEventos, etapa: "recolhe" }),
      MOSTRA_EMPATE_MS,
    );
    const fim = window.setTimeout(
      () => setEtapaDoEmpate({ seq: seqEventos, etapa: "fim" }),
      MOSTRA_EMPATE_MS + RECOLHE_MS,
    );
    return () => {
      window.clearTimeout(recolhe);
      window.clearTimeout(fim);
    };
  }, [temEmpate, seqEventos]);
  const etapa = !temEmpate
    ? "fim"
    : etapaDoEmpate?.seq === seqEventos
      ? etapaDoEmpate.etapa
      : "mostra";

  const geometria = geometriaDaMesa(geografia, visao.jogadores.length);
  const [cx, cy] = geometria.centro;
  const { largura, altura } = geometria;
  const dados = visao.jogadores.map((j, assento) => {
    const [bx, by] = geometria.bases[assento] ?? [cx, cy];
    const pouso: [number, number] = [cx + AFASTAMENTO * (bx - cx), cy + AFASTAMENTO * (by - cy)];
    // Última rodada de que o jogador participa (quem ficou fora do desempate, a anterior).
    let k = ultima;
    while (k > 0 && !(rodadas[k] ?? []).some((r) => r.jogador === j.id)) k--;
    let valor = (rodadas[k] ?? []).find((r) => r.jogador === j.id)?.valor ?? null;
    let chave = chaveDe(k, j.id);
    let estado: EstadoDoDado;
    if (distribuidor !== null) {
      estado = j.id === distribuidor ? "vencedor" : "fora";
    } else if (k < ultima) {
      estado = "fora";
    } else if (valor !== null) {
      estado = "parado";
    } else {
      // Empatado ainda sem o dado novo: logo depois do empate, o dado anterior segue na mesa até
      // ele o recolher.
      const anterior = (rodadas[k - 1] ?? []).find((r) => r.jogador === j.id)?.valor ?? null;
      if (k > 0 && anterior !== null && etapa !== "fim") {
        valor = anterior;
        chave = chaveDe(k - 1, j.id);
        estado = etapa === "recolhe" ? "recolhido" : "parado";
      } else {
        estado = "aguardando";
      }
    }
    const novo = valor !== null && !iniciais.has(chave);
    return { j, assento, base: [bx, by] as const, pouso, valor, chave, estado, novo };
  });

  const meuPendente = dados.some((d) => d.j.id === visao.voce && d.estado === "aguardando");

  const legenda =
    distribuidor !== null ? (
      <>
        <b>{mesa.nome(distribuidor)}</b> tirou o maior número e distribui as cartas.
      </>
    ) : empate?.tipo === "empateNoSorteio" || rodadas.length > 1 ? (
      <>
        Empate no maior número:{" "}
        {(rodadas[ultima] ?? []).map((r) => mesa.nome(r.jogador)).join(", ")} jogam de novo.
      </>
    ) : (
      <>Sorteio do distribuidor: cada jogador joga o seu dado; o maior número distribui.</>
    );

  return (
    <>
      <div
        className="absolute left-1/2 -translate-x-1/2 rounded-raio-md border border-border bg-panel/90 px-espaco-5 py-espaco-2 text-corpo"
        style={{ top: 84 }}
        role="status"
      >
        {legenda}
      </div>
      {dados.map(({ j, base, pouso, valor, chave, estado, novo }) => {
        const meu = j.id === visao.voce;
        // Quem ainda não jogou fica no centro da área; o dado jogado, no ponto sorteado.
        const { ponto, giro } =
          estado === "aguardando" ? { ponto: pouso, giro: 0 } : pousoAleatorio(chave, pouso);
        const posicao: CSSProperties = {
          left: ponto[0] - LADO / 2,
          top: ponto[1] - LADO / 2,
          width: LADO,
        };
        const caminho: CSSProperties & Record<"--dx" | "--dy" | "--giro", string> = {
          "--dx": `${base[0] - ponto[0]}px`,
          "--dy": `${base[1] - ponto[1]}px`,
          "--giro": `${giro}deg`,
          transform: "rotate(var(--giro))",
        };
        const animacao = estado === "recolhido" ? "dado-recolhido" : novo ? "dado-lancado" : "";
        return (
          <div
            key={j.id}
            className="absolute flex flex-col items-center gap-espaco-1"
            style={posicao}
          >
            {estado === "aguardando" ? (
              // Só guarda o lugar do dado, para o nome não mudar de altura quando ele cair.
              <span aria-hidden="true" style={{ width: LADO, height: LADO }} />
            ) : (
              <div
                key={chave}
                className={`${animacao} ${
                  estado === "fora" ? "opacity-[var(--opacidade-esmaecido)]" : ""
                } ${
                  estado === "vencedor"
                    ? "rounded-raio-lg outline-2 outline-offset-4 outline-accent"
                    : ""
                }`}
                style={caminho}
              >
                <Dado
                  tipo="defesa"
                  cor={j.cor}
                  valor={valor ?? 1}
                  tamanho={LADO}
                  rolando={novo && estado !== "recolhido"}
                />
              </div>
            )}
            <span
              className={`whitespace-nowrap rounded-raio-sm bg-panel/90 px-espaco-2 text-dica ${
                estado === "vencedor" ? "font-bold text-accent" : "text-text"
              }`}
            >
              {meu ? "Você" : mesa.nome(j.id)}
            </span>
          </div>
        );
      })}
      {meuPendente && (
        <button
          type="button"
          data-sem-zoom=""
          disabled={ocupado}
          onClick={(e) => {
            e.stopPropagation();
            onJogar();
          }}
          className="botao destaque chamar-atencao pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 px-espaco-8 py-espaco-3 text-destaque"
          style={{ left: largura / 2, top: altura - BOTAO_ACIMA_DO_PE }}
        >
          Jogar dado
        </button>
      )}
    </>
  );
}
