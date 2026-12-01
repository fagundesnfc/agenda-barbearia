import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useBarbearia } from '../../contexts/BarbeariaContext';
import { Carregando } from '../../components/ui';

export function PainelLayout() {
  const { usuario, sair } = useAuth();
  const { carregando, vinculos, barbearia, ehDono, meuProfissionalId, trocar } = useBarbearia();
  const local = useLocation();
  const criando = local.pathname.endsWith('/nova-barbearia');

  if (carregando) return <Carregando />;
  if (!barbearia && !criando) return <Navigate to="/painel/nova-barbearia" replace />;

  const itens = ehDono
    ? [
        { para: 'agenda', icone: '📅', rotulo: 'Agenda' },
        { para: 'profissionais', icone: '💈', rotulo: 'Profissionais' },
        { para: 'servicos', icone: '✂️', rotulo: 'Serviços' },
        { para: 'equipe', icone: '👥', rotulo: 'Equipe' },
        { para: 'configuracoes', icone: '⚙️', rotulo: 'Ajustes' },
      ]
    : [
        { para: 'agenda', icone: '📅', rotulo: 'Minha agenda' },
        ...(meuProfissionalId ? [{ para: 'folgas', icone: '🏖️', rotulo: 'Folgas' }] : []),
      ];

  return (
    <div className="painel">
      <header className="topo">
        <div className="container container-largo linha-entre">
          {vinculos.length > 1 ? (
            <select
              aria-label="Barbearia"
              value={barbearia?.id ?? ''}
              onChange={(e) => trocar(e.target.value)}
            >
              {vinculos.map((v) => (
                <option key={v.barbearia_id} value={v.barbearia_id}>{v.barbearias.nome}</option>
              ))}
            </select>
          ) : (
            <strong className="cresce" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              💈 {barbearia?.nome ?? 'Nova barbearia'}
            </strong>
          )}
          <details style={{ position: 'relative' }}>
            <summary className="btn btn-fantasma btn-pequeno" style={{ listStyle: 'none' }} aria-label="Conta">👤</summary>
            <div className="card" style={{ position: 'absolute', right: 0, top: 44, minWidth: 220, zIndex: 20 }}>
              <small className="suave">{usuario?.email}</small>
              <div className="pilha" style={{ marginTop: 8 }}>
                {barbearia && (
                  <a className="btn btn-pequeno" href={`${import.meta.env.BASE_URL}b/${barbearia.slug}`} target="_blank" rel="noreferrer">
                    Ver página pública
                  </a>
                )}
                {!criando && (
                  <NavLink className="btn btn-pequeno" to="/painel/nova-barbearia">+ Outra barbearia</NavLink>
                )}
                <button className="btn btn-pequeno btn-perigo" onClick={() => sair()}>Sair</button>
              </div>
            </div>
          </details>
        </div>
      </header>

      {barbearia && (
        <nav className="nav-inferior" aria-label="Menu">
          {itens.map((i) => (
            <NavLink key={i.para} to={`/painel/${i.para}`}>
              <span className="icone" aria-hidden="true">{i.icone}</span>
              {i.rotulo}
            </NavLink>
          ))}
        </nav>
      )}

      <main className="container container-largo">
        <Outlet />
      </main>
    </div>
  );
}

/** Bloqueia páginas exclusivas do dono. */
export function SoDono({ children }: { children: React.ReactNode }) {
  const { ehDono } = useBarbearia();
  if (!ehDono) return <Navigate to="/painel/agenda" replace />;
  return <>{children}</>;
}
