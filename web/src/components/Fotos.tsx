import { useRef, useState } from 'react';
import { enviarFoto } from '../lib/fotos';
import { Erro } from './ui';

/**
 * Campo de foto: mostra a atual e deixa trocar/remover.
 * Envia para o Storage e devolve a URL pública em `aoMudar`.
 * A foto antiga não é apagada aqui, porque o formulário pode ser cancelado.
 */
export function CampoFoto({
  barbeariaId,
  pasta,
  url,
  aoMudar,
  rotulo = 'Foto',
  formato = 'quadrado',
  maxLado,
}: {
  barbeariaId: string;
  pasta: string;
  url: string | null;
  aoMudar: (url: string | null) => void | Promise<void>;
  rotulo?: string;
  formato?: 'quadrado' | 'redondo' | 'largo';
  maxLado?: number;
}) {
  const entrada = useRef<HTMLInputElement | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const escolher = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    setEnviando(true);
    setErro(null);
    try {
      await aoMudar(await enviarFoto(barbeariaId, arquivo, pasta, maxLado ?? (formato === 'largo' ? 1600 : 900)));
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setEnviando(false);
      if (entrada.current) entrada.current.value = '';
    }
  };

  return (
    <div className="campo">
      <span>{rotulo}</span>
      <div className="campo-foto">
        <button
          type="button"
          className={`foto-preview foto-${formato}`}
          onClick={() => entrada.current?.click()}
          disabled={enviando}
          aria-label={url ? `Trocar ${rotulo.toLowerCase()}` : `Enviar ${rotulo.toLowerCase()}`}
        >
          {url ? <img src={url} alt="" /> : <span aria-hidden="true">📷</span>}
          {enviando && <span className="foto-enviando" />}
        </button>
        <div className="pilha" style={{ flex: 1 }}>
          <button type="button" className="btn btn-pequeno" disabled={enviando} onClick={() => entrada.current?.click()}>
            {enviando ? 'Enviando…' : url ? 'Trocar foto' : 'Escolher foto'}
          </button>
          {url && !enviando && (
            <button
              type="button"
              className="btn btn-pequeno btn-fantasma"
              onClick={() => aoMudar(null)}
            >
              Remover
            </button>
          )}
        </div>
      </div>
      <input
        ref={entrada}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => escolher(e.target.files?.[0])}
      />
      <Erro erro={erro} />
    </div>
  );
}

/** Grade de fotos (portfólio / galeria) com ampliação ao tocar */
export function GradeFotos({
  fotos,
  aoRemover,
}: {
  fotos: { url: string; legenda?: string | null; id?: string }[];
  aoRemover?: (indice: number) => void;
}) {
  const [aberta, setAberta] = useState<number | null>(null);
  if (fotos.length === 0) return null;
  const atual = aberta != null ? fotos[aberta] : null;

  return (
    <>
      <div className="grade-fotos">
        {fotos.map((f, i) => (
          <div key={f.id ?? f.url} className="grade-foto">
            <button type="button" onClick={() => setAberta(i)} aria-label={f.legenda ?? `Foto ${i + 1}`}>
              <img src={f.url} alt={f.legenda ?? ''} loading="lazy" />
            </button>
            {aoRemover && (
              <button type="button" className="grade-foto-remover" aria-label="Remover foto" onClick={() => aoRemover(i)}>
                ✕
              </button>
            )}
          </div>
        ))}
      </div>
      {atual && (
        <div className="visualizador" role="dialog" aria-modal="true" onClick={() => setAberta(null)}>
          <img src={atual.url} alt={atual.legenda ?? ''} />
          {atual.legenda && <p>{atual.legenda}</p>}
          <button className="btn btn-pequeno" onClick={() => setAberta(null)}>Fechar</button>
        </div>
      )}
    </>
  );
}

/** Botão para adicionar várias fotos de uma vez a um portfólio */
export function AdicionarFotos({
  barbeariaId,
  pasta,
  aoEnviar,
}: {
  barbeariaId: string;
  pasta: string;
  aoEnviar: (urls: string[]) => Promise<void>;
}) {
  const entrada = useRef<HTMLInputElement | null>(null);
  const [enviando, setEnviando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const escolher = async (lista: FileList | null) => {
    if (!lista?.length) return;
    setErro(null);
    const urls: string[] = [];
    try {
      const arquivos = Array.from(lista).slice(0, 12);
      for (let i = 0; i < arquivos.length; i++) {
        setEnviando(`Enviando ${i + 1} de ${arquivos.length}…`);
        urls.push(await enviarFoto(barbeariaId, arquivos[i], pasta));
      }
      await aoEnviar(urls);
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
      if (urls.length) await aoEnviar(urls).catch(() => undefined);
    } finally {
      setEnviando(null);
      if (entrada.current) entrada.current.value = '';
    }
  };

  return (
    <div className="pilha">
      <button type="button" className="btn" disabled={Boolean(enviando)} onClick={() => entrada.current?.click()}>
        {enviando ?? '📷 Adicionar fotos'}
      </button>
      <input ref={entrada} type="file" accept="image/*" multiple hidden onChange={(e) => escolher(e.target.files)} />
      <Erro erro={erro} />
    </div>
  );
}
