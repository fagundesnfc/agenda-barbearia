// =============================================================================
// Edge Function "asaas-webhook"
//
// Recebe os avisos do Asaas (pagamento recebido, em atraso, assinatura
// cancelada...). Precisa ser publicada SEM verificação de JWT, porque quem
// chama é o Asaas, não um usuário logado. A proteção é o token do webhook.
//
// Segredos (Supabase → Edge Functions → Secrets):
//   ASAAS_API_KEY         chave da API do Asaas
//   ASAAS_AMBIENTE        "producao" ou "sandbox" (padrão: sandbox)
//   ASAAS_WEBHOOK_TOKEN   o mesmo "Token de autenticação" cadastrado no webhook do Asaas
//   PRECO_MENSAL          ex.: 49.90 (padrão 49.90)
// =============================================================================
import { createClient } from 'npm:@supabase/supabase-js@2';

const ASAAS_URL = Deno.env.get('ASAAS_AMBIENTE') === 'producao'
  ? 'https://api.asaas.com/v3'
  : 'https://api-sandbox.asaas.com/v3';
const PRECO_MENSAL = Number(Deno.env.get('PRECO_MENSAL') ?? '49.90');

// deno-lint-ignore no-explicit-any
type Json = any;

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
  if (!r.ok) throw new Error(`Asaas ${r.status}: ${JSON.stringify(dados?.errors ?? dados)}`);
  return dados;
}

/** "2026-12-15" + 1 mês → "2027-01-15" (dia 31 vira o último dia do mês) */
function maisUmMes(data: string): string {
  const [a, m, d] = data.split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
  const alvo = new Date(Date.UTC(a, m, Math.min(d, ultimo)));
  return alvo.toISOString().slice(0, 10);
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok');

  const esperado = Deno.env.get('ASAAS_WEBHOOK_TOKEN');
  if (!esperado || req.headers.get('asaas-access-token') !== esperado) {
    return new Response('não autorizado', { status: 401 });
  }

  const evento = await req.json().catch(() => null);
  if (!evento) return new Response('json inválido', { status: 400 });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  const { data, error } = await admin.rpc('asaas_processar_evento', { p_evento: evento });
  if (error) {
    // 500 faz o Asaas tentar de novo mais tarde
    console.error('erro ao processar evento', evento?.id, error);
    return new Response('erro', { status: 500 });
  }
  const acoes: Json = data ?? {};
  console.log(evento?.event, evento?.id, acoes.resultado);

  // Pagou o 1º mês: cria a mensalidade no preço cheio
  if (acoes.criar_assinatura) {
    const a = acoes.criar_assinatura;
    try {
      const { data: b } = await admin.from('barbearias').select('nome').eq('id', a.barbearia_id).single();
      const s = await asaas('/subscriptions', {
        method: 'POST',
        body: {
          customer: a.customer, billingType: 'UNDEFINED', value: PRECO_MENSAL,
          nextDueDate: a.proximo_vencimento, cycle: 'MONTHLY',
          description: `Agenda Barbearia · ${b?.nome ?? ''}`, externalReference: a.barbearia_id,
        },
      });
      const r = await admin.rpc('asaas_vincular', { p_barbearia: a.barbearia_id, p_subscription: s.id });
      if (r.error) throw r.error;
    } catch (e) {
      // não devolve erro: o evento já foi gravado. Fica no log para resolver à mão.
      console.error('FALHA ao criar mensalidade', a, e);
    }
  }

  // Indicação paga: o indicador pula 1 mensalidade
  if (acoes.ganhou_mes_gratis) {
    const sub = String(acoes.ganhou_mes_gratis);
    try {
      const pendentes = await asaas(`/subscriptions/${sub}/payments?status=PENDING`);
      const lista: Json[] = pendentes.data ?? [];
      if (lista.length) {
        // já existe a próxima cobrança gerada: apaga a mais próxima (é o mês grátis)
        const proxima = lista.sort((x, y) => String(x.dueDate).localeCompare(String(y.dueDate)))[0];
        await asaas(`/payments/${proxima.id}`, { method: 'DELETE' });
      } else {
        const s = await asaas(`/subscriptions/${sub}`);
        await asaas(`/subscriptions/${sub}`, { method: 'PUT', body: { nextDueDate: maisUmMes(s.nextDueDate) } });
      }
    } catch (e) {
      console.error('FALHA ao dar o mês grátis', sub, e);
    }
  }

  return new Response(JSON.stringify({ ok: true, ...acoes }), { headers: { 'Content-Type': 'application/json' } });
});
