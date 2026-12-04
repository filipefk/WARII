// Gravações da partida (só o anfitrião): "Gravar" marca o ponto do log de onde a gravação parte e
// "Parar gravação" fecha o trecho e dá o link público /tabuleiro/:id, que qualquer pessoa, mesmo
// sem login, abre para assistir às jogadas na visão de quem gravou. A lista fica no painel do jogo.
import type { GravacaoDto } from "@warii/shared";
import { useCallback, useEffect, useState } from "react";
import { mensagemDoErro } from "../../api/cliente";
import { apiGravacoes } from "../../api/gravacoes";
import { Aviso, Botao } from "../basicos";
import { Confirmar, JanelaPopup } from "../JanelaPopup";
import { Bloco } from "./Paineis";

const dataHora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

const plural = (n: number) => `${n} ${n === 1 ? "jogada" : "jogadas"}`;

function useCopiar() {
  const [copiado, setCopiado] = useState<string | null>(null);
  const copiar = (url: string) => {
    navigator.clipboard
      .writeText(url)
      .then(() => {
        setCopiado(url);
        setTimeout(() => setCopiado(null), 2000);
      })
      .catch(() => window.prompt("Copie o link da gravação:", url));
  };
  return { copiado, copiar };
}

export function Gravacoes({
  partidaId,
  emAndamento,
  seq,
}: {
  partidaId: string;
  emAndamento: boolean;
  // Seq atual da partida (conta as jogadas da gravação em curso).
  seq: number;
}) {
  const [lista, setLista] = useState<GravacaoDto[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [parada, setParada] = useState<GravacaoDto | null>(null);
  const [apagando, setApagando] = useState<GravacaoDto | null>(null);
  const { copiado, copiar } = useCopiar();

  const carregar = useCallback(() => {
    apiGravacoes.listar(partidaId).then(
      (l) => setLista(l),
      (e: unknown) => setErro(mensagemDoErro(e)),
    );
  }, [partidaId]);
  // De novo quando a partida termina: a gravação em curso fecha sozinha no servidor.
  useEffect(carregar, [carregar, emAndamento]);

  const executar = async (operacao: () => Promise<void>) => {
    setOcupado(true);
    setErro(null);
    try {
      await operacao();
    } catch (e) {
      setErro(mensagemDoErro(e));
    } finally {
      setOcupado(false);
      carregar();
    }
  };
  const gravar = () =>
    executar(async () => {
      await apiGravacoes.gravar(partidaId);
    });
  const parar = () =>
    executar(async () => {
      setParada(await apiGravacoes.parar(partidaId));
    });

  if (lista === null) return erro ? <Aviso>{erro}</Aviso> : null;
  const ativa = lista.find((g) => g.seqFim === null);
  const prontas = lista.filter((g) => g.seqFim !== null);
  if (!emAndamento && prontas.length === 0) return null;

  return (
    <Bloco titulo="Gravações">
      {emAndamento &&
        (ativa ? (
          <div className="space-y-espaco-3">
            <p className="flex items-center gap-espaco-2">
              <span aria-hidden className="text-bad">
                ●
              </span>
              Gravando · {plural(Math.max(0, seq - ativa.seqInicio))}
            </p>
            <Botao destaque ocupado={ocupado} onClick={() => void parar()}>
              Parar gravação
            </Botao>
          </div>
        ) : (
          <div className="space-y-espaco-3">
            <p className="dica">
              Grava as jogadas a partir de agora, como você as vê. Ao parar, você recebe um link
              para qualquer pessoa assistir.
            </p>
            <Botao ocupado={ocupado} onClick={() => void gravar()}>
              Gravar
            </Botao>
          </div>
        ))}
      {erro && (
        <div className="mt-espaco-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}
      {prontas.length > 0 && (
        <ul className="mt-espaco-4 space-y-espaco-4">
          {prontas.map((g) => (
            <li key={g.id} className="rounded-raio-md border border-border p-espaco-4">
              <p>
                {dataHora(g.criadaEm)} · {plural(g.jogadas)}
              </p>
              <div className="mt-espaco-2 flex flex-wrap gap-espaco-2">
                <Botao onClick={() => copiar(g.url)}>
                  {copiado === g.url ? "Link copiado" : "Copiar link"}
                </Botao>
                <a className="botao" href={g.url} target="_blank" rel="noreferrer">
                  Assistir
                </a>
                <Botao onClick={() => setApagando(g)}>Apagar</Botao>
              </div>
            </li>
          ))}
        </ul>
      )}
      {parada && (
        <JanelaPopup titulo="Gravação pronta" onEsc={() => setParada(null)}>
          <p>
            {plural(parada.jogadas)} gravadas. Qualquer pessoa com este link pode assistir, mesmo
            sem conta:
          </p>
          <p className="mt-espaco-3 rounded-raio-md border border-border bg-panel-2 px-espaco-4 py-espaco-3 break-all">
            {parada.url}
          </p>
          <p className="dica mt-espaco-3">
            A gravação mostra as suas cartas e o seu objetivo, como você os via.
          </p>
          <div className="mt-espaco-5 flex flex-wrap gap-espaco-2">
            <Botao destaque onClick={() => copiar(parada.url)}>
              {copiado === parada.url ? "Link copiado" : "Copiar link"}
            </Botao>
            <Botao onClick={() => setParada(null)}>Fechar</Botao>
          </div>
        </JanelaPopup>
      )}
      {apagando && (
        <Confirmar
          titulo="Apagar gravação"
          rotulo="Apagar"
          acao={async () => {
            await apiGravacoes.apagar(partidaId, apagando.id);
            carregar();
          }}
          onFechar={() => setApagando(null)}
        >
          O link deixa de funcionar para todos. A partida não é alterada.
        </Confirmar>
      )}
    </Bloco>
  );
}
