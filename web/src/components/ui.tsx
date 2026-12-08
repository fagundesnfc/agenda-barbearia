import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ROTULO_STATUS, type StatusAgendamento } from '../lib/tipos';
import { qrCodeSvg } from '../lib/qrcode';

export function Carregando() {
  return <div className="carregando" role="status" aria-label="Carregando" />;
}

export function Erro({ erro }: { erro: unknown }) {
  if (!erro) return null;
  const msg = erro instanceof Error ? erro.message : String(erro);
  return <div className="alerta alerta-erro" role="alert">{msg}</div>;
}

export function Vazio({ children }: { children: ReactNode }) {
  return <div className="vazio">{children}</div>;
}

export function BadgeStatus({ status }: { status: StatusAgendamento }) {
  return <span className={`badge badge-${status}`}>{ROTULO_STATUS[status]}</span>;
}

export function Avatar({ nome, foto, grande }: { nome: string; foto?: string | null; grande?: boolean }) {
  const iniciais = nome
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
  return <span className={`avatar${grande ? ' avatar-grande' : ''}`}>{foto ? <img src={foto} alt="" /> : iniciais}</span>;
}

export function Modal({
  titulo,
  aberto,
  aoFechar,
  children,
}: {
  titulo: string;
  aberto: boolean;
  aoFechar: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!aberto) return;
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && aoFechar();
    window.addEventListener('keydown', tecla);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', tecla);
      document.body.style.overflow = overflow;
    };
  }, [aberto, aoFechar]);

  if (!aberto) return null;
  return (
    <div className="modal-fundo" onClick={aoFechar}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={titulo} onClick={(e) => e.stopPropagation()}>
        <div className="linha-entre modal-topo">
          <h2 style={{ margin: 0 }}>{titulo}</h2>
          <button className="btn btn-fantasma btn-pequeno" onClick={aoFechar} aria-label="Fechar">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Botão que copia um texto e mostra "Copiado!" */
export function BotaoCopiar({ texto, rotulo = 'Copiar' }: { texto: string; rotulo?: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-pequeno"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(texto);
          setCopiado(true);
          setTimeout(() => setCopiado(false), 1800);
        } catch {
          window.prompt('Copie o texto:', texto);
        }
      }}
    >
      {copiado ? 'Copiado!' : rotulo}
    </button>
  );
}

export function Campo({ rotulo, dica, children }: { rotulo: string; dica?: string; children: ReactNode }) {
  return (
    <label className="campo">
      <span>{rotulo}</span>
      {children}
      {dica && <small className="suave">{dica}</small>}
    </label>
  );
}

/** Nota em estrelas (só leitura). Ex.: ★★★★☆ 4,3 */
export function Estrelas({ nota, total, pequeno }: { nota: number | null | undefined; total?: number; pequeno?: boolean }) {
  if (nota == null) return null;
  const cheias = Math.round(nota);
  return (
    <span className={`estrelas${pequeno ? ' estrelas-pequenas' : ''}`} aria-label={`Nota ${nota.toFixed(1)} de 5`}>
      <span aria-hidden="true">
        {'★'.repeat(cheias)}
        <span className="estrelas-vazias">{'★'.repeat(5 - cheias)}</span>
      </span>
      <strong>{nota.toFixed(1).replace('.', ',')}</strong>
      {total != null && <small>({total})</small>}
    </span>
  );
}

/** Escolha de nota de 1 a 5 (botões grandes para toque) */
export function EscolherNota({ valor, aoMudar }: { valor: number; aoMudar: (n: number) => void }) {
  return (
    <div className="escolher-nota" role="radiogroup" aria-label="Nota">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={valor === n}
          aria-label={`${n} estrela${n > 1 ? 's' : ''}`}
          className={n <= valor ? 'ativa' : ''}
          onClick={() => aoMudar(n)}
        >
          ★
        </button>
      ))}
    </div>
  );
}

/** QR Code de um link ou código Pix, gerado no próprio aparelho (sem serviço de fora). */
export function QrCode({ texto, tamanho = 220 }: { texto: string; tamanho?: number }) {
  const src = useMemo(() => {
    try {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrCodeSvg(texto))}`;
    } catch {
      return null;
    }
  }, [texto]);
  if (!src) return null;
  return <img className="qr" src={src} width={tamanho} height={tamanho} alt="QR Code" />;
}
