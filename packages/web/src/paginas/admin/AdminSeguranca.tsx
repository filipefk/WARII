// Aba Segurança: acessos negados (respostas 401/403/429 da API e recusas de conexão e de sessão do
// socket), log de todos os jogadores (entradas, partidas criadas e jogadas) e acessos às gravações
// pelo link público (um por IP a cada 5 h), do mais recente ao mais antigo, em páginas ("Carregar mais").
import type {
  AcessoGravacaoAdminDto,
  AcessoNegadoDto,
  LogUsuarioAdminDto,
  PesquisaIpsDto,
} from "@warii/shared";
import { type ComponentType, useCallback, useEffect, useState } from "react";
import { apiAdmin } from "../../api/admin";
import { mensagemDoErro } from "../../api/cliente";
import { Aviso, Botao, Carregando, Cartao } from "../../componentes/basicos";
import { Confirmar } from "../../componentes/JanelaPopup";
import { Abas } from "../../componentes/Modal";
import { formatoData } from "./Admin";
import { IpComLocal } from "./LocalDoIp";
import { descreverLog, ROTULO_LOG } from "./LogDoUsuario";

type Lista = "negados" | "usuarios" | "gravacoes";

const ABAS: { id: Lista; rotulo: string }[] = [
  { id: "negados", rotulo: "Acessos negados" },
  { id: "usuarios", rotulo: "Log dos usuários" },
  { id: "gravacoes", rotulo: "Acessos às gravações" },
];

const celula = "border-b border-border px-espaco-2 py-espaco-1 align-top";

interface Pagina<T> {
  linhas: T[];
  proximo: string | null;
}

// Lista em páginas com cursor: a primeira ao montar; "Atualizar" volta à primeira e "Carregar mais"
// soma a seguinte.
function usePaginas<T>(buscarPagina: (antes?: string) => Promise<Pagina<T>>) {
  const [linhas, setLinhas] = useState<T[] | null>(null);
  const [proximo, setProximo] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const buscar = useCallback(
    (antes?: string) => {
      buscarPagina(antes)
        .then((pagina) => {
          setLinhas((atual) => (antes ? [...(atual ?? []), ...pagina.linhas] : pagina.linhas));
          setProximo(pagina.proximo);
          setErro(null);
        })
        .catch((falha: unknown) => setErro(mensagemDoErro(falha)))
        .finally(() => setCarregando(false));
    },
    [buscarPagina],
  );

  useEffect(() => {
    buscar();
  }, [buscar]);

  const carregar = (antes?: string) => {
    setCarregando(true);
    buscar(antes);
  };

  return { linhas, proximo, carregando, erro, carregar };
}

