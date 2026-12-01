import { useState } from 'react';
import { mensagemErro, supabase, urlDoApp } from '../../lib/supabase';
import { formatarWhatsapp, linkWhatsapp, moeda } from '../../lib/formato';
import { capitalizar, dataNoFuso, dataPorExtenso, horaNoFuso } from '../../lib/tz';
import type { ItemAgenda, StatusAgendamento } from '../../lib/tipos';
import { BadgeStatus, BotaoCopiar, Erro, Modal } from '../../components/ui';

export function DetalheAgendamento({
  item, tz, nomeProfissional, aoFechar, aoMudar,
}: {
  item: ItemAgenda | null;
  tz: string;
  nomeProfissional?: string;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const mudarStatus = async (status: StatusAgendamento) => {
    if (!item) return;
    if (status === 'cancelado' && !window.confirm('Cancelar este agendamento? O horário fica livre de novo.')) return;
    setSalvando(true);
    setErro(null);
    const { error } = await supabase.from('agendamentos').update({ status }).eq('id', item.id);
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    aoMudar();
    aoFechar();
  };

  if (!item) return null;
  const link = urlDoApp(`/a/${item.token_publico}`);
  const passou = new Date(item.inicio) < new Date();
  const ativo = item.status === 'agendado' || item.status === 'confirmado';
  const mensagem = `Olá, ${item.cliente_nome?.split(' ')[0] ?? ''}! Seu horário é ${dataPorExtenso(dataNoFuso(item.inicio, tz))} às ${horaNoFuso(item.inicio, tz)}. Para confirmar ou cancelar: ${link}`;

  return (
    <Modal titulo={item.cliente_nome ?? 'Agendamento'} aberto={Boolean(item)} aoFechar={() => { setErro(null); aoFechar(); }}>
      <div className="pilha">
        <div className="linha-entre">
          <strong className="num">
            {horaNoFuso(item.inicio, tz)}–{horaNoFuso(item.fim, tz)}
          </strong>
          <BadgeStatus status={item.status} />
        </div>
        <div className="suave">
          {capitalizar(dataPorExtenso(dataNoFuso(item.inicio, tz)))}
          {nomeProfissional ? ` · ${nomeProfissional}` : ''}
        </div>
        <div className="linha-entre">
          <span>{item.servicos}</span>
          <strong className="num">{moeda(item.valor_total_centavos)}</strong>
        </div>
        {item.observacoes && <div className="alerta alerta-info">{item.observacoes}</div>}

        {item.cliente_whatsapp && (
          <div className="linha">
            <a className="btn btn-pequeno" href={linkWhatsapp(item.cliente_whatsapp, ativo ? mensagem : undefined)} target="_blank" rel="noreferrer">
              💬 {formatarWhatsapp(item.cliente_whatsapp)}
            </a>
            <BotaoCopiar texto={link} rotulo="Copiar link do cliente" />
          </div>
        )}

        <Erro erro={erro} />

        <div className="grade-2">
          {item.status === 'agendado' && (
            <button className="btn" disabled={salvando} onClick={() => mudarStatus('confirmado')}>✓ Confirmado</button>
          )}
          {ativo && (
            <button className="btn btn-primario" disabled={salvando} onClick={() => mudarStatus('concluido')}>Atendido</button>
          )}
          {ativo && passou && (
            <button className="btn" disabled={salvando} onClick={() => mudarStatus('faltou')}>Faltou</button>
          )}
          {ativo && (
            <button className="btn btn-perigo" disabled={salvando} onClick={() => mudarStatus('cancelado')}>Cancelar</button>
          )}
          {(item.status === 'concluido' || item.status === 'faltou') && (
            <button className="btn" disabled={salvando} onClick={() => mudarStatus('agendado')}>Desfazer</button>
          )}
        </div>
        {item.status === 'cancelado' && (
          <small className="suave">Cancelado. Para remarcar, crie um novo agendamento.</small>
        )}
      </div>
    </Modal>
  );
}
