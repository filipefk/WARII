// Tabelas do banco (Drizzle ORM).
// Fluxo: editar este arquivo → `pnpm --filter @warii/server db:generate` → reiniciar o servidor,
// que aplica as migrations novas sozinho ao subir.
import type { Acao, CorId, EstadoPartida, Parametros, Sorteio } from "@warii/engine";
import type { StatusPartida } from "@warii/shared";
import { sql } from "drizzle-orm";
import type { AcaoCriacao } from "../partidas/inicio.js";
import {
  boolean,
  check,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// citext (extensão criada na migration 0000): compara sem diferenciar maiúsculas/minúsculas.
const citext = customType<{ data: string }>({
  dataType: () => "citext",
});

const bytea = customType<{ data: Buffer }>({
  dataType: () => "bytea",
});

const instante = (nome: string) => timestamp(nome, { withTimezone: true, mode: "date" });

export const usuarios = pgTable("usuarios", {
  id: uuid("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  email: citext("email").notNull().unique(),
  // Apelido exibido no jogo.
  nome: text("nome").notNull(),
  // Nulo até o usuário ativar a conta pelo link gerado pelo administrador.
  senhaHash: text("senha_hash"),
  // Acesso às telas de administração (contas e partidas). O primeiro administrador é o seed da
  // migration 0001 (admin@warii.local, com senha fixa: trocar depois do primeiro login).
  admin: boolean("admin").notNull().default(false),
  // Jogador controlado pelo servidor (tempoReal/robos.ts). Nunca tem senha nem sessão; o grupo
  // fixo de robôs é criado sob demanda (partidas/robos.ts).
  robo: boolean("robo").notNull().default(false),
  // Versão do avatar enviado (tabela avatares); nulo = sem avatar (o front desenha um padrão).
  // Entra na URL da imagem (?v=), que pode então ficar em cache para sempre.
  avatarVersao: integer("avatar_versao"),
  criadoEm: instante("criado_em").notNull().defaultNow(),
  atualizadoEm: instante("atualizado_em").notNull().defaultNow(),
});

// Foto do avatar (já reduzida pelo front: quadrada, pequena). Fica fora de `usuarios` para as
// consultas comuns não carregarem a imagem.
export const avatares = pgTable("avatares", {
  usuarioId: uuid("usuario_id")
    .primaryKey()
    .references(() => usuarios.id, { onDelete: "cascade" }),
  tipo: text("tipo").notNull(),
  imagem: bytea("imagem").notNull(),
  atualizadoEm: instante("atualizado_em").notNull().defaultNow(),
});

// Sessões de login. O token fica só no cookie; aqui vai o HMAC dele (ver auth/tokens.ts).
export const sessoes = pgTable(
  "sessoes",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    usuarioId: uuid("usuario_id")
      .notNull()
      .references(() => usuarios.id, { onDelete: "cascade" }),
    tokenHash: bytea("token_hash").notNull().unique(),
    criadaEm: instante("criada_em").notNull().defaultNow(),
    expiraEm: instante("expira_em").notNull(),
    ultimoUsoEm: instante("ultimo_uso_em").notNull().defaultNow(),
    revogadaEm: instante("revogada_em"),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (tabela) => [index("sessoes_usuario_id_idx").on(tabela.usuarioId)],
);

export const FINALIDADES_TOKEN_SENHA = ["ativacao", "redefinicao"] as const;
export type FinalidadeTokenSenha = (typeof FINALIDADES_TOKEN_SENHA)[number];

// Links de uso único para ativar a conta ou redefinir a senha (gerados pela CLI).
export const tokensSenha = pgTable(
  "tokens_senha",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    usuarioId: uuid("usuario_id")
      .notNull()
      .references(() => usuarios.id, { onDelete: "cascade" }),
    tokenHash: bytea("token_hash").notNull().unique(),
    finalidade: text("finalidade", { enum: FINALIDADES_TOKEN_SENHA }).notNull(),
    criadoEm: instante("criado_em").notNull().defaultNow(),
    expiraEm: instante("expira_em").notNull(),
    usadoEm: instante("usado_em"),
  },
  (tabela) => [
    index("tokens_senha_usuario_id_idx").on(tabela.usuarioId),
    check(
      "tokens_senha_finalidade_check",
      sql`${tabela.finalidade} in ('ativacao', 'redefinicao')`,
    ),
  ],
);

// Só imports de tipo de @warii/*: o drizzle-kit carrega este arquivo sozinho, fora do tsx.
const STATUS_PARTIDA = [
  "aguardando",
  "em_andamento",
  "encerrada",
  "cancelada",
] as const satisfies readonly StatusPartida[];

// Partidas. O estado do jogo não fica aqui: está no log (acoes_partida) e nos snapshots.
export const partidas = pgTable(
  "partidas",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    nome: text("nome").notNull(),
    anfitriaoId: uuid("anfitriao_id")
      .notNull()
      .references(() => usuarios.id),
    status: text("status", { enum: STATUS_PARTIDA }).notNull().default("aguardando"),
    // Parâmetros completos (WARII.md §13.4), configurados pelo anfitrião antes de iniciar.
    parametros: jsonb("parametros").$type<Parametros>().notNull(),
    // Token do convite, guardado em claro para o anfitrião rever o link (só dá entrada numa sala
    // de espera). Nulo depois de iniciar ou cancelar.
    convite: text("convite").unique(),
    // Pública: aparece na tela de partidas de todos enquanto aguarda e qualquer um entra sem convite.
    publica: boolean("publica").notNull().default(false),
    // Número da última ação gravada no log (-1 antes de iniciar). Controle de concorrência.
    seq: integer("seq").notNull().default(-1),
    vencedorId: uuid("vencedor_id").references(() => usuarios.id),
    criadaEm: instante("criada_em").notNull().defaultNow(),
    iniciadaEm: instante("iniciada_em"),
    encerradaEm: instante("encerrada_em"),
    atualizadaEm: instante("atualizada_em").notNull().defaultNow(),
  },
  (tabela) => [
    index("partidas_anfitriao_id_idx").on(tabela.anfitriaoId),
    check(
      "partidas_status_check",
      sql`${tabela.status} in ('aguardando', 'em_andamento', 'encerrada', 'cancelada')`,
    ),
  ],
);

