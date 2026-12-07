import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { lazy, Suspense, type ReactNode } from 'react';
import { useAuth } from './contexts/AuthContext';
import { supabaseConfigurado } from './lib/supabase';
import { Carregando } from './components/ui';
import { Inicio } from './pages/publico/Inicio';
import { Agendar } from './pages/publico/Agendar';
import { MeuAgendamento } from './pages/publico/MeuAgendamento';
import { EntrarFila, MinhaVez } from './pages/publico/Fila';

// O painel é carregado sob demanda: a página pública do cliente fica leve.
const Entrar = lazy(() => import('./pages/auth/Entrar').then((m) => ({ default: m.Entrar })));
const NovaSenha = lazy(() => import('./pages/auth/NovaSenha').then((m) => ({ default: m.NovaSenha })));
const Convite = lazy(() => import('./pages/auth/Convite').then((m) => ({ default: m.Convite })));
const Painel = lazy(() => import('./pages/painel/rotas').then((m) => ({ default: m.RotasPainel })));

export function App() {
  if (!supabaseConfigurado) return <FaltaConfiguracao />;

  return (
    <Suspense fallback={<Carregando />}>
      <Routes>
        <Route path="/" element={<Inicio />} />
        <Route path="/b/:slug" element={<Agendar />} />
        <Route path="/b/:slug/fila" element={<EntrarFila />} />
        <Route path="/a/:token" element={<MeuAgendamento />} />
        <Route path="/f/:token" element={<MinhaVez />} />
        <Route path="/entrar" element={<Entrar />} />
        <Route path="/redefinir-senha" element={<NovaSenha />} />
        <Route path="/convite/:token" element={<Convite />} />

        <Route
          path="/painel/*"
          element={
            <ExigeLogin>
              <Painel />
            </ExigeLogin>
          }
        />

        <Route path="*" element={<NaoEncontrada />} />
      </Routes>
    </Suspense>
  );
}

function ExigeLogin({ children }: { children: ReactNode }) {
  const { usuario, carregando } = useAuth();
  const local = useLocation();
  if (carregando) return <Carregando />;
  if (!usuario) {
    return <Navigate to={`/entrar?volta=${encodeURIComponent(local.pathname + local.search)}`} replace />;
  }
  return <>{children}</>;
}

function NaoEncontrada() {
  return (
    <div className="centro-tela">
      <div className="caixa-auth card pilha" style={{ textAlign: 'center' }}>
        <div className="marca-app">💈</div>
        <h1>Página não encontrada</h1>
        <p className="suave">Confira o link que você recebeu.</p>
        <a className="btn" href={import.meta.env.BASE_URL}>Ir para o início</a>
      </div>
    </div>
  );
}

function FaltaConfiguracao() {
  return (
    <div className="centro-tela">
      <div className="caixa-auth card pilha">
        <h1>Configuração pendente</h1>
        <p>
          Defina <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code> no arquivo{' '}
          <code>web/.env.local</code> (ou nas variáveis do GitHub Actions) e gere o build de novo.
        </p>
        <p className="suave">Veja o passo a passo no README do repositório.</p>
      </div>
    </div>
  );
}
