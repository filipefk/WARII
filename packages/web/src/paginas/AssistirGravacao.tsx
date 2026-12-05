// Gravação de uma partida (/tabuleiro/:id), pública: qualquer pessoa com o link assiste, mesmo sem
// conta. Carrega a geografia e a reprodução (GET /api/gravacoes/:id) e entrega ao tocador. O
// parâmetro `?j=N` da URL começa a reprodução na jogada N (inválido ou ausente: do começo).
import type { ReproducaoDto } from "@warii/shared";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { ErroDaApi, mensagemDoErro } from "../api/cliente";
import { apiGravacoes } from "../api/gravacoes";
import { Aviso, Carregando, Cartao } from "../componentes/basicos";
import { TocadorDeGravacao } from "../componentes/jogo/TocadorDeGravacao";
import { useGeografia } from "../mapa/useGeografia";

export function AssistirGravacao() {
  const { id = "" } = useParams();
  const [busca] = useSearchParams();
  const jogadaInicial = lerJogada(busca.get("j"));
  const { geografia, erro: erroGeografia } = useGeografia();
  // Resultado do pedido, com o id a que se refere (outro id = carregando de novo).
  const [carregada, setCarregada] = useState<{
    id: string;
    reproducao: ReproducaoDto | null;
    erro: string | null;
  } | null>(null);

  useEffect(() => {
    let ativo = true;
    apiGravacoes.reproducao(id).then(
      (reproducao) => {
        if (ativo) setCarregada({ id, reproducao, erro: null });
      },
      (e: unknown) => {
        if (!ativo) return;
        const erro =
          e instanceof ErroDaApi && e.status === 404
            ? "Gravação não encontrada. O link pode estar errado ou a gravação foi apagada."
            : mensagemDoErro(e);
        setCarregada({ id, reproducao: null, erro });
      },
    );
    return () => {
      ativo = false;
    };
  }, [id]);

  const atual = carregada?.id === id ? carregada : null;
  const reproducao = atual?.reproducao ?? null;
  const erro = atual?.erro ?? null;
  const falha = erro ?? erroGeografia;
  if (falha) {
    return (
      <div className="mx-auto max-w-xl">
        <Cartao titulo="Gravação">
          <Aviso>{falha}</Aviso>
          <p className="mt-espaco-5">
            <Link to="/tabuleiro" className="link">
              Ver o tabuleiro
            </Link>
          </p>
        </Cartao>
      </div>
    );
  }
  if (!reproducao || !geografia) return <Carregando texto="Carregando a gravação…" />;
  return (
    <TocadorDeGravacao
      key={reproducao.id}
      reproducao={reproducao}
      geografia={geografia}
      jogadaInicial={jogadaInicial}
    />
  );
}

function lerJogada(valor: string | null): number {
  if (valor === null || !/^\d+$/.test(valor.trim())) return 0;
  return Number(valor.trim());
}
