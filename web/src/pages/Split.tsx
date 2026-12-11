import { useMemo, useState } from 'react';
import { Users, Plus, Trash2, Wallet, ShieldCheck, Share2, Lock } from 'lucide-react';
import { money, itemTotal, splitStatus, SPLIT_MODE_LABEL, PART_STATUS_LABEL, type Order, type SplitMode, type Customer } from '@pos/shared';
import { useStore } from '../store';
import { Modal, MoneyInput, Avatar } from '../ui';
import { orderFlags } from '../util';
import { PaymentModal } from './Payment';
import { CustomerPicker } from './CustomerPicker';

/** Misma regla que el servidor: múltiplos de $100 y la última persona absorbe la diferencia. */
export function equalParts(base: number, n: number) {
  const each = Math.floor(base / n / 100) * 100 || Math.floor(base / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? base - each * (n - 1) : each));
}

export function SplitModal({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: () => void }) {
  const { s, act } = useStore();
  const f = orderFlags(order, s.payments);
  const base = f.due;
  const [mode, setMode] = useState<SplitMode>('equal');
  const [n, setN] = useState(2);
  const [names, setNames] = useState<string[]>(['Persona 1', 'Persona 2']);
  const [custom, setCustom] = useState<{ label: string; amount: number }[]>([{ label: 'Persona 1', amount: 0 }, { label: 'Persona 2', amount: 0 }]);
  const live = order.items.filter(i => i.status !== 'cancelled');
  const [units, setUnits] = useState<Record<string, number[]>>({}); // itemId -> unidades por persona
  const people = mode === 'items' ? names : [];
  const setPeople = (k: number) => { const nn = Array.from({ length: k }, (_, i) => names[i] || `Persona ${i + 1}`); setNames(nn); setUnits(u => Object.fromEntries(Object.entries(u).map(([id, a]) => [id, nn.map((_, i) => a[i] || 0)]))) };
  const row = (id: string) => units[id] || names.map(() => 0);
  const assigned = (id: string) => Math.round(row(id).reduce((a, x) => a + x, 0) * 1000) / 1000;
  const perPerson = names.map((_, p) => live.reduce((a, it) => a + (itemTotal(it) / it.qty) * (row(it.id)[p] || 0), 0) + (order.delivery?.fee || 0) / names.length);
  const itemsOk = live.every(it => Math.abs(assigned(it.id) - it.qty) < 0.01);
  const customSum = custom.reduce((a, p) => a + p.amount, 0);
  const preview = useMemo(() => equalParts(base, n), [base, n]);

  const submit = async () => {
    let body: any;
    if (mode === 'equal') body = { mode, people: n, labels: names.slice(0, n) };
    else if (mode === 'custom') body = { mode, parts: custom.filter(p => p.amount > 0) };
    else body = { mode, parts: names.map((label, p) => ({ label, items: live.filter(it => (row(it.id)[p] || 0) > 0).map(it => ({ itemId: it.id, units: row(it.id)[p] })) })) };
    if (await act('POST', `/orders/${order.id}/split`, body, 'Cuenta dividida')) onDone();
  };
  const canSubmit = mode === 'equal' ? n >= 2 : mode === 'custom' ? custom.some(p => p.amount > 0) && customSum <= base : itemsOk && names.length >= 2 && perPerson.every(v => v > 0) && f.paid === 0;

  return (
    <Modal size="wide" title={`Dividir cuenta · ${money(base)}`} icon={<Users size={20} />} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!canSubmit} onClick={submit}>Dividir</button></>}>
      <div className="col gap16">
        <div className="seg" style={{ alignSelf: 'flex-start' }}>{(['equal', 'items', 'custom'] as SplitMode[]).map(m => <button key={m} className={mode === m ? 'on' : ''} onClick={() => { setMode(m); if (m === 'items' && names.length < 2) setPeople(2) }}>{SPLIT_MODE_LABEL[m]}</button>)}</div>
        {f.paid > 0 && <div className="banner info small">Ya se recibieron {money(f.paid)}. Se divide el saldo pendiente de {money(base)}.</div>}

        {mode === 'equal' && <>
          <div className="row wrap gap12"><span className="muted">Número de personas</span>
            <span className="qty"><button onClick={() => { const k = Math.max(2, n - 1); setN(k); setNames(Array.from({ length: k }, (_, i) => names[i] || `Persona ${i + 1}`)) }}>−</button><span style={{ minWidth: 36 }}>{n}</span><button onClick={() => { const k = Math.min(30, n + 1); setN(k); setNames(Array.from({ length: k }, (_, i) => names[i] || `Persona ${i + 1}`)) }}>+</button></span>
            <span className="chip accent">Cada persona: {money(preview[0])}</span></div>
          <div className="parts">{preview.map((v, i) => <div key={i} className="part"><input className="input" value={names[i] || `Persona ${i + 1}`} onChange={e => setNames(nm => { const c = [...nm]; c[i] = e.target.value; return c })} /><span className="amt">{money(v)}</span>{i === n - 1 && v !== preview[0] && <span className="faint tiny">Incluye {money(v - preview[0])} de redondeo</span>}</div>)}</div>
        </>}

        {mode === 'custom' && <>
          {custom.map((p, i) => (
            <div key={i} className="row">
              <input className="input grow" value={p.label} onChange={e => setCustom(c => c.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} />
              <div style={{ width: 170 }}><MoneyInput value={p.amount} onChange={v => setCustom(c => c.map((x, j) => j === i ? { ...x, amount: v } : x))} /></div>
              <button className="btn icon ghost" disabled={custom.length <= 1} onClick={() => setCustom(c => c.filter((_, j) => j !== i))} aria-label="Quitar"><Trash2 size={15} /></button>
            </div>
          ))}
          <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setCustom(c => [...c, { label: `Persona ${c.length + 1}`, amount: Math.max(0, base - customSum) }])}><Plus size={14} />Agregar persona</button>
          <div className={'banner small ' + (customSum === base ? 'ok' : customSum > base ? 'bad' : 'warn')}>
            {customSum === base ? 'Los valores cubren toda la cuenta.' : customSum > base ? `Los valores superan la cuenta en ${money(customSum - base)}.` : `Saldo pendiente sin asignar: ${money(base - customSum)}. Se podrá cobrar aparte.`}
          </div>
        </>}

        {mode === 'items' && (f.paid > 0 ? <div className="banner warn">La división por productos se hace antes de recibir pagos. Usa partes iguales o valores personalizados para el saldo.</div> : <>
          <div className="row wrap">{names.map((nm, i) => <input key={i} className="input" style={{ width: 130 }} value={nm} onChange={e => setNames(x => { const c = [...x]; c[i] = e.target.value; return c })} />)}
            <button className="btn sm" onClick={() => setPeople(Math.min(12, names.length + 1))}><Plus size={14} />Persona</button>
            {names.length > 2 && <button className="btn sm ghost" onClick={() => setPeople(names.length - 1)}>Quitar última</button>}</div>
          <div className="scroll-x">
            <table className="assign">
              <thead><tr><th>Producto</th>{people.map((p, i) => <th key={i}>{p}</th>)}<th /></tr></thead>
              <tbody>{live.map(it => {
                const a = assigned(it.id); const off = Math.abs(a - it.qty) >= 0.01;
                return (
                  <tr key={it.id} className={off ? 'off' : ''}>
                    <td><b>{it.qty}× {it.name}</b><div className="faint tiny">{money(itemTotal(it))}{off ? ` · asignado ${a} de ${it.qty}` : ''}</div></td>
                    {people.map((_, p) => <td key={p}><input inputMode="decimal" value={row(it.id)[p] || ''} placeholder="0" onChange={e => { const v = Math.max(0, Number(e.target.value.replace(',', '.')) || 0); setUnits(u => ({ ...u, [it.id]: row(it.id).map((x, j) => j === p ? v : x) })) }} />
                      <button className="btn sm ghost" style={{ height: 22, padding: '0 6px', marginTop: 2 }} onClick={() => setUnits(u => ({ ...u, [it.id]: people.map((_, j) => (j === p ? it.qty : 0)) }))} title="Asignar todo a esta persona">todo</button></td>)}
                    <td><button className="btn sm" title="Compartir entre todos" onClick={() => setUnits(u => ({ ...u, [it.id]: people.map(() => Math.round((it.qty / people.length) * 1000) / 1000) }))}><Share2 size={13} />Compartir</button></td>
                  </tr>
                );
              })}</tbody>
              <tfoot><tr><td><b>Total por persona</b></td>{perPerson.map((v, i) => <td key={i}><b className="mono">{money(v)}</b></td>)}<td /></tr></tfoot>
            </table>
          </div>
          {!itemsOk && <div className="small" style={{ color: 'var(--bad)' }}>Hay productos sin asignar o asignados de más (marcados en rojo). Cada producto debe quedar asignado completo una sola vez.</div>}
        </>)}
      </div>
    </Modal>
  );
}

