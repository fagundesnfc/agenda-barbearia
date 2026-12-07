import { supabase } from './supabase';

const BUCKET = 'fotos';

/**
 * Reduz a imagem no próprio celular antes de enviar (fotos de câmera têm
 * 3–8 MB; aqui viram ~150–300 KB). Assim o plano grátis do Supabase rende.
 */
async function reduzir(arquivo: File, maxLado: number): Promise<Blob> {
  if (!arquivo.type.startsWith('image/')) throw new Error('Escolha um arquivo de imagem.');
  const bitmap = await createImageBitmap(arquivo);
  const escala = Math.min(1, maxLado / Math.max(bitmap.width, bitmap.height));
  const largura = Math.round(bitmap.width * escala);
  const altura = Math.round(bitmap.height * escala);

  const canvas = document.createElement('canvas');
  canvas.width = largura;
  canvas.height = altura;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Não foi possível ler a imagem.');
  ctx.drawImage(bitmap, 0, 0, largura, altura);
  bitmap.close();

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Não foi possível converter a imagem.'))), 'image/jpeg', 0.82),
  );
}

/**
 * Envia uma foto para a pasta da barbearia no Storage e devolve a URL pública.
 * `pasta` organiza os arquivos (ex.: "servicos", "portfolio", "marca").
 */
export async function enviarFoto(
  barbeariaId: string,
  arquivo: File,
  pasta: string,
  maxLado = 1280,
): Promise<string> {
  const imagem = await reduzir(arquivo, maxLado);
  const caminho = `${barbeariaId}/${pasta}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(caminho, imagem, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
  if (error) {
    if (/bucket not found/i.test(error.message)) {
      throw new Error('O armazenamento de fotos ainda não foi ativado. Rode a migration de fotos no Supabase.');
    }
    throw new Error(error.message);
  }
  return supabase.storage.from(BUCKET).getPublicUrl(caminho).data.publicUrl as string;
}

/** Apaga do Storage uma foto enviada por aqui (ignora URLs externas). */
export async function apagarFoto(url: string | null | undefined): Promise<void> {
  if (!url) return;
  const marcador = `/storage/v1/object/public/${BUCKET}/`;
  const i = url.indexOf(marcador);
  if (i < 0) return;
  await supabase.storage.from(BUCKET).remove([decodeURIComponent(url.slice(i + marcador.length))]);
}
