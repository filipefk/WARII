// Botão "Pesquisar IPs sem pesquisa" da aba Segurança: pesquisa na DadosIpApi, em segundo plano no
// servidor, os IPs do banco ainda sem pesquisa, e abre a janela com o log da execução — cada IP com
// a situação (gravado, aguardando o aviso, erro e o motivo…), atualizada enquanto a janela está
// aberta.
import type {
  ExecucaoPesquisaIpsDto,
  ItemPesquisaIpDto,
  PesquisaIpsDto,
  SituacaoItemPesquisaIp,
} from "@warii/shared";
import { useCallback, useEffect, useState } from "react";
import { apiAdmin } from "../../api/admin";
import { mensagemDoErro } from "../../api/cliente";
import { Aviso, Botao } from "../../componentes/basicos";
import { Confirmar } from "../../componentes/JanelaPopup";
import { Abas, Modal } from "../../componentes/Modal";
import { formatoData } from "./Admin";
import { textoDoLocal, urlDoMapa } from "./LocalDoIp";

const INTERVALO_ATUALIZACAO_MS = 2_000;

const ROTULO: Record<SituacaoItemPesquisaIp, string> = {
  esperando: "na fila",
  pesquisando: "pesquisando…",
  gravado: "gravado",
  aguardando: "aguardando o aviso",
  ignorado: "ignorado",
  erro: "erro",
};

const COR_DO_ROTULO: Partial<Record<SituacaoItemPesquisaIp, string>> = {
  gravado: "text-good",
  erro: "text-bad",
};

function contar(execucao: ExecucaoPesquisaIpsDto) {
  const total = { gravado: 0, aguardando: 0, erro: 0, ignorado: 0, pendentes: 0 };
  for (const item of execucao.itens) {
    if (item.situacao === "esperando" || item.situacao === "pesquisando") total.pendentes += 1;
    else total[item.situacao] += 1;
  }
  return total;
}

function resumo(execucao: ExecucaoPesquisaIpsDto): string {
  const n = contar(execucao);
  const partes = [
    `${n.gravado} ${n.gravado === 1 ? "gravado" : "gravados"}`,
    n.aguardando > 0 && `${n.aguardando} aguardando o aviso`,
    `${n.erro} com erro`,
    n.ignorado > 0 && `${n.ignorado} ${n.ignorado === 1 ? "ignorado" : "ignorados"}`,
  ].filter(Boolean);
  const feitos = execucao.itens.length - n.pendentes;
  const cabeca = execucao.emAndamento
    ? `Pesquisando ${feitos} de ${execucao.itens.length}`
    : `${execucao.itens.length} ${execucao.itens.length === 1 ? "IP" : "IPs"}`;
  return `${cabeca}: ${partes.join(", ")}.`;
}

function DetalheDoItem({ item }: { item: ItemPesquisaIpDto }) {
  if (item.situacao === "erro") {
    return <span className="text-bad">Erro: {item.erro ?? "motivo desconhecido"}</span>;
  }
  if (item.situacao === "gravado" && item.local) {
    const mapa = urlDoMapa(item.local);
    return (
      <span>
        {textoDoLocal(item.local)}
        {mapa && (
          <>
            {" · "}
            <a className="link" href={mapa} target="_blank" rel="noopener noreferrer">
              Ver no Google Maps
            </a>
          </>
        )}
      </span>
    );
  }
  if (item.situacao === "aguardando") {
    return (
      <span className="text-muted">
        A DadosIpApi aceitou o pedido; o resultado chega pelo webhook.
      </span>
    );
  }
  if (item.situacao === "ignorado") {
    return <span className="text-muted">Já pesquisado ou em pesquisa por outro pedido.</span>;
  }
  return null;
}

type Filtro = "todos" | "erros";

