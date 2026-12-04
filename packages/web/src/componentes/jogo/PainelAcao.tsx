// Bloco "Ação" do painel da partida: os controles da etapa atual (ver jogo/interacao.ts). Só quem
// age tem controles; os demais acompanham o painel do jogador da vez, sem poder mexer (PainelDeFora). Os cliques no mapa são tratados
// pela tela (TelaDoJogo); aqui ficam quantidades, cartas e os botões de envio. Os controles do
// combate (rolar ataque, defesa e antiaérea, mover após a conquista) ficam na janela de combate,
// que os importa daqui.
import {
  type Acao,
  aerotransporteLivre,
  cartaDeTroca,
  CONTINENTES,
  jogadorQueAge,
  type CartaId,
  territorio,
  type TerritorioId,
  type VisaoPartida,
} from "@warii/engine";
import type { Escolha } from "@warii/shared";
import { createContext, type ReactNode, useContext, useEffect, useId, useState } from "react";
import {
  type Etapa,
  explicarInvalido,
  temAvioes,
  temCartaDeTerritorio,
} from "../../jogo/interacao";
import type { Mesa } from "../../jogo/mesa";
import { eu, maoAcimaDoLimite } from "../../jogo/previa";
import type { Geografia } from "../../mapa/geografia";
import { useJogo } from "../../stores/jogo";
import { NOMES_FASES } from "../../ui/textosEventos";
import { Aviso, Botao } from "../basicos";
import { Confirmar } from "../JanelaPopup";
import { Bloco } from "./Paineis";

const nomeT = (t: TerritorioId) => territorio(t).nome;
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export interface Envio {
  ocupado: boolean;
  erro: string | null;
  enviar: (acao: Acao) => Promise<boolean>;
}

export interface Contexto {
  visao: VisaoPartida;
  mesa: Mesa;
  geografia: Geografia;
  ocupado: boolean;
  // Envia e, se aceita, chama `depois`.
  mandar: (acao: Acao, depois?: () => void) => void;
}

// ---- Peças ----

export function Linha({ children }: { children: ReactNode }) {
  return <div className="mt-espaco-3 flex flex-wrap items-center gap-espaco-2">{children}</div>;
}

export function Dica({ children }: { children: ReactNode }) {
  return <p className="dica mt-espaco-2">{children}</p>;
}

export function Quantidade({
  rotulo,
  valor,
  minimo = 1,
  maximo,
  onMudar,
}: {
  rotulo: string;
  valor: number;
  minimo?: number;
  maximo: number;
  onMudar: (n: number) => void;
}) {
  const fixar = (n: number) =>
    onMudar(Math.max(minimo, Math.min(maximo, Number.isFinite(n) ? Math.trunc(n) : minimo)));
  return (
    <div className="mt-espaco-3 flex flex-wrap items-center gap-espaco-2">
      <span>{rotulo}</span>
      <Botao aria-label="Menos" disabled={valor <= minimo} onClick={() => fixar(valor - 1)}>
        −
      </Botao>
      <input
        type="number"
        aria-label={rotulo}
        className="campo w-16 text-center tabular-nums"
        min={minimo}
        max={maximo}
        value={valor}
        onChange={(e) => fixar(Number(e.target.value))}
      />
      <Botao aria-label="Mais" disabled={valor >= maximo} onClick={() => fixar(valor + 1)}>
        +
      </Botao>
      <span className="dica">
        de {minimo} a {maximo}
      </span>
    </div>
  );
}

// Painel de quem só acompanha a vez de outro jogador: a escolha que ele transmitiu (null = ainda
// nenhuma). Fora do espelho (undefined), o painel é o do próprio jogador.
const Espelho = createContext<Escolha | null | undefined>(undefined);

// Quantidade com estado local que começa no máximo (a chave de quem usa a reinicia). O valor na
// tela é publicado na store para a mesa acompanhar; no espelho, vem da escolha transmitida.
export function useQuantidade(maximo: number): [number, (n: number) => void] {
  const espelho = useContext(Espelho);
  const [valor, setValor] = useState(maximo);
  const mostrarQuantidade = useJogo((s) => s.mostrarQuantidade);
  const mostrado = Math.min(valor, maximo);
  useEffect(() => {
    if (espelho !== undefined) return undefined;
    mostrarQuantidade(mostrado);
    return () => mostrarQuantidade(null);
  }, [espelho, mostrado, mostrarQuantidade]);
  if (espelho !== undefined) {
    return [Math.max(0, Math.min(espelho?.quantidade ?? maximo, maximo)), () => {}];
  }
  return [mostrado, setValor];
}

// Resumo das cartas marcadas no painel: as figuras ficam na bandeja do pé do mapa
// (BandejaDeCartas). No espelho, só a contagem (a mão é oculta).
function SeletorDeCartas({ ctx }: { ctx: Contexto }) {
  const espelho = useContext(Espelho);
  const marcadas = useJogo((s) => s.cartas);
  if (espelho !== undefined) {
    const n = espelho?.cartasMarcadas ?? 0;
    return (
      <Dica>
        {n === 0 ? "Nenhuma carta marcada." : `${plural(n, "carta marcada", "cartas marcadas")}.`}
      </Dica>
    );
  }
  if ((eu(ctx.visao)?.cartas?.length ?? 0) === 0) return <Dica>Você não tem cartas.</Dica>;
  const nomes = marcadas.flatMap((id) => {
    const carta = cartaDeTroca(id);
    if (!carta) return [];
    return [carta.tipo === "numerica" ? `+${carta.valor}` : carta.nome];
  });
  return (
    <>
      <Dica>Marque as cartas na bandeja abaixo do mapa.</Dica>
      {nomes.length > 0 && (
        <p className="mt-espaco-2">
          Marcadas: <b>{nomes.join(" · ")}</b>
        </p>
      )}
    </>
  );
}

