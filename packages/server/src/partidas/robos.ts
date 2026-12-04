// Grupo fixo de contas-robô: jogadores controlados pelo servidor (tempoReal/robos.ts). São linhas
// comuns de `usuarios` (as FKs, o log e o vencedor funcionam igual), com `robo = true`, sem senha.
// Criadas sob demanda, na primeira vez que um anfitrião adiciona um robô.
//
// O nome mostrado não é o da conta: a cada robô adicionado numa sala de espera, um nome é sorteado
// de `nomes-robos.txt` (raiz do repositório; um por linha, vazias e repetidas ignoradas), sem
// repetir o de outro robô da mesma partida, e fica em `participantes.nome_robo`.
import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NOME_MAX, NOME_MIN } from "@warii/shared";
import { asc, eq } from "drizzle-orm";
import { DOMINIO_ROBOS } from "../auth/contas.js";
import type { Executor } from "../db/index.js";
import { usuarios } from "../db/schema.js";

const NOMES = ["Robô Alfa", "Robô Bravo", "Robô Charlie", "Robô Delta", "Robô Eco"] as const;

export const CONTAS_ROBO = NOMES.map((nome, i) => ({
  email: `robo${i + 1}${DOMINIO_ROBOS}`,
  nome,
  robo: true,
}));

// Ids dos robôs, na ordem do grupo.
export async function garantirRobos(executor: Executor): Promise<string[]> {
  await executor
    .insert(usuarios)
    .values(CONTAS_ROBO)
    .onConflictDoNothing({ target: usuarios.email });
  const linhas = await executor
    .select({ id: usuarios.id })
    .from(usuarios)
    .where(eq(usuarios.robo, true))
    .orderBy(asc(usuarios.email));
  return linhas.map((l) => l.id);
}

export async function ehRobo(executor: Executor, usuarioId: string): Promise<boolean> {
  const [linha] = await executor
    .select({ robo: usuarios.robo })
    .from(usuarios)
    .where(eq(usuarios.id, usuarioId));
  return linha?.robo === true;
}

// O servidor roda de packages/server (dev, testes e a imagem de produção, que copia o arquivo
// para a raiz do app).
const ARQUIVO_NOMES = resolve(process.cwd(), "../../nomes-robos.txt");

// Nomes do arquivo, sem linhas vazias nem repetidos. Lança se algum não cabe nas regras de nome.
export function lerNomesDosRobos(texto: string): string[] {
  const nomes = new Set<string>();
  for (const linha of texto.split(/\r?\n/)) {
    const nome = linha.trim();
    if (nome === "") continue;
    if (nome.length < NOME_MIN || nome.length > NOME_MAX) {
      throw new Error(`nome de robô "${nome}" fora do tamanho (${NOME_MIN} a ${NOME_MAX})`);
    }
    nomes.add(nome);
  }
  return [...nomes];
}

// Nomes bastantes para encher uma mesa de robôs (todos menos o anfitrião).
export const MINIMO_NOMES_DE_ROBOS = CONTAS_ROBO.length;

let carregados: string[] | null = null;

export function nomesDosRobos(): string[] {
  carregados ??= lerNomesDosRobos(readFileSync(ARQUIVO_NOMES, "utf8"));
  return carregados;
}

// Sorteia um nome que nenhum outro robô da partida tem (null se todos já estão em uso).
export function sortearNomeDeRobo(emUso: ReadonlySet<string>): string | null {
  const livres = nomesDosRobos().filter((n) => !emUso.has(n));
  return livres.length === 0 ? null : (livres[randomInt(livres.length)] ?? null);
}
