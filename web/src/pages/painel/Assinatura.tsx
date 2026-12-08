import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useBarbearia } from '../../contexts/BarbeariaContext';
import { mensagemErro, ou, supabase, urlDoApp } from '../../lib/supabase';
import { useAssinatura } from '../../lib/consultas';
import { mascaraTelefone, moeda } from '../../lib/formato';
import { dataNoFuso } from '../../lib/tz';
import { diaMes } from '../../lib/financeiro';
import {
  PRECO_MENSAL_CENTAVOS, PRECO_PRIMEIRO_MES_CENTAVOS, ROTULO_STATUS_ASSINATURA, conviteGuardado, indicacaoGuardada,
  normalizarCodigo,
  rotuloCobranca, situacaoAssinatura, type Assinatura as DadosAssinatura, type PagamentoAssinatura,
} from '../../lib/assinatura';
import { BotaoCopiar, Campo, Carregando, Erro, Vazio } from '../../components/ui';

/** "12345678901" → "123.456.789-01"; 14 dígitos → CNPJ */
function mascaraDocumento(valor: string): string {
  const d = valor.replace(/\D/g, '').slice(0, 14);
  if (d.length <= 11) {
    return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  }
  return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
}

export function Assinatura() {
  const { barbearia, ehDono } = useBarbearia();
  const assinatura = useAssinatura(barbearia?.id);

  if (!barbearia || assinatura.isLoading) return <Carregando />;
  if (assinatura.error) return <Erro erro={assinatura.error} />;
  const a = assinatura.data;
  if (!a) return <Vazio>Assinatura não encontrada. Atualize a página.</Vazio>;

  const tz = barbearia.timezone;
  const sit = situacaoAssinatura(a);

  return (
    <div className="pilha" style={{ maxWidth: 640 }}>
      <h1 style={{ margin: 0 }}>Assinatura</h1>

      <section className="card pilha">
        <div className="linha-entre">
          <strong>{ROTULO_STATUS_ASSINATURA[a.status]}</strong>
          {a.status !== 'isenta' && (
            <span className={`badge ${sit.bloqueada ? 'badge-cancelado' : a.status === 'ativa' ? 'badge-confirmado' : 'badge-faltou'}`}>
              {sit.bloqueada ? 'painel pausado' : 'liberado'}
            </span>
          )}
        </div>
        {a.status === 'isenta' ? (
          <small className="suave">Esta barbearia não paga assinatura.</small>
        ) : sit.bloqueada ? (
          <div className="alerta alerta-erro">
            O painel está pausado até o pagamento.{' '}
            {ehDono ? 'Pague abaixo para liberar na hora.' : 'Fale com o dono da barbearia.'}
            {' '}A página de agendamento dos clientes continua funcionando.
          </div>
        ) : (
          <small className="suave">
            Liberado até <strong>{diaMes(dataNoFuso(a.acesso_ate, tz))}</strong>
            {sit.diasRestantes != null ? ` (${sit.diasRestantes} dia${sit.diasRestantes === 1 ? '' : 's'})` : ''}.
            {a.status === 'pendente'
              ? a.convite || conviteGuardado()
                ? ' Cadastre o cartão do convite para continuar usando depois disso.'
                : ' Pague o 1º mês para continuar usando depois disso.'
              : ''}
          </small>
        )}
      </section>

      {ehDono && a.status !== 'isenta' && (
        <>
          <Pagar a={a} nomeBarbearia={barbearia.nome} aoAtualizar={() => assinatura.refetch()} />
          <Historico barbeariaId={barbearia.id} tz={tz} />
        </>
      )}
      {ehDono && <Indicacao a={a} barbeariaId={barbearia.id} nomeBarbearia={barbearia.nome} />}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Pagamento (Asaas)
// -----------------------------------------------------------------------------
function Pagar({ a, nomeBarbearia, aoAtualizar }: { a: DadosAssinatura; nomeBarbearia: string; aoAtualizar: () => void }) {
  const { barbearia } = useBarbearia();
  const primeiraVez = !a.primeira_cobranca_id && !a.asaas_subscription_id;
  // convite: 1º mês grátis com o cartão cadastrado no Asaas
  const codigoConvite = !a.asaas_subscription_id && !a.primeiro_pagamento_em ? a.convite || conviteGuardado() : '';
  const convite = useQuery({
    queryKey: ['convite', codigoConvite],
    enabled: Boolean(codigoConvite) && !a.convite,
    queryFn: async () => {
      const { data } = await supabase.rpc('convite_valido', { p_codigo: codigoConvite });
      return (data ?? null) as { codigo: string; dias_gratis: number } | null;
    },
  });
  // já aplicado na barbearia, ou ainda válido para aplicar
  const diasGratis = a.convite ? 30 : convite.data?.dias_gratis ?? null;
  const peloConvite = Boolean(codigoConvite) && diasGratis != null;
  const primeiraCobranca = (() => {
    const d = new Date();
    d.setDate(d.getDate() + (diasGratis ?? 30));
    return d.toLocaleDateString('pt-BR');
  })();
  const [nome, setNome] = useState(nomeBarbearia);
  const [documento, setDocumento] = useState('');
  const [celular, setCelular] = useState('');
  const [codigo, setCodigo] = useState(() => (a.indicada_por ? '' : indicacaoGuardada()));
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const pagar = async (e: FormEvent) => {
    e.preventDefault();
    if (primeiraVez) {
      const d = documento.replace(/\D/g, '');
      if (d.length !== 11 && d.length !== 14) return setErro('Informe um CPF (11 números) ou CNPJ (14 números).');
    }
    setEnviando(true);
    setErro(null);
    setAviso(null);
    const { data, error } = await supabase.functions.invoke('assinar', {
      body: {
        barbearia_id: barbearia!.id,
        nome: nome.trim(),
        cpf_cnpj: documento,
        celular,
        codigo_indicacao: codigo ? normalizarCodigo(codigo) : null,
        convite: peloConvite ? codigoConvite : null,
        voltar_para: urlDoApp('/painel/assinatura'),
      },
    });
    setEnviando(false);
    if (error) return setErro(mensagemErro(error));
    if (data?.erro) return setErro(String(data.erro));
    if (data?.link) {
      window.location.href = String(data.link);
      return;
    }
    setAviso(String(data?.mensagem ?? 'Tudo certo.'));
    aoAtualizar();
  };

  return (
    <form className="card pilha" onSubmit={pagar}>
      <h2 style={{ margin: 0 }}>{primeiraVez || a.status === 'pendente' ? 'Ativar assinatura' : 'Mensalidade'}</h2>
      {peloConvite ? (
        <>
          <div className="numeros" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            <div className="numero"><small>Convite</small><strong>{diasGratis} dias grátis</strong></div>
            <div className="numero"><small>Depois</small><strong>{moeda(PRECO_MENSAL_CENTAVOS)}/mês</strong></div>
          </div>
          <div className="alerta alerta-sucesso">
            Cadastre o cartão de crédito na página segura do Asaas. <strong>Nada é cobrado agora</strong>: a primeira
            mensalidade vem em {primeiraCobranca}. Se cancelar antes, não paga nada.
          </div>
        </>
      ) : (
        <>
          <div className="numeros" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            <div className="numero"><small>1º mês</small><strong>{moeda(PRECO_PRIMEIRO_MES_CENTAVOS)}</strong></div>
            <div className="numero"><small>Depois</small><strong>{moeda(PRECO_MENSAL_CENTAVOS)}/mês</strong></div>
          </div>
          <small className="suave">Pix, cartão ou boleto. O pagamento é feito na página segura do Asaas.</small>
        </>
      )}

      {primeiraVez && (
        <>
          <Campo rotulo="Nome ou razão social (vai na cobrança)">
            <input required minLength={2} value={nome} onChange={(e) => setNome(e.target.value)} />
          </Campo>
          <div className="grade-2">
            <Campo rotulo="CPF ou CNPJ">
              <input required inputMode="numeric" value={documento}
                onChange={(e) => setDocumento(mascaraDocumento(e.target.value))} placeholder="000.000.000-00" />
            </Campo>
            <Campo rotulo="Celular (opcional)">
              <input inputMode="tel" value={celular} onChange={(e) => setCelular(mascaraTelefone(e.target.value))} placeholder="(11) 98765-4321" />
            </Campo>
          </div>
          {!a.indicada_por && (
            <Campo rotulo="Código de indicação (opcional)" dica="Foi indicado por outra barbearia? Informe o código dela.">
              <input value={codigo} onChange={(e) => setCodigo(normalizarCodigo(e.target.value))} placeholder="Ex.: A1B2C3" />
            </Campo>
          )}
        </>
      )}

      <Erro erro={erro} />
      {aviso && <div className="alerta alerta-sucesso">{aviso}</div>}
      <button className="btn btn-primario btn-bloco" disabled={enviando}>
        {enviando
          ? 'Abrindo pagamento…'
          : peloConvite
            ? 'Cadastrar cartão (nada é cobrado agora)'
            : primeiraVez
              ? `Pagar ${moeda(PRECO_PRIMEIRO_MES_CENTAVOS)} e ativar`
              : 'Ver cobrança em aberto'}
      </button>
      <button type="button" className="btn btn-fantasma btn-pequeno" onClick={aoAtualizar}>
        Já paguei: atualizar situação
      </button>
      <small className="suave">Depois de pagar, a liberação leva de alguns segundos a poucos minutos.</small>
    </form>
  );
}

function Historico({ barbeariaId, tz }: { barbeariaId: string; tz: string }) {
  const pagamentos = useQuery({
    queryKey: ['pagamentos_assinatura', barbeariaId],
    queryFn: async () =>
      ou(
        await supabase.from('pagamentos_assinatura').select('*').eq('barbearia_id', barbeariaId)
          .order('vencimento', { ascending: false }).limit(24),
      ) as PagamentoAssinatura[],
  });
  const lista = pagamentos.data ?? [];
  if (!lista.length) return null;
  return (
    <section className="card pilha">
      <h2 style={{ margin: 0 }}>Cobranças</h2>
      <ul className="lista">
        {lista.map((p) => (
          <li key={p.id} className="item-lista">
            <span className="cresce">
              <strong className="num">{moeda(p.valor_centavos)}</strong>{' '}
              <small className="suave">
                {p.vencimento ? `vence ${diaMes(p.vencimento)}` : ''}
                {p.pago_em ? ` · paga em ${diaMes(dataNoFuso(p.pago_em, tz))}` : ''}
              </small>
            </span>
            {p.link && !p.pago_em && p.status !== 'DELETED' ? (
              <a className="btn btn-pequeno" href={p.link}>Pagar</a>
            ) : (
              <span className="badge">{rotuloCobranca(p.status, Boolean(p.pago_em))}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

// -----------------------------------------------------------------------------
// Programa de indicação
// -----------------------------------------------------------------------------
function Indicacao({ a, barbeariaId, nomeBarbearia }: { a: DadosAssinatura; barbeariaId: string; nomeBarbearia: string }) {
  const indicacoes = useQuery({
    queryKey: ['minhas_indicacoes', barbeariaId],
    queryFn: async () =>
      (ou(await supabase.rpc('minhas_indicacoes', { p_barbearia: barbeariaId })) as { cadastradas: number; pagaram: number }[])[0]
      ?? { cadastradas: 0, pagaram: 0 },
  });
  const link = `${urlDoApp('/')}?indicacao=${a.codigo_indicacao}`;
  const texto = `Uso a Agenda Barbearia na ${nomeBarbearia}: o cliente agenda pelo celular 24h e eu vejo tudo no painel. `
    + `Começa com ${moeda(PRECO_PRIMEIRO_MES_CENTAVOS)} no 1º mês. Cadastre pelo meu link: ${link}`;

  return (
    <section className="card pilha">
      <h2 style={{ margin: 0 }}>Indique e ganhe 🎁</h2>
      <small className="suave">
        Cada barbearia que assinar pelo seu link (ou com o seu código) te dá <strong>1 mês grátis</strong> quando
        pagar a primeira mensalidade de {moeda(PRECO_MENSAL_CENTAVOS)}. Até 3 meses grátis.
      </small>
      <div className="link-publico">
        <span className="cresce">Código: <strong>{a.codigo_indicacao}</strong></span>
        <BotaoCopiar texto={a.codigo_indicacao} />
      </div>
      <div className="link-publico">
        <span className="cresce">{link}</span>
        <BotaoCopiar texto={link} />
      </div>
      <a className="btn btn-bloco" href={`https://wa.me/?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer">
        💬 Enviar convite no WhatsApp
      </a>
      <div className="numeros" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <div className="numero"><small>Cadastradas</small><strong>{indicacoes.data?.cadastradas ?? 0}</strong></div>
        <div className="numero"><small>Pagaram</small><strong>{indicacoes.data?.pagaram ?? 0}</strong></div>
        <div className="numero"><small>Meses grátis</small><strong>{a.meses_gratis_ganhos}</strong></div>
      </div>
    </section>
  );
}
