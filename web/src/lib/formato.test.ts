import { describe, expect, it } from 'vitest';
import {
  duracao, formatarWhatsapp, gerarSlug, lerMoeda, mascaraTelefone, moeda, normalizarWhatsapp,
} from './formato';
import {
  dataNoFuso, dataPorExtenso, diaDaSemana, horaNoFuso, limitesDoDia, localParaInstante, somarDias,
} from './tz';
import { escreverIntervalo, lerIntervalo } from './intervalo';

describe('moeda', () => {
  it('formata centavos em reais', () => {
    expect(moeda(4500)).toBe('R$ 45,00');
    expect(moeda(123456)).toBe('R$ 1.234,56');
    expect(moeda(null)).toBe('R$ 0,00');
  });
  it('lê valores digitados', () => {
    expect(lerMoeda('45')).toBe(4500);
    expect(lerMoeda('45,5')).toBe(4550);
    expect(lerMoeda('R$ 1.234,56')).toBe(123456);
    expect(lerMoeda('abc')).toBeNull();
    expect(lerMoeda('')).toBeNull();
  });
});

describe('duração', () => {
  it('formata minutos', () => {
    expect(duracao(30)).toBe('30 min');
    expect(duracao(60)).toBe('1h');
    expect(duracao(90)).toBe('1h30');
  });
});

describe('WhatsApp', () => {
  it('normaliza para E.164', () => {
    expect(normalizarWhatsapp('(11) 98765-4321')).toBe('+5511987654321');
    expect(normalizarWhatsapp('+55 21 3333-4444')).toBe('+552133334444');
    expect(normalizarWhatsapp('123')).toBeNull();
  });
  it('formata para exibição', () => {
    expect(formatarWhatsapp('+5511987654321')).toBe('(11) 98765-4321');
    expect(formatarWhatsapp('+552133334444')).toBe('(21) 3333-4444');
  });
  it('aplica máscara ao digitar', () => {
    expect(mascaraTelefone('11')).toBe('(11');
    expect(mascaraTelefone('11987')).toBe('(11) 987');
    expect(mascaraTelefone('11987654321')).toBe('(11) 98765-4321');
  });
});

describe('slug', () => {
  it('remove acentos e símbolos', () => {
    expect(gerarSlug('Barbearia do Zé!')).toBe('barbearia-do-ze');
    expect(gerarSlug('  Navalha   de Ouro ')).toBe('navalha-de-ouro');
  });
});

describe('fuso horário', () => {
  const tz = 'America/Sao_Paulo';
  it('converte hora local de São Paulo (UTC-3) para instante', () => {
    expect(localParaInstante('2026-12-02', '09:00', tz).toISOString()).toBe('2026-12-02T12:00:00.000Z');
  });
  it('lê data e hora no fuso', () => {
    const instante = new Date('2026-12-03T01:30:00Z'); // 22:30 do dia 2 em SP
    expect(dataNoFuso(instante, tz)).toBe('2026-12-02');
    expect(horaNoFuso(instante, tz)).toBe('22:30');
  });
  it('calcula limites do dia', () => {
    expect(limitesDoDia('2026-12-02', tz)).toEqual(['2026-12-02T03:00:00.000Z', '2026-12-03T03:00:00.000Z']);
  });
  it('aritmética de datas', () => {
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(diaDaSemana('2026-12-01')).toBe(2); // terça
    expect(dataPorExtenso('2026-12-01')).toBe('terça-feira, 1 de dezembro');
    expect(dataPorExtenso('2026-12-05')).toBe('sábado, 5 de dezembro');
  });
});

describe('tstzrange', () => {
  it('lê o formato do PostgREST', () => {
    expect(lerIntervalo('["2026-12-10 03:00:00+00","2026-12-13 03:00:00+00")')).toEqual({
      inicio: '2026-12-10T03:00:00.000Z',
      fim: '2026-12-13T03:00:00.000Z',
    });
    expect(lerIntervalo('[2026-12-10 12:30:00-03,2026-12-10 13:00:00-03)').inicio).toBe('2026-12-10T15:30:00.000Z');
  });
  it('escreve um intervalo [início, fim)', () => {
    expect(escreverIntervalo('2026-12-10T03:00:00Z', '2026-12-11T03:00:00Z'))
      .toBe('[2026-12-10T03:00:00.000Z,2026-12-11T03:00:00.000Z)');
  });
});
