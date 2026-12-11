import { useState } from 'react';
import { BadgePercent, ShieldCheck } from 'lucide-react';
import { money } from '@pos/shared';
import { useStore } from '../store';
import { Modal, MoneyInput, Avatar } from '../ui';

export interface DiscountDraft { kind: 'percent' | 'amount'; value: number; reason: string; approverId?: string; approverPin?: string }

/**
 * Descuento por porcentaje o valor. Quien no tiene el permiso necesita que un administrador escriba su PIN aquí mismo.
 * El servidor vuelve a validar todo y deja el registro en la auditoría.
 */
export function DiscountModal({ subtotal, initial, onClose, onApply }: { subtotal: number; initial?: DiscountDraft | null; onClose: () => void; onApply: (d: DiscountDraft | null) => void }) {
  const { s, can, emp } = useStore();
  const [kind, setKind] = useState<'percent' | 'amount'>(initial?.kind || 'percent');
  const [value, setValue] = useState(initial?.value || 0);
  const [reason, setReason] = useState(initial?.reason || '');
  const [ap, setAp] = useState(initial?.approverId || ''); const [pin, setPin] = useState('');
  const self = can('discounts.apply');
  const admins = s.employees.filter(e => e.active && (e.role === 'owner' || e.role === 'admin'));
  const amount = kind === 'percent' ? Math.round((subtotal * value) / 100) : Math.min(value, subtotal);
  const ok = value > 0 && (kind === 'amount' ? value <= subtotal : value <= 100) && reason.trim().length >= 3 && (self || (ap && pin.length >= 4));
  return (
    <Modal title="Descuento" icon={<BadgePercent size={20} />} onClose={onClose} footer={<>
      {initial && <button className="btn ghost" style={{ marginRight: 'auto' }} onClick={() => onApply(null)}>Quitar descuento</button>}
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={!ok} onClick={() => onApply({ kind, value, reason: reason.trim(), approverId: self ? undefined : ap, approverPin: self ? undefined : pin })}>Aplicar −{money(amount)}</button>
    </>}>
      <div className="col gap12">
        <div className="seg" style={{ alignSelf: 'flex-start' }}><button className={kind === 'percent' ? 'on' : ''} onClick={() => setKind('percent')}>Porcentaje</button><button className={kind === 'amount' ? 'on' : ''} onClick={() => setKind('amount')}>Valor</button></div>
        {kind === 'percent' ? (
          <div className="row wrap">
            <input className="input mono" style={{ width: 110 }} inputMode="decimal" autoFocus value={value || ''} placeholder="0" onChange={e => setValue(Math.min(100, Number(e.target.value.replace(',', '.')) || 0))} /><span className="muted">%</span>
            {[5, 10, 15, 20].map(v => <button key={v} className={'btn sm ' + (value === v ? 'primary' : '')} onClick={() => setValue(v)}>{v} %</button>)}
          </div>
        ) : <div style={{ width: 200 }}><MoneyInput value={value} onChange={v => setValue(Math.min(subtotal, v))} autoFocus /></div>}
        <div className="row between card tight"><span className="muted">Subtotal {money(subtotal)}</span><b className="mono">−{money(amount)}</b></div>
        <label className="field"><span>Motivo (obligatorio)</span><input className="input" value={reason} onChange={e => setReason(e.target.value)} placeholder="Ej.: cliente frecuente, demora en cocina" /></label>
        {self ? <div className="banner info small"><ShieldCheck size={16} />Autorizas tú ({s.me.name}). Queda en la auditoría.</div> : <>
          <div className="field"><span>Autoriza</span><div className="row wrap">{admins.map(a => <button key={a.id} className={'btn ' + (ap === a.id ? 'primary' : '')} onClick={() => setAp(a.id)}><Avatar e={a} />{a.name}</button>)}</div></div>
          {ap && <label className="field"><span>PIN de {emp(ap)}</span><input className="input mono" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>}
        </>}
      </div>
    </Modal>
  );
}
