// Assinatura do sistema: preços exibidos, situação de acesso e código de indicação.
// Os preços COBRADOS ficam nos segredos das Edge Functions (PRECO_PRIMEIRO_MES /
// PRECO_MENSAL). Se mudar lá, mude aqui também para o site mostrar o mesmo valor.

export const PRECO_PRIMEIRO_MES_CENTAVOS = 990;
export const PRECO_MENSAL_CENTAVOS = 4990;

export type StatusAssinatura = 'pendente' | 'ativa' | 'atrasada' | 'cancelada' | 'isenta';

export interface Assinatura {
  barbearia_id: string;
  status: StatusAssinatura;
  acesso_ate: string; // timestamptz ("infinity" para isentas)
  asaas_subscription_id: string | null;
  primeira_cobranca_id: string | null;
  primeiro_pagamento_em: string | null;
  codigo_indicacao: string;
  indicada_por: string | null;
  meses_gratis_ganhos: number;
}

export interface PagamentoAssinatura {
  id: string;
  valor_centavos: number;
  vencimento: string | null;
  status: string;
  link: string | null;
  pago_em: string | null;
}

export interface Situacao {
  bloqueada: boolean;
  /** dias inteiros até o fim do acesso (null = sem prazo) */
  diasRestantes: number | null;
  /** mostrar aviso no topo do painel */
  avisar: boolean;
}

export function situacaoAssinatura(a: Pick<Assinatura, 'status' | 'acesso_ate'> | null | undefined, agora = new Date()): Situacao {
  if (!a || a.status === 'isenta') return { bloqueada: false, diasRestantes: null, avisar: false };
  const fim = Date.parse(a.acesso_ate);
  if (Number.isNaN(fim)) return { bloqueada: false, diasRestantes: null, avisar: false }; // "infinity"
  const ms = fim - agora.getTime();
  const dias = Math.ceil(ms / 86400000);
  const bloqueada = ms <= 0;
  const avisar = !bloqueada && (a.status !== 'ativa' || dias <= 3);
  return { bloqueada, diasRestantes: Math.max(0, dias), avisar };
}

export const ROTULO_STATUS_ASSINATURA: Record<StatusAssinatura, string> = {
  pendente: 'Aguardando o 1º pagamento',
  ativa: 'Ativa',
  atrasada: 'Pagamento atrasado',
  cancelada: 'Cancelada',
  isenta: 'Isenta',
};

const ROTULO_COBRANCA: Record<string, string> = {
  PENDING: 'Em aberto',
  OVERDUE: 'Vencida',
  RECEIVED: 'Paga',
  CONFIRMED: 'Paga',
  RECEIVED_IN_CASH: 'Paga',
  REFUNDED: 'Estornada',
  DELETED: 'Cancelada',
};

export function rotuloCobranca(status: string, pago: boolean): string {
  if (pago) return 'Paga';
  return ROTULO_COBRANCA[status] ?? status;
}

// ---- código de indicação vindo do link (?indicacao=ABC123) ----

const CHAVE_INDICACAO = 'agenda-barbearia:indicacao';

export function normalizarCodigo(codigo: string): string {
  return codigo.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}

/** Guarda o código do link para usar depois, na hora de assinar. */
export function guardarIndicacaoDaUrl(busca: string): string | null {
  const codigo = normalizarCodigo(new URLSearchParams(busca).get('indicacao') ?? '');
  if (!codigo) return null;
  try {
    localStorage.setItem(CHAVE_INDICACAO, codigo);
  } catch {
    /* sem armazenamento: o dono pode digitar o código */
  }
  return codigo;
}

export function indicacaoGuardada(): string {
  try {
    return localStorage.getItem(CHAVE_INDICACAO) ?? '';
  } catch {
    return '';
  }
}
