import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';

export function Inicio() {
  const { usuario } = useAuth();
  return (
    <>
      <header className="capa">
        <div className="container pilha">
          <div className="marca-app" style={{ textAlign: 'left' }}>💈</div>
          <h1 style={{ fontSize: '1.9rem' }}>Agenda Barbearia</h1>
          <p style={{ color: '#cfc6b6', fontSize: '1.05rem' }}>
            Seus clientes agendam pelo celular, 24 horas por dia, sem instalar nada e sem criar conta.
            Você cuida da agenda, da equipe e do caixa num só lugar.
          </p>
        </div>
      </header>
      <main className="container pilha">
        <div className="card pilha">
          {usuario ? (
            <Link className="btn btn-primario btn-bloco" to="/painel">Abrir meu painel</Link>
          ) : (
            <>
              <Link className="btn btn-primario btn-bloco" to="/entrar?modo=cadastro">Cadastrar minha barbearia</Link>
              <Link className="btn btn-bloco" to="/entrar">Já tenho conta: entrar</Link>
            </>
          )}
          <Link className="btn btn-fantasma btn-bloco" to="/b/navalha-de-ouro">
            Ver demonstração da página de agendamento →
          </Link>
        </div>
        <div className="card card-plano pilha">
          <h2>O que já dá para fazer</h2>
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            <li>Link público exclusivo da barbearia, só com horários realmente livres</li>
            <li>Vários profissionais, cada um com horário, almoço, folgas e serviços</li>
            <li>Agenda do dia atualizada em tempo real, sem risco de horário duplicado</li>
            <li>Equipe com acesso restrito: colaborador vê só a própria agenda</li>
          </ul>
        </div>
      </main>
    </>
  );
}