// Painel recolhível com os usos de cartas, um botão abaixo do outro. É um <details> nativo: o
// <summary> não é desabilitado pelo <fieldset disabled> do PainelDeFora, então quem acompanha
// também pode abri-lo (e ver os botões desabilitados). Sempre começa recolhido.
function UsarCartas({ ctx }: { ctx: Contexto }) {
  const iniciar = useJogo((s) => s.iniciar);
  if ((eu(ctx.visao)?.quantidadeCartas ?? 0) === 0) return null;
  const usaCartas = temCartaDeTerritorio(ctx.visao);
  return (
    <details className="group mt-espaco-3">
      <summary className="botao flex w-full cursor-pointer list-none items-center justify-between [&::-webkit-details-marker]:hidden">
        Usar cartas
        <span aria-hidden className="transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="mt-espaco-2 flex flex-col gap-espaco-2">
        {usaCartas && (
          <Botao className="w-full" onClick={() => iniciar("reforco")}>
            Reforçar com cartas
          </Botao>
        )}
        {usaCartas && (
          <Botao className="w-full" onClick={() => iniciar("transporte")}>
            Transportar com cartas
          </Botao>
        )}
        <Botao className="w-full" onClick={() => iniciar("descarte")}>
          Descartar cartas
        </Botao>
      </div>
    </details>
  );
}

// Linha separadora em relevo (sulco): o estilo groove escurece a metade de cima e clareia a de baixo.
function Sulco() {
  return (
    <hr aria-hidden className="m-0 border-0 border-t-4 border-border [border-top-style:groove]" />
  );
}

// Na fase de ataque: "Encerrar ataques" leva ao deslocamento; "Encerrar jogada" passa a vez direto,
// sem movimentar tropas, e por isso pede confirmação.
function EncerrarAtaques({ ctx }: { ctx: Contexto }) {
  const [confirmando, setConfirmando] = useState(false);
  return (
    <div className="mt-espaco-3">
      <Sulco />
      <div className="py-espaco-3">
        <p className="dica">Quando quiser encerrar os ataques e movimentar tropas clique em:</p>
        <Botao
          className="mt-espaco-1"
          disabled={ctx.ocupado}
          onClick={() => ctx.mandar({ tipo: "encerrarAtaques" })}
        >
          Encerrar ataques
        </Botao>
      </div>
      <Sulco />
      <div className="py-espaco-3">
        <p className="dica">Quando quiser passar a vez para o próximo jogador clique em:</p>
        <Botao className="mt-espaco-1" disabled={ctx.ocupado} onClick={() => setConfirmando(true)}>
          Encerrar jogada
        </Botao>
      </div>
      <Sulco />
      {confirmando && (
        <Confirmar
          titulo="Encerrar jogada"
          rotulo="Encerrar jogada"
          acao={() => ctx.mandar({ tipo: "encerrarJogada" })}
          onFechar={() => setConfirmando(false)}
        >
          Deseja mesmo encerrar a jogada sem movimentar tropas?
        </Confirmar>
      )}
    </div>
  );
}

function AbasDeAtaque({ ctx, aereo }: { ctx: Contexto; aereo: boolean }) {
  const iniciar = useJogo((s) => s.iniciar);
  const avioes = temAvioes(ctx.visao);
  return (
    <>
      <Linha>
        <Botao ativo={!aereo} onClick={() => iniciar("ataqueTerrestre")}>
          Ataque terrestre
        </Botao>
        <Botao ativo={aereo} disabled={!avioes} onClick={() => iniciar("ataqueAereo")}>
          Ataque aéreo
        </Botao>
      </Linha>
      {!avioes && <Dica>Sem bombardeiros disponíveis para um ataque aéreo.</Dica>}
    </>
  );
}

// ---- Etapas ----

function Posicionar({
  ctx,
  territorio: t,
  maximo,
  pendente,
  encerrarAoTerminar,
}: {
  ctx: Contexto;
  territorio: TerritorioId;
  maximo: number;
  pendente: number;
  // Sem cartas para oferecer, colocar o último exército já encerra o recebimento.
  encerrarAoTerminar: boolean;
}) {
  const [quantidade, setQuantidade] = useQuantidade(maximo);
  const encerrar =
    encerrarAoTerminar && quantidade === pendente
      ? () => ctx.mandar({ tipo: "encerrarRecebimento" })
      : undefined;
  return (
    <>
      <p className="mt-espaco-3">
        Em <b>{nomeT(t)}</b>:
      </p>
      <Quantidade rotulo="Exércitos" valor={quantidade} maximo={maximo} onMudar={setQuantidade} />
      <Linha>
        <Botao
          disabled={ctx.ocupado}
          onClick={() => ctx.mandar({ tipo: "posicionar", territorio: t, quantidade }, encerrar)}
        >
          Colocar {quantidade} em {nomeT(t)}
          {encerrar &&
            (ctx.visao.etapaPrimeiraRodada === 1 ? " e passar a vez" : " e ir ao ataque")}
        </Botao>
      </Linha>
    </>
  );
}

