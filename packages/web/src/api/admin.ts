// Rotas /api/admin (só para administradores).
import type {
  AcessoGravacaoDto,
  CriarUsuarioEntrada,
  EditarUsuarioEntrada,
  GravacaoAdminDto,
  LinkSenhaDto,
  LogUsuarioDto,
  PaginaAcessosGravacoesDto,
  PaginaAcessosNegadosDto,
  PaginaLogUsuariosDto,
  PartidaAdminDto,
  PesquisaIpsDto,
  UsuarioAdminDto,
} from "@warii/shared";
import { requisitar } from "./cliente";

const usuario = (id: string, resto = "") => `/admin/usuarios/${encodeURIComponent(id)}${resto}`;
const partida = (id: string, resto = "") => `/admin/partidas/${encodeURIComponent(id)}${resto}`;

export const apiAdmin = {
  listarUsuarios: () => requisitar<UsuarioAdminDto[]>("GET", "/admin/usuarios"),
  criarUsuario: (entrada: CriarUsuarioEntrada) =>
    requisitar<UsuarioAdminDto>("POST", "/admin/usuarios", entrada),
  editarUsuario: (id: string, entrada: EditarUsuarioEntrada) =>
    requisitar<UsuarioAdminDto>("PUT", usuario(id), entrada),
  apagarUsuario: (id: string) => requisitar<void>("DELETE", usuario(id)),
  gerarLinkSenha: (id: string) => requisitar<LinkSenhaDto>("POST", usuario(id, "/link-senha")),
  definirSenha: (id: string, senha: string) =>
    requisitar<UsuarioAdminDto>("PUT", usuario(id, "/senha"), { senha }),
  definirAvatar: (id: string, imagem: string) =>
    requisitar<UsuarioAdminDto>("PUT", usuario(id, "/avatar"), { imagem }),
  removerAvatar: (id: string) => requisitar<UsuarioAdminDto>("DELETE", usuario(id, "/avatar")),
  logDoUsuario: (id: string) => requisitar<LogUsuarioDto[]>("GET", usuario(id, "/log")),

  listarPartidas: () => requisitar<PartidaAdminDto[]>("GET", "/admin/partidas"),
  encerrarPartida: (id: string) => requisitar<void>("POST", partida(id, "/encerrar")),
  zerarRaivas: (id: string) => requisitar<void>("POST", partida(id, "/raivas/zerar")),
  apagarPartida: (id: string) => requisitar<void>("DELETE", partida(id)),

  listarGravacoes: () => requisitar<GravacaoAdminDto[]>("GET", "/admin/gravacoes"),
  apagarGravacao: (id: string) =>
    requisitar<void>("DELETE", `/admin/gravacoes/${encodeURIComponent(id)}`),
  acessosDaGravacao: (id: string) =>
    requisitar<AcessoGravacaoDto[]>("GET", `/admin/gravacoes/${encodeURIComponent(id)}/acessos`),

  listarAcessosNegados: (antes?: string) =>
    requisitar<PaginaAcessosNegadosDto>(
      "GET",
      antes ? `/admin/seguranca?antes=${encodeURIComponent(antes)}` : "/admin/seguranca",
    ),
  listarLogDosUsuarios: (antes?: string) =>
    requisitar<PaginaLogUsuariosDto>(
      "GET",
      antes
        ? `/admin/seguranca/usuarios?antes=${encodeURIComponent(antes)}`
        : "/admin/seguranca/usuarios",
    ),
  situacaoDaPesquisaIps: () => requisitar<PesquisaIpsDto>("GET", "/admin/ips/pesquisa"),
  pesquisarIps: () => requisitar<PesquisaIpsDto>("POST", "/admin/ips/pesquisar"),
  pesquisaDoIp: (ip: string) =>
    requisitar<Record<string, unknown>>("GET", `/admin/ips/${encodeURIComponent(ip)}`),

  listarAcessosAsGravacoes: (antes?: string) =>
    requisitar<PaginaAcessosGravacoesDto>(
      "GET",
      antes
        ? `/admin/seguranca/gravacoes?antes=${encodeURIComponent(antes)}`
        : "/admin/seguranca/gravacoes",
    ),
};
