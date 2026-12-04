// Moldura das telas de administração: título e abas (Usuários, Partidas, Gravações), mais peças
// comuns.
import { NavLink, Outlet } from "react-router";
import { TituloDaTela } from "../../componentes/basicos";

const classeAba = ({ isActive }: { isActive: boolean }) => `botao ${isActive ? "ativo" : ""}`;

export function Admin() {
  return (
    <div className="space-y-espaco-8">
      <div className="flex flex-wrap items-end justify-between gap-espaco-5">
        <TituloDaTela
          titulo="Administração"
          apoio="Contas e log dos jogadores, todas as partidas e as gravações."
        />
        <nav className="flex gap-espaco-2" aria-label="Administração">
          <NavLink to="/admin/usuarios" className={classeAba}>
            Usuários
          </NavLink>
          <NavLink to="/admin/partidas" className={classeAba}>
            Partidas
          </NavLink>
          <NavLink to="/admin/gravacoes" className={classeAba}>
            Gravações
          </NavLink>
        </nav>
      </div>
      <Outlet />
    </div>
  );
}

export const formatoData = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
});