/** Tarjetas por persona con su estado de pago, en tiempo real para todos los dispositivos. */
export function SplitBoard({ order, onClose }: { order: Order; onClose: () => void }) {
  const { s, act, can } = useStore();
  const st = splitStatus(order, s.payments);
  const [pay, setPay] = useState<{ id?: string; label: string; due: number } | null>(null);
  const locked = st.parts.some(p => p.paid > 0);
  const pct = st.total ? Math.min(100, (st.paid / st.total) * 100) : 0;
  return (
    <Modal size="wide" title={`Cuenta dividida · ${SPLIT_MODE_LABEL[order.split!.mode]}`} icon={<Users size={20} />} onClose={onClose}
      footer={<>{!locked && order.status === 'open' && <button className="btn ghost" style={{ marginRight: 'auto' }} onClick={async () => { if (await act('DELETE', `/orders/${order.id}/split`, undefined, 'División quitada')) onClose() }}>Quitar división</button>}<button className="btn" onClick={onClose}>Cerrar</button></>}>
      <div className="col gap16">
        <div className="card col gap12">
          <div className="row between wrap"><b style={{ font: '700 18px var(--title)' }}>{st.donePeople} de {st.parts.length} personas han pagado</b>{order.status !== 'open' && <span className="chip ok">Cuenta cerrada</span>}</div>
          <div className="progress" aria-label="Progreso de pago"><i style={{ width: pct + '%' }} /></div>
          <div className="grid3 small">
            <div className="kpi"><span className="muted">Total de la cuenta</span><b style={{ fontSize: 18 }}>{money(st.total)}</b></div>
            <div className="kpi"><span className="muted">Total recibido</span><b style={{ fontSize: 18, color: 'var(--ok)' }}>{money(st.paid)}</b></div>
            <div className="kpi"><span className="muted">Saldo pendiente</span><b style={{ fontSize: 18, color: st.due ? 'var(--bad)' : undefined }}>{money(st.due)}</b></div>
          </div>
        </div>
        <div className="parts">
          {st.parts.map(p => (
            <div key={p.id} className={'part ' + p.status}>
              <div className="row between"><b>{p.label}</b><span className={'chip ' + (p.status === 'paid' ? 'ok' : p.status === 'partial' ? 'warn' : '')}>{PART_STATUS_LABEL[p.status]}</span></div>
              <span className="amt">{money(p.amount)}</span>
              {p.items.length > 0 && <div className="faint tiny">{p.items.map(x => `${Math.round(x.units * 100) / 100}× ${x.name}`).join(', ')}</div>}
              <div className="row between small"><span className="muted">Pagado</span><span className="mono">{money(p.paid)}</span></div>
              <div className="row between small"><span className="muted">Saldo</span><b className="mono">{money(p.due)}</b></div>
              {p.methods.length > 0 && <div className="faint tiny">{p.methods.join(' + ')}</div>}
              {p.due > 0 && can('orders.charge') && order.status === 'open' && <button className="btn primary sm" onClick={() => setPay({ id: p.id, label: p.label, due: p.due })}><Wallet size={14} />Cobrar {money(p.due)}</button>}
            </div>
          ))}
          {st.unassigned > 0 && (
            <div className="part partial">
              <div className="row between"><b>Sin asignar</b><span className="chip warn">Pendiente</span></div>
              <span className="amt">{money(st.unassigned)}</span>
              <span className="faint tiny">Saldo que no quedó en ninguna parte (valores personalizados o productos agregados después).</span>
              {can('orders.charge') && order.status === 'open' && <button className="btn sm" onClick={() => setPay({ label: 'Saldo sin asignar', due: st.unassigned })}><Wallet size={14} />Cobrar</button>}
            </div>
          )}
        </div>
      </div>
      {pay && <PaymentModal order={order} part={pay.id ? { id: pay.id, label: pay.label, due: pay.due } : undefined} onClose={() => setPay(null)} onBlocked={() => setPay(null)} onDone={() => setPay(null)} />}
    </Modal>
  );
}

