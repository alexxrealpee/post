import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { X, Camera, Loader2 } from 'lucide-react';
import { DENOMINATIONS, countTotal, money, lightFor, LIGHT_LABEL, type Counts, type Thresholds, type Employee } from '@pos/shared';
import { artSvg } from './art';
import { uploadImage } from './api';

// ---------- avisos ----------
type Kind = 'ok' | 'bad' | 'info';
const ToastCtx = createContext<(msg: string, kind?: Kind) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastHost({ children }: { children: ReactNode }) {
  const [list, setList] = useState<{ id: number; msg: string; kind: Kind }[]>([]);
  const push = useCallback((msg: string, kind: Kind = 'info') => {
    const id = Date.now() + Math.random();
    setList(l => l.some(x => x.msg === msg) ? l : [...l.slice(-2), { id, msg, kind }]);
    setTimeout(() => setList(l => l.filter(x => x.id !== id)), kind === 'bad' ? 5200 : 3200);
  }, []);
  return <ToastCtx.Provider value={push}>{children}<div className="toasts" role="status" aria-live="polite">{list.map(t => <div key={t.id} className={'toast ' + (t.kind === 'info' ? '' : t.kind)}>{t.msg}</div>)}</div></ToastCtx.Provider>;
}

// ---------- modal ----------
export function Modal({ title, onClose, children, footer, size, icon }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'wide' | 'full'; icon?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={'modal ' + (size || '')} role="dialog" aria-modal="true">
        <div className="mh">{icon}<h2>{title}</h2><button className="btn ghost icon" onClick={onClose} aria-label="Cerrar"><X size={18} /></button></div>
        <div className="mb">{children}</div>
        {footer && <div className="mf">{footer}</div>}
      </div>
    </div>
  );
}

/** Pide un texto (motivo) antes de una acción sensible. */
export function ReasonModal({ title, hint, min = 3, confirm, danger, onClose, onConfirm }: { title: string; hint?: ReactNode; min?: number; confirm: string; danger?: boolean; onClose: () => void; onConfirm: (reason: string) => Promise<unknown> | void }) {
  const [v, setV] = useState(''); const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Volver</button>
      <button className={'btn ' + (danger ? 'danger solid' : 'primary')} disabled={v.trim().length < min || busy} onClick={async () => { setBusy(true); try { await onConfirm(v.trim()) } finally { setBusy(false) } }}>{busy && <Loader2 className="spin" size={16} />}{confirm}</button>
    </>}>
      <div className="col gap12">
        {hint && <div className="muted">{hint}</div>}
        <label className="field"><span>Motivo (obligatorio)</span><textarea className="input" autoFocus value={v} onChange={e => setV(e.target.value)} maxLength={200} /></label>
      </div>
    </Modal>
  );
}

// ---------- piezas ----------
export function Avatar({ e, size }: { e: Pick<Employee, 'name' | 'photo'> | null | undefined; size?: 'lg' }) {
  const ini = (e?.name || '?').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
  return <span className={'avatar ' + (size || '')}>{e?.photo ? <img src={e.photo} alt="" /> : ini}</span>;
}
export function ProductArt({ photo, illustration, name }: { photo: string | null; illustration?: string; name: string }) {
  if (photo) return <img src={photo} alt={name} loading="lazy" />;
  const svg = artSvg(illustration);
  if (svg) return <span style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: svg }} />;
  return <span className="faint" style={{ font: '700 26px var(--title)' }}>{name.slice(0, 1)}</span>;
}
export function Light({ minutes, t, label }: { minutes: number; t: Thresholds; label?: boolean }) {
  const l = lightFor(minutes, t);
  return <span className={'chip ' + l} title={LIGHT_LABEL[l]}><span className={'dot ' + l} />{fmtMin(minutes)}{label && ' · ' + LIGHT_LABEL[l]}</span>;
}
export const fmtMin = (m: number) => m < 1 ? '<1 min' : m < 60 ? `${Math.floor(m)} min` : `${Math.floor(m / 60)} h ${Math.floor(m % 60)} min`;
export const fmtTime = (t: number | null | undefined) => t ? new Date(t).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) : '—';
export const fmtDateTime = (t: number | null | undefined) => t ? new Date(t).toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

export function MoneyInput({ value, onChange, autoFocus, placeholder }: { value: number; onChange: (n: number) => void; autoFocus?: boolean; placeholder?: string }) {
  return <input className="input mono" inputMode="numeric" autoFocus={autoFocus} placeholder={placeholder || '$ 0'} value={value ? new Intl.NumberFormat('es-CO').format(value) : ''} onChange={e => onChange(Number(e.target.value.replace(/\D/g, '').slice(0, 10)) || 0)} />;
}

