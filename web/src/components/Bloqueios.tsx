import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { mensagemErro, supabase } from '../lib/supabase';
import { useBloqueios } from '../lib/consultas';
import { escreverIntervalo, lerIntervalo } from '../lib/intervalo';
import { dataCurta, dataNoFuso, hojeNoFuso, horaNoFuso, localParaInstante, somarDias } from '../lib/tz';
import { Campo, Carregando, Erro } from './ui';

/**
 * Lista e cadastro de bloqueios (férias, folgas, feriados).
 * profissionalId = null → bloqueio da barbearia inteira.
 */
export function Bloqueios({
  barbeariaId, profissionalId, tz,
}: {
  barbeariaId: string;
  profissionalId: string | null;
  tz: string;
}) {
  const qc = useQueryClient();
  const lista = useBloqueios(barbeariaId, profissionalId);
  const hoje = hojeNoFuso(tz);

  const [de, setDe] = useState(hoje);
  const [ate, setAte] = useState(hoje);
  const [diaInteiro, setDiaInteiro] = useState(true);
  const [horaDe, setHoraDe] = useState('12:00');
  const [horaAte, setHoraAte] = useState('13:00');
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const recarregar = () => qc.invalidateQueries({ queryKey: ['bloqueios', barbeariaId] });

  const adicionar = async (e: FormEvent) => {
    e.preventDefault();
    const inicio = localParaInstante(de, diaInteiro ? '00:00' : horaDe, tz);
    const fim = diaInteiro ? localParaInstante(somarDias(ate, 1), '00:00', tz) : localParaInstante(ate, horaAte, tz);
    if (fim <= inicio) return setErro('O fim precisa ser depois do início.');

    setSalvando(true);
    setErro(null);
    const { error } = await supabase.from('bloqueios').insert({
      barbearia_id: barbeariaId,
      profissional_id: profissionalId,
      periodo: escreverIntervalo(inicio, fim),
      motivo: motivo.trim() || null,
    });
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    setMotivo('');
    recarregar();
  };

  const remover = async (id: string) => {
    if (!window.confirm('Remover este bloqueio?')) return;
    const { error } = await supabase.from('bloqueios').delete().eq('id', id);
    if (error) return setErro(mensagemErro(error));
    recarregar();
  };

  const descrever = (periodo: string) => {
    const { inicio, fim } = lerIntervalo(periodo);
    const d1 = dataNoFuso(inicio, tz);
    const h1 = horaNoFuso(inicio, tz);
    const h2 = horaNoFuso(fim, tz);
    const fimInclusivo = h2 === '00:00' ? somarDias(dataNoFuso(fim, tz), -1) : dataNoFuso(fim, tz);
    if (h1 === '00:00' && h2 === '00:00') {
      return d1 === fimInclusivo ? `${dataCurta(d1)} (dia inteiro)` : `${dataCurta(d1)} a ${dataCurta(fimInclusivo)}`;
    }
    return d1 === fimInclusivo
      ? `${dataCurta(d1)}, ${h1}–${h2}`
      : `${dataCurta(d1)} ${h1} a ${dataCurta(fimInclusivo)} ${h2}`;
  };

  return (
    <div className="pilha">
      {lista.isLoading ? (
        <Carregando />
      ) : (lista.data ?? []).length === 0 ? (
        <small className="suave">Nenhum bloqueio futuro.</small>
      ) : (
        <ul className="lista">
          {lista.data!.map((b) => (
            <li key={b.id} className="item-lista">
              <span>
                <strong>{descrever(b.periodo)}</strong>
                {b.motivo && <><br /><small className="suave">{b.motivo}</small></>}
              </span>
              <button className="btn btn-pequeno btn-perigo" onClick={() => remover(b.id)}>Remover</button>
            </li>
          ))}
        </ul>
      )}

      <form className="card card-plano pilha" onSubmit={adicionar}>
        <strong>Adicionar bloqueio</strong>
        <label className="check">
          <input type="checkbox" checked={diaInteiro} onChange={(e) => setDiaInteiro(e.target.checked)} />
          Dia(s) inteiro(s)
        </label>
        <div className="grade-2">
          <Campo rotulo="De">
            <input type="date" required value={de} min={hoje} onChange={(e) => { setDe(e.target.value); if (e.target.value > ate) setAte(e.target.value); }} />
          </Campo>
          <Campo rotulo="Até">
            <input type="date" required value={ate} min={de} onChange={(e) => setAte(e.target.value)} />
          </Campo>
          {!diaInteiro && (
            <>
              <Campo rotulo="Hora inicial"><input type="time" value={horaDe} onChange={(e) => setHoraDe(e.target.value)} /></Campo>
              <Campo rotulo="Hora final"><input type="time" value={horaAte} onChange={(e) => setHoraAte(e.target.value)} /></Campo>
            </>
          )}
        </div>
        <Campo rotulo="Motivo (opcional)">
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Férias, folga, feriado, médico…" />
        </Campo>
        <Erro erro={erro} />
        <button className="btn" disabled={salvando}>Adicionar</button>
        <small className="suave">Agendamentos já marcados nesse período não são cancelados automaticamente.</small>
      </form>
    </div>
  );
}
