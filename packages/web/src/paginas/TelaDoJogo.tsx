// Tela da partida em andamento ou encerrada: o tabuleiro e o painel lateral (componentes
// Tabuleiro e InfoTerritorio do sistema). A visão vem do socket; a interação fica em useJogo.
import type { TerritorioId } from "@warii/engine";
import type { PartidaLobbyDto } from "@warii/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { Aviso, Botao, BotaoIcone, Carregando } from "../componentes/basicos";
import { Modal } from "../componentes/Modal";
import { InfoTerritorio } from "../componentes/jogo/InfoTerritorio";
import {
  Bloco,
  LogDaPartida,
  MeuObjetivo,
  MinhasCartas,
  PainelMesa,
  PainelRecebimento,
  PainelVagos,
  PainelVez,
} from "../componentes/jogo/Paineis";
import {
  type AnimacoesDoMapa,
  combateNaTela,
  JanelaDeCombate,
} from "../componentes/jogo/JanelaDeCombate";
import { BandejaDeCartas } from "../componentes/jogo/BandejaDeCartas";
import { AvioesRecebidos } from "../componentes/jogo/AvioesRecebidos";
import { useAvisoUnico } from "../componentes/jogo/avisoUnico";
import { AvisoCartasHerdadas } from "../componentes/jogo/CartasHerdadas";
import { CartasRecebidas } from "../componentes/jogo/CartasRecebidas";
import { CartasUsadas } from "../componentes/jogo/CartasUsadas";
import { AvisoObjetivoRecebido, useObjetivoRecebido } from "../componentes/jogo/ObjetivoRecebido";
import { Orientacao, useOrientacao } from "../componentes/jogo/Orientacao";
import { PainelAcao, PainelDeFora } from "../componentes/jogo/PainelAcao";
import { TelaDeVitoria } from "../componentes/jogo/TelaDeVitoria";
import { Galeria } from "../componentes/guia/Galeria";
import { GuiaDeRegras } from "../componentes/guia/GuiaDeRegras";
import { DefsDoJogo } from "../componentes/tabuleiro/DefsDoJogo";
import { Tabuleiro } from "../componentes/tabuleiro/Tabuleiro";
import { useEnviarAcao } from "../jogo/enviarAcao";
import { useTransmitirEscolha } from "../jogo/escolhaAoVivo";
import { eu } from "../jogo/previa";
import {
  cliqueInvalido,
  parCompleto,
  cliqueNoMapa,
  derivarEtapa,
  derivarEtapaDeFora,
  destaquesDeFora,
  destaquesDoMapa,
  type Etapa,
  visaoDeFora,
} from "../jogo/interacao";
import { montarMesa } from "../jogo/mesa";
import { useGeografia } from "../mapa/useGeografia";
import { chaveDaFase, useJogo } from "../stores/jogo";
import { type JogoRecebido, usePartidas } from "../stores/partidas";

interface Props {
  partidaId: string;
  lobby: PartidaLobbyDto;
  presenca: string[];
  jogo: JogoRecebido | null;
}

