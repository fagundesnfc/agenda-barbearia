import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, ou, supabase } from '../../lib/supabase';
import { useProfissionais, useProfissionalServicos, useServicos } from '../../lib/consultas';
import { duracao, formatarWhatsapp, mascaraTelefone, moeda, normalizarWhatsapp } from '../../lib/formato';
import { horaNoFuso, localParaInstante } from '../../lib/tz';
import type { HorarioLivre } from '../../lib/tipos';
import { Campo, Erro, Modal } from '../../components/ui';

interface ClienteBusca { id: string; nome: string; whatsapp: string }

/** Agendamento pelo balcão/telefone (equipe). Permite encaixe fora da grade. */
export function NovoAgendamento({
  aberto, dataInicial, aoFechar, aoCriar,
}: {
  aberto: boolean;
  dataInicial: string;
  aoFechar: () => void;
  aoCriar: (data: string) => void;
}) {
  const { barbearia, ehDono, meuProfissionalId } = useBarbeariaAtual();
  const tz = barbearia.timezone;
  const profs = useProfissionais(barbearia.id);
  const servicos = useServicos(barbearia.id);
  const vinculos = useProfissionalServicos(barbearia.id);

  const [profissional, setProfissional] = useState<string>('');
  const [escolhidos, setEscolhidos] = useState<string[]>([]);
  const [data, setData] = useState(dataInicial);
  const [hora, setHora] = useState('');
  const [nome, setNome] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [obs, setObs] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  // reinicia ao abrir
  useEffect(() => {
    if (!aberto) return;
    setData(dataInicial);
    setHora('');
    setEscolhidos([]);
    setNome('');
    setWhatsapp('');
    setObs('');
    setErro(null);
    setProfissional(ehDono ? '' : meuProfissionalId ?? '');
  }, [aberto, dataInicial, ehDono, meuProfissionalId]);

  const profsDisponiveis = (profs.data ?? []).filter((p) => p.ativo && (ehDono || p.id === meuProfissionalId));
  useEffect(() => {
    if (aberto && !profissional && profsDisponiveis.length) setProfissional(profsDisponiveis[0].id);
  }, [aberto, profissional, profsDisponiveis]);

  const servicosDoProf = useMemo(() => {
    const ids = new Set((vinculos.data ?? []).filter((v) => v.profissional_id === profissional).map((v) => v.servico_id));
    return (servicos.data ?? []).filter((s) => s.ativo && ids.has(s.id));
  }, [servicos.data, vinculos.data, profissional]);

  const precoDe = (sid: string) => {
    const v = vinculos.data?.find((x) => x.profissional_id === profissional && x.servico_id === sid);
    const s = servicos.data?.find((x) => x.id === sid);
    return { preco: v?.preco_centavos ?? s?.preco_centavos ?? 0, dur: v?.duracao_min ?? s?.duracao_min ?? 0 };
  };
  const total = escolhidos.reduce((t, id) => t + precoDe(id).preco, 0);
  const durTotal = escolhidos.reduce((t, id) => t + precoDe(id).dur, 0);

  // sugestões: horários livres na grade desse profissional
  const sugestoes = useQuery({
    queryKey: ['horarios-livres', barbearia.slug, [...escolhidos].sort().join(','), profissional, data],
    enabled: aberto && Boolean(profissional) && escolhidos.length > 0,
    queryFn: async () =>
      ou(
        await supabase.rpc('horarios_livres', {
          p_slug: barbearia.slug,
          p_servicos: escolhidos,
          p_data: data,
          p_profissional: profissional,
        }),
      ) as HorarioLivre[],
  });

  // busca de cliente já cadastrado (só o dono enxerga a base toda)
  const busca = useQuery({
    queryKey: ['busca-cliente', barbearia.id, nome],
    enabled: aberto && ehDono && nome.trim().length >= 2,
    queryFn: async () =>
      ou(
        await supabase
          .from('clientes')
          .select('id, nome, whatsapp')
          .eq('barbearia_id', barbearia.id)
          .ilike('nome', `%${nome.trim().replace(/[%_]/g, '')}%`)
          .limit(5),
      ) as ClienteBusca[],
  });
  const sugestoesCliente = (busca.data ?? []).filter((c) => !(c.nome === nome && formatarWhatsapp(c.whatsapp) === whatsapp));

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    const tel = normalizarWhatsapp(whatsapp);
    if (!profissional) return setErro('Escolha o profissional.');
    if (!escolhidos.length) return setErro('Escolha pelo menos um serviço.');
    if (!hora) return setErro('Escolha o horário.');
    if (!tel) return setErro('WhatsApp inválido. Informe DDD + número.');

    setEnviando(true);
    setErro(null);
    const { error } = await supabase.rpc('agendar_balcao', {
      p_barbearia: barbearia.id,
      p_profissional: profissional,
      p_servicos: escolhidos,
      p_inicio: localParaInstante(data, hora, tz).toISOString(),
      p_nome: nome.trim(),
      p_whatsapp: tel,
      p_observacoes: obs.trim() || null,
    });
    setEnviando(false);
    if (error) return setErro(mensagemErro(error));
    aoCriar(data);
  };

  return (
    <Modal titulo="Novo agendamento" aberto={aberto} aoFechar={aoFechar}>
      <form className="pilha" onSubmit={salvar}>
        {ehDono && (
          <Campo rotulo="Profissional">
            <select value={profissional} onChange={(e) => { setProfissional(e.target.value); setEscolhidos([]); setHora(''); }}>
              {profsDisponiveis.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </Campo>
        )}

        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: 4 }}>Serviços</legend>
          {servicosDoProf.length === 0 && <small className="suave">Este profissional não tem serviços vinculados.</small>}
          {servicosDoProf.map((s) => (
            <label key={s.id} className="check" style={{ minHeight: 40 }}>
              <input
                type="checkbox"
                checked={escolhidos.includes(s.id)}
                onChange={() => {
                  setEscolhidos((x) => (x.includes(s.id) ? x.filter((i) => i !== s.id) : [...x, s.id]));
                  setHora('');
                }}
              />
              <span className="cresce">{s.nome} <small className="suave">· {duracao(precoDe(s.id).dur)}</small></span>
              <span className="num">{moeda(precoDe(s.id).preco)}</span>
            </label>
          ))}
          {escolhidos.length > 0 && (
            <small className="suave">Total: <strong>{moeda(total)}</strong> · {duracao(durTotal)}</small>
          )}
        </fieldset>

        <div className="grade-2">
          <Campo rotulo="Dia">
            <input type="date" required value={data} onChange={(e) => { setData(e.target.value); setHora(''); }} />
          </Campo>
          <Campo rotulo="Horário" dica="Pode digitar um encaixe fora da grade.">
            <input type="time" required value={hora} onChange={(e) => setHora(e.target.value)} step={300} />
          </Campo>
        </div>
        {escolhidos.length > 0 && (sugestoes.data?.length ?? 0) > 0 && (
          <div>
            <small className="suave">Livres na grade:</small>
            <div className="horarios" style={{ marginTop: 4 }}>
              {sugestoes.data!.slice(0, 24).map((h) => {
                const hh = horaNoFuso(h.inicio, tz);
                return (
                  <button type="button" key={h.inicio} className="horario" aria-pressed={hora === hh} onClick={() => setHora(hh)}>
                    {hh}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <Campo rotulo="Nome do cliente">
          <input required value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="off" />
        </Campo>
        {sugestoesCliente.length > 0 && (
          <div className="linha">
            {sugestoesCliente.map((c) => (
              <button
                type="button"
                key={c.id}
                className="btn btn-pequeno"
                onClick={() => { setNome(c.nome); setWhatsapp(formatarWhatsapp(c.whatsapp)); }}
              >
                {c.nome} · {formatarWhatsapp(c.whatsapp)}
              </button>
            ))}
          </div>
        )}
        <Campo rotulo="WhatsApp">
          <input required value={whatsapp} onChange={(e) => setWhatsapp(mascaraTelefone(e.target.value))} inputMode="tel" placeholder="(11) 98765-4321" />
        </Campo>
        <Campo rotulo="Observações (opcional)">
          <input value={obs} onChange={(e) => setObs(e.target.value)} />
        </Campo>

        <Erro erro={erro} />
        <button className="btn btn-primario btn-bloco" disabled={enviando}>
          {enviando ? 'Salvando…' : 'Agendar'}
        </button>
      </form>
    </Modal>
  );
}
