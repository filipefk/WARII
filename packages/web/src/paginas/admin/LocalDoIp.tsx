// IP com a localização pesquisada na DadosIpApi, nas listas do administrador: "Cidade, País", o
// link "Ver no Google Maps" (com latitude e longitude) e, clicando no IP, uma janela com o
// resultado completo da pesquisa. Sem pesquisa, só o IP.
import type { LocalIpDto } from "@warii/shared";
import { useEffect, useState } from "react";
import { apiAdmin } from "../../api/admin";
import { mensagemDoErro } from "../../api/cliente";
import { Aviso, Carregando } from "../../componentes/basicos";
import { Modal } from "../../componentes/Modal";

export function textoDoLocal(local: LocalIpDto): string {
  return [local.cidade, local.pais].filter(Boolean).join(", ") || "local desconhecido";
}

export function urlDoMapa(local: LocalIpDto): string | null {
  if (local.latitude === null || local.longitude === null) return null;
  return `https://www.google.com/maps?q=${local.latitude},${local.longitude}`;
}

function PesquisaDoIp({ ip, onFechar }: { ip: string; onFechar: () => void }) {
  const [pesquisa, setPesquisa] = useState<unknown>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let vale = true;
    apiAdmin
      .pesquisaDoIp(ip)
      .then((p) => vale && setPesquisa(p))
      .catch((falha: unknown) => vale && setErro(mensagemDoErro(falha)));
    return () => {
      vale = false;
    };
  }, [ip]);

  return (
    <Modal
      titulo={`Pesquisa do IP ${ip}`}
      estreito
      larguraEstreita="max-w-[760px]"
      onFechar={onFechar}
    >
      {erro && <Aviso>{erro}</Aviso>}
      {pesquisa === null && !erro && <Carregando />}
      {pesquisa !== null && (
        <pre className="overflow-x-auto rounded-raio-md border border-border bg-panel-2 p-espaco-4 text-dica whitespace-pre-wrap break-all">
          {JSON.stringify(pesquisa, null, 2)}
        </pre>
      )}
    </Modal>
  );
}

// `rotulo` vai antes do IP (ex.: "IP " no log do jogador).
export function IpComLocal({
  ip,
  local,
  rotulo = "",
}: {
  ip: string | null;
  local: LocalIpDto | null;
  rotulo?: string;
}) {
  const [aberta, setAberta] = useState(false);
  if (!ip) return <span className="text-muted">—</span>;
  const mapa = local && urlDoMapa(local);
  return (
    <span className="inline-flex flex-col">
      {local ? (
        <button
          type="button"
          className="link text-left tabular-nums"
          title="Ver o resultado completo da pesquisa"
          onClick={() => setAberta(true)}
        >
          {rotulo}
          {ip}
        </button>
      ) : (
        <span className="tabular-nums" title="IP ainda sem pesquisa">
          {rotulo}
          {ip}
        </span>
      )}
      {local && (
        <span className="dica">
          {textoDoLocal(local)}
          {mapa && (
            <>
              {" · "}
              <a className="link" href={mapa} target="_blank" rel="noopener noreferrer">
                Ver no Google Maps
              </a>
            </>
          )}
        </span>
      )}
      {aberta && <PesquisaDoIp ip={ip} onFechar={() => setAberta(false)} />}
    </span>
  );
}
