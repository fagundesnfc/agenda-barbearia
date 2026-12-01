import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { mensagemErro, supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Campo, Carregando, Erro } from '../../components/ui';

/** Destino do link "esqueci minha senha" enviado por e-mail. */
export function NovaSenha() {
  const { usuario, carregando } = useAuth();
  const navegar = useNavigate();
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  if (carregando) return <Carregando />;

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    setEnviando(true);
    const { error } = await supabase.auth.updateUser({ password: senha });
    setEnviando(false);
    if (error) return setErro(mensagemErro(error));
    navegar('/painel', { replace: true });
  };

  return (
    <div className="centro-tela">
      {usuario ? (
        <form className="caixa-auth card pilha" onSubmit={salvar}>
          <h1>Nova senha</h1>
          <Campo rotulo="Digite a nova senha" dica="Mínimo de 6 caracteres.">
            <input type="password" required minLength={6} value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" />
          </Campo>
          <Erro erro={erro} />
          <button className="btn btn-primario btn-bloco" disabled={enviando}>Salvar senha</button>
        </form>
      ) : (
        <div className="caixa-auth card pilha">
          <h1>Link expirado</h1>
          <p className="suave">Peça um novo link de recuperação de senha.</p>
          <Link className="btn btn-primario" to="/entrar?modo=esqueci">Pedir novo link</Link>
        </div>
      )}
    </div>
  );
}