function Receber({ ctx, etapa }: { ctx: Contexto; etapa: Extract<Etapa, { tipo: "receber" }> }) {
  const primeiraEtapa = ctx.visao.rodada === 1 && ctx.visao.etapaPrimeiraRodada === 1;
  const encerrar = primeiraEtapa ? "Encerrar recebimento e passar a vez" : "Encerrar recebimento";
  const quantos = plural(etapa.doPasso, "exército", "exércitos");
  const posicionar =
    etapa.territorio && etapa.maximo > 0 ? (
      <Posicionar
        key={`${etapa.passo}:${etapa.territorio}:${etapa.maximo}`}
        ctx={ctx}
        territorio={etapa.territorio}
        maximo={etapa.maximo}
        pendente={etapa.pendente}
        encerrarAoTerminar={!etapa.temCartas}
      />
    ) : null;
  const cartas = eu(ctx.visao)?.cartas?.length ?? 0;
  return (
    <>
      {etapa.passo === "continente" && etapa.continente !== null && (
        <>
          <p>
            Coloque <b>{quantos}</b> na <b>{CONTINENTES[etapa.continente].nome}</b>, o bônus do
            continente.
          </p>
          {posicionar ?? (
            <Dica>
              Clique num território seu da {CONTINENTES[etapa.continente].nome} (os destacados).
            </Dica>
          )}
        </>
      )}
      {etapa.passo === "livres" && (
        <>
          <p>
            Coloque <b>{quantos}</b> em qualquer território seu.
          </p>
          {posicionar ?? <Dica>Clique num território seu (os destacados).</Dica>}
        </>
      )}
      {etapa.passo === "cartas" && (
        <>
          <p>Todos os exércitos foram colocados.</p>
          {etapa.temCartas ? (
            <>
              <p className="mt-espaco-3">
                Você tem {plural(cartas, "carta", "cartas")}.{" "}
                {etapa.usaCartas ? "Quer usá-las agora?" : "Quer descartá-las agora?"}
              </p>
              <UsarCartas ctx={ctx} />
              <Linha>
                <Botao
                  disabled={ctx.ocupado}
                  onClick={() => ctx.mandar({ tipo: "encerrarRecebimento" })}
                >
                  {encerrar}
                </Botao>
              </Linha>
            </>
          ) : (
            <Linha>
              <Botao
                disabled={ctx.ocupado}
                onClick={() => ctx.mandar({ tipo: "encerrarRecebimento" })}
              >
                {encerrar}
              </Botao>
            </Linha>
          )}
        </>
      )}
      {etapa.passo !== "cartas" && etapa.pendente > etapa.doPasso && (
        <Dica>
          Ao todo {etapa.pendente === 1 ? "falta" : "faltam"}{" "}
          {plural(etapa.pendente, "exército", "exércitos")}.
        </Dica>
      )}
      {primeiraEtapa && <Dica>Na primeira volta da rodada 1 só se recebe exércitos.</Dica>}
    </>
  );
}

export function Conquista({
  ctx,
  etapa,
}: {
  ctx: Contexto;
  etapa: Extract<Etapa, { tipo: "conquista" }>;
}) {
  const { origem, alvo, maximo } = etapa.conquista;
  const [quantidade, setQuantidade] = useQuantidade(maximo);
  return (
    <div>
      <p>
        Você conquistou <b>{nomeT(alvo)}</b>. Quantos exércitos entram, vindos de {nomeT(origem)}?
      </p>
      <Dica>O primeiro já entrou; o total vai de 1 até os dados do último ataque.</Dica>
      <Quantidade rotulo="Total" valor={quantidade} maximo={maximo} onMudar={setQuantidade} />
      <Linha>
        <Botao
          disabled={ctx.ocupado}
          onClick={() => ctx.mandar({ tipo: "moverAposConquista", quantidade })}
        >
          Mover {plural(quantidade, "exército", "exércitos")}
        </Botao>
      </Linha>
    </div>
  );
}

export function AereoEmCurso({
  ctx,
  etapa,
}: {
  ctx: Contexto;
  etapa: Extract<Etapa, { tipo: "aereoEmCurso" }>;
}) {
  const { alvo, emCombate, ciclos, etapa: momento } = etapa.ataque;
  return (
    <div>
      <p>
        {plural(emCombate, "bombardeiro", "bombardeiros")} sobre <b>{nomeT(alvo)}</b>,{" "}
        {plural(ciclos, "ciclo concluído", "ciclos concluídos")}.
      </p>
      <Dica>O ataque aéreo nunca conquista: o alvo fica com pelo menos 1 exército.</Dica>
      {momento === "ataque" ? (
        <>
          <Dica>A antiaérea já foi rolada. Agora é a sua vez de rolar o dado de ataque.</Dica>
          <Linha>
            <Botao disabled={ctx.ocupado} onClick={() => ctx.mandar({ tipo: "rolarAtaqueAereo" })}>
              🎲 Rolar ataque aéreo
            </Botao>
          </Linha>
        </>
      ) : (
        <Linha>
          <Botao
            disabled={ctx.ocupado}
            onClick={() => ctx.mandar({ tipo: "continuarAtaqueAereo" })}
          >
            Continuar
          </Botao>
          <Botao disabled={ctx.ocupado} onClick={() => ctx.mandar({ tipo: "encerrarAtaqueAereo" })}>
            Encerrar
          </Botao>
        </Linha>
      )}
    </div>
  );
}