/** Conteo de billetes y monedas colombianos. showTotal muestra la suma de lo que la persona contó (no el esperado). */
export function DenomCounter({ counts, onChange, showTotal = true }: { counts: Counts; onChange: (c: Counts) => void; showTotal?: boolean }) {
  const set = (k: string, v: number) => onChange({ ...counts, [k]: Math.max(0, Math.min(9999, v || 0)) });
  return (
    <div className="col gap12">
      {(['billete', 'moneda'] as const).map(kind => (
        <div key={kind} className="col">
          <h3>{kind === 'billete' ? 'Billetes' : 'Monedas'}</h3>
          <div className="denoms">
            {DENOMINATIONS.filter(d => d.kind === kind).map(d => (
              <div className="denom" key={d.key}>
                <div className="v">{money(d.value)}<small>{counts[d.key] ? money(d.value * counts[d.key]) : ' '}</small></div>
                <input inputMode="numeric" aria-label={`Cantidad de ${kind}s de ${d.value}`} value={counts[d.key] || ''} placeholder="0" onChange={e => set(d.key, Number(e.target.value.replace(/\D/g, '')))} onFocus={e => e.target.select()} />
              </div>
            ))}
          </div>
        </div>
      ))}
      {showTotal && <div className="row between card tight"><span className="muted">Total contado por ti</span><b className="mono" style={{ fontSize: 18 }}>{money(countTotal(counts))}</b></div>}
    </div>
  );
}

export function PhotoPicker({ url, onChange, round, label = 'Foto' }: { url: string | null; onChange: (u: string | null) => void; round?: boolean; label?: string }) {
  const ref = useRef<HTMLInputElement>(null); const [busy, setBusy] = useState(false); const toast = useToast();
  return (
    <div className="row gap12">
      <span className={round ? 'avatar lg' : 'avatar lg'} style={{ borderRadius: round ? '50%' : 12 }}>{url ? <img src={url} alt="" /> : <Camera size={20} />}</span>
      <div className="col gap4">
        <button type="button" className="btn sm" disabled={busy} onClick={() => ref.current?.click()}>{busy ? <Loader2 size={14} className="spin" /> : <Camera size={14} />}{url ? 'Cambiar ' + label.toLowerCase() : 'Subir ' + label.toLowerCase()}</button>
        {url && <button type="button" className="btn sm ghost" onClick={() => onChange(null)}>Quitar</button>}
      </div>
      <input ref={ref} type="file" accept="image/*" hidden onChange={async e => {
        const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
        setBusy(true); try { onChange(await uploadImage(f)) } catch (err: any) { toast(err.message, 'bad') } finally { setBusy(false) }
      }} />
    </div>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: ReactNode }) {
  return <label className="check"><input type="checkbox" checked={on} onChange={e => onChange(e.target.checked)} />{label}</label>;
}

/** Sonido corto para avisos de cocina y pedidos listos (sin archivos externos). */
export function beep(times = 2) {
  try {
    const AC = (window.AudioContext || (window as any).webkitAudioContext); const ctx = new AC();
    for (let i = 0; i < times; i++) {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.connect(g); g.connect(ctx.destination);
      o.frequency.value = 880; const t = ctx.currentTime + i * 0.22;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o.start(t); o.stop(t + 0.2);
    }
  } catch { /* sin audio */ }
}

/** Efectivo: total, dinero recibido y cambio, actualizados mientras se escribe. */
export function CashBox({ total, received, onReceived, compact }: { total: number; received: number; onReceived: (n: number) => void; compact?: boolean }) {
  const short = received > 0 && received < total;
  const change = Math.max(0, received - total);
  return (
    <div className={'cashbox ' + (compact ? 'compact' : '')}>
      <div className="cb-row"><span>Total en efectivo</span><b className="mono">{money(total)}</b></div>
      <div className="cb-row"><span>Dinero recibido</span><div style={{ width: 150 }}><MoneyInput value={received} onChange={onReceived} placeholder={money(total)} /></div></div>
      <div className="cb-bills">
        {[2000, 5000, 10000, 20000, 50000, 100000].map(v => <button key={v} type="button" className="btn sm" onClick={() => onReceived(received + v)} title="Suma al dinero recibido">{money(v)}</button>)}
        <button type="button" className="btn sm primary" onClick={() => onReceived(total)}>Valor exacto</button>
        {received > 0 && <button type="button" className="btn sm ghost" onClick={() => onReceived(0)}>Borrar</button>}
      </div>
      <div className={'cb-change ' + (short ? 'bad' : change ? 'ok' : '')}>
        <span>{short ? 'Faltan' : 'Cambio para el cliente'}</span>
        <b className="mono">{money(short ? total - received : change)}</b>
      </div>
    </div>
  );
}
