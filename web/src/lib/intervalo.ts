// Conversão de/para o tipo tstzrange do Postgres.
// O PostgREST devolve, por ex.: ["2026-12-10 03:00:00+00","2026-12-13 03:00:00+00")

function paraIso(valor: string): string {
  // "2026-12-10 03:00:00+00" → "2026-12-10T03:00:00+00:00"
  let v = valor.trim().replace(' ', 'T');
  if (/[+-]\d{2}$/.test(v)) v += ':00';
  return new Date(v).toISOString();
}

export function lerIntervalo(texto: string): { inicio: string; fim: string } {
  const m = texto.match(/^[[(]"?([^",]+)"?,"?([^")\]]+)"?[)\]]$/);
  if (!m) throw new Error(`Intervalo inválido: ${texto}`);
  return { inicio: paraIso(m[1]), fim: paraIso(m[2]) };
}

export function escreverIntervalo(inicio: Date | string, fim: Date | string): string {
  return `[${new Date(inicio).toISOString()},${new Date(fim).toISOString()})`;
}