export function Defesa({
  ctx,
  etapa,
}: {
  ctx: Contexto;
  etapa: Extract<Etapa, { tipo: "defesa" }>;
}) {
  return (
    <div>
      <p>
        Defenda <b>{nomeT(etapa.ataque.alvo)}</b>: o ataque já rolou.
      </p>
      <Dica>Empate favorece a defesa.</Dica>
      <Linha>
        <Botao disabled={ctx.ocupado} onClick={() => ctx.mandar({ tipo: "rolarDefesa" })}>
          🎲 Rolar defesa ({plural(etapa.dados, "dado", "dados")})
        </Botao>
      </Linha>
    </div>
  );
}

export function Antiaereo({
  ctx,
  etapa,
}: {
  ctx: Contexto;
  etapa: Extract<Etapa, { tipo: "antiaereo" }>;
}) {
  const { alvo, emCombate } = etapa.ataque;
  return (
    <div>
      <p>
        Defenda <b>{nomeT(alvo)}</b> de {plural(emCombate, "bombardeiro", "bombardeiros")}.
      </p>
      <Dica>A antiaérea rola primeiro; o atacante só rola com os bombardeiros que sobrarem.</Dica>
      <Linha>
        <Botao disabled={ctx.ocupado} onClick={() => ctx.mandar({ tipo: "rolarAntiaereo" })}>
          🎲 Rolar antiaérea
        </Botao>
      </Linha>
    </div>
  );
}

// Balão de explicação que aparece ao passar o mouse (ou focar pelo teclado) no `group` que o
// contém.
function Balao({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <span
      id={id}
      role="tooltip"
      className="pointer-events-none absolute top-full left-0 z-10 mt-espaco-1 hidden w-64 rounded-raio-md border border-border bg-panel-2 px-espaco-4 py-espaco-3 text-dica font-normal tracking-normal text-text normal-case group-focus-within:block group-hover:block"
    >
      {children}
    </span>
  );
}

// Texto recusado com a explicação ao passar o mouse (ou ao focar pelo teclado).
function ComExplicacao({ texto, explicacao }: { texto: string; explicacao: string }) {
  return (
    <span className="group relative inline-block">
      <span
        tabIndex={0}
        className="cursor-help text-bad underline decoration-dotted underline-offset-2"
      >
        {texto}
      </span>
      <Balao>{explicacao}</Balao>
    </span>
  );
}

// "Iniciar ataque" sempre presente na fase de ataque: em destaque quando dá para iniciar; senão
// desabilitado, com o motivo num balão (o botão desabilitado não recebe hover nem foco, por isso o
// balão fica no invólucro). Com `semBalao`, o motivo já está escrito no painel e não se repete.
function BotaoIniciarAtaque({
  motivo,
  semBalao = false,
  ocupado,
  onClick,
}: {
  motivo: string | null;
  semBalao?: boolean;
  ocupado: boolean;
  onClick: () => void;
}) {
  const id = useId();
  if (motivo === null) {
    return (
      <Botao destaque disabled={ocupado} onClick={onClick}>
        Iniciar ataque
      </Botao>
    );
  }
  if (semBalao) return <Botao disabled>Iniciar ataque</Botao>;
  return (
    <span className="group relative inline-block" tabIndex={0} aria-describedby={id}>
      <Botao disabled>Iniciar ataque</Botao>
      <Balao id={id}>{motivo}</Balao>
    </span>
  );
}

// Orientação das etapas de origem e destino: o que já foi escolhido, o que falta e o último clique
// recusado. "Limpar seleção" desfaz a origem e o destino.
function OrigemEDestino({
  ctx,
  etapa,
  origem,
  destino,
}: {
  ctx: Contexto;
  etapa: Etapa;
  origem: TerritorioId | null;
  destino: TerritorioId | null;
}) {
  const invalido = useJogo((s) => s.invalido);
  const limparEscolha = useJogo((s) => s.limparEscolha);
  const linha = (papel: "origem" | "destino", escolhido: TerritorioId | null) => {
    const rotulo = papel === "origem" ? "Origem" : "Destino";
    if (escolhido !== null) return <b>{nomeT(escolhido)}</b>;
    if (invalido?.papel === papel) {
      const texto = `${rotulo} ${nomeT(invalido.territorio)} ${papel === "origem" ? "inválida" : "inválido"}`;
      const porque = explicarInvalido(ctx.visao, etapa, invalido.territorio, papel, ctx.mesa.nome);
      return porque ? (
        <ComExplicacao texto={texto} explicacao={porque} />
      ) : (
        <span className="text-bad">{texto}</span>
      );
    }
    return <span className="text-muted">Aguardando seleção</span>;
  };
  return (
    <div className="secao mt-espaco-3">
      <p>Origem: {linha("origem", origem)}</p>
      {origem !== null && <p>Destino: {linha("destino", destino)}</p>}
      {(origem !== null || invalido !== null) && (
        <Linha>
          <Botao onClick={limparEscolha}>Limpar seleção</Botao>
        </Linha>
      )}
    </div>
  );
}

