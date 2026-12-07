// Pix "copia e cola" (BR Code estático), sem dependências.
// Especificação: Manual de Padrões para Iniciação do Pix (Banco Central), formato EMV.

/** Campo EMV: ID (2) + tamanho (2) + valor */
function campo(id: string, valor: string): string {
  return `${id}${String(valor.length).padStart(2, '0')}${valor}`;
}

/** Tira acentos e símbolos: o BR Code aceita só ASCII simples em nome e cidade. */
export function textoPix(texto: string, max: number): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** CRC16-CCITT (polinômio 0x1021, início 0xFFFF), como pede o BR Code. */
export function crc16(texto: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(texto)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export interface DadosPix {
  chave: string;
  nome: string;
  cidade: string;
  /** em centavos; omitido = o cliente digita o valor */
  valorCentavos?: number;
  /** identificador que aparece no extrato (até 25 letras/números) */
  identificador?: string;
}

/** Monta o código "copia e cola" de um Pix com valor. */
export function pixCopiaECola({ chave, nome, cidade, valorCentavos, identificador }: DadosPix): string {
  const conta = campo('00', 'br.gov.bcb.pix') + campo('01', chave.trim());
  const txid = (identificador ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';

  const semCrc =
    campo('00', '01') +
    campo('26', conta) +
    campo('52', '0000') +
    campo('53', '986') +
    (valorCentavos && valorCentavos > 0 ? campo('54', (valorCentavos / 100).toFixed(2)) : '') +
    campo('58', 'BR') +
    campo('59', textoPix(nome, 25) || 'RECEBEDOR') +
    campo('60', textoPix(cidade, 15) || 'BRASIL') +
    campo('62', campo('05', txid)) +
    '6304';

  return semCrc + crc16(semCrc);
}
