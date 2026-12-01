// Datas no fuso da barbearia, sem dependências: usa a API Intl do navegador.
// "Data" aqui é sempre uma string YYYY-MM-DD; "hora" é HH:MM.

export const TZ_PADRAO = 'America/Sao_Paulo';

const cacheFormatadores = new Map<string, Intl.DateTimeFormat>();

function partes(instante: Date, tz: string) {
  let dtf = cacheFormatadores.get(tz);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    cacheFormatadores.set(tz, dtf);
  }
  const p: Record<string, string> = {};
  for (const { type, value } of dtf.formatToParts(instante)) p[type] = value;
  return {
    ano: Number(p.year),
    mes: Number(p.month),
    dia: Number(p.day),
    hora: Number(p.hour),
    minuto: Number(p.minute),
    segundo: Number(p.second),
  };
}

/** Diferença (em minutos) entre o fuso e UTC naquele instante. Ex.: São Paulo = -180. */
export function offsetMinutos(instante: Date, tz: string): number {
  const p = partes(instante, tz);
  const comoUtc = Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo);
  const real = Math.floor(instante.getTime() / 1000) * 1000;
  return Math.round((comoUtc - real) / 60000);
}

/** Converte "data + hora local da barbearia" em um instante absoluto. */
export function localParaInstante(data: string, hora: string, tz: string = TZ_PADRAO): Date {
  const [a, m, d] = data.split('-').map(Number);
  const [hh, mm] = hora.split(':').map(Number);
  const palpite = Date.UTC(a, m - 1, d, hh, mm);
  const off1 = offsetMinutos(new Date(palpite), tz);
  let resultado = palpite - off1 * 60000;
  const off2 = offsetMinutos(new Date(resultado), tz);
  if (off2 !== off1) resultado = palpite - off2 * 60000; // virada de horário de verão
  return new Date(resultado);
}

const dois = (n: number) => String(n).padStart(2, '0');

/** YYYY-MM-DD do instante no fuso informado. */
export function dataNoFuso(instante: Date | string, tz: string = TZ_PADRAO): string {
  const p = partes(new Date(instante), tz);
  return `${p.ano}-${dois(p.mes)}-${dois(p.dia)}`;
}

/** HH:MM do instante no fuso informado. */
export function horaNoFuso(instante: Date | string, tz: string = TZ_PADRAO): string {
  const p = partes(new Date(instante), tz);
  return `${dois(p.hora)}:${dois(p.minuto)}`;
}

export function hojeNoFuso(tz: string = TZ_PADRAO): string {
  return dataNoFuso(new Date(), tz);
}

/** Soma dias a uma data YYYY-MM-DD (aritmética de calendário, sem fuso). */
export function somarDias(data: string, dias: number): string {
  const [a, m, d] = data.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d + dias));
  return `${dt.getUTCFullYear()}-${dois(dt.getUTCMonth() + 1)}-${dois(dt.getUTCDate())}`;
}

/** 0 = domingo ... 6 = sábado */
export function diaDaSemana(data: string): number {
  const [a, m, d] = data.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay();
}

export const NOMES_DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
export const NOMES_DIAS_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto',
  'setembro', 'outubro', 'novembro', 'dezembro'];

/** "02/dez" */
export function dataCurta(data: string): string {
  const [, m, d] = data.split('-').map(Number);
  return `${dois(d)}/${MESES_CURTOS[m - 1]}`;
}

/** "terça-feira, 2 de dezembro" */
export function dataPorExtenso(data: string): string {
  const [, m, d] = data.split('-').map(Number);
  const dia = NOMES_DIAS[diaDaSemana(data)].toLowerCase();
  const sufixo = dia === 'sábado' || dia === 'domingo' ? '' : '-feira';
  return `${dia}${sufixo}, ${d} de ${MESES[m - 1]}`;
}

/** Intervalo [início, fim) do dia local, em ISO UTC — útil para filtros. */
export function limitesDoDia(data: string, tz: string = TZ_PADRAO): [string, string] {
  return [
    localParaInstante(data, '00:00', tz).toISOString(),
    localParaInstante(somarDias(data, 1), '00:00', tz).toISOString(),
  ];
}

/** "terça-feira, 1 de dezembro" → "Terça-feira, 1 de dezembro" */
export function capitalizar(texto: string): string {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}