function MaoCheia({ ctx, etapa }: { ctx: Contexto; etapa: Extract<Etapa, { tipo: "maoCheia" }> }) {
  return (
    <>
      <Aviso tipo="info">
        Você está com {etapa.quantidade} cartas e o limite é {etapa.limite}. Use ou descarte cartas
        até ficar com no máximo {etapa.limite} para continuar a vez.
      </Aviso>
      <UsarCartas ctx={ctx} />
    </>
  );
}

function Terrestre({
  ctx,
  etapa,
}: {
  ctx: Contexto;
  etapa: Extract<Etapa, { tipo: "terrestre" }>;
}) {
  const { origem, alvo, maximoDados } = etapa;
  const motivo =
    etapa.origens.size === 0
      ? "Nenhum território seu pode atacar por terra agora."
      : origem === null
        ? "Escolha no mapa o território de onde parte o ataque."
        : alvo === null
          ? `Escolha no mapa o alvo vizinho de ${nomeT(origem)}.`
          : maximoDados === 0
            ? `${nomeT(origem)} não pode atacar ${nomeT(alvo)} agora.`
            : null;
  return (
    <>
      <AbasDeAtaque ctx={ctx} aereo={false} />
      {etapa.origens.size > 0 && (
        <OrigemEDestino ctx={ctx} etapa={etapa} origem={origem} destino={alvo} />
      )}
      {origem === null ? (
        <Dica>
          {etapa.origens.size > 0
            ? "Clique no território de onde parte o ataque (precisa de 2 ou mais exércitos)."
            : "Nenhum território seu pode atacar por terra agora."}
        </Dica>
      ) : alvo === null ? (
        <Dica>
          De <b>{nomeT(origem)}</b>: clique no alvo vizinho. Clique de novo na origem para trocá-la.
        </Dica>
      ) : null}
      <Linha>
        <BotaoIniciarAtaque
          motivo={motivo}
          ocupado={ctx.ocupado}
          onClick={() =>
            origem !== null &&
            alvo !== null &&
            ctx.mandar({ tipo: "iniciarAtaqueTerrestre", origem, alvo })
          }
        />
      </Linha>
      {motivo === null && (
        <Dica>O combate abre numa janela para toda a mesa; lá você escolhe os dados e rola.</Dica>
      )}
      <UsarCartas ctx={ctx} />
      <EncerrarAtaques ctx={ctx} />
    </>
  );
}

function Aereo({ ctx, etapa }: { ctx: Contexto; etapa: Extract<Etapa, { tipo: "aereo" }> }) {
  const definirDaBase = useJogo((s) => s.definirDaBase);
  const meu = eu(ctx.visao);
  const total = etapa.daBase + etapa.daCaixa;
  const { alvo, cartas } = etapa;
  return (
    <>
      <AbasDeAtaque ctx={ctx} aereo />
      <p className="mt-espaco-3">
        Bombardeiros: {meu?.bombardeirosBase ?? 0} na base · {meu?.bombardeirosCaixa ?? 0} na caixa.
      </p>
      <Quantidade
        rotulo="Da base"
        valor={etapa.daBase}
        minimo={0}
        maximo={etapa.maximoBase}
        onMudar={definirDaBase}
      />
      {!ctx.visao.parametros.somarBaseECaixa && (
        <p className="dica mt-espaco-3">
          Nesta partida o ataque usa a base ou as cartas, não as duas.
        </p>
      )}
      <SeletorDeCartas ctx={ctx} />
      {etapa.problemaCartas && <Dica>{etapa.problemaCartas}</Dica>}
      {cartas && (
        <Dica>Das cartas: {plural(etapa.daCaixa, "bombardeiro", "bombardeiros")} da caixa.</Dica>
      )}
      {total === 0 ? (
        <Dica>Escolha ao menos 1 bombardeiro.</Dica>
      ) : etapa.opcoes.size === 0 ? (
        <Dica>{etapa.semAlvo ?? "Nenhum alvo possível com essa combinação."}</Dica>
      ) : alvo === null ? (
        <Dica>Clique no alvo: território de um adversário com 2 ou mais exércitos.</Dica>
      ) : (
        <p className="mt-espaco-3">
          Alvo: <b>{nomeT(alvo)}</b>, com {plural(total, "bombardeiro", "bombardeiros")}.
        </p>
      )}
      <Linha>
        <BotaoIniciarAtaque
          motivo={
            etapa.problemaCartas ??
            (total === 0
              ? "Escolha ao menos 1 bombardeiro."
              : etapa.opcoes.size === 0
                ? (etapa.semAlvo ?? "Nenhum alvo possível com essa combinação.")
                : alvo === null
                  ? "Escolha o alvo no mapa: território de um adversário com 2 ou mais exércitos."
                  : null)
          }
          // O motivo já aparece na dica acima, com o mesmo texto.
          semBalao={etapa.problemaCartas !== null || total === 0 || etapa.opcoes.size === 0}
          ocupado={ctx.ocupado}
          onClick={() =>
            alvo !== null &&
            ctx.mandar({
              tipo: "iniciarAtaqueAereo",
              alvo,
              daBase: etapa.daBase,
              ...(cartas && { cartas }),
            })
          }
        />
      </Linha>
      <UsarCartas ctx={ctx} />
      <EncerrarAtaques ctx={ctx} />
    </>
  );
}