// Tabela com o rodapé de páginas, comum às duas listas.
function TabelaEmPaginas<T extends { id: string }>({
  estado,
  dica,
  vazia,
  colunas,
  Linha,
}: {
  estado: ReturnType<typeof usePaginas<T>>;
  dica: string;
  vazia: string;
  colunas: string[];
  Linha: ComponentType<{ acesso: T }>;
}) {
  const { linhas, proximo, carregando, erro, carregar } = estado;
  return (
    <>
      {erro && <Aviso>{erro}</Aviso>}
      {!linhas && !erro && <Carregando />}
      {linhas && (
        <>
          <p className="dica mb-espaco-5">{dica}</p>
          {linhas.length === 0 ? (
            <p className="text-muted">{vazia}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-tabela">
                <thead>
                  <tr className="text-left text-muted">
                    {colunas.map((c) => (
                      <th key={c} className={`${celula} font-medium`}>
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {linhas.map((a) => (
                    <Linha key={a.id} acesso={a} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-espaco-5 flex items-center gap-espaco-5">
            <Botao onClick={() => carregar()} disabled={carregando}>
              Atualizar
            </Botao>
            {proximo && (
              <Botao onClick={() => carregar(proximo)} disabled={carregando}>
                Carregar mais
              </Botao>
            )}
            <span className="dica">
              {linhas.length} {linhas.length === 1 ? "registro" : "registros"}
            </span>
          </div>
        </>
      )}
    </>
  );
}

const data = (iso: string) => (
  <td className={`${celula} whitespace-nowrap tabular-nums`}>
    {formatoData.format(new Date(iso))}
  </td>
);

function LinhaNegado({ acesso }: { acesso: AcessoNegadoDto }) {
  return (
    <tr>
      {data(acesso.criadoEm)}
      <td className={celula}>
        <span className="tag">{acesso.status ?? acesso.canal}</span>{" "}
        <span className="break-all">{acesso.codigo}</span>
      </td>
      <td className={celula}>
        {acesso.usuario ? acesso.usuario.nome : <span className="text-muted">—</span>}
      </td>
      <td className={celula}>
        <IpComLocal ip={acesso.ip} local={acesso.local} />
      </td>
      <td className={`${celula} break-all`} title={acesso.userAgent ?? undefined}>
        {acesso.canal === "socket" ? (
          <span className="text-muted">socket · </span>
        ) : (
          acesso.metodo && <span className="text-muted">{acesso.metodo} </span>
        )}
        {acesso.caminho}
      </td>
      <td className={`${celula} text-muted`}>{acesso.detalhes}</td>
    </tr>
  );
}

function LinhaGravacao({ acesso }: { acesso: AcessoGravacaoAdminDto }) {
  return (
    <tr>
      {data(acesso.criadoEm)}
      <td className={celula}>{acesso.partida.nome}</td>
      <td className={celula}>{acesso.gravador.nome}</td>
      <td className={celula}>
        <IpComLocal ip={acesso.ip} local={acesso.local} />
      </td>
      <td className={celula}>
        <a className="link" href={acesso.gravacao.url} target="_blank" rel="noreferrer">
          Assistir
        </a>
      </td>
    </tr>
  );
}

function LinhaLogUsuario({ acesso: linha }: { acesso: LogUsuarioAdminDto }) {
  return (
    <tr>
      {data(linha.criadoEm)}
      <td className={celula}>{linha.usuario.nome}</td>
      <td className={`${celula} whitespace-nowrap`}>{ROTULO_LOG[linha.tipo]}</td>
      <td className={linha.tipo === "login" ? `${celula} text-muted` : celula}>
        {linha.tipo === "login" ? (
          <IpComLocal ip={linha.ip} local={linha.local} rotulo="IP " />
        ) : (
          descreverLog(linha)
        )}
      </td>
    </tr>
  );
}

function LogDosUsuarios() {
  const estado = usePaginas(apiAdmin.listarLogDosUsuarios);
  return (
    <TabelaEmPaginas
      estado={estado}
      dica="Entradas no jogo (login ou link de senha, com o IP), partidas criadas e partidas jogadas, de todos os jogadores. Para ver um jogador só, use “Ver log” na aba Usuários."
      vazia="Nada registrado."
      colunas={["Data", "Jogador", "Registro", "Detalhes"]}
      Linha={LinhaLogUsuario}
    />
  );
}

function AcessosNegados() {
  const estado = usePaginas(apiAdmin.listarAcessosNegados);
  return (
    <TabelaEmPaginas
      estado={estado}
      dica="Respostas 401, 403 e 429 da API e recusas de conexão e de sessão do socket. Passe o mouse no caminho para ver o navegador; clique num IP já pesquisado para ver o resultado completo."
      vazia="Nenhum acesso negado."
      colunas={["Data", "Recusa", "Usuário", "IP", "Caminho", "Detalhes"]}
      Linha={LinhaNegado}
    />
  );
}

function AcessosAsGravacoes() {
  const estado = usePaginas(apiAdmin.listarAcessosAsGravacoes);
  return (
    <TabelaEmPaginas
      estado={estado}
      dica="Quem assistiu as gravações pelo link público. O mesmo IP só conta de novo na mesma gravação depois de 5 horas sem assistir."
      vazia="Ninguém assistiu às gravações ainda."
      colunas={["Data", "Partida", "Gravada por", "IP", "Gravação"]}
      Linha={LinhaGravacao}
    />
  );
}

const INTERVALO_PROGRESSO_MS = 3_000;

// Botão que pesquisa na DadosIpApi os IPs do banco ainda sem pesquisa (em segundo plano, no
// servidor), com o progresso enquanto roda.
function PesquisaDosIps() {
  const [situacao, setSituacao] = useState<PesquisaIpsDto | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  // Esta tela pediu ou viu a execução: mostra o resultado quando ela termina.
  const [acompanhou, setAcompanhou] = useState(false);

  const atualizar = useCallback(() => {
    apiAdmin
      .situacaoDaPesquisaIps()
      .then((s) => {
        setSituacao(s);
        setErro(null);
        if (s.emAndamento) setAcompanhou(true);
      })
      .catch((falha: unknown) => setErro(mensagemDoErro(falha)));
  }, []);

  useEffect(atualizar, [atualizar]);

  const emAndamento = situacao?.emAndamento ?? false;
  useEffect(() => {
    if (!emAndamento) return undefined;
    const id = window.setInterval(atualizar, INTERVALO_PROGRESSO_MS);
    return () => window.clearInterval(id);
  }, [emAndamento, atualizar]);

  if (!situacao) return erro ? <Aviso>{erro}</Aviso> : null;

  const motivo = !situacao.habilitada
    ? "A pesquisa de IPs não está configurada no servidor (DADOS_IP_URL)."
    : situacao.semPesquisa === 0 && !emAndamento
      ? "Todos os IPs já têm pesquisa."
      : undefined;

  return (
    <div className="mb-espaco-5 flex flex-wrap items-center gap-espaco-5">
      <Botao
        disabled={motivo !== undefined || emAndamento}
        title={motivo}
        onClick={() => setConfirmando(true)}
      >
        Pesquisar IPs sem pesquisa ({situacao.semPesquisa})
      </Botao>
      {emAndamento && (
        <span className="dica">
          Pesquisando {situacao.feitos} de {situacao.total}…
        </span>
      )}
      {!emAndamento && acompanhou && (
        <span className="dica">
          {situacao.feitos} {situacao.feitos === 1 ? "IP pesquisado" : "IPs pesquisados"},{" "}
          {situacao.gravados} com os dados gravados.
        </span>
      )}
      {erro && <Aviso>{erro}</Aviso>}
      {confirmando && (
        <Confirmar
          titulo="Pesquisar IPs"
          rotulo="Pesquisar"
          onFechar={() => setConfirmando(false)}
          acao={async () => {
            const nova = await apiAdmin.pesquisarIps();
            setSituacao(nova);
            setAcompanhou(true);
          }}
        >
          Os {situacao.semPesquisa} IPs sem pesquisa serão consultados na DadosIpApi, um a cada
          poucos segundos, em segundo plano. Os que falharem continuam sem pesquisa.
        </Confirmar>
      )}
    </div>
  );
}

export function AdminSeguranca() {
  const [lista, setLista] = useState<Lista>("negados");
  return (
    <Cartao titulo="Segurança">
      <PesquisaDosIps />
      <div className="mb-espaco-5">
        <Abas abas={ABAS} ativa={lista} onEscolher={setLista} />
      </div>
      {lista === "negados" && <AcessosNegados />}
      {lista === "usuarios" && <LogDosUsuarios />}
      {lista === "gravacoes" && <AcessosAsGravacoes />}
    </Cartao>
  );
}