/** Liberar la mesa: con saldo pendiente se bloquea, salvo autorización de un administrador (cuenta por cobrar). */
export function CloseOrderModal({ order, onClose, onClosed }: { order: Order; onClose: () => void; onClosed: () => void }) {
  const { s, act, can, emp } = useStore();
  const f = orderFlags(order, s.payments);
  const [debt, setDebt] = useState(false);
  const [cust, setCust] = useState<Customer | null>(s.customers.find(c => c.id === order.customerId) || null);
  const [reason, setReason] = useState('');
  const admins = s.employees.filter(e => e.active && (e.role === 'owner' || e.role === 'admin'));
  const [ap, setAp] = useState<string>(''); const [pin, setPin] = useState('');
  const self = can('debts.authorize');
  const ok = cust && (cust.phone || cust.docNumber) && reason.trim().length >= 5 && (self || (ap && pin.length >= 4));
  return (
    <Modal title={debt ? 'Dejar saldo como cuenta por cobrar' : 'Saldo pendiente'} icon={<Lock size={20} />} onClose={onClose} footer={debt ? <>
      <button className="btn" onClick={() => setDebt(false)}>Volver</button>
      <button className="btn danger solid" disabled={!ok} onClick={async () => { if (await act('POST', `/orders/${order.id}/close`, { debt: true, customerId: cust!.id, reason, approverId: self ? undefined : ap, approverPin: self ? undefined : pin }, 'Cuenta por cobrar registrada. Mesa liberada.')) onClosed() }}><ShieldCheck size={16} />Autorizar y liberar mesa</button>
    </> : <>
      {can('orders.charge') && <button className="btn" onClick={() => setDebt(true)}>Dejar saldo por cobrar</button>}
      <button className="btn primary" onClick={onClose}>Seguir cobrando</button>
    </>}>
      {!debt ? (
        <div className="col gap12">
          <div className="banner bad"><b>Esta cuenta tiene un saldo pendiente. Completa los pagos antes de liberar la mesa.</b></div>
          <div className="row between"><span className="muted">Saldo pendiente</span><b className="mono" style={{ fontSize: 20 }}>{money(f.due)}</b></div>
          <p className="faint small" style={{ margin: 0 }}>Solo un administrador puede autorizar que el saldo quede como cuenta por cobrar. No se registra como dinero en caja.</p>
        </div>
      ) : (
        <div className="col gap12">
          <div className="row between"><span className="muted">Valor adeudado</span><b className="mono" style={{ fontSize: 20 }}>{money(f.due)}</b></div>
          <div className="field"><span>Cliente responsable (con celular o identificación)</span><CustomerPicker value={cust} onChange={setCust} /></div>
          <label className="field"><span>Motivo</span><input className="input" value={reason} onChange={e => setReason(e.target.value)} placeholder="Ej.: cliente frecuente, paga mañana" /></label>
          {self ? <div className="banner info small"><ShieldCheck size={16} />Autorizas tú ({s.me.name}). Quedará registrado con fecha y hora.</div> : <>
            <div className="field"><span>Autoriza</span><div className="row wrap">{admins.map(a => <button key={a.id} className={'btn ' + (ap === a.id ? 'primary' : '')} onClick={() => setAp(a.id)}><Avatar e={a} />{a.name}</button>)}</div></div>
            {ap && <label className="field"><span>PIN de {emp(ap)}</span><input className="input mono" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>}
          </>}
        </div>
      )}
    </Modal>
  );
}
