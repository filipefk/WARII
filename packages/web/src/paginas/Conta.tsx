// Conta do usuário: trocar o nome, o avatar e a senha e encerrar as sessões em todos os dispositivos.
import { NOME_MAX, TrocarNomeEntrada, TrocarSenhaEntrada } from "@warii/shared";
import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { apiAuth } from "../api/auth";
import { mensagemDoErro } from "../api/cliente";
import { Aviso, Botao, Campo, Cartao, TituloDaTela } from "../componentes/basicos";
import { NomeComAvatar } from "../componentes/Avatar";
import { EscolherAvatar } from "../componentes/EscolherAvatar";
import { Confirmar } from "../componentes/JanelaPopup";
import { useSessao } from "../stores/sessao";

function TrocarSenha() {
  const [senhaAtual, setSenhaAtual] = useState("");
  const [novaSenha, setNovaSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const aoEnviar = (e: FormEvent) => {
    e.preventDefault();
    setSucesso(false);
    if (novaSenha !== confirmacao) {
      setErro("as senhas novas não conferem");
      return;
    }
    const entrada = TrocarSenhaEntrada.safeParse({ senhaAtual, novaSenha });
    if (!entrada.success) {
      setErro(entrada.error.issues[0]?.message ?? "dados inválidos");
      return;
    }
    setErro(null);
    setEnviando(true);
    apiAuth
      .trocarSenha(entrada.data)
      .then(() => {
        setSucesso(true);
        setSenhaAtual("");
        setNovaSenha("");
        setConfirmacao("");
      })
      .catch((falha: unknown) => setErro(mensagemDoErro(falha)))
      .finally(() => setEnviando(false));
  };

  return (
    <Cartao titulo="Trocar senha">
      <form onSubmit={aoEnviar} className="max-w-sm space-y-espaco-7" noValidate>
        <Campo
          rotulo="Senha atual"
          type="password"
          autoComplete="current-password"
          value={senhaAtual}
          onChange={(e) => setSenhaAtual(e.target.value)}
        />
        <Campo
          rotulo="Nova senha"
          type="password"
          autoComplete="new-password"
          value={novaSenha}
          onChange={(e) => setNovaSenha(e.target.value)}
        />
        <Campo
          rotulo="Repita a nova senha"
          type="password"
          autoComplete="new-password"
          value={confirmacao}
          onChange={(e) => setConfirmacao(e.target.value)}
        />
        {erro && <Aviso>{erro}</Aviso>}
        {sucesso && (
          <Aviso tipo="sucesso">Senha trocada. As outras sessões foram encerradas.</Aviso>
        )}
        <Botao type="submit" ocupado={enviando}>
          Trocar senha
        </Botao>
      </form>
    </Cartao>
  );
}

function TrocarNome() {
  const usuario = useSessao((s) => s.usuario);
  const gravarNome = useSessao((s) => s.gravarNome);
  const [nome, setNome] = useState(usuario?.nome ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const aoEnviar = (e: FormEvent) => {
    e.preventDefault();
    setSucesso(false);
    const entrada = TrocarNomeEntrada.safeParse({ nome });
    if (!entrada.success) {
      setErro(entrada.error.issues[0]?.message ?? "dados inválidos");
      return;
    }
    setErro(null);
    setEnviando(true);
    apiAuth
      .trocarNome(entrada.data)
      .then((r) => {
        gravarNome(r.nome);
        setNome(r.nome);
        setSucesso(true);
      })
      .catch((falha: unknown) => setErro(mensagemDoErro(falha)))
      .finally(() => setEnviando(false));
  };

  return (
    <Cartao titulo="Nome no jogo">
      <form onSubmit={aoEnviar} className="max-w-sm space-y-espaco-7" noValidate>
        <Campo
          rotulo="Nome"
          autoComplete="nickname"
          maxLength={NOME_MAX}
          value={nome}
          onChange={(e) => setNome(e.target.value)}
        />
        {erro && <Aviso>{erro}</Aviso>}
        {sucesso && <Aviso tipo="sucesso">Nome trocado.</Aviso>}
        <Botao type="submit" ocupado={enviando} disabled={nome.trim() === usuario?.nome}>
          Trocar nome
        </Botao>
      </form>
    </Cartao>
  );
}

function FotoDoAvatar() {
  const usuario = useSessao((s) => s.usuario);
  const gravarAvatar = useSessao((s) => s.gravarAvatar);
  if (!usuario) return null;
  return (
    <Cartao titulo="Avatar">
      <EscolherAvatar
        usuarioId={usuario.id}
        avatar={usuario.avatar}
        enviar={async (imagem) => gravarAvatar((await apiAuth.definirAvatar(imagem)).avatar)}
        remover={async () => gravarAvatar((await apiAuth.removerAvatar()).avatar)}
      />
    </Cartao>
  );
}

function SairDeTodas() {
  const sairDeTodas = useSessao((s) => s.sairDeTodas);
  const navegar = useNavigate();
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);

  const sair = () => {
    setEnviando(true);
    sairDeTodas()
      .then(() => navegar("/entrar", { replace: true }))
      .catch((falha: unknown) => {
        setErro(mensagemDoErro(falha));
        setEnviando(false);
      });
  };

  return (
    <Cartao titulo="Sessões">
      <p className="mb-espaco-5">
        Esqueceu a conta aberta em outro computador? Encerre todas as sessões de uma vez.
      </p>
      {erro && (
        <div className="mb-espaco-5">
          <Aviso>{erro}</Aviso>
        </div>
      )}
      <Botao ocupado={enviando} onClick={() => setConfirmando(true)}>
        Sair de todos os dispositivos
      </Botao>
      {confirmando && (
        <Confirmar
          titulo="Sair de todos os dispositivos"
          rotulo="Sair de todos"
          acao={sair}
          onFechar={() => setConfirmando(false)}
        >
          A sessão é encerrada em todos os dispositivos, inclusive neste.
        </Confirmar>
      )}
    </Cartao>
  );
}

export function Conta() {
  const usuario = useSessao((s) => s.usuario);
  return (
    <div className="space-y-espaco-8">
      <TituloDaTela
        titulo={
          usuario ? (
            <NomeComAvatar
              usuarioId={usuario.id}
              avatar={usuario.avatar}
              nome={usuario.nome}
              tamanho={32}
            />
          ) : undefined
        }
        apoio={usuario?.email}
      />
      <TrocarNome />
      <FotoDoAvatar />
      <TrocarSenha />
      <SairDeTodas />
    </div>
  );
}