function QuantoDeslocar({
  ctx,
  origem,
  destino,
  maximo,
  aereo,
}: {
  ctx: Contexto;
  origem: TerritorioId;
  destino: TerritorioId;
  maximo: number;
  aereo: boolean;
}) {
  const definirDestino = useJogo((s) => s.definirDestino);
  const [quantidade, setQuantidade] = useQuantidade(maximo);
  return (
    <>
      {aereo && (
        <p className="mt-espaco-3">
          <span className="tag">aerotransporte</span>
        </p>
      )}
      <Quantidade rotulo="Exércitos" valor={quantidade} maximo={maximo} onMudar={setQuantidade} />
      <Linha>
        <Botao
          disabled={ctx.ocupado}
          onClick={() =>
            ctx.mandar({ tipo: "deslocar", origem, destino, quantidade }, () =>
              definirDestino(null),
            )
          }
        >
          Deslocar {quantidade} para {nomeT(destino)}
        </Botao>
      </Linha>
    </>
  );
}

function Deslocar({ ctx, etapa }: { ctx: Contexto; etapa: Extract<Etapa, { tipo: "deslocar" }> }) {
  const { origem, destino } = etapa;
  return (
    <>
      {etapa.origens.size > 0 && (
        <OrigemEDestino ctx={ctx} etapa={etapa} origem={origem} destino={destino} />
      )}
      {origem === null ? (
        <Dica>
          {etapa.origens.size > 0
            ? "Clique no território de onde saem os exércitos."
            : "Nenhum exército pode ser deslocado agora."}
        </Dica>
      ) : destino === null ? (
        <Dica>
          De <b>{nomeT(origem)}</b>: clique no destino (
          {aerotransporteLivre(ctx.visao.parametros)
            ? "vizinho seu ou, entre CEs, aerotransporte"
            : "vizinho seu"}
          ).
        </Dica>
      ) : (
        <QuantoDeslocar
          key={`${origem}:${destino}:${etapa.maximo}`}
          ctx={ctx}
          origem={origem}
          destino={destino}
          maximo={etapa.maximo}
          aereo={etapa.aereo}
        />
      )}
      <Dica>
        {ctx.visao.parametros.exercitosDaConquistaPodemDeslocar
          ? "Cada exército só se move uma vez por vez; quem chegou por deslocamento nesta vez fica (os da conquista podem seguir)."
          : "Cada exército só se move uma vez por vez; quem chegou nesta vez, inclusive por conquista, fica."}
      </Dica>
      <Linha>
        <Botao disabled={ctx.ocupado} onClick={() => ctx.mandar({ tipo: "encerrarJogada" })}>
          Encerrar jogada
        </Botao>
      </Linha>
      <UsarCartas ctx={ctx} />
    </>
  );
}

function Cancelar() {
  const cancelar = useJogo((s) => s.cancelar);
  return <Botao onClick={cancelar}>Cancelar</Botao>;
}

function Reforco({ ctx, etapa }: { ctx: Contexto; etapa: Extract<Etapa, { tipo: "reforco" }> }) {
  const cancelar = useJogo((s) => s.cancelar);
  const { carta, territorio: t } = etapa;
  return (
    <>
      <p>
        <b>Reforço com cartas:</b> +1 exército (mais as numéricas) num território seu da carta.
      </p>
      <SeletorDeCartas ctx={ctx} />
      {etapa.problema ? (
        <Dica>{etapa.problema}</Dica>
      ) : etapa.opcoes.size === 0 ? (
        <Dica>Nenhum território seu está nessa carta.</Dica>
      ) : t === null ? (
        <Dica>Clique no território que recebe +{etapa.valor}.</Dica>
      ) : null}
      <Linha>
        {carta && t && (
          <Botao
            disabled={ctx.ocupado}
            onClick={() =>
              ctx.mandar(
                { tipo: "reforcarComCartas", carta, territorio: t, numericas: etapa.numericas },
                cancelar,
              )
            }
          >
            Reforçar {nomeT(t)} com +{etapa.valor}
          </Botao>
        )}
        <Cancelar />
      </Linha>
    </>
  );
}

function QuantoTransportar({
  ctx,
  cartas,
  origem,
  destino,
  maximo,
}: {
  ctx: Contexto;
  cartas: [CartaId, CartaId];
  origem: TerritorioId;
  destino: TerritorioId;
  maximo: number;
}) {
  const cancelar = useJogo((s) => s.cancelar);
  const [quantidade, setQuantidade] = useQuantidade(maximo);
  return (
    <>
      <Quantidade rotulo="Exércitos" valor={quantidade} maximo={maximo} onMudar={setQuantidade} />
      <Linha>
        <Botao
          disabled={ctx.ocupado}
          onClick={() =>
            ctx.mandar(
              { tipo: "transportarComCartas", cartas, origem, destino, quantidade },
              cancelar,
            )
          }
        >
          Transportar {quantidade} para {nomeT(destino)}
        </Botao>
        <Cancelar />
      </Linha>
    </>
  );
}