function LogDaPesquisa({
  execucao,
  onFechar,
}: {
  execucao: ExecucaoPesquisaIpsDto;
  onFechar: () => void;
}) {
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const erros = execucao.itens.filter((i) => i.situacao === "erro");
  const visiveis = filtro === "erros" ? erros : execucao.itens;
  const abas: { id: Filtro; rotulo: string }[] = [
    { id: "todos", rotulo: `Todos (${execucao.itens.length})` },
    { id: "erros", rotulo: `Erros (${erros.length})` },
  ];
  return (
    <Modal
      titulo="Log da pesquisa dos IPs"
      estreito
      larguraEstreita="max-w-[860px]"
      filtros={<Abas abas={abas} ativa={filtro} onEscolher={setFiltro} />}
      onFechar={onFechar}
    >
      <p className="mb-espaco-5">
        {resumo(execucao)}{" "}
        <span className="dica">
          Iniciada em {formatoData.format(new Date(execucao.iniciadaEm))}
          {execucao.terminadaEm &&
            `, terminada em ${formatoData.format(new Date(execucao.terminadaEm))}`}
          .
        </span>
      </p>
      {visiveis.length === 0 ? (
        <p className="text-muted">
          {execucao.itens.length === 0 ? "Não havia IPs sem pesquisa." : "Nenhum erro."}
        </p>
      ) : (
        <ul className="space-y-espaco-2">
          {visiveis.map((item) => (
            <li
              key={item.ip}
              className="flex flex-wrap items-baseline gap-x-espaco-5 gap-y-espaco-1 rounded-raio-md border border-border bg-panel-2 px-espaco-4 py-espaco-2"
            >
              <span className="w-40 shrink-0 break-all tabular-nums">{item.ip}</span>
              <span className={`tag ${COR_DO_ROTULO[item.situacao] ?? ""}`}>
                {ROTULO[item.situacao]}
              </span>
              <span className="min-w-0 flex-1 break-words">
                <DetalheDoItem item={item} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

export function PesquisaDosIps() {
  const [situacao, setSituacao] = useState<PesquisaIpsDto | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [logAberto, setLogAberto] = useState(false);

  const atualizar = useCallback(() => {
    apiAdmin
      .situacaoDaPesquisaIps()
      .then((s) => {
        setSituacao(s);
        setErro(null);
      })
      .catch((falha: unknown) => setErro(mensagemDoErro(falha)));
  }, []);

  useEffect(atualizar, [atualizar]);

  // Atualiza enquanto a pesquisa roda ou o log está aberto (os avisos do webhook chegam depois).
  const execucao = situacao?.execucao ?? null;
  const acompanhar = logAberto || (execucao?.emAndamento ?? false);
  useEffect(() => {
    if (!acompanhar) return undefined;
    const id = window.setInterval(atualizar, INTERVALO_ATUALIZACAO_MS);
    return () => window.clearInterval(id);
  }, [acompanhar, atualizar]);

  if (!situacao) return erro ? <Aviso>{erro}</Aviso> : null;

  const emAndamento = execucao?.emAndamento ?? false;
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
      {execucao && (
        <span className="dica">
          {emAndamento ? "" : "Última pesquisa: "}
          {resumo(execucao)}{" "}
          <button type="button" className="link" onClick={() => setLogAberto(true)}>
            Ver log
          </button>
        </span>
      )}
      {erro && <Aviso>{erro}</Aviso>}
      {confirmando && (
        <Confirmar
          titulo="Pesquisar IPs"
          rotulo="Pesquisar"
          onFechar={() => setConfirmando(false)}
          acao={async () => {
            setSituacao(await apiAdmin.pesquisarIps());
            setLogAberto(true);
          }}
        >
          Os {situacao.semPesquisa} IPs sem pesquisa serão consultados na DadosIpApi, um a cada
          poucos segundos, em segundo plano. O log mostra o resultado de cada um; os que derem erro
          continuam sem pesquisa.
        </Confirmar>
      )}
      {logAberto && execucao && (
        <LogDaPesquisa execucao={execucao} onFechar={() => setLogAberto(false)} />
      )}
    </div>
  );
}
