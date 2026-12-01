// Regras de apresentação da Fase 2 (caixa, comissões e CRM), sem dependências.
// Datas são strings YYYY-MM-DD, como em tz.ts.

import { somarDias } from './tz';

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto',
  'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

/** "2026-12-15" → ["2026-12-01", "2026-12-31"] */
export function limitesDoMes(data: string): [string, string] {
  const [a, m] = data.split('-').map(Number);
  const inicio = `${a}-${String(m).padStart(2, '0')}-01`;
  const proximo = m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, '0')}-01`;
  return [inicio, somarDias(proximo, -1)];
}

/** Soma meses a uma data, devolvendo o dia 1 do mês resultante. */
export function somarMeses(data: string, meses: number): string {
  const [a, m] = data.split('-').map(Number);
  const total = a * 12 + (m - 1) + meses;
  const ano = Math.floor(total / 12);
  const mes = (total % 12) + 1;
  return `${ano}-${String(mes).padStart(2, '0')}-01`;
}

/** "2026-12-15" → "Dezembro de 2026" */
export function nomeDoMes(data: string): string {
  const [a, m] = data.split('-').map(Number);
  return `${MESES[m - 1]} de ${a}`;
}

/** "2026-12-15" → "15/12" */
export function diaMes(data: string): string {
  const [, m, d] = data.split('-');
  return `${d}/${m}`;
}

/** Soma valores agrupando por uma chave, do maior para o menor total. */
export function somarPor<T>(itens: T[], chave: (i: T) => string, valor: (i: T) => number): [string, number][] {
  const mapa = new Map<string, number>();
  for (const i of itens) mapa.set(chave(i), (mapa.get(chave(i)) ?? 0) + valor(i));
  return [...mapa.entries()].sort((x, y) => y[1] - x[1]);
}

/** Dias inteiros entre duas datas YYYY-MM-DD (b − a). */
export function diasEntre(a: string, b: string): number {
  const [a1, m1, d1] = a.split('-').map(Number);
  const [a2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(a2, m2 - 1, d2) - Date.UTC(a1, m1 - 1, d1)) / 86400000);
}

/** Faz aniversário no mês da data de referência? */
export function aniversarianteDoMes(nascimento: string | null, referencia: string): boolean {
  if (!nascimento) return false;
  return nascimento.slice(5, 7) === referencia.slice(5, 7);
}

/** Dias até o próximo aniversário (0 = hoje). */
export function diasAteAniversario(nascimento: string, hoje: string): number {
  const ano = Number(hoje.slice(0, 4));
  const mmdd = nascimento.slice(5);
  // 29/02 em ano não bissexto vira 28/02
  const data = (a: number) => {
    const bissexto = (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
    return `${a}-${mmdd === '02-29' && !bissexto ? '02-28' : mmdd}`;
  };
  const esteAno = data(ano);
  return diasEntre(hoje, esteAno) >= 0 ? diasEntre(hoje, esteAno) : diasEntre(hoje, data(ano + 1));
}

/** "37,5" → 37.5; aceita vírgula ou ponto. null se vazio/inválido. */
export function lerPercentual(texto: string): number | null {
  const limpo = texto.replace('%', '').trim().replace(',', '.');
  if (limpo === '' || !/^\d{1,3}(\.\d{1,2})?$/.test(limpo)) return null;
  const n = Number(limpo);
  return n >= 0 && n <= 100 ? n : null;
}

/** 37.5 → "37,5%" */
export function percentual(n: number | null | undefined): string {
  return `${String(Number(n ?? 0)).replace('.', ',')}%`;
}