function Transporte({
  ctx,
  etapa,
}: {
  ctx: Contexto;
  etapa: Extract<Etapa, { tipo: "transporte" }>;
}) {
  const { cartas, origem, destino } = etapa;
  const escolhido = cartas && origem && destino && etapa.maximo > 0;
  return (
    <>
      <p>
        <b>Transporte com cartas:</b> 2 cartas de territórios seus levam exércitos de um para o
        outro.
      </p>
      <SeletorDeCartas ctx={ctx} />
      {!etapa.problema && etapa.origens.size > 0 && (
        <OrigemEDestino ctx={ctx} etapa={etapa} origem={origem} destino={destino} />
      )}
      {etapa.problema ? (
        <Dica>{etapa.problema}</Dica>
      ) : etapa.origens.size === 0 ? (
        <Dica>Essas cartas não permitem transporte agora.</Dica>
      ) : origem === null ? (
        <Dica>Clique no território de onde saem os exércitos.</Dica>
      ) : destino === null ? (
        <Dica>De {nomeT(origem)}: clique no destino.</Dica>
      ) : null}
      {escolhido ? (
        <QuantoTransportar
          key={`${origem}:${destino}:${etapa.maximo}`}
          ctx={ctx}
          cartas={cartas}
          origem={origem}
          destino={destino}
          maximo={etapa.maximo}
        />
      ) : (
        <Linha>
          <Cancelar />
        </Linha>
      )}
    </>
  );
}

function Descarte({ ctx, etapa }: { ctx: Contexto; etapa: Extract<Etapa, { tipo: "descarte" }> }) {
  const cancelar = useJogo((s) => s.cancelar);
  const n = etapa.cartas.length;
  return (
    <>
      <p>
        <b>Descarte:</b> marque as cartas que vão para o descarte.
      </p>
      <SeletorDeCartas ctx={ctx} />
      <Linha>
        <Botao
          disabled={ctx.ocupado || n === 0}
          onClick={() => ctx.mandar({ tipo: "descartar", cartas: etapa.cartas }, cancelar)}
        >
          {n === 0 ? "Descartar" : `Descartar ${plural(n, "carta", "cartas")}`}
        </Botao>
        <Cancelar />
      </Linha>
    </>
  );
}

// Ataque terrestre aberto, na janela de combate: o atacante escolhe quantos dados rola, rola de
// novo ou encerra o ataque.
export function ConflitoTerrestre({
  ctx,
  etapa,
}: {
  ctx: Contexto;
  etapa: Extract<Etapa, { tipo: "conflito" }>;
}) {
  const { origem, alvo } = etapa.conflito;
  const maximo = etapa.maximoDados;
  const [escolha, setEscolha] = useState(3);
  const dados = Math.max(1, Math.min(escolha, maximo));
  const mostrarDados = useJogo((s) => s.mostrarDados);
  useEffect(() => {
    mostrarDados(dados);
    return () => mostrarDados(null);
  }, [dados, mostrarDados]);
  const conquistado = ctx.visao.territorios[alvo].dono === ctx.visao.voce;
  const encerrar = () => ctx.mandar({ tipo: "encerrarAtaqueTerrestre" });
  if (maximo === 0) {
    const maoCheia = maoAcimaDoLimite(ctx.visao);
    return (
      <div>
        <p>
          {conquistado
            ? `${nomeT(alvo)} agora é seu.`
            : maoCheia
              ? "Você está com cartas demais na mão."
              : `${nomeT(origem)} não tem exércitos para atacar de novo.`}
        </p>
        {maoCheia && (
          <Dica>
            Feche o combate e use ou descarte cartas até ficar com no máximo{" "}
            {ctx.visao.parametros.limiteMao} na mão.
          </Dica>
        )}
        <Linha>
          <Botao destaque disabled={ctx.ocupado} onClick={encerrar}>
            Fechar o combate
          </Botao>
        </Linha>
      </div>
    );
  }
  return (
    <div>
      <p>Quantos dados de ataque?</p>
      <Linha>
        {[1, 2, 3].map((n) => (
          <Botao key={n} ativo={n === dados} disabled={n > maximo} onClick={() => setEscolha(n)}>
            {n}
          </Botao>
        ))}
      </Linha>
      <Dica>Cada dado é um exército que ataca; a origem fica sempre com pelo menos 1.</Dica>
      <Linha>
        <Botao
          disabled={ctx.ocupado}
          onClick={() => ctx.mandar({ tipo: "atacar", origem, alvo, dados })}
        >
          🎲 Rolar ataque ({plural(dados, "dado", "dados")})
        </Botao>
        <Botao disabled={ctx.ocupado} onClick={encerrar}>
          Encerrar ataque
        </Botao>
      </Linha>
    </div>
  );
}

function Corpo({ ctx, etapa }: { ctx: Contexto; etapa: Etapa }) {
  switch (etapa.tipo) {
    case "espera":
      return null;
    case "ocupar":
      return (
        <Dica>
          Clique num território vago (os destacados; a lista está abaixo) para ocupá-lo com 1
          exército. Restam {etapa.opcoes.size}.
        </Dica>
      );
    case "receber":
      return <Receber ctx={ctx} etapa={etapa} />;
    // Os controles do combate ficam na janela de combate.
    case "conquista":
    case "conflito":
    case "aereoEmCurso":
    case "defesa":
    case "antiaereo":
      return <Dica>O combate está na janela de combate, no meio da tela.</Dica>;
    case "maoCheia":
      return <MaoCheia ctx={ctx} etapa={etapa} />;
    case "terrestre":
      return <Terrestre ctx={ctx} etapa={etapa} />;
    case "aereo":
      return <Aereo ctx={ctx} etapa={etapa} />;
    case "deslocar":
      return <Deslocar ctx={ctx} etapa={etapa} />;
    case "reforco":
      return <Reforco ctx={ctx} etapa={etapa} />;
    case "transporte":
      return <Transporte ctx={ctx} etapa={etapa} />;
    case "descarte":
      return <Descarte ctx={ctx} etapa={etapa} />;
    default: {
      // Toda etapa tem controles: uma etapa nova quebra a compilação aqui.
      const nova: never = etapa;
      return nova;
    }
  }
}