export const participantes = pgTable(
  "participantes",
  {
    partidaId: uuid("partida_id")
      .notNull()
      .references(() => partidas.id),
    usuarioId: uuid("usuario_id")
      .notNull()
      .references(() => usuarios.id),
    // Cor escolhida no lobby (ids de IDS_CORES do engine; o check abaixo garante no banco).
    cor: text("cor").$type<CorId>(),
    // Posição na mesa, sorteada ao iniciar (0 = primeiro da ordem).
    assento: integer("assento"),
    // Robô: nome sorteado ao entrar na sala de espera (partidas/robos.ts), que vale nesta partida
    // no lugar do nome da conta. Nulo para humanos (e robôs das partidas antigas).
    nomeRobo: text("nome_robo"),
    entrouEm: instante("entrou_em").notNull().defaultNow(),
  },
  (tabela) => [
    primaryKey({ columns: [tabela.partidaId, tabela.usuarioId] }),
    unique("participantes_partida_cor_unq").on(tabela.partidaId, tabela.cor),
    unique("participantes_partida_assento_unq").on(tabela.partidaId, tabela.assento),
    index("participantes_usuario_id_idx").on(tabela.usuarioId),
    check(
      "participantes_cor_check",
      sql`${tabela.cor} in ('branco', 'vermelho', 'azul', 'preto', 'verde', 'amarelo')`,
    ),
  ],
);

// Nome do jogador numa partida: o sorteado, para robô (participantes.nome_robo); senão, o da conta.
// Para selects com `participantes` junto de `usuarios`.
export const nomeNaPartida = sql<string>`coalesce(${participantes.nomeRobo}, ${usuarios.nome})`;

