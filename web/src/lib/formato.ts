// Formatação para pt-BR: moeda, duração e WhatsApp.

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** 4500 → "R$ 45,00" */
export function moeda(centavos: number | null | undefined): string {
  return brl.format((centavos ?? 0) / 100).replace(/ /g, ' ');
}

/** "45", "45,5", "R$ 1.234,56" → centavos. Retorna null se inválido. */
export function lerMoeda(texto: string): number | null {
  const limpo = texto.replace(/[R$\s]/g, '').replace(/\./g, '').replace(',', '.');
  if (limpo === '' || !/^\d+(\.\d{0,2})?$/.test(limpo)) return null;
  return Math.round(Number(limpo) * 100);
}

/** centavos → "45,00" (para preencher campos de formulário) */
export function centavosParaCampo(centavos: number): string {
  return (centavos / 100).toFixed(2).replace('.', ',');
}

/** 90 → "1h30", 30 → "30 min", 60 → "1h" */
export function duracao(minutos: number): string {
  if (minutos < 60) return `${minutos} min`;
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
}

/**
 * Normaliza WhatsApp para E.164 (mesma regra do banco).
 * Números com 10 ou 11 dígitos recebem o DDI 55. Retorna null se inválido.
 */
export function normalizarWhatsapp(numero: string): string | null {
  let digitos = numero.replace(/\D/g, '');
  if (digitos.length === 10 || digitos.length === 11) digitos = '55' + digitos;
  return /^[1-9]\d{9,14}$/.test(digitos) ? '+' + digitos : null;
}

/** "+5511987654321" → "(11) 98765-4321" */
export function formatarWhatsapp(e164: string | null | undefined): string {
  if (!e164) return '';
  const d = e164.replace(/\D/g, '');
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) {
    const ddd = d.slice(2, 4);
    const resto = d.slice(4);
    return resto.length === 9
      ? `(${ddd}) ${resto.slice(0, 5)}-${resto.slice(5)}`
      : `(${ddd}) ${resto.slice(0, 4)}-${resto.slice(4)}`;
  }
  return e164;
}

/** Máscara enquanto digita: "11987" → "(11) 987" */
export function mascaraTelefone(valor: string): string {
  const d = valor.replace(/\D/g, '').slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : '';
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

/** Link para abrir conversa no WhatsApp */
export function linkWhatsapp(e164: string, texto?: string): string {
  const base = `https://wa.me/${e164.replace(/\D/g, '')}`;
  return texto ? `${base}?text=${encodeURIComponent(texto)}` : base;
}

/** "Barbearia do Zé!" → "barbearia-do-ze" */
export function gerarSlug(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}
