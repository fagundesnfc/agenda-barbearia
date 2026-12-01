import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../contexts/AuthContext';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, ou, supabase, urlDoApp } from '../../lib/supabase';
import { useProfissionais } from '../../lib/consultas';
import type { Convite, Membro, Papel } from '../../lib/tipos';
import { BotaoCopiar, Campo, Carregando, Erro } from '../../components/ui';
import { SoDono } from './PainelLayout';

export function Equipe() {
  return <SoDono><Conteudo /></SoDono>;
}

function Conteudo() {
  const { barbearia } = useBarbeariaAtual();
  const { usuario } = useAuth();
  const qc = useQueryClient();
  const profs = useProfissionais(barbearia.id);
  const [erro, setErro] = useState<string | null>(null);

  const membros = useQuery({
    queryKey: ['membros', barbearia.id],
    queryFn: async () =>
      ou(await supabase.from('membros').select('*').eq('barbearia_id', barbearia.id).order('created_at')) as Membro[],
  });
  const convites = useQuery({
    queryKey: ['convites', barbearia.id],
    queryFn: async () =>
      ou(
        await supabase
          .from('convites')
          .select('*')
          .eq('barbearia_id', barbearia.id)
          .is('aceito_em', null)
          .order('created_at', { ascending: false }),
      ) as Convite[],
  });

  const recarregar = () => {
    qc.invalidateQueries({ queryKey: ['membros', barbearia.id] });
    qc.invalidateQueries({ queryKey: ['convites', barbearia.id] });
    qc.invalidateQueries({ queryKey: ['vinculos'] });
  };

  const atualizarMembro = async (id: string, dados: Partial<Membro>) => {
    setErro(null);
    const { error } = await supabase.from('membros').update(dados).eq('id', id);
    if (error) setErro(mensagemErro(error));
    recarregar();
  };

  const removerMembro = async (m: Membro) => {
    if (!window.confirm(`Remover o acesso de ${m.email ?? m.nome ?? 'este usuário'}?`)) return;
    const { error } = await supabase.from('membros').delete().eq('id', m.id);
    if (error) setErro(mensagemErro(error));
    recarregar();
  };

  const nomeProf = (id: string | null) => profs.data?.find((p) => p.id === id)?.nome;
  const profsLivres = (atual: string | null) =>
    (profs.data ?? []).filter((p) => p.id === atual || !membros.data?.some((m) => m.profissional_id === p.id));

  return (
    <div className="pilha" style={{ maxWidth: 720 }}>
      <h1>Equipe</h1>
      <p className="suave">
        <strong>Dono</strong> vê tudo. <strong>Colaborador</strong> vê só a própria agenda e as próprias folgas.
      </p>
      <Erro erro={erro} />

      <section className="card pilha">
        <h2>Quem tem acesso</h2>
        {membros.isLoading ? (
          <Carregando />
        ) : (
          <ul className="lista">
            {membros.data?.map((m) => {
              const souEu = m.user_id === usuario?.id;
              return (
                <li key={m.id} className="pilha" style={{ padding: '12px 0' }}>
                  <div className="linha-entre">
                    <span>
                      <strong>{m.nome || m.email || 'Usuário'}</strong> {souEu && <span className="badge">você</span>}
                      <br />
                      <small className="suave">{m.email}</small>
                    </span>
                    {!souEu && (
                      <button className="btn btn-pequeno btn-perigo" onClick={() => removerMembro(m)}>Remover</button>
                    )}
                  </div>
                  <div className="grade-2" style={{ gridTemplateColumns: '1fr 1fr' }}>
                    <select
                      aria-label="Papel"
                      value={m.papel}
                      disabled={souEu}
                      onChange={(e) => atualizarMembro(m.id, { papel: e.target.value as Papel })}
                    >
                      <option value="dono">Dono</option>
                      <option value="colaborador">Colaborador</option>
                    </select>
                    <select
                      aria-label="Profissional"
                      value={m.profissional_id ?? ''}
                      onChange={(e) => atualizarMembro(m.id, { profissional_id: e.target.value || null })}
                    >
                      <option value="">(não atende)</option>
                      {profsLivres(m.profissional_id).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                    </select>
                  </div>
                  {m.papel === 'colaborador' && !m.profissional_id && (
                    <small style={{ color: 'var(--aviso)' }}>Ligue a um profissional para ele ver a agenda.</small>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <NovoConvite barbeariaId={barbearia.id} profissionais={profsLivres(null)} aoCriar={recarregar} />

      {(convites.data?.length ?? 0) > 0 && (
        <section className="card pilha">
          <h2>Convites pendentes</h2>
          <ul className="lista">
            {convites.data!.map((c) => {
              const link = urlDoApp(`/convite/${c.token}`);
              const expirado = new Date(c.expira_em) < new Date();
              return (
                <li key={c.id} className="pilha" style={{ padding: '12px 0' }}>
                  <div className="linha-entre">
                    <span>
                      <strong>{c.email}</strong> <span className="badge">{c.papel}</span>
                      {expirado && <> <span className="badge badge-cancelado">expirado</span></>}
                      {c.profissional_id && <><br /><small className="suave">como {nomeProf(c.profissional_id)}</small></>}
                    </span>
                    <button
                      className="btn btn-pequeno btn-fantasma"
                      onClick={async () => {
                        await supabase.from('convites').delete().eq('id', c.id);
                        recarregar();
                      }}
                    >
                      Excluir
                    </button>
                  </div>
                  {!expirado && (
                    <div className="link-publico">
                      <span className="cresce">{link}</span>
                      <BotaoCopiar texto={link} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function NovoConvite({
  barbeariaId, profissionais, aoCriar,
}: {
  barbeariaId: string;
  profissionais: { id: string; nome: string }[];
  aoCriar: () => void;
}) {
  const [email, setEmail] = useState('');
  const [papel, setPapel] = useState<Papel>('colaborador');
  const [prof, setProf] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);

  const criar = async (e: FormEvent) => {
    e.preventDefault();
    setErro(null);
    setLink(null);
    const { data, error } = await supabase
      .from('convites')
      .insert({ barbearia_id: barbeariaId, email: email.trim().toLowerCase(), papel, profissional_id: prof || null })
      .select('token')
      .single();
    if (error) return setErro(mensagemErro(error));
    setLink(urlDoApp(`/convite/${data.token}`));
    setEmail('');
    aoCriar();
  };

  return (
    <form className="card pilha" onSubmit={criar}>
      <h2>Convidar alguém</h2>
      <Campo rotulo="E-mail da pessoa" dica="Ela vai criar a conta com este e-mail.">
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </Campo>
      <div className="grade-2">
        <Campo rotulo="Papel">
          <select value={papel} onChange={(e) => setPapel(e.target.value as Papel)}>
            <option value="colaborador">Colaborador</option>
            <option value="dono">Dono (acesso total)</option>
          </select>
        </Campo>
        <Campo rotulo="É qual profissional?">
          <select value={prof} onChange={(e) => setProf(e.target.value)}>
            <option value="">(não atende)</option>
            {profissionais.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </Campo>
      </div>
      <Erro erro={erro} />
      {link && (
        <div className="alerta alerta-sucesso pilha">
          <span>Convite criado! Envie este link para a pessoa (vale 7 dias):</span>
          <div className="link-publico">
            <span className="cresce">{link}</span>
            <BotaoCopiar texto={link} />
          </div>
          <a className="btn btn-pequeno" href={`https://wa.me/?text=${encodeURIComponent(`Seu acesso à agenda da barbearia: ${link}`)}`} target="_blank" rel="noreferrer">
            Enviar pelo WhatsApp
          </a>
        </div>
      )}
      <button className="btn btn-primario">Gerar convite</button>
    </form>
  );
}