// Log da partida, só de inclusão (um trigger recusa UPDATE e DELETE; migration 0003).
// seq 0 é a criação da partida; os sorteios gravados permitem repetir cada ação (replay).
export const acoesPartida = pgTable(
  "acoes_partida",
  {
    partidaId: uuid("partida_id")
      .notNull()
      .references(() => partidas.id),
    seq: integer("seq").notNull(),
    // Quem enviou a ação; nulo quando é do sistema (ex.: a criação).
    usuarioId: uuid("usuario_id").references(() => usuarios.id),
    tipo: text("tipo").notNull(),
    // seq 0: AcaoCriacao; as demais: a Acao do engine enviada pelo jogador.
    acao: jsonb("acao").$type<AcaoCriacao | Acao>().notNull(),
    sorteios: jsonb("sorteios").$type<Sorteio[]>().notNull(),
    criadaEm: instante("criada_em").notNull().defaultNow(),
  },
  (tabela) => [primaryKey({ columns: [tabela.partidaId, tabela.seq] })],
);

// Estado completo da partida depois da ação `seq` (atalho para não repetir o log inteiro).
export const snapshots = pgTable(
  "snapshots",
  {
    partidaId: uuid("partida_id")
      .notNull()
      .references(() => partidas.id),
    seq: integer("seq").notNull(),
    estado: jsonb("estado").$type<EstadoPartida>().notNull(),
    criadoEm: instante("criado_em").notNull().defaultNow(),
  },
  (tabela) => [primaryKey({ columns: [tabela.partidaId, tabela.seq] })],
);

export const TIPOS_LOG_USUARIO = ["login", "partida_criada", "partida_iniciada"] as const;
export type TipoLogUsuario = (typeof TIPOS_LOG_USUARIO)[number];

// Log simples por jogador, visto pelo administrador (admin/log.ts): quando entrou (cada sessão
// criada, pelo login ou pelo link de senha), quando criou uma partida e quando jogou (uma linha
// por jogador humano ao iniciar a partida, com os adversários). Nome da partida e adversários
// ficam copiados aqui: a linha continua legível mesmo se a partida for apagada.
export const logUsuarios = pgTable(
  "log_usuarios",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    usuarioId: uuid("usuario_id")
      .notNull()
      .references(() => usuarios.id, { onDelete: "cascade" }),
    tipo: text("tipo", { enum: TIPOS_LOG_USUARIO }).notNull(),
    partidaId: uuid("partida_id").references(() => partidas.id, { onDelete: "set null" }),
    partidaNome: text("partida_nome"),
    adversarios: jsonb("adversarios").$type<{ nome: string; robo: boolean }[]>(),
    ip: text("ip"),
    criadoEm: instante("criado_em").notNull().defaultNow(),
  },
  (tabela) => [
    index("log_usuarios_usuario_criado_idx").on(tabela.usuarioId, tabela.criadoEm),
    check(
      "log_usuarios_tipo_check",
      sql`${tabela.tipo} in ('login', 'partida_criada', 'partida_iniciada')`,
    ),
  ],
);

// Gravações de um trecho da partida (gravacoes/): só o intervalo do log, de seq_inicio (exclusive,
// o estado de onde a reprodução parte) a seq_fim. A reprodução repete o log nesse intervalo e mostra
// a visão de quem gravou. O id é o segredo do link público (/tabuleiro/:id).
export const gravacoes = pgTable(
  "gravacoes",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    partidaId: uuid("partida_id")
      .notNull()
      .references(() => partidas.id, { onDelete: "cascade" }),
    usuarioId: uuid("usuario_id")
      .notNull()
      .references(() => usuarios.id, { onDelete: "cascade" }),
    seqInicio: integer("seq_inicio").notNull(),
    // Nulo enquanto grava.
    seqFim: integer("seq_fim"),
    criadaEm: instante("criada_em").notNull().defaultNow(),
    encerradaEm: instante("encerrada_em"),
  },
  (tabela) => [
    index("gravacoes_partida_id_idx").on(tabela.partidaId),
    // Uma gravação ativa por partida.
    uniqueIndex("gravacoes_ativa_unq")
      .on(tabela.partidaId)
      .where(sql`${tabela.seqFim} is null`),
  ],
);

