// =============================================================================
// Edge Function "assinar"
//
// Chamada pelo painel (dono logado). Devolve o link de pagamento do Asaas:
//   * 1ª vez: cria o cliente no Asaas e a cobrança avulsa do 1º mês
//     (preço de entrada). A mensalidade cheia é criada pelo webhook quando
//     essa cobrança for paga.
//   * Depois: devolve a cobrança em aberto (1º mês ou mensalidade).
//   * Assinatura cancelada: cria uma mensalidade nova, já no preço cheio.
//   * Convite (link com ?convite=CÓDIGO): abre o Checkout do Asaas para
//     cadastrar o cartão. Nada é cobrado agora; a 1ª mensalidade (preço
//     cheio) vence depois dos dias grátis do convite. O webhook liga a
//     assinatura criada à barbearia (evento SUBSCRIPTION_CREATED).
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

/** YYYY-MM-DD + n dias */
function somarDias(data: string, dias: number): string {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// Ícone pequeno exigido pelo Checkout do Asaas (PNG 64x64 em base64)
const ICONE = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAMAAACdt4HsAAAAYFBMVEX49ezZxarIkj6lg0eaayyNUCs+TmFFOSJiKhovJRUmHxYfGRIYFhQXFBEWExAVExEVExAUExEVEhAUEhEUEhATEhATEQ8REA8QDw4ODg8MDA4JCg4GBwkBAQMBAAAAAABLnFyTAAAE8UlEQVR42pVXi3akKhD0AUFAGNdFnib3///yFjrjCJrdLGdyNGiVdHU3dDf/PcfXGr354fBx/Xrhmud1dY/H9FOC6fFwa0Hw6fXD/NN4aP/5JljNP8I3CrO+CNZb+KSV0rMxc77eWvdYd4LPu4dKubSuKXof89UpdffWZyb48pcFzGpJaWSU9B1GTygbU1rUfFmC/wLBqi9ft6tlBFBC6TBQut0yTF5WoVcQ+Ip4Ummi+C4TPoZFqSVELxjWQqekKi1++a+mVhC2M7wskxL8GEIlCVIGLWodm1gSqDgSfCsCJV18Difxb8S6yBhLhkdsyvhViXcdTxkdohTPIWPIHPuzksE3tsSzjiTJRHDa0+4Y1GsXBJOJwIySoanxdOXc+klH3p0Gj3rylvOV1gxNYT/f8NFMZgqZgMCDZCMImDJxY+CFDieCyY0dWbkIm6+mwCjt2qZpe0rZa07wlXSjm24JNCyEfOH5dAqffYPx8fGxhvk1Bymhkr4jyAJweeDNuH4A3gL/Mdpf5mCQvJDhIJjto6OJv52i1naHf7S9/X1MW55oN9v5QqAwb7j005EoYod/QAfpXuE2ecFNN7yXcBBY09HID7z5bccdn3UQ74ydPI+0s7YmyApIxJ+pCNqmIjCISXlS4U1ASOJuLgl2eEvV8n4wQwW8WxHMiAGmxNuCTNDv8K6n8sQMFRRDLMwFgY6sQ9LY824jNnyH/aQgMBZJ1rGoCwL4oA98NjVBSynteyqKXWfmoT/88CJYCYlnCTaCFnsaCNpCRJjLIyFrSYAwpv7kRLzmRZ/htKu8kB3p6RHOLxEDGYwoCJx8fv5KIJaBhFJE43umxdmEjYA8/TieYhlPhGa9r+LAXQgWRXc4MuKGwFUEuwlnEZ3c8Xs6/i7UMTDB/EXEZxzsCVUQ3IqIOCDh4sZXOre1GwOhdRwkLIqX594pnUV5fnJP6kDKoSyLUD7Sua3diFCWl1Ce7ZZMdTbepTOckJPJVnEAFRHL9j6dyU06a1MTbDa4m3Ruy3R2mwUXAmMWMoSTI79LZzgxDGQxN5sqpvn7zW/SGREuFnK3qRo7Yf69rZ/T+RwHUGAgk705WLIKYnwfLNDglc7tgcfBMoqTAtXRRkkU4sWg4/BK5/5zfOGFiIhC/d3hSuhxuBodsNbNj+0atDkOV0rUN4eryTXBkBnMnPGc7vkMIXmOu9lk/NDxqL8vMMCQBLdumpw8Fxgyz1gu0lAXOc2lRKJxzCcUkuM0WMwn0ohDjf+pxNkYCBFYBCjONVKGY5qQGl8TGBUUxeYEa6V814m4hzIDoXhs/kxgNApNQgYZVa7vtoEbFeVACArNS11clnl7mZ8MKCiT1tlJqQkXicKbMJOuZb9tbholbZPNCIJSmzGU2/mWYVLftE91qfukWGJSPBfqGUsHrlJc9F3PEZv7dsVobUNKKHFR8qYUrNb3fc/afLlfFxXMPG8cGjZbtD64zPuDujNxtw2Hm1yOdrf94Daf8wRFlPG3DUfZ8qBAZTzlHxOCMceYVsxLxjyTjil70/KUTRf294HhLzEqxMDswIOgQlGWmJSUB31tusq2DzsGQzHK8ONYgWJ85JyNWAimOAvTTdtXN57aIXYmKIGAsFkDBwmsxurdMt82nlXru+xfwbvLVoCa+a+t77P5nn/a9c6X5vvZ/tuf4e25/f8f2KYQdDbiNl4AAAAASUVORK5CYII=';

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

    const codigoConvite = String(corpo.convite ?? '').trim() || ass.convite;

    // 2) 1º mês ainda não pago: devolve a mesma cobrança, se ela ainda vale
    //    (quem veio por convite segue para o cadastro do cartão)
    if (ass.primeira_cobranca_id && !ass.primeiro_pagamento_em && !codigoConvite) {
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

    // 3) convite: cadastra o cartão agora, 1ª cobrança só depois dos dias grátis
    if (codigoConvite && !ass.primeiro_pagamento_em && !ass.asaas_subscription_id) {
      const dias = await admin.rpc('aplicar_convite', { p_barbearia: barbeariaId, p_codigo: codigoConvite });
      if (dias.error) return resposta({ erro: dias.error.message });
      await admin.rpc('asaas_vincular', {
        p_barbearia: barbeariaId,
        p_customer: customer,
        p_codigo_indicacao: corpo.codigo_indicacao ? String(corpo.codigo_indicacao) : null,
      });

      const voltar = String(corpo.voltar_para ?? '').startsWith('https://') ? String(corpo.voltar_para) : undefined;
      const pedido = {
        billingTypes: ['CREDIT_CARD'],
        chargeTypes: ['RECURRENT'],
        minutesToExpire: 1440,
        externalReference: barbeariaId,
        callback: { successUrl: voltar ?? 'https://www.asaas.com', cancelUrl: voltar ?? 'https://www.asaas.com' },
        items: [{
          name: 'Agenda Barbearia',
          description: `Mensalidade · ${barbearia.nome}`.slice(0, 150),
          quantity: 1,
          value: PRECO_MENSAL,
          imageBase64: ICONE,
        }],
        subscription: {
          cycle: 'MONTHLY',
          nextDueDate: somarDias(hoje(), Number(dias.data) || 30),
          endDate: somarDias(hoje(), 365 * 5),
        },
      };
      let checkout: Json;
      try {
        checkout = await asaas('/checkouts', { method: 'POST', body: { ...pedido, customer } });
      } catch {
        // se o Asaas não aceitar o cliente já cadastrado, manda os dados dele
        const c = await asaas(`/customers/${customer}`);
        checkout = await asaas('/checkouts', {
          method: 'POST',
          body: {
            ...pedido,
            customerData: {
              name: c.name, cpfCnpj: c.cpfCnpj, email: c.email,
              phone: c.mobilePhone ?? c.phone ?? undefined,
            },
          },
        });
      }
      await admin.from('assinaturas').update({ checkout_id: checkout.id }).eq('barbearia_id', barbeariaId);
      return resposta({ link: checkout.link });
    }

    // 4) assinatura cancelada depois de já ter pago: volta direto no preço cheio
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

    // 5) primeira vez: cobrança avulsa do 1º mês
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
