// =============================================================================
// Edge Function "assinar"
//
// Chamada pelo painel (dono logado). Devolve o link de pagamento do Asaas:
//   * 1ª vez: cria o cliente no Asaas e a cobrança avulsa do 1º mês
//     (preço de entrada). A mensalidade cheia é criada pelo webhook quando
//     essa cobrança for paga.
//   * Depois: devolve a cobrança em aberto (1º mês ou mensalidade).
//   * Assinatura cancelada: cria uma mensalidade nova, já no preço cheio.
//
// Segredos (Supabase → Edge Functions → Secrets):
//   ASAAS_API_KEY        chave da API do Asaas
//   ASAAS_AMBIENTE       "producao" ou "sandbox" (padrão: sandbox)
//   PRECO_PRIMEIRO_MES   ex.: 9.90  (padrão 9.90)
//   PRECO_MENSAL         ex.: 49.90 (padrão 49.90)
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já existem em toda Edge Function.
// =============================================================================
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const ASAAS_URL = Deno.env.get('ASAAS_AMBIENTE') === 'producao'
  ? 'https://api.asaas.com/v3'
  : 'https://api-sandbox.asaas.com/v3';
const PRECO_PRIMEIRO_MES = Number(Deno.env.get('PRECO_PRIMEIRO_MES') ?? '9.90');
const PRECO_MENSAL = Number(Deno.env.get('PRECO_MENSAL') ?? '49.90');

// deno-lint-ignore no-explicit-any
type Json = any;

function resposta(corpo: Json, status = 200) {
  return new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

async function asaas(caminho: string, init: { method?: string; body?: Json } = {}): Promise<Json> {
  const r = await fetch(ASAAS_URL + caminho, {
    method: init.method ?? 'GET',
    headers: {
      'access_token': Deno.env.get('ASAAS_API_KEY') ?? '',
      'Content-Type': 'application/json',
      'User-Agent': 'agenda-barbearia',
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = dados?.errors?.[0]?.description ?? `o Asaas respondeu ${r.status}`;
    throw new Error(`Asaas: ${msg}`);
  }
  return dados;
}

/** Data de hoje em São Paulo, YYYY-MM-DD */
function hoje(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    if (!Deno.env.get('ASAAS_API_KEY')) {
      return resposta({ erro: 'Pagamento ainda não configurado (falta a chave do Asaas).' });
    }

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false },
    });

    // quem está chamando
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: auth } = await admin.auth.getUser(token);
    const usuario = auth?.user;
    if (!usuario) return resposta({ erro: 'Sua sessão expirou. Entre de novo.' });

    const corpo = await req.json().catch(() => ({}));
    const barbeariaId = String(corpo.barbearia_id ?? '');

    const { data: membro } = await admin.from('membros').select('papel')
      .eq('barbearia_id', barbeariaId).eq('user_id', usuario.id).maybeSingle();
    if (membro?.papel !== 'dono') return resposta({ erro: 'Só o dono da barbearia pode assinar.' });

    const { data: ass } = await admin.from('assinaturas').select('*').eq('barbearia_id', barbeariaId).single();
    const { data: barbearia } = await admin.from('barbearias').select('nome').eq('id', barbeariaId).single();
    if (!ass || !barbearia) return resposta({ erro: 'Barbearia não encontrada.' });
    if (ass.status === 'isenta') return resposta({ erro: 'Esta barbearia é isenta: não precisa pagar.' });

    const guardarCobranca = async (c: Json) => {
      await admin.from('pagamentos_assinatura').upsert({
        id: c.id,
        barbearia_id: barbeariaId,
        valor_centavos: Math.round(Number(c.value) * 100),
        vencimento: c.dueDate,
        status: c.status,
        link: c.invoiceUrl,
      });
      return resposta({ link: c.invoiceUrl });
    };

    // 1) já tem mensalidade ativa: devolve a cobrança em aberto
    if (ass.asaas_subscription_id && ass.status !== 'cancelada') {
      const lista = await asaas(`/subscriptions/${ass.asaas_subscription_id}/payments`);
      const aberta = (lista.data ?? [])
        .filter((p: Json) => p.status === 'PENDING' || p.status === 'OVERDUE')
        .sort((a: Json, b: Json) => String(a.dueDate).localeCompare(String(b.dueDate)))[0];
      if (!aberta) return resposta({ link: null, mensagem: 'Nenhuma cobrança em aberto. Sua assinatura está em dia. ✅' });
      return guardarCobranca(aberta);
    }

    // 2) 1º mês ainda não pago: devolve a mesma cobrança, se ela ainda vale
    if (ass.primeira_cobranca_id && !ass.primeiro_pagamento_em) {
      const c = await asaas(`/payments/${ass.primeira_cobranca_id}`).catch(() => null);
      if (c && !c.deleted && (c.status === 'PENDING' || c.status === 'OVERDUE')) return guardarCobranca(c);
    }

    // cliente no Asaas
    let customer: string | null = ass.asaas_customer_id;
    if (!customer) {
      const cpfCnpj = String(corpo.cpf_cnpj ?? '').replace(/\D/g, '');
      if (cpfCnpj.length !== 11 && cpfCnpj.length !== 14) {
        return resposta({ erro: 'Informe um CPF ou CNPJ válido para emitir a cobrança.' });
      }
      const celular = String(corpo.celular ?? '').replace(/\D/g, '');
      const c = await asaas('/customers', {
        method: 'POST',
        body: {
          name: String(corpo.nome || barbearia.nome).slice(0, 100),
          cpfCnpj,
          email: usuario.email,
          mobilePhone: celular.length >= 10 ? celular.slice(-11) : undefined,
          company: barbearia.nome,
          externalReference: barbeariaId,
        },
      });
      customer = c.id as string;
    }

    // 3) assinatura cancelada depois de já ter pago: volta direto no preço cheio
    if (ass.primeiro_pagamento_em) {
      const s = await asaas('/subscriptions', {
        method: 'POST',
        body: {
          customer, billingType: 'UNDEFINED', value: PRECO_MENSAL, nextDueDate: hoje(), cycle: 'MONTHLY',
          description: `Agenda Barbearia · ${barbearia.nome}`, externalReference: barbeariaId,
        },
      });
      const { error } = await admin.rpc('asaas_vincular', { p_barbearia: barbeariaId, p_customer: customer, p_subscription: s.id });
      if (error) throw error;
      const lista = await asaas(`/subscriptions/${s.id}/payments`);
      const primeira = (lista.data ?? [])[0];
      if (!primeira) return resposta({ link: null, mensagem: 'Assinatura criada. A cobrança chega em instantes no seu e-mail.' });
      return guardarCobranca(primeira);
    }

    // 4) primeira vez: cobrança avulsa do 1º mês
    const cobranca = await asaas('/payments', {
      method: 'POST',
      body: {
        customer, billingType: 'UNDEFINED', value: PRECO_PRIMEIRO_MES, dueDate: hoje(),
        description: `Agenda Barbearia · 1º mês · ${barbearia.nome}`, externalReference: barbeariaId,
      },
    });
    const { error } = await admin.rpc('asaas_vincular', {
      p_barbearia: barbeariaId,
      p_customer: customer,
      p_primeira_cobranca: cobranca.id,
      p_codigo_indicacao: corpo.codigo_indicacao ? String(corpo.codigo_indicacao) : null,
    });
    if (error) throw error;
    return guardarCobranca(cobranca);
  } catch (e) {
    console.error(e);
    return resposta({ erro: e instanceof Error ? e.message : 'Não foi possível falar com o Asaas agora.' });
  }
});