// Quem assistiu cada gravação pelo link público (gravacoes/gravacoes.ts): um registro por IP a cada
// JANELA_ACESSO_GRAVACAO (o mesmo IP dentro da janela não grava de novo). Vai junto com a gravação.
export const acessosGravacoes = pgTable(
  "acessos_gravacoes",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    gravacaoId: uuid("gravacao_id")
      .notNull()
      .references(() => gravacoes.id, { onDelete: "cascade" }),
    ip: text("ip").notNull(),
    criadoEm: instante("criado_em").notNull().defaultNow(),
  },
  (tabela) => [
    index("acessos_gravacoes_gravacao_ip_criado_idx").on(
      tabela.gravacaoId,
      tabela.ip,
      tabela.criadoEm,
    ),
  ],
);

export const CANAIS_AUDITORIA = ["http", "socket"] as const;
export type CanalAuditoria = (typeof CANAIS_AUDITORIA)[number];

// Acessos negados (auditoriaSeguranca.ts): respostas 401/403/429 da API e recusas de conexão e de
// sessão do socket. Só de leitura para o administrador (/admin/seguranca); nada apaga as linhas.
// O nome do usuário fica copiado: a linha continua legível se a conta for apagada.
export const auditoriaSeguranca = pgTable(
  "auditoria_seguranca",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    canal: text("canal", { enum: CANAIS_AUDITORIA }).notNull(),
    // Status HTTP (401, 403 ou 429); nulo no socket.
    status: integer("status"),
    codigo: text("codigo").notNull(),
    usuarioId: uuid("usuario_id").references(() => usuarios.id, { onDelete: "set null" }),
    usuarioNome: text("usuario_nome"),
    ip: text("ip"),
    metodo: text("metodo"),
    // Caminho da requisição (sem a query string) ou, no socket, o nome do evento.
    caminho: text("caminho"),
    userAgent: text("user_agent"),
    detalhes: text("detalhes"),
    criadoEm: instante("criado_em").notNull().defaultNow(),
  },
  (tabela) => [
    index("auditoria_seguranca_criado_idx").on(tabela.criadoEm),
    check("auditoria_seguranca_canal_check", sql`${tabela.canal} in ('http', 'socket')`),
  ],
);

// Valores que o próprio servidor gera e guarda (chave → valor), como o segredo do webhook da
// DadosIpApi (dadosIp/segredo.ts).
export const configuracoesServidor = pgTable("configuracoes_servidor", {
  chave: text("chave").primaryKey(),
  valor: text("valor").notNull(),
  atualizadoEm: instante("atualizado_em").notNull().defaultNow(),
});

export const SITUACOES_PESQUISA_IP = ["pendente", "concluida"] as const;
export type SituacaoPesquisaIp = (typeof SITUACOES_PESQUISA_IP)[number];

// Dados públicos de cada IP das tabelas log_usuarios, acessos_gravacoes e auditoria_seguranca,
// pesquisados na DadosIpApi (dadosIp/). Uma linha por IP, com o texto exato gravado nessas tabelas
// (o join é por ele). Só existe enquanto a pesquisa está em curso (`pendente`) ou depois que deu
// certo (`concluida`); uma falha apaga a linha e o IP volta a ficar sem pesquisa.
export const ipsPesquisados = pgTable(
  "ips_pesquisados",
  {
    ip: text("ip").primaryKey(),
    situacao: text("situacao", { enum: SITUACOES_PESQUISA_IP }).notNull(),
    // Id da consulta na DadosIpApi: o webhook e o GET da consulta acham a linha por ele.
    consultaId: uuid("consulta_id"),
    solicitadoEm: instante("solicitado_em").notNull().defaultNow(),
    concluidoEm: instante("concluido_em"),
    cidade: text("cidade"),
    pais: text("pais"),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    // O `resultado` completo da consulta (ResponseDadosIp da DadosIpApi).
    pesquisaIp: jsonb("pesquisa_ip").$type<Record<string, unknown>>(),
  },
  (tabela) => [
    index("ips_pesquisados_consulta_idx").on(tabela.consultaId),
    check("ips_pesquisados_situacao_check", sql`${tabela.situacao} in ('pendente', 'concluida')`),
  ],
);
