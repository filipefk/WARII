// Sorteio do distribuidor (WARII.md §4.1) sobre o tabuleiro ainda vazio, para toda a mesa: cada
// jogador joga o seu dado, na cor do seu exército, quando quiser; o dado sai da base aérea dele
// (o lugar dele à mesa) e cai num ponto ao acaso de uma área perto do centro (o mesmo para toda a
// mesa: sai de um hash da rodada e do jogador). O botão de jogar fica embaixo, no centro do
// tabuleiro, no mesmo lugar para todos. Empate no maior valor: os empatados jogam de novo (o dado
// do empate fica na mesa até cada um jogar o novo, quando volta para a base) e os outros, que
// perderam, assistem com o dado esmaecido. Terminado o sorteio, os dados ficam mais
// ESPERA_APOS_SORTEIO_MS na mesa, com o vencedor destacado, e somem.
import type { JogadorId, VisaoPartida } from "@warii/engine";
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

// Variáveis das animações dado-lancado/dado-recolhido: o caminho entre o ponto e a base aérea.
function caminhoAteABase(
  base: readonly [number, number],
  ponto: readonly [number, number],
  giro: number,
): CSSProperties & Record<"--dx" | "--dy" | "--giro", string> {
  return {
    "--dx": `${base[0] - ponto[0]}px`,
    "--dy": `${base[1] - ponto[1]}px`,
    "--giro": `${giro}deg`,
    transform: "rotate(var(--giro))",
  };
}

// aguardando: ainda não jogou nesta rodada (lugar vazio); empatado: empatou e ainda não jogou de
// novo (o dado do empate segue na mesa até ele jogar); fora: perdeu (dado esmaecido).
type EstadoDoDado = "aguardando" | "empatado" | "parado" | "vencedor" | "fora";

export function DadosDoSorteio({
  geografia,
  sorteio,
  visao,
  mesa,
  ocupado,
  onJogar,
}: {
  geografia: Geografia;
  sorteio: SorteioNaTela;
  visao: VisaoPartida;
  mesa: Mesa;
  ocupado: boolean;
  // Sem função (gravação), só se assiste: não há botão de jogar.
  onJogar?: () => void;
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

  const geometria = geometriaDaMesa(geografia, visao.jogadores.length);
  const [cx, cy] = geometria.centro;
  const { largura, altura } = geometria;
  const dados = visao.jogadores.map((j, assento) => {
    const [bx, by] = geometria.bases[assento] ?? [cx, cy];
    const pouso: [number, number] = [cx + AFASTAMENTO * (bx - cx), cy + AFASTAMENTO * (by - cy)];
    // Última rodada de que o jogador participa (quem ficou fora do desempate, a anterior).
    let k = ultima;
    while (k > 0 && !(rodadas[k] ?? []).some((r) => r.jogador === j.id)) k--;
    const atual = (rodadas[k] ?? []).find((r) => r.jogador === j.id)?.valor ?? null;
    // Dado do empate da rodada anterior (só de quem está num desempate).
    const anterior =
      k > 0 ? ((rodadas[k - 1] ?? []).find((r) => r.jogador === j.id)?.valor ?? null) : null;
    let valor = atual;
    let chave = chaveDe(k, j.id);
    let estado: EstadoDoDado;
    if (distribuidor !== null) {
      estado = j.id === distribuidor ? "vencedor" : "fora";
    } else if (k < ultima) {
      estado = "fora";
    } else if (atual !== null) {
      estado = "parado";
    } else if (anterior !== null) {
      valor = anterior;
      chave = chaveDe(k - 1, j.id);
      estado = "empatado";
    } else {
      estado = "aguardando";
    }
    const novo = valor !== null && !iniciais.has(chave);
    // Ao jogar o dado do desempate (ao vivo), o do empate volta para a base enquanto o novo sai.
    const recolhido =
      atual !== null && anterior !== null && novo
        ? { valor: anterior, chave: chaveDe(k - 1, j.id) }
        : null;
    return { j, assento, base: [bx, by] as const, pouso, valor, chave, estado, novo, recolhido };
  });

  // Alguém do desempate já jogou o dado novo: os empatados que faltam ficam esmaecidos, com a
  // borda de destaque (precisam jogar).
  const desempateEmCurso =
    distribuidor === null && ultima > 0 && (rodadas[ultima] ?? []).some((r) => r.valor !== null);

  const meuPendente = dados.some(
    (d) => d.j.id === visao.voce && (d.estado === "aguardando" || d.estado === "empatado"),
  );

  const legenda =
    distribuidor !== null ? (
      <>
        <b>{mesa.nome(distribuidor)}</b> tirou o maior número e distribui as cartas.
      </>
    ) : rodadas.length > 1 ? (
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
      {dados.flatMap(({ j, base, pouso, valor, chave, estado, novo, recolhido }) => {
        const meu = j.id === visao.voce;
        // Quem ainda não jogou fica no centro da área; o dado jogado, no ponto sorteado.
        const { ponto, giro } =
          estado === "aguardando" ? { ponto: pouso, giro: 0 } : pousoAleatorio(chave, pouso);
        const posicao: CSSProperties = {
          left: ponto[0] - LADO / 2,
          top: ponto[1] - LADO / 2,
          width: LADO,
        };
        const caminho = caminhoAteABase(base, ponto, giro);
        const esmaecido = estado === "fora" || (estado === "empatado" && desempateEmCurso);
        const destaque = estado === "vencedor" || (estado === "empatado" && desempateEmCurso);
        const pecas = [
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
                className={`rounded-raio-lg ${novo ? "dado-lancado" : ""} ${
                  destaque ? "dado-destaque" : ""
                }`}
                style={caminho}
              >
                {/* A opacidade fica dentro do elemento animado (a animação, fill both, fixaria
                    1 nele) e fora da borda de destaque, que segue forte. */}
                <div
                  className="transition-opacity duration-700"
                  style={{ opacity: esmaecido ? "var(--opacidade-dado-fora)" : 1 }}
                >
                  <Dado
                    tipo="defesa"
                    cor={j.cor}
                    valor={valor ?? 1}
                    tamanho={LADO}
                    rolando={novo}
                  />
                </div>
              </div>
            )}
            <span
              className={`whitespace-nowrap rounded-raio-sm bg-panel/90 px-espaco-2 text-dica ${
                estado === "vencedor" ? "font-bold text-accent" : "text-text"
              }`}
            >
              {meu ? "Você" : mesa.nome(j.id)}
            </span>
          </div>,
        ];
        if (recolhido) {
          const volta = pousoAleatorio(recolhido.chave, pouso);
          pecas.push(
            <div
              key={recolhido.chave}
              aria-hidden="true"
              className="dado-recolhido pointer-events-none absolute"
              style={{
                ...caminhoAteABase(base, volta.ponto, volta.giro),
                left: volta.ponto[0] - LADO / 2,
                top: volta.ponto[1] - LADO / 2,
                width: LADO,
              }}
            >
              <Dado tipo="defesa" cor={j.cor} valor={recolhido.valor} tamanho={LADO} />
            </div>,
          );
        }
        return pecas;
      })}
      {meuPendente && onJogar && (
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
