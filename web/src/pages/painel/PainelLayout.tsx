import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useBarbearia } from '../../contexts/BarbeariaContext';
import { Carregando } from '../../components/ui';
import { useAssinatura } from '../../lib/consultas';
import { situacaoAssinatura } from '../../lib/assinatura';

export function PainelLayout() {
  const { usuario, sair } = useAuth();
  const { carregando, vinculos, barbearia, ehDono, meuProfissionalId, trocar } = useBarbearia();
  const local = useLocation();
  const criando = local.pathname.endsWith('/nova-barbearia');
  const naAssinatura = local.pathname.endsWith('/assinatura');
  const assinatura = useAssinatura(barbearia?.id);
  const situacao = situacaoAssinatura(assinatura.data);

  if (carregando) return <Carregando />;
  if (!barbearia && !criando) return <Navigate to="/painel/nova-barbearia" replace />;
  // assinatura vencida: painel pausado, só a tela de Assinatura fica aberta
  if (barbearia && !criando && !naAssinatura && situacao.bloqueada) {
    return <Navigate to="/painel/assinatura" replace />;
  }

  const itens = itensDoMenu(ehDono, meuProfissionalId);
  const temMais = itens.some((i) => !i.principal);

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
            <NavLink key={i.para} to={`/painel/${i.para}`} className={i.principal ? undefined : 'so-desktop'}>
              <span className="icone" aria-hidden="true">{i.icone}</span>
              {i.rotulo}
            </NavLink>
          ))}
          {temMais && (
            <NavLink to="/painel/mais" className="so-mobile">
              <span className="icone" aria-hidden="true">☰</span>
              Mais
            </NavLink>
          )}
        </nav>
      )}

      <main className="container container-largo">
        {ehDono && situacao.avisar && !naAssinatura && (
          <div className="alerta alerta-aviso linha-entre" style={{ marginBottom: 12 }}>
            <span>
              {assinatura.data?.status === 'atrasada' ? 'Mensalidade em atraso. ' : 'Assinatura pendente. '}
              Painel liberado por mais {situacao.diasRestantes} dia{situacao.diasRestantes === 1 ? '' : 's'}.
            </span>
            <NavLink to="/painel/assinatura" className="btn btn-pequeno">Pagar</NavLink>
          </div>
        )}
        <Outlet />
      </main>
    </div>
  );
}

export interface ItemMenu {
  para: string;
  icone: string;
  rotulo: string;
  /** aparece na barra de baixo do celular; os outros ficam em "Mais" */
  principal: boolean;
}

export function itensDoMenu(ehDono: boolean, meuProfissionalId: string | null): ItemMenu[] {
  if (ehDono) {
    return [
      { para: 'inicio', icone: '🏠', rotulo: 'Início', principal: true },
      { para: 'agenda', icone: '📅', rotulo: 'Agenda', principal: true },
      { para: 'fila', icone: '🚶', rotulo: 'Fila', principal: true },
      { para: 'clientes', icone: '🙋', rotulo: 'Clientes', principal: true },
      { para: 'financeiro', icone: '💰', rotulo: 'Financeiro', principal: false },
      { para: 'relatorios', icone: '📊', rotulo: 'Relatórios', principal: false },
      { para: 'comissoes', icone: '🧾', rotulo: 'Comissões', principal: false },
      { para: 'planos', icone: '🎟️', rotulo: 'Planos', principal: false },
      { para: 'avaliacoes', icone: '⭐', rotulo: 'Avaliações', principal: false },
      { para: 'profissionais', icone: '💈', rotulo: 'Profissionais', principal: false },
      { para: 'servicos', icone: '✂️', rotulo: 'Serviços', principal: false },
      { para: 'equipe', icone: '👥', rotulo: 'Equipe', principal: false },
      { para: 'configuracoes', icone: '⚙️', rotulo: 'Ajustes', principal: false },
      { para: 'assinatura', icone: '💳', rotulo: 'Assinatura', principal: false },
    ];
  }
  return [
    { para: 'agenda', icone: '📅', rotulo: 'Minha agenda', principal: true },
    { para: 'fila', icone: '🚶', rotulo: 'Fila', principal: true },
    { para: 'clientes', icone: '🙋', rotulo: 'Clientes', principal: true },
    ...(meuProfissionalId
      ? [
          { para: 'comissoes', icone: '🧾', rotulo: 'Comissões', principal: true },
          { para: 'folgas', icone: '🏖️', rotulo: 'Folgas', principal: false },
          { para: 'avaliacoes', icone: '⭐', rotulo: 'Avaliações', principal: false },
        ]
      : []),
    { para: 'planos', icone: '🎟️', rotulo: 'Planos', principal: false },
  ];
}

/** Bloqueia páginas exclusivas do dono. */
export function SoDono({ children }: { children: React.ReactNode }) {
  const { ehDono } = useBarbearia();
  if (!ehDono) return <Navigate to="/painel/agenda" replace />;
  return <>{children}</>;
}
