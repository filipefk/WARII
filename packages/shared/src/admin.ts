// Contrato das rotas /api/admin (só para contas com `admin`): cadastro de usuários e partidas.
import { z } from "zod";
import type { VersaoAvatar } from "./avatar.js";
import { esquemaEmail, esquemaNome, esquemaSenha } from "./auth.js";
import type { StatusPartida, UsuarioResumoDto } from "./partidas.js";

export const esquemaIdUsuario = z.uuid({ error: "usuário inexistente" });

export const CriarUsuarioEntrada = z.strictObject({
  email: esquemaEmail,
  nome: esquemaNome,
  admin: z.boolean().default(false),
});
export type CriarUsuarioEntrada = z.input<typeof CriarUsuarioEntrada>;

// Só os campos alterados.
export const EditarUsuarioEntrada = z.strictObject({
  email: esquemaEmail.optional(),
  nome: esquemaNome.optional(),
  admin: z.boolean().optional(),
});
export type EditarUsuarioEntrada = z.infer<typeof EditarUsuarioEntrada>;

// Senha definida pelo administrador (as sessões do usuário são encerradas).
export const DefinirSenhaDoUsuarioEntrada = z.strictObject({ senha: esquemaSenha });
export type DefinirSenhaDoUsuarioEntrada = z.infer<typeof DefinirSenhaDoUsuarioEntrada>;

export interface UsuarioAdminDto {
  id: string;
  email: string;
  nome: string;
  admin: boolean;
  avatar: VersaoAvatar;
  // Já tem senha (ativou a conta pelo link ou o administrador a definiu).
  ativa: boolean;
  // Partidas de que participa ou participou (um usuário com partidas não pode ser apagado).
  partidas: number;
  criadoEm: string;
}

// Link de uso único para o próprio usuário definir a senha: de ativação se a conta ainda não tem
// senha, senão de redefinição.
export interface LinkSenhaDto {
  link: string;
  finalidade: "ativacao" | "redefinicao";
  expiraEm: string;
}

export interface PartidaAdminDto {
  id: string;
  nome: string;
  status: StatusPartida;
  anfitriao: UsuarioResumoDto;
  participantes: { usuarioId: string; nome: string; robo: boolean; avatar: VersaoAvatar }[];
  vencedor: UsuarioResumoDto | null;
  // Ações gravadas no log (-1 antes de iniciar).
  seq: number;
  criadaEm: string;
  iniciadaEm: string | null;
  encerradaEm: string | null;
}

// Localização de um IP pesquisada na DadosIpApi (tabela ips_pesquisados). Nula quando o IP ainda
// não tem pesquisa (ou a pesquisa está em curso). Coordenadas nulas: sem "Ver no Google Maps".
export interface LocalIpDto {
  cidade: string | null;
  pais: string | null;
  latitude: number | null;
  longitude: number | null;
}

// Situação de um IP na execução do botão "Pesquisar IPs sem pesquisa":
// esperando (na fila), pesquisando (consultando a API), gravado (dados salvos), aguardando (pedido
// aceito, o resultado vem pelo webhook), ignorado (já pesquisado ou em pesquisa por outro pedido) e
// erro (com o motivo em `erro`).
export type SituacaoItemPesquisaIp =
  "esperando" | "pesquisando" | "gravado" | "aguardando" | "ignorado" | "erro";

export interface ItemPesquisaIpDto {
  ip: string;
  situacao: SituacaoItemPesquisaIp;
  erro: string | null;
  local: LocalIpDto | null;
  // Última mudança de situação.
  atualizadoEm: string;
}

// Pesquisa dos IPs sem pesquisa (GET /api/admin/ips/pesquisa e POST /api/admin/ips/pesquisar).
export interface PesquisaIpsDto {
  // Falso sem DADOS_IP_URL no servidor: o botão fica desabilitado.
  habilitada: boolean;
  // IPs de log_usuarios, acessos_gravacoes e auditoria_seguranca ainda sem pesquisa.
  semPesquisa: number;
  // Execução pedida pelo botão (a última, ou a que está rodando); nula se não houve nenhuma desde
  // que o servidor subiu.
  execucao: ExecucaoPesquisaIpsDto | null;
}

export interface ExecucaoPesquisaIpsDto {
  emAndamento: boolean;
  iniciadaEm: string;
  terminadaEm: string | null;
  // Um item por IP, na ordem da pesquisa.
  itens: ItemPesquisaIpDto[];
}

// Log simples por jogador (GET /api/admin/usuarios/:id/log), do mais recente ao mais antigo.
// login: entrou no jogo (login ou link de senha); partida_criada: criou a partida;
// partida_iniciada: jogou (a partida começou com ele na mesa). `partida.id` é nulo se a partida
// foi apagada depois; o nome e os adversários ficam guardados no log.
export type TipoLogUsuario = "login" | "partida_criada" | "partida_iniciada";

export interface LogUsuarioDto {
  id: string;
  tipo: TipoLogUsuario;
  criadoEm: string;
  partida: { id: string | null; nome: string } | null;
  adversarios: { nome: string; robo: boolean }[];
  ip: string | null;
  local: LocalIpDto | null;
}

// Log de todos os jogadores (GET /api/admin/seguranca/usuarios?antes=<iso>, aba Segurança), do
// mais recente ao mais antigo, em páginas como os acessos negados.
export interface LogUsuarioAdminDto extends LogUsuarioDto {
  usuario: { id: string; nome: string };
}

export interface PaginaLogUsuariosDto {
  linhas: LogUsuarioAdminDto[];
  // Valor de `antes` para a próxima página; nulo quando acabou.
  proximo: string | null;
}

// Acessos negados (GET /api/admin/seguranca?antes=<iso>), do mais recente ao mais antigo:
// respostas 401/403/429 da API (canal http) e recusas de conexão e de sessão do socket.
export type CanalAcessoNegado = "http" | "socket";

export interface AcessoNegadoDto {
  id: string;
  canal: CanalAcessoNegado;
  // Status HTTP; nulo no socket.
  status: number | null;
  codigo: string;
  usuario: { id: string | null; nome: string } | null;
  ip: string | null;
  local: LocalIpDto | null;
  metodo: string | null;
  // Caminho da requisição ou, no socket, o nome do evento.
  caminho: string | null;
  userAgent: string | null;
  detalhes: string | null;
  criadoEm: string;
}

export interface PaginaAcessosNegadosDto {
  linhas: AcessoNegadoDto[];
  // Valor de `antes` para a próxima página; nulo quando acabou.
  proximo: string | null;
}
