import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { mensagemErro, supabase, urlDoApp } from '../../lib/supabase';
import { gerarSlug } from '../../lib/formato';
import { useBarbearia } from '../../contexts/BarbeariaContext';
import { Campo, Erro } from '../../components/ui';

/** Onboarding: cria a barbearia e torna o usuário dono. */
export function NovaBarbearia() {
  const navegar = useNavigate();
  const qc = useQueryClient();
  const { trocar, vinculos } = useBarbearia();

  const [nome, setNome] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEditado, setSlugEditado] = useState(false);
  const [disponivel, setDisponivel] = useState<boolean | null>(null);
  const [atende, setAtende] = useState(true);
  const [nomeProfissional, setNomeProfissional] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (!slugEditado) setSlug(gerarSlug(nome));
  }, [nome, slugEditado]);

  // verifica se o endereço está livre (com pequeno atraso enquanto digita)
  useEffect(() => {
    setDisponivel(null);
    if (slug.length < 3) return;
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('slug_disponivel', { p_slug: slug });
      setDisponivel(Boolean(data));
    }, 400);
    return () => clearTimeout(t);
  }, [slug]);

  const criar = async (e: FormEvent) => {
    e.preventDefault();
    setEnviando(true);
    setErro(null);
    const { data, error } = await supabase.rpc('criar_barbearia', {
      p_nome: nome.trim(),
      p_slug: slug,
      p_dono_atende: atende,
      p_nome_profissional: atende ? nomeProfissional.trim() || null : null,
    });
    setEnviando(false);
    if (error) return setErro(mensagemErro(error));
    trocar(data as string);
    await qc.invalidateQueries({ queryKey: ['vinculos'] });
    navegar('/painel/servicos?boas-vindas=1', { replace: true });
  };

  return (
    <form className="pilha" style={{ maxWidth: 560, margin: '0 auto' }} onSubmit={criar}>
      <h1>{vinculos.length ? 'Nova barbearia' : 'Vamos cadastrar sua barbearia'}</h1>
      <p className="suave">Leva um minuto. Depois você cadastra serviços e equipe.</p>

      <div className="card pilha">
        <Campo rotulo="Nome da barbearia">
          <input required minLength={2} value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Barbearia do Zé" />
        </Campo>
        <Campo rotulo="Endereço do seu link" dica={slug ? urlDoApp(`/b/${slug}`) : 'Letras minúsculas, números e hífen.'}>
          <input
            required
            value={slug}
            onChange={(e) => { setSlugEditado(true); setSlug(gerarSlug(e.target.value)); }}
            placeholder="barbearia-do-ze"
          />
        </Campo>
        {disponivel === false && <div className="alerta alerta-erro">Esse endereço já está em uso. Tente outro.</div>}
        {disponivel === true && <div className="alerta alerta-sucesso">Endereço disponível ✓</div>}

        <label className="check">
          <input type="checkbox" checked={atende} onChange={(e) => setAtende(e.target.checked)} />
          Eu também atendo clientes (me cadastrar como profissional)
        </label>
        {atende && (
          <Campo rotulo="Seu nome na agenda" dica="Criamos seu horário padrão de seg. a sáb., 9h–12h e 13h–19h. Dá para mudar depois.">
            <input value={nomeProfissional} onChange={(e) => setNomeProfissional(e.target.value)} placeholder="Ex.: Zé" />
          </Campo>
        )}
      </div>

      <Erro erro={erro} />
      <button className="btn btn-primario btn-bloco" disabled={enviando || disponivel === false || slug.length < 3}>
        {enviando ? 'Criando…' : 'Criar barbearia'}
      </button>
    </form>
  );
}
