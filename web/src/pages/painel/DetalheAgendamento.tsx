import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { mensagemErro, supabase, urlDoApp } from '../../lib/supabase';
import { centavosParaCampo, formatarWhatsapp, lerMoeda, linkWhatsapp, moeda } from '../../lib/formato';
import { capitalizar, dataNoFuso, dataPorExtenso, horaNoFuso } from '../../lib/tz';
import { FORMAS_PAGAMENTO, ROTULO_FORMA, type FormaPagamento, type ItemAgenda, type StatusAgendamento } from '../../lib/tipos';
import { BadgeStatus, BotaoCopiar, Campo, Erro, Modal } from '../../components/ui';

export function DetalheAgendamento({
  item, tz, nomeProfissional, aoFechar, aoMudar,
}: {
  item: ItemAgenda | null;
  tz: string;
  nomeProfissional?: string;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const qc = useQueryClient();
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  // fechamento do atendimento (valor cobrado + forma de pagamento)
  const [fechando, setFechando] = useState(false);
  const [valor, setValor] = useState('');
  const [forma, setForma] = useState<FormaPagamento>('pix');

  useEffect(() => {
    setFechando(false);
    setErro(null);
  }, [item?.id]);

  const depoisDeSalvar = () => {
    // caixa, comissões e CRM dependem do fechamento
    qc.invalidateQueries({ queryKey: ['lancamentos'] });
    qc.invalidateQueries({ queryKey: ['comissoes'] });
    qc.invalidateQueries({ queryKey: ['clientes_resumo'] });
    aoMudar();
    aoFechar();
  };

  const mudarStatus = async (status: StatusAgendamento) => {
    if (!item) return;
    if (status === 'cancelado' && !window.confirm('Cancelar este agendamento? O horário fica livre de novo.')) return;
    setSalvando(true);
    setErro(null);
    const { error } = await supabase.from('agendamentos').update({ status }).eq('id', item.id);
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    depoisDeSalvar();
  };

  const abrirFechamento = () => {
    if (!item) return;
    setValor(centavosParaCampo(item.valor_cobrado_centavos ?? item.valor_total_centavos));
    setForma(item.forma_pagamento ?? 'pix');
    setErro(null);
    setFechando(true);
  };

  const confirmarFechamento = async () => {
    if (!item) return;
    const centavos = lerMoeda(valor);
    if (centavos == null) return setErro('Valor inválido. Ex.: 45,00');
    setSalvando(true);
    setErro(null);
    const dados: Record<string, unknown> = { valor_cobrado_centavos: centavos, forma_pagamento: forma };
    if (item.status !== 'concluido') dados.status = 'concluido';
    const { error } = await supabase.from('agendamentos').update(dados).eq('id', item.id);
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    depoisDeSalvar();
  };

  if (!item) return null;
  const link = urlDoApp(`/a/${item.token_publico}`);
  const passou = new Date(item.inicio) < new Date();
  const ativo = item.status === 'agendado' || item.status === 'confirmado';
  const concluido = item.status === 'concluido';
  const mensagem = `Olá, ${item.cliente_nome?.split(' ')[0] ?? ''}! Seu horário é ${dataPorExtenso(dataNoFuso(item.inicio, tz))} às ${horaNoFuso(item.inicio, tz)}. Para confirmar ou cancelar: ${link}`;
  const cobrado = item.valor_cobrado_centavos ?? item.valor_total_centavos;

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
        {concluido && (
          <div className="alerta alerta-sucesso linha-entre">
            <span>
              Recebido{item.forma_pagamento ? ` · ${ROTULO_FORMA[item.forma_pagamento]}` : ''}
            </span>
            <strong className="num">{moeda(cobrado)}</strong>
          </div>
        )}
        {item.observacoes && <div className="alerta alerta-info">{item.observacoes}</div>}

        {item.cliente_whatsapp && (
          <div className="linha">
            <a className="btn btn-pequeno" href={linkWhatsapp(item.cliente_whatsapp, ativo ? mensagem : undefined)} target="_blank" rel="noreferrer">
              💬 {formatarWhatsapp(item.cliente_whatsapp)}
            </a>
            <BotaoCopiar texto={link} rotulo="Copiar link do cliente" />
          </div>
        )}

        {fechando ? (
          <div className="card card-plano pilha">
            <strong>{concluido ? 'Corrigir pagamento' : 'Fechar atendimento'}</strong>
            <Campo rotulo="Valor cobrado (R$)" dica="Deu desconto? Coloque o valor que o cliente pagou. Cortesia: 0.">
              <input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} autoFocus />
            </Campo>
            <div className="campo">
              <span>Forma de pagamento</span>
              <div className="abas" role="group" aria-label="Forma de pagamento" style={{ flexWrap: 'wrap' }}>
                {FORMAS_PAGAMENTO.map((f) => (
                  <button key={f} type="button" className="aba" aria-pressed={forma === f} onClick={() => setForma(f)}>
                    {ROTULO_FORMA[f]}
                  </button>
                ))}
              </div>
            </div>
            <Erro erro={erro} />
            <div className="grade-2">
              <button className="btn" disabled={salvando} onClick={() => setFechando(false)}>Voltar</button>
              <button className="btn btn-primario" disabled={salvando} onClick={confirmarFechamento}>
                {concluido ? 'Salvar' : 'Confirmar atendimento'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <Erro erro={erro} />
            <div className="grade-2">
              {item.status === 'agendado' && (
                <button className="btn" disabled={salvando} onClick={() => mudarStatus('confirmado')}>✓ Confirmado</button>
              )}
              {ativo && (
                <button className="btn btn-primario" disabled={salvando} onClick={abrirFechamento}>Atendido</button>
              )}
              {ativo && passou && (
                <button className="btn" disabled={salvando} onClick={() => mudarStatus('faltou')}>Faltou</button>
              )}
              {ativo && (
                <button className="btn btn-perigo" disabled={salvando} onClick={() => mudarStatus('cancelado')}>Cancelar</button>
              )}
              {concluido && (
                <button className="btn" disabled={salvando} onClick={abrirFechamento}>Corrigir pagamento</button>
              )}
              {(concluido || item.status === 'faltou') && (
                <button className="btn" disabled={salvando} onClick={() => mudarStatus('agendado')}>Desfazer</button>
              )}
            </div>
          </>
        )}
        {item.status === 'cancelado' && (
          <small className="suave">Cancelado. Para remarcar, crie um novo agendamento.</small>
        )}
      </div>
    </Modal>
  );
}
