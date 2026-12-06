// Log simples por jogador: quando entrou, quando criou partidas e quando jogou (nome da partida e
// adversários), numa janela aberta pelo botão "Ver log" da tela de usuários.
import type { LogUsuarioDto, TipoLogUsuario, UsuarioAdminDto } from "@warii/shared";
import { useEffect, useState } from "react";
import { apiAdmin } from "../../api/admin";
import { mensagemDoErro } from "../../api/cliente";
import { Aviso, Carregando } from "../../componentes/basicos";
import { Abas, Modal } from "../../componentes/Modal";
import { formatoData } from "./Admin";
import { IpComLocal } from "./LocalDoIp";

type Filtro = TipoLogUsuario | "todos";

const ORDEM: TipoLogUsuario[] = ["login", "partida_criada", "partida_iniciada"];

const NOMES: Record<TipoLogUsuario, string> = {
  login: "Entradas",
  partida_criada: "Partidas criadas",
  partida_iniciada: "Partidas jogadas",
};

// Também usados na lista de todos os jogadores da aba Segurança.
export const ROTULO_LOG: Record<TipoLogUsuario, string> = {
  login: "entrou",
  partida_criada: "criou partida",
  partida_iniciada: "jogou",
};

export function descreverLog(linha: LogUsuarioDto): string {
  if (linha.tipo === "login") return linha.ip ? `IP ${linha.ip}` : "";
  const nome = linha.partida?.nome ?? "";
  const apagada = linha.partida?.id === null ? " (apagada)" : "";
  if (linha.tipo === "partida_criada") return `${nome}${apagada}`;
  const contra = linha.adversarios.map((a) => (a.robo ? `${a.nome} (robô)` : a.nome)).join(", ");
  return `${nome}${apagada} · contra ${contra || "ninguém"}`;
}

function LinhaLog({ linha }: { linha: LogUsuarioDto }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-espaco-5 gap-y-espaco-1 rounded-raio-md border border-border bg-panel-2 px-espaco-4 py-espaco-2">
      <span className="dica w-32 shrink-0 tabular-nums">
        {formatoData.format(new Date(linha.criadoEm))}
      </span>
      <span className="tag">{ROTULO_LOG[linha.tipo]}</span>
      <span className={linha.tipo === "login" ? "text-muted" : ""}>
        {linha.tipo === "login" && linha.ip ? (
          <IpComLocal ip={linha.ip} local={linha.local} rotulo="IP " />
        ) : (
          descreverLog(linha)
        )}
      </span>
    </li>
  );
}

// Janela com o log de um jogador, aberta pelo botão "Ver log" da tela de usuários.
export function LogDoUsuario({
  usuario,
  onFechar,
}: {
  usuario: UsuarioAdminDto;
  onFechar: () => void;
}) {
  const [linhas, setLinhas] = useState<LogUsuarioDto[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todos");

  useEffect(() => {
    let vale = true;
    apiAdmin
      .logDoUsuario(usuario.id)
      .then((l) => vale && setLinhas(l))
      .catch((falha: unknown) => vale && setErro(mensagemDoErro(falha)));
    return () => {
      vale = false;
    };
  }, [usuario.id]);

  const contar = (t: TipoLogUsuario) => linhas?.filter((l) => l.tipo === t).length ?? 0;
  const abas: { id: Filtro; rotulo: string }[] = [
    { id: "todos", rotulo: `Todos (${linhas?.length ?? 0})` },
    ...ORDEM.map((t) => ({ id: t, rotulo: `${NOMES[t]} (${contar(t)})` })),
  ];
  const visiveis = linhas?.filter((l) => filtro === "todos" || l.tipo === filtro) ?? [];

  return (
    <Modal
      titulo={`Log de ${usuario.nome}`}
      estreito
      larguraEstreita="max-w-[760px]"
      filtros={linhas && <Abas abas={abas} ativa={filtro} onEscolher={setFiltro} />}
      onFechar={onFechar}
    >
      {erro && <Aviso>{erro}</Aviso>}
      {!linhas && !erro && <Carregando />}
      {linhas &&
        (visiveis.length === 0 ? (
          <p className="text-muted">Nada registrado aqui.</p>
        ) : (
          <ul className="space-y-espaco-2">
            {visiveis.map((l) => (
              <LinhaLog key={l.id} linha={l} />
            ))}
          </ul>
        ))}
      {linhas && <p className="dica mt-espaco-5">Mostra os 300 registros mais recentes.</p>}
    </Modal>
  );
}
