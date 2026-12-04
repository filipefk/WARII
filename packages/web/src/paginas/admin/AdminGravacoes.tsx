// Todas as gravações de partidas: assistir pelo link público e apagar (o link deixa de valer; a
// partida não muda). A que ainda está gravando também pode ser apagada: a partida segue sem gravar.
import type { GravacaoAdminDto } from "@warii/shared";
import { useCallback, useEffect, useState } from "react";
import { apiAdmin } from "../../api/admin";
import { mensagemDoErro } from "../../api/cliente";
import { NomeComAvatar } from "../../componentes/Avatar";
import { Aviso, Botao, Carregando, Cartao } from "../../componentes/basicos";
import { Confirmar } from "../../componentes/JanelaPopup";
import { formatoData } from "./Admin";

const plural = (n: number) => `${n} ${n === 1 ? "jogada" : "jogadas"}`;

function LinhaGravacao({
  gravacao,
  onApagar,
}: {
  gravacao: GravacaoAdminDto;
  onApagar: () => void;
}) {
  const gravando = gravacao.seqFim === null;
  const [copiado, setCopiado] = useState(false);
  const copiar = () => {
    navigator.clipboard
      .writeText(gravacao.url)
      .then(() => {
        setCopiado(true);
        setTimeout(() => setCopiado(false), 2000);
      })
      .catch(() => window.prompt("Copie o link da gravação:", gravacao.url));
  };
  return (
    <li className="rounded-raio-md border border-border bg-panel-2 px-espaco-4 py-espaco-3">
      <div className="flex flex-wrap items-center gap-x-espaco-7 gap-y-espaco-1">
        <span className="text-destaque">{gravacao.partida.nome}</span>
        {gravando && <span className="tag">gravando</span>}
        <span className="inline-flex items-center gap-espaco-2 text-muted">
          gravada por
          <NomeComAvatar
            usuarioId={gravacao.gravador.id}
            avatar={gravacao.gravador.avatar}
            nome={gravacao.gravador.nome}
          />
        </span>
        <span className="text-muted">{plural(gravacao.jogadas)}</span>
        <span className="dica ml-auto tabular-nums">
          {formatoData.format(new Date(gravacao.criadaEm))}
          {gravacao.encerradaEm &&
            ` · parada ${formatoData.format(new Date(gravacao.encerradaEm))}`}
        </span>
      </div>
      <p className="dica mt-espaco-1 break-all">{gravacao.url}</p>
      <div className="mt-espaco-3 flex flex-wrap gap-espaco-2">
        {!gravando && (
          <>
            <a className="botao" href={gravacao.url} target="_blank" rel="noreferrer">
              Assistir
            </a>
            <Botao onClick={copiar}>{copiado ? "Link copiado" : "Copiar link"}</Botao>
          </>
        )}
        <Botao onClick={onApagar}>Apagar</Botao>
      </div>
    </li>
  );
}

export function AdminGravacoes() {
  const [lista, setLista] = useState<GravacaoAdminDto[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [apagando, setApagando] = useState<GravacaoAdminDto | null>(null);

  const carregar = useCallback(
    () =>
      apiAdmin
        .listarGravacoes()
        .then(setLista)
        .catch((falha: unknown) => setErro(mensagemDoErro(falha))),
    [],
  );

  useEffect(() => {
    void carregar();
  }, [carregar]);

  return (
    <div className="space-y-espaco-8">
      {erro && <Aviso>{erro}</Aviso>}
      {!lista && !erro && <Carregando />}
      {lista && (
        <Cartao titulo={`Gravações (${lista.length})`}>
          {lista.length === 0 ? (
            <p className="text-muted">Nenhuma gravação.</p>
          ) : (
            <ul className="space-y-espaco-2">
              {lista.map((g) => (
                <LinhaGravacao key={g.id} gravacao={g} onApagar={() => setApagando(g)} />
              ))}
            </ul>
          )}
        </Cartao>
      )}

      {apagando && (
        <Confirmar
          titulo={`Apagar gravação de ${apagando.partida.nome}`}
          rotulo="Apagar gravação"
          onFechar={() => setApagando(null)}
          acao={async () => {
            await apiAdmin.apagarGravacao(apagando.id);
            setLista((atual) => (atual ?? []).filter((g) => g.id !== apagando.id));
          }}
        >
          {apagando.seqFim === null
            ? "A gravação em andamento é descartada e a partida segue sem gravar."
            : "O link da gravação deixa de funcionar para todos, sem como desfazer."}{" "}
          A partida não é alterada.
        </Confirmar>
      )}
    </div>
  );
}
