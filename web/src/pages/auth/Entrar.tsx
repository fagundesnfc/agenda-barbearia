import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { mensagemErro, supabase, urlDoApp } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Campo, Erro } from '../../components/ui';

type Modo = 'entrar' | 'cadastro' | 'esqueci';

export function Entrar() {
  const [params] = useSearchParams();
  const navegar = useNavigate();
  const { usuario } = useAuth();
  const volta = params.get('volta') || '/painel';

  const [modo, setModo] = useState<Modo>((params.get('modo') as Modo) || 'entrar');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (usuario) navegar(volta, { replace: true });
  }, [usuario, volta, navegar]);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setErro(null);
    setInfo(null);
    setEnviando(true);
    try {
      if (modo === 'entrar') {
        const { error } = await supabase.auth.signInWithPassword({ email, password: senha });
        if (error) throw error;
      } else if (modo === 'cadastro') {
        const { data, error } = await supabase.auth.signUp({
          email,
          password: senha,
          options: { emailRedirectTo: urlDoApp(volta) },
        });
        if (error) throw error;
        if (!data.session) {
          setInfo('Conta criada! Enviamos um link de confirmação para o seu e-mail. Clique nele para entrar.');
        }
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: urlDoApp('/redefinir-senha'),
        });
        if (error) throw error;
        setInfo('Se o e-mail estiver cadastrado, você vai receber um link para criar uma nova senha.');
      }
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setEnviando(false);
    }
  };

  const titulos: Record<Modo, string> = {
    entrar: 'Entrar no painel',
    cadastro: 'Criar conta',
    esqueci: 'Recuperar senha',
  };

  return (
    <div className="centro-tela">
      <form className="caixa-auth card pilha" onSubmit={enviar}>
        <Link to="/" className="marca-app" style={{ textDecoration: 'none' }}>💈</Link>
        <h1 style={{ textAlign: 'center' }}>{titulos[modo]}</h1>
        {modo === 'cadastro' && (
          <p className="suave" style={{ textAlign: 'center' }}>
            Crie sua conta e, em seguida, cadastre sua barbearia. Se recebeu um convite, use o mesmo e-mail do convite.
          </p>
        )}

        <Campo rotulo="E-mail">
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </Campo>
        {modo !== 'esqueci' && (
          <Campo rotulo="Senha" dica={modo === 'cadastro' ? 'Mínimo de 6 caracteres.' : undefined}>
            <input
              type="password"
              required
              minLength={6}
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              autoComplete={modo === 'cadastro' ? 'new-password' : 'current-password'}
            />
          </Campo>
        )}

        <Erro erro={erro} />
        {info && <div className="alerta alerta-sucesso">{info}</div>}

        <button className="btn btn-primario btn-bloco" disabled={enviando}>
          {enviando ? 'Aguarde…' : modo === 'entrar' ? 'Entrar' : modo === 'cadastro' ? 'Criar conta' : 'Enviar link'}
        </button>

        <div className="pilha" style={{ textAlign: 'center' }}>
          {modo !== 'entrar' && (
            <button type="button" className="btn btn-fantasma" onClick={() => setModo('entrar')}>Já tenho conta</button>
          )}
          {modo !== 'cadastro' && (
            <button type="button" className="btn btn-fantasma" onClick={() => setModo('cadastro')}>Criar uma conta</button>
          )}
          {modo === 'entrar' && (
            <button type="button" className="btn btn-fantasma" onClick={() => setModo('esqueci')}>Esqueci minha senha</button>
          )}
        </div>
      </form>
    </div>
  );
}