interface Props {
  visao: VisaoPartida;
  mesa: Mesa;
  geografia: Geografia;
  etapa: Etapa;
  envio: Envio;
}

// Dados que alguém precisa rolar para o combate seguir, para o texto de espera.
function rolagemEsperada(visao: VisaoPartida): string | null {
  const { ataqueTerrestre, ataqueAereo } = visao.turno;
  if (ataqueTerrestre) return "a defesa";
  if (ataqueAereo?.etapa === "antiaereo") return "a antiaérea";
  if (ataqueAereo?.etapa === "ataque") return "o ataque aéreo";
  return null;
}

export function criarContexto(
  visao: VisaoPartida,
  mesa: Mesa,
  geografia: Geografia,
  { ocupado, enviar }: Envio,
): Contexto {
  return {
    visao,
    mesa,
    geografia,
    ocupado,
    mandar: (acao, depois) => {
      if (ocupado) return;
      void enviar(acao).then((ok) => {
        if (ok) depois?.();
      });
    },
  };
}

export function PainelAcao({ visao, mesa, geografia, etapa, envio }: Props) {
  const { erro } = envio;
  const ctx = criarContexto(visao, mesa, geografia, envio);
  const daVez = mesa.jogadorDaVez;
  const rolagem = rolagemEsperada(visao);
  return (
    <Bloco titulo="Ação">
      {etapa.tipo === "espera" ? (
        <p className="dica">
          {rolagem && visao.fase !== "FIM"
            ? `Aguardando ${mesa.nome(jogadorQueAge(visao))} rolar ${rolagem}.`
            : `Aguardando ${mesa.nome(daVez?.id ?? null)} (${NOMES_FASES[visao.fase].toLowerCase()}).`}
        </p>
      ) : etapa.tipo === "defesa" || etapa.tipo === "antiaereo" ? (
        <p className="mb-espaco-2">
          Sua vez de rolar <b>{rolagem}</b>.
        </p>
      ) : (
        <p className="mb-espaco-2">
          Sua vez: <b>{NOMES_FASES[visao.fase]}</b>.
        </p>
      )}
      <Corpo ctx={ctx} etapa={etapa} />
      {erro && (
        <div className="mt-espaco-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}
    </Bloco>
  );
}

// Uso de cartas visto de fora: a mão é oculta, então só a escolha transmitida (quantas cartas
// marcadas e os territórios).
function UsoDeCartasDeFora({ ctx, escolha }: { ctx: Contexto; escolha: Escolha }) {
  const { modo, origem, destino } = escolha;
  const titulo =
    modo === "reforco"
      ? "Reforço com cartas"
      : modo === "transporte"
        ? "Transporte com cartas"
        : "Descarte de cartas";
  return (
    <>
      <p>
        <b>{titulo}</b>
      </p>
      <SeletorDeCartas ctx={ctx} />
      {modo === "reforco" && (
        <p className="mt-espaco-3">
          Território: {destino ? <b>{nomeT(destino)}</b> : <span className="text-muted">—</span>}
        </p>
      )}
      {modo === "transporte" && (
        <div className="secao mt-espaco-3">
          <p>Origem: {origem ? <b>{nomeT(origem)}</b> : <span className="text-muted">—</span>}</p>
          <p>
            Destino: {destino ? <b>{nomeT(destino)}</b> : <span className="text-muted">—</span>}
          </p>
          {escolha.quantidade !== null && origem && destino && (
            <p>Exércitos: {escolha.quantidade}</p>
          )}
        </div>
      )}
    </>
  );
}

// Painel do jogador da vez para quem só acompanha: o mesmo painel, com a visão "vestida" como a
// dele (interacao.ts, visaoDeFora) e as escolhas que ele transmitiu, sem nada clicável.
export function PainelDeFora({
  visao,
  mesa,
  geografia,
  etapa,
  escolha,
}: {
  visao: VisaoPartida;
  mesa: Mesa;
  geografia: Geografia;
  etapa: Etapa;
  escolha: Escolha | null;
}) {
  const ctx: Contexto = { visao, mesa, geografia, ocupado: true, mandar: () => {} };
  const modo = escolha?.modo;
  const usoDeCartas = modo === "reforco" || modo === "transporte" || modo === "descarte";
  return (
    <Bloco titulo="Ação">
      <p className="mb-espaco-2">
        Vez de <b>{mesa.nome(visao.voce)}</b>: <b>{NOMES_FASES[visao.fase]}</b>.
      </p>
      <p className="dica mb-espaco-2">Você acompanha as escolhas da vez, sem poder mexer.</p>
      <Espelho.Provider value={escolha}>
        <fieldset disabled className="m-0 min-w-0 border-0 p-0">
          {usoDeCartas && escolha ? (
            <UsoDeCartasDeFora ctx={ctx} escolha={escolha} />
          ) : (
            <Corpo ctx={ctx} etapa={etapa} />
          )}
        </fieldset>
      </Espelho.Provider>
    </Bloco>
  );
}
