import { useMemo, useRef, useState } from 'react';
import { Plus, Trash2, Star, Loader2, Banknote, CreditCard, Smartphone, Landmark, CircleDollarSign } from 'lucide-react';
import { money, itemTotal, orderTotal, RECEIPT_LABEL, type Order, type PaymentKind } from '@pos/shared';
import { useStore } from '../store';
import { Modal, MoneyInput, CashBox, fmtDateTime, useToast } from '../ui';
import { orderFlags } from '../util';
import { api, ApiError, newKey } from '../api';

const ICON: Record<PaymentKind, any> = { cash: Banknote, debit: CreditCard, credit: CreditCard, wallet: Smartphone, transfer: Landmark, other: CircleDollarSign };
type L = { methodId: string; amount: number; reference: string };

/**
 * Cobro de un pedido, de una parte de una cuenta dividida (part) o abono a una cuenta por cobrar (receivable).
 * El servidor valida montos, referencias, caja abierta y evita duplicados con la clave del cobro.
 */
export function PaymentModal({ order, onClose, onDone, onBlocked, part, receivable }: { order: Order; onClose: () => void; onDone: (full: boolean) => void; onBlocked: () => void; part?: { id: string; label: string; due: number }; receivable?: { id: string; due: number } }) {
  const { s, refresh } = useStore(); const toast = useToast();
  const f0 = orderFlags(order, s.payments);
  const f = part ? { ...f0, due: part.due } : receivable ? { ...f0, due: receivable.due } : f0;
  const methods = s.settings.paymentMethods.filter(m => m.active);
  const cash = methods.find(m => m.kind === 'cash');
  const [amount, setAmount] = useState(f.due);
  const [lines, setLines] = useState<L[]>([{ methodId: (cash || methods[0])?.id, amount: f.due, reference: '' }]);
  const [received, setReceived] = useState(0);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey()); // misma clave si se repite el clic: el servidor no duplica el cobro
  const m = (id: string) => methods.find(x => x.id === id)!;
  const parts = s.payments.filter(p => p.orderId === order.id && p.status === 'ok').length;

  const setAmt = (v: number) => { const a = Math.max(0, Math.min(f.due, v)); setAmount(a); setLines(ls => ls.length === 1 ? [{ ...ls[0], amount: a }] : ls) };
  const setLine = (i: number, patch: Partial<L>) => setLines(ls => {
    const n = ls.map((l, j) => j === i ? { ...l, ...patch } : l);
    if ('amount' in patch && n.length > 1) { const last = n.length - 1; if (i !== last) n[last] = { ...n[last], amount: Math.max(0, amount - n.slice(0, last).reduce((a, l) => a + l.amount, 0)) } }
    return n;
  });
  const sum = lines.reduce((a, l) => a + l.amount, 0);
  const cashLine = lines.find(l => m(l.methodId)?.kind === 'cash');
  const change = cashLine ? Math.max(0, (received || cashLine.amount) - cashLine.amount) : 0;
  const problems = useMemo(() => {
    const p: string[] = [];
    if (amount <= 0) p.push('El valor a cobrar debe ser mayor que cero');
    if (sum !== amount) p.push(`Los métodos suman ${money(sum)} y deben sumar ${money(amount)}`);
    if (lines.some(l => l.amount <= 0)) p.push('Cada método debe tener un valor');
    if (lines.filter(l => m(l.methodId)?.kind === 'cash').length > 1) p.push('Usa una sola línea de efectivo');
    for (const l of lines) if (m(l.methodId)?.requiresReference && !l.reference.trim()) p.push(`Escribe la referencia o número de aprobación de ${m(l.methodId).name}`);
    if (cashLine && received && received < cashLine.amount) p.push(`Faltan ${money(cashLine.amount - received)} en efectivo: no se puede registrar como pagado`);
    return p;
  }, [amount, sum, lines, received, cashLine]); // eslint-disable-line

  const submit = async () => {
    if (problems.length || busy) return;
    setBusy(true);
    try {
      const partial = amount < f.due;
      const cashReceived = cashLine ? (received || cashLine.amount) : undefined;
      const r = receivable
        ? await api('POST', `/receivables/${receivable.id}/payments`, { idempotencyKey: key.current, cashReceived, lines })
        : await api('POST', `/orders/${order.id}/payments`, { idempotencyKey: key.current, amount, cashReceived, partId: part?.id, splitLabel: part ? part.label : partial || parts ? `Abono ${parts + 1}` : '', lines });
      if (receivable) { toast('Abono registrado', 'ok'); await refresh(); onDone(r.receivable.status === 'paid'); return }
      key.current = newKey();
      toast(r.payment.change ? `Pago registrado. Cambio: ${money(r.payment.change)}` : 'Pago registrado', 'ok');
      await refresh();
      onDone(r.order.status === 'paid' && !part);
    } catch (e: any) {
      if (e instanceof ApiError && e.code === 'PENDING_KITCHEN') { onBlocked(); return }
      toast(e.message, 'bad'); refresh();
    } finally { setBusy(false) }
  };

  return (
    <Modal size="wide" title={part ? `${part.label}: cobrar ${money(f.due)}` : receivable ? `Abono a cuenta por cobrar · saldo ${money(f.due)}` : `Cobrar ${money(f.due)}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary lg" disabled={!!problems.length || busy} onClick={submit}>{busy && <Loader2 size={16} className="spin" />}Registrar pago de {money(amount)}</button>
    </>}>
      <div className="col gap16">
        <div className="field"><span>¿Cuánto se cobra ahora?</span>
          <div className="row wrap">
            <div style={{ width: 180 }}><MoneyInput value={amount} onChange={setAmt} /></div>
            <button className={'btn sm ' + (amount === f.due ? 'primary' : '')} onClick={() => setAmt(f.due)}>Todo el saldo</button>
          </div>
          {amount < f.due && <span className="faint small">Abono parcial: quedará un saldo de {money(f.due - amount)}.</span>}
        </div>

        <div className="field"><span>Método de pago {lines.length > 1 && '(pago mixto)'}</span>
          <div className="paylines">
            {lines.map((l, i) => {
              const mm = m(l.methodId);
              return (
                <div className="pl" key={i}>
                  <label className="field"><span>Método</span><select className="input" value={l.methodId} onChange={e => setLine(i, { methodId: e.target.value })}>{methods.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
                  <label className="field"><span>Valor</span><MoneyInput value={l.amount} onChange={v => setLine(i, { amount: v })} /></label>
                  {mm?.kind !== 'cash' ? <label className="field"><span>Referencia{mm?.requiresReference ? ' (obligatoria)' : ''}</span><input className="input mono" value={l.reference} placeholder="N.º de aprobación o comprobante" onChange={e => setLine(i, { reference: e.target.value })} /></label> : <div />}
                  {lines.length > 1 ? <button className="btn icon ghost" aria-label="Quitar método" onClick={() => setLines(ls => ls.filter((_, j) => j !== i).map((x, _j, arr) => arr.length === 1 ? { ...x, amount } : x))}><Trash2 size={16} /></button> : <div />}
                </div>
              );
            })}
          </div>
          {lines.length === 1 && <div className="methods" style={{ marginTop: 8 }}>
            {methods.map(x => { const I = ICON[x.kind]; return <button key={x.id} className={'btn sm ' + (lines[0].methodId === x.id ? 'primary' : '')} onClick={() => setLine(0, { methodId: x.id })}><I size={14} />{x.name}</button> })}
          </div>}
          <button className="btn sm ghost" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={() => setLines(ls => [...ls, { methodId: (methods.find(x => !ls.some(l => l.methodId === x.id)) || methods[0]).id, amount: Math.max(0, amount - ls.reduce((a, l) => a + l.amount, 0)), reference: '' }])}><Plus size={14} />Agregar otro método (pago mixto)</button>
        </div>

        {cashLine && cashLine.amount > 0 && <CashBox total={cashLine.amount} received={received} onReceived={setReceived} />}
        {lines.some(l => m(l.methodId)?.kind !== 'cash') && <div className="banner info small">Los pagos con tarjeta, billeteras o transferencia quedan como «por verificar» hasta que el administrador los confirme. No se suman al efectivo esperado en caja.</div>}
        {problems.length > 0 && amount > 0 && <div className="small" style={{ color: 'var(--bad)' }}>{problems[0]}</div>}
      </div>
    </Modal>
  );
}

export function Receipt({ order }: { order: Order }) {
  const { s, emp, tableName } = useStore();
  const ps = s.payments.filter(p => p.orderId === order.id && p.status === 'ok');
  const cu = s.customers.find(c => c.id === order.customerId);
  return (
    <div className="receipt">
      <div className="center"><b>{s.settings.name}</b><br />{tableName(order)} · Pedido #{order.number}<br />{fmtDateTime(order.paidAt || Date.now())}</div>
      <div>{'-'.repeat(34)}</div>
      {order.items.filter(i => i.status !== 'cancelled').map(i => <div key={i.id} className="rr"><span>{i.qty} {i.name}</span><span>{money(itemTotal(i))}</span></div>)}
      {order.delivery?.fee ? <div className="rr"><span>Domicilio</span><span>{money(order.delivery.fee)}</span></div> : null}
      <div>{'-'.repeat(34)}</div>
      <div className="rr"><b>TOTAL</b><b>{money(orderTotal(order))}</b></div>
      {ps.flatMap(p => p.lines.map((l, j) => <div key={p.id + j} className="rr"><span>{p.splitLabel && j === 0 ? `${p.splitLabel}: ` : ''}{l.methodName}{l.reference ? ` ${l.reference}` : ''}</span><span>{money(l.amount)}</span></div>))}
      {ps.filter(p => p.cashReceived > 0).map(p => <div key={p.id + 'r'} className="rr"><span>Efectivo recibido</span><span>{money(p.cashReceived)}</span></div>)}
      {order.status === 'credit' && <div className="rr"><b>SALDO POR COBRAR</b><b>{money(orderTotal(order) - ps.reduce((a, p) => a + p.amount, 0))}</b></div>}
      {ps.some(p => p.change) && <div className="rr"><span>Cambio</span><span>{money(ps.reduce((a, p) => a + p.change, 0))}</span></div>}
      <div>{'-'.repeat(34)}</div>
      <div>{RECEIPT_LABEL[order.receiptType || 'simple']}</div>
      <div>Cliente: {cu ? cu.name : 'Consumidor final'}</div>
      {cu && order.receiptType === 'nominal' && cu.docNumber && <div>{cu.docType} {cu.docNumber}</div>}
      <div>Atendió: {emp(ps[ps.length - 1]?.cashierId || order.createdBy)}</div>
      <div className="center" style={{ marginTop: 8 }}>Comprobante de pago, no es factura electrónica.<br />¡Gracias por tu visita!</div>
    </div>
  );
}

const RLAB = ['', 'Muy mala', 'Mala', 'Regular', 'Buena', '¡Excelente!'];
/** Pantalla para que el cliente califique la atención en caja. */
export function RatingModal({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { s, act, emp } = useStore();
  const [stars, setStars] = useState(0); const [tags, setTags] = useState<string[]>([]); const [comment, setComment] = useState('');
  const p = s.payments.filter(x => x.orderId === orderId && x.status === 'ok').pop();
  return (
    <Modal title="¿Cómo te atendieron?" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Omitir</button><button className="btn primary" disabled={!stars} onClick={async () => { if (await act('POST', '/ratings', { orderId, stars, tags, comment }, '¡Gracias por calificar!')) onClose() }}>Enviar calificación</button></>}>
      <div className="col gap16" style={{ alignItems: 'center', textAlign: 'center' }}>
        <div className="muted">Gira la pantalla hacia el cliente. Califica la atención de <b>{emp(p?.cashierId)}</b>.</div>
        <div className="stars">{[1, 2, 3, 4, 5].map(n => <button key={n} className={n <= stars ? 'on' : ''} onClick={() => setStars(n)} aria-label={`${n} estrellas`}><Star size={42} fill="currentColor" /></button>)}</div>
        <b style={{ minHeight: 20 }}>{RLAB[stars]}</b>
        <div className="row wrap" style={{ justifyContent: 'center' }}>{s.settings.ratingTags.map(t => <button key={t} className={'btn sm ' + (tags.includes(t) ? 'primary' : '')} onClick={() => setTags(tags.includes(t) ? tags.filter(x => x !== t) : [...tags, t])}>{t}</button>)}</div>
        <input className="input" placeholder="Comentario (opcional)" value={comment} maxLength={300} onChange={e => setComment(e.target.value)} />
      </div>
    </Modal>
  );
}