export function TelaDoJogo({ partidaId, lobby, presenca, jogo }: Props) {
  const { geografia, erro } = useGeografia();
  const selecionado = useJogo((s) => s.selecionado);
  const selecionar = useJogo((s) => s.selecionar);
  const cartasMarcadas = useJogo((s) => s.cartas);
  const abrirPartida = useJogo((s) => s.abrirPartida);
  const sincronizarVez = useJogo((s) => s.sincronizarVez);
  const definirOrigem = useJogo((s) => s.definirOrigem);
  const definirDestino = useJogo((s) => s.definirDestino);
  const marcarInvalido = useJogo((s) => s.marcarInvalido);
  const limparEscolha = useJogo((s) => s.limparEscolha);
  const modo = useJogo((s) => s.modo);
  const origem = useJogo((s) => s.origem);
  const destino = useJogo((s) => s.destino);
  const daBase = useJogo((s) => s.daBase);
  const { ocupado, erro: erroAcao, enviar, limparErro } = useEnviarAcao(partidaId);
  const [vitoriaFechada, setVitoriaFechada] = useState(false);
  const [janela, setJanela] = useState<"galeria" | "guia" | "cartas" | null>(null);
  const combateFechadoNoSeq = useJogo((s) => s.combateFechadoNoSeq);
  const fecharCombate = useJogo((s) => s.fecharCombate);

  const visao = jogo?.visao;
  const seq = jogo?.seq;
  useEffect(() => {
    if (seq !== undefined) abrirPartida(partidaId, seq);
  }, [partidaId, seq, abrirPartida]);
  useEffect(() => {
    if (!visao) return;
    sincronizarVez(chaveDaFase(visao.rodada, visao.vez, visao.etapaPrimeiraRodada, visao.fase));
  }, [visao, sincronizarVez]);
  // A recusa da ação anterior não vale para a próxima vez nem para a próxima fase.
  const chave = visao
    ? chaveDaFase(visao.rodada, visao.vez, visao.etapaPrimeiraRodada, visao.fase)
    : null;
  const chaveDoErro = useRef(chave);
  useEffect(() => {
    if (chaveDoErro.current === chave) return;
    chaveDoErro.current = chave;
    limparErro();
  }, [chave, limparErro]);

  const mesa = useMemo(() => (visao ? montarMesa(lobby, visao) : null), [lobby, visao]);
  const etapa: Etapa = useMemo(
    () =>
      visao
        ? derivarEtapa(visao, { modo, origem, destino, cartas: cartasMarcadas, daBase })
        : { tipo: "espera" },
    [visao, modo, origem, destino, cartasMarcadas, daBase],
  );
  useTransmitirEscolha(
    partidaId,
    visao,
    seq,
    etapa.tipo === "reforco" ? etapa.territorio : etapa.tipo === "aereo" ? etapa.alvo : null,
  );
  // Quem não age acompanha o painel de quem joga a vez (robôs não transmitem escolhas: só a
  // espera). A escolha transmitida só vale no seq em que foi feita.
  const escolhaRecebida = usePartidas((s) => s.porId[partidaId]?.escolha ?? null);
  const escolha = escolhaRecebida !== null && escolhaRecebida.seq === seq ? escolhaRecebida : null;
  const deFora = useMemo(() => {
    if (!visao || !mesa || etapa.tipo !== "espera") return null;
    const v = visaoDeFora(visao);
    return v && !mesa.robo(v.voce) ? v : null;
  }, [visao, mesa, etapa]);
  const etapaDeFora = useMemo(
    () => (deFora ? derivarEtapaDeFora(deFora, escolha) : null),
    [deFora, escolha],
  );
  const destaques = useMemo(
    () => (etapaDeFora ? destaquesDeFora(etapaDeFora, escolha) : destaquesDoMapa(etapa)),
    [etapa, etapaDeFora, escolha],
  );
  const orientacao = useOrientacao(partidaId, visao, etapa, lobby.status === "em_andamento");
  const objetivo = useObjetivoRecebido(partidaId, visao, lobby.status === "em_andamento");
  const cartasRecebidas = useAvisoUnico("fimDaVez", partidaId, jogo?.fimDaVez);
  const avioes = useAvisoUnico("inicioDaVez", partidaId, jogo?.inicioDaVez);
  const cartasUsadas = useAvisoUnico("cartasUsadas", partidaId, jogo?.cartasUsadas);
  const herdadas = useAvisoUnico("herdadas", partidaId, jogo?.herdadas);

  if (erro) return <Aviso>{erro}</Aviso>;
  if (!visao || !mesa || !geografia || !jogo) return <Carregando texto="Carregando a partida…" />;

  // Encerrada pelo administrador antes do fim: o tabuleiro fica como estava, sem ações.
  const interrompida = lobby.status === "encerrada" && visao.fase !== "FIM";
  // Um clique que faz parte da interação escolhe o território; os outros só o mostram no painel.
  const clicar = (t: TerritorioId | null) => {
    // Clique fora dos territórios com origem e destino escolhidos: desfaz a escolha.
    if (t === null && !interrompida && parCompleto(etapa)) {
      limparEscolha();
      return;
    }
    const efeito = t === null || interrompida ? null : cliqueNoMapa(etapa, t);
    const papel = t === null || interrompida ? null : cliqueInvalido(etapa, t);
    const invalido = t !== null && papel !== null ? { territorio: t, papel } : null;
    if (efeito === null) {
      if (invalido) marcarInvalido(invalido);
      selecionar(t === selecionado ? null : t);
      return;
    }
    limparErro();
    selecionar(t);
    if (efeito.tipo === "origem") definirOrigem(efeito.territorio);
    else if (efeito.tipo === "destino") definirDestino(efeito.territorio);
    else if (!ocupado) void enviar(efeito.acao);
    // Recomeço com um território que não pode ser origem: a escolha zera e o aviso fica.
    if (invalido) marcarInvalido(invalido);
  };
  const fim = visao.fase === "FIM";
  // Espectador não tem mão nem objetivo.
  const minhasCartas = eu(visao)?.cartas;
  // Fim de ataque aéreo no último lote: os sobreviventes voltam voando para a base.
  const encerrado = jogo?.ultimos.find((e) => e.tipo === "ataqueAereoEncerrado");
  const iniciado = jogo?.ultimos.find((e) => e.tipo === "ataqueAereoIniciado");
  const ciclo = jogo?.ultimos.find((e) => e.tipo === "cicloAereo");
  const antiaereo = jogo?.ultimos.find((e) => e.tipo === "antiaereoRolado");
  const assentoDoAtacante = encerrado
    ? visao.jogadores.findIndex((j) => j.id === encerrado.jogador)
    : -1;
  const atacante = visao.jogadores[assentoDoAtacante];
  // Perdas do último lote: os bombardeiros caem quando o defensor rola a antiaérea e os exércitos
  // quando o atacante rola o ataque (cada um num lote). Se o ataque começou neste lote, espera a
  // esquadrilha chegar: 1,5 s no voo ou 1,37 s na ida e volta (ataque que já acabou).
  const perdas =
    antiaereo?.tipo === "antiaereoRolado"
      ? {
          jogador: antiaereo.jogador,
          alvo: antiaereo.alvo,
          avioes: antiaereo.bombardeirosAbatidos,
          exercitos: 0,
        }
      : ciclo?.tipo === "cicloAereo"
        ? {
            jogador: ciclo.jogador,
            alvo: ciclo.alvo,
            avioes: ciclo.dadoAtaque === null ? ciclo.bombardeirosAbatidos : 0,
            exercitos: ciclo.exercitosAbatidos,
          }
        : null;
  const atacanteDoCiclo = perdas ? visao.jogadores.findIndex((j) => j.id === perdas.jogador) : -1;
  const explosoes =
    perdas && atacanteDoCiclo >= 0 && (perdas.avioes > 0 || perdas.exercitos > 0)
      ? {
          seq: jogo?.seqEventos ?? 0,
          base: atacanteDoCiclo,
          alvo: perdas.alvo,
          restantes:
            visao.turno.ataqueAereo?.emCombate ??
            (encerrado?.tipo === "ataqueAereoEncerrado" ? encerrado.sobreviventes : 0),
          avioes: perdas.avioes,
          exercitos: perdas.exercitos,
          atraso: iniciado ? (encerrado ? 1370 : 1500) : 0,
        }
      : null;
  const volta =
    encerrado?.tipo === "ataqueAereoEncerrado" &&
    (encerrado.sobreviventes > 0 || iniciado) &&
    atacante
      ? {
          base: assentoDoAtacante,
          cor: atacante.cor,
          alvo: encerrado.alvo,
          bombardeiros: encerrado.sobreviventes,
          seq: jogo?.seqEventos ?? 0,
          saida:
            iniciado?.tipo === "ataqueAereoIniciado" ? iniciado.daBase + iniciado.daCaixa : null,
        }
      : null;

  const animacoes: AnimacoesDoMapa = {
    voo:
      visao.turno.ataqueAereo && mesa.jogadorDaVez
        ? {
            base: visao.vez,
            cor: mesa.jogadorDaVez.cor,
            alvo: visao.turno.ataqueAereo.alvo,
            bombardeiros: visao.turno.ataqueAereo.emCombate,
            abatidosNaChegada: iniciado && perdas ? perdas.avioes : 0,
          }
        : null,
    volta,
    explosoes,
  };
  const combate = interrompida ? null : combateNaTela(visao, jogo);
  // Só o atacante fecha a janela: o terrestre ao encerrar o ataque (ação), o aéreo ao fechar o
  // resultado — que segue na escolha transmitida e some para toda a mesa.
  const souAtacante = combate !== null && combate.atacante === visao.voce;
  const aereoEncerrado = combate?.tipo === "aereo" && combate.encerrado !== null;
  const combateFechado =
    aereoEncerrado &&
    (souAtacante ? combateFechadoNoSeq === seq : escolha?.combateFechado === true);
  const combateVisivel = combate !== null && !combateFechado;
  // Bandeja de cartas no pé do mapa: a mão de quem joga nas etapas que usam cartas ou, para quem
  // assiste, os versos das cartas que o jogador da vez marcou.
  const tituloDaBandeja: Partial<Record<Etapa["tipo"], string>> = {
    reforco: "Reforço com cartas",
    transporte: "Transporte com cartas",
    descarte: "Descarte de cartas",
    aereo: "Carta do alvo (opcional)",
  };
  const modoDeFora = escolha?.modo;
  const bandeja =
    fim || interrompida || combateVisivel
      ? null
      : deFora
        ? (modoDeFora === "reforco" || modoDeFora === "transporte" || modoDeFora === "descarte") &&
          (escolha?.cartasMarcadas ?? 0) > 0
          ? {
              titulo: tituloDaBandeja[modoDeFora] ?? "",
              conteudo: { tipo: "versos" as const, quantidade: escolha?.cartasMarcadas ?? 0 },
            }
          : null
        : tituloDaBandeja[etapa.tipo] !== undefined &&
            minhasCartas &&
            (etapa.tipo !== "aereo" || minhasCartas.length > 0)
          ? {
              titulo: tituloDaBandeja[etapa.tipo] ?? "",
              conteudo: { tipo: "mao" as const, cartas: minhasCartas },
            }
          : null;

  return (
    // No desktop a tela ocupa a altura da janela (menos o cabeçalho de ~60px e o respiro do
    // main): o mapa se ajusta ao espaço e o painel rola sozinho.
    <div className="flex flex-col overflow-hidden rounded-raio-tabuleiro border border-border bg-bg min-[861px]:h-[calc(100vh-84px)] min-[861px]:flex-row">
      <DefsDoJogo geografia={geografia} />
      <div className="relative h-[62vh] min-w-0 flex-1 min-[861px]:h-full">
        <Tabuleiro
          geografia={geografia}
          territorio={(t) => ({
            dono: mesa.cor(visao.territorios[t].dono),
            exercitos: visao.territorios[t].exercitos,
          })}
          bases={visao.jogadores.map((j) =>
            j.eliminado ? null : { dono: j.cor, bombardeiros: j.bombardeirosBase },
          )}
          selecionado={selecionado}
          marcados={destaques.marcados}
          opcoes={destaques.opcoes}
          destacarVagos={visao.fase === "PREP_OCUPACAO" && !interrompida}
          voo={animacoes.voo}
          volta={animacoes.volta}
          explosoes={animacoes.explosoes}
          onClicar={clicar}
          cantoInferiorEsquerdo={<PainelMesa visao={visao} mesa={mesa} presenca={presenca} />}
        />
        {bandeja && (
          <BandejaDeCartas
            key={bandeja.titulo}
            titulo={bandeja.titulo}
            geografia={geografia}
            conteudo={bandeja.conteudo}
          />
        )}
      </div>
      <aside className="w-full shrink-0 overflow-y-auto border-t border-border bg-panel p-espaco-7 min-[861px]:w-[340px] min-[861px]:border-t-0 min-[861px]:border-l">
        <h1 className="text-titulo">{lobby.nome}</h1>
        <p className="dica">Use a roda do mouse para dar zoom e arraste para mover.</p>

        <PainelVez visao={visao} mesa={mesa} presenca={presenca} />

        {fim ? (
          <div className="mt-espaco-3">
            <Botao onClick={() => setVitoriaFechada(false)}>Ver resultado</Botao>
          </div>
        ) : interrompida ? (
          <div className="mt-espaco-3">
            <Aviso tipo="info">A partida foi encerrada pelo administrador, sem vencedor.</Aviso>
          </div>
        ) : deFora && etapaDeFora ? (
          <PainelDeFora
            visao={deFora}
            mesa={mesa}
            geografia={geografia}
            etapa={etapaDeFora}
            escolha={escolha}
          />
        ) : (
          <PainelAcao
            visao={visao}
            mesa={mesa}
            geografia={geografia}
            etapa={etapa}
            envio={{ ocupado, erro: erroAcao, enviar }}
          />
        )}

        {!interrompida && <PainelVagos visao={visao} />}

        <PainelRecebimento visao={visao} />

        <Bloco titulo="Território">
          <InfoTerritorio territorio={selecionado} visao={visao} mesa={mesa} />
        </Bloco>

        <div className="mt-5 flex flex-wrap gap-espaco-2">
          <BotaoIcone dica="Regras" onClick={() => setJanela("guia")}>
            📖
          </BotaoIcone>
          <BotaoIcone dica="Todas cartas e dados" onClick={() => setJanela("galeria")}>
            🎲
          </BotaoIcone>
          {minhasCartas && (
            <BotaoIcone dica="Minhas cartas e objetivo" onClick={() => setJanela("cartas")}>
              🃏 <span className="tabular-nums">{minhasCartas.length}</span>
            </BotaoIcone>
          )}
        </div>

        <LogDaPartida eventos={jogo.eventos} mesa={mesa} partidaId={partidaId} />
      </aside>
      {janela === "galeria" && (
        <Galeria
          geografia={geografia}
          parametros={visao.parametros}
          onFechar={() => setJanela(null)}
        />
      )}
      {janela === "cartas" && (
        <Modal
          titulo="Minhas cartas e objetivo"
          estreito
          larguraEstreita="max-w-[740px]"
          onFechar={() => setJanela(null)}
        >
          {/* Folga para o aumento de 1,45× no hover não ser cortado pelas bordas da janela. */}
          <div className="px-espaco-8 pb-[50px]">
            <MinhasCartas visao={visao} geografia={geografia} marcadas={cartasMarcadas} />
            <MeuObjetivo visao={visao} />
          </div>
        </Modal>
      )}
      {janela === "guia" && (
        <GuiaDeRegras
          visao={visao}
          geografia={geografia}
          onFechar={() => setJanela(null)}
          onVerNoMapa={(t) => {
            setJanela(null);
            selecionar(t);
          }}
        />
      )}
      {combate && combateVisivel && (
        <JanelaDeCombate
          combate={combate}
          visao={visao}
          mesa={mesa}
          geografia={geografia}
          jogo={jogo}
          etapa={etapa}
          envio={{ ocupado, erro: erroAcao, enviar }}
          animacoes={animacoes}
          onFechar={
            souAtacante && aereoEncerrado && seq !== undefined
              ? () => fecharCombate(seq)
              : undefined
          }
        />
      )}
      {herdadas.aviso && !fim && !combateVisivel && (
        <AvisoCartasHerdadas aviso={herdadas.aviso} onFechar={herdadas.fechar} />
      )}
      {cartasUsadas.aviso && !herdadas.aviso && !fim && !combateVisivel && (
        <CartasUsadas
          aviso={cartasUsadas.aviso}
          mesa={mesa}
          geografia={geografia}
          onFechar={cartasUsadas.fechar}
        />
      )}
      {avioes.aviso && !herdadas.aviso && !cartasUsadas.aviso && !fim && !combateVisivel && (
        <AvioesRecebidos aviso={avioes.aviso} onFechar={avioes.fechar} />
      )}
      {objetivo.aviso &&
        !herdadas.aviso &&
        !avioes.aviso &&
        !cartasUsadas.aviso &&
        !fim &&
        !combateVisivel && (
          <AvisoObjetivoRecebido aviso={objetivo.aviso} onFechar={objetivo.fechar} />
        )}
      {orientacao.mensagem &&
        !objetivo.aviso &&
        !herdadas.aviso &&
        !avioes.aviso &&
        !cartasUsadas.aviso &&
        !fim &&
        !combateVisivel && (
          <Orientacao mensagem={orientacao.mensagem} onFechar={orientacao.fechar} />
        )}
      {cartasRecebidas.aviso &&
        !objetivo.aviso &&
        !herdadas.aviso &&
        !avioes.aviso &&
        !cartasUsadas.aviso &&
        !orientacao.mensagem &&
        !fim &&
        !combateVisivel && (
          <CartasRecebidas aviso={cartasRecebidas.aviso} onFechar={cartasRecebidas.fechar} />
        )}
      {fim && !vitoriaFechada && (
        <TelaDeVitoria visao={visao} mesa={mesa} onFechar={() => setVitoriaFechada(true)} />
      )}
    </div>
  );
}
