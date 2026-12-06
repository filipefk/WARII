// Todas as gravações de partidas: assistir pelo link público e apagar (o link deixa de valer; a
// partida não muda). A que ainda está gravando também pode ser apagada: a partida segue sem gravar.
// Cada encerrada mostra a imagem de prévia do link (o tabuleiro no fim do trecho gravado) e quantos
// acessos teve pelo link (um por IP a cada 5 h), com a lista de IPs numa janela.
import {
  type AcessoGravacaoDto,
  type GravacaoAdminDto,
  urlDaImagemDaGravacao,
} from "@warii/shared";
import { useCallback, useEffect, useState } from "react";
import { apiAdmin } from "../../api/admin";
import { mensagemDoErro } from "../../api/cliente";
import { NomeComAvatar } from "../../componentes/Avatar";
import { Aviso, Botao, Carregando, Cartao } from "../../componentes/basicos";
import { Confirmar } from "../../componentes/JanelaPopup";
import { Modal } from "../../componentes/Modal";
import { formatoData } from "./Admin";
import { IpComLocal } from "./LocalDoIp";

const plural = (n: number) => `${n} ${n === 1 ? "jogada" : "jogadas"}`;
const pluralAcessos = (n: number) => `${n} ${n === 1 ? "acesso" : "acessos"}`;

// Janela com os acessos de uma gravação pelo link público: IP e data, do mais recente ao mais antigo.
function AcessosDaGravacao({
  gravacao,
  onFechar,
}: {
  gravacao: GravacaoAdminDto;
  onFechar: () => void;
}) {
  const [linhas, setLinhas] = useState<AcessoGravacaoDto[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let vale = true;
    apiAdmin
      .acessosDaGravacao(gravacao.id)
      .then((l) => vale && setLinhas(l))
      .catch((falha: unknown) => vale && setErro(mensagemDoErro(falha)));
    return () => {
      vale = false;
    };
  }, [gravacao.id]);

  return (
    <Modal titulo={`Acessos à gravação de ${gravacao.partida.nome}`} estreito onFechar={onFechar}>
      {erro && <Aviso>{erro}</Aviso>}
      {!linhas && !erro && <Carregando />}
      {linhas &&
        (linhas.length === 0 ? (
          <p className="text-muted">Ninguém assistiu ainda.</p>
        ) : (
          <ul className="space-y-espaco-2">
            {linhas.map((a) => (
              <li
                key={`${a.ip}-${a.criadoEm}`}
                className="flex flex-wrap items-baseline gap-x-espaco-5 rounded-raio-md border border-border bg-panel-2 px-espaco-4 py-espaco-2"
              >
                <span className="dica w-32 shrink-0 tabular-nums">
                  {formatoData.format(new Date(a.criadoEm))}
                </span>
                <IpComLocal ip={a.ip} local={a.local} rotulo="IP " />
              </li>
            ))}
          </ul>
        ))}
      {linhas && (
        <p className="dica mt-espaco-5">
          O mesmo IP só conta de novo depois de 5 horas sem assistir.
        </p>
      )}
    </Modal>
  );
}

// Proporção da imagem de prévia (1200×630).
const PROPORCAO_IMAGEM = "1200 / 630";

function MiniaturaDaGravacao({ gravacao }: { gravacao: GravacaoAdminDto }) {
  const classes = "block w-60 shrink-0 overflow-hidden rounded-raio-md border border-border";
  if (gravacao.seqFim === null) {
    return (
      <div
        className={`${classes} flex items-center justify-center bg-panel px-espaco-4 text-center`}
        style={{ aspectRatio: PROPORCAO_IMAGEM }}
      >
        <span className="dica">A imagem fica pronta quando a gravação terminar.</span>
      </div>
    );
  }
  const url = urlDaImagemDaGravacao(gravacao.id);
  return (
    <a
      className={`${classes} hover:border-accent`}
      href={url}
      target="_blank"
      rel="noreferrer"
      title="Abrir a imagem de prévia do link"
    >
      <img
        src={url}
        alt={`Tabuleiro de ${gravacao.partida.nome} no fim da gravação`}
        loading="lazy"
        className="block w-full bg-panel"
        style={{ aspectRatio: PROPORCAO_IMAGEM }}
      />
    </a>
  );
}

function LinhaGravacao({
  gravacao,
  onApagar,
  onAcessos,
}: {
  gravacao: GravacaoAdminDto;
  onApagar: () => void;
  onAcessos: () => void;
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
    <li className="flex flex-wrap gap-espaco-4 rounded-raio-md border border-border bg-panel-2 px-espaco-4 py-espaco-3">
      <MiniaturaDaGravacao gravacao={gravacao} />
      <div className="min-w-0 flex-1">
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
          {!gravando && <span className="text-muted">{pluralAcessos(gravacao.acessos)}</span>}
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
              <Botao onClick={onAcessos}>Acessos</Botao>
            </>
          )}
          <Botao onClick={onApagar}>Apagar</Botao>
        </div>
      </div>
    </li>
  );
}

export function AdminGravacoes() {
  const [lista, setLista] = useState<GravacaoAdminDto[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [apagando, setApagando] = useState<GravacaoAdminDto | null>(null);
  const [vendoAcessos, setVendoAcessos] = useState<GravacaoAdminDto | null>(null);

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
                <LinhaGravacao
                  key={g.id}
                  gravacao={g}
                  onApagar={() => setApagando(g)}
                  onAcessos={() => setVendoAcessos(g)}
                />
              ))}
            </ul>
          )}
        </Cartao>
      )}

      {vendoAcessos && (
        <AcessosDaGravacao gravacao={vendoAcessos} onFechar={() => setVendoAcessos(null)} />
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
