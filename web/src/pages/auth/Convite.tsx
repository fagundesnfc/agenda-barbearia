import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { mensagemErro, ou, supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Carregando, Erro } from '../../components/ui';

interface InfoConvite {
  barbearia_nome: string;
  email: string;
  papel: 'dono' | 'colaborador';
  valido: boolean;
}

/** Link de convite para a equipe: /convite/:token */
export function Convite() {
  const { token = '' } = useParams();
  const { usuario, carregando, sair } = useAuth();
  const navegar = useNavigate();
  const qc = useQueryClient();
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const info = useQuery({
    queryKey: ['convite', token],
    queryFn: async () => ou(await supabase.rpc('convite_info', { p_token: token })) as InfoConvite | null,
  });

  if (carregando || info.isLoading) return <Carregando />;
  const c = info.data;
  const volta = encodeURIComponent(`/convite/${token}`);

  const aceitar = async () => {
    setEnviando(true);
    const { data, error } = await supabase.rpc('aceitar_convite', { p_token: token });
    setEnviando(false);
    if (error) return setErro(mensagemErro(error));
    try {
      localStorage.setItem('agenda-barbearia:atual', String(data));
    } catch {
      /* ok */
    }
    await qc.invalidateQueries({ queryKey: ['vinculos'] });
    navegar('/painel/agenda', { replace: true });
  };

  return (
    <div className="centro-tela">
      <div className="caixa-auth card pilha" style={{ textAlign: 'center' }}>
        <div className="marca-app">💈</div>
        {!c || !c.valido ? (
          <>
            <h1>Convite inválido</h1>
            <p className="suave">Este convite não existe, já foi usado ou expirou. Peça um novo ao dono da barbearia.</p>
          </>
        ) : (
          <>
            <h1>{c.barbearia_nome}</h1>
            <p>
              Você foi convidado(a) como <strong>{c.papel === 'dono' ? 'dono(a)' : 'colaborador(a)'}</strong>.
              <br />
              <small className="suave">Convite para {c.email}</small>
            </p>
            {!usuario ? (
              <>
                <Link className="btn btn-primario btn-bloco" to={`/entrar?modo=cadastro&volta=${volta}`}>Criar minha conta</Link>
                <Link className="btn btn-bloco" to={`/entrar?volta=${volta}`}>Já tenho conta</Link>
              </>
            ) : usuario.email?.toLowerCase() !== c.email.toLowerCase() ? (
              <>
                <div className="alerta alerta-aviso">
                  Você entrou como {usuario.email}, mas o convite é para {c.email}.
                </div>
                <button className="btn btn-bloco" onClick={() => sair()}>Sair e entrar com outro e-mail</button>
              </>
            ) : (
              <button className="btn btn-primario btn-bloco" disabled={enviando} onClick={aceitar}>
                Aceitar convite
              </button>
            )}
            <Erro erro={erro} />
          </>
        )}
      </div>
    </div>
  );
}
