import { useState } from 'react';
import { Wallet, HandCoins } from 'lucide-react';
import { money } from '@pos/shared';
import { useStore } from '../store';
import { fmtDateTime } from '../ui';
import { PaymentModal } from './Payment';

/** Cuentas por cobrar: saldos autorizados por un administrador. Un abono entra a la caja el día que se recibe. */
export default function ReceivablesPage() {
  const { s, emp, can } = useStore();
  const [view, setView] = useState<'open' | 'paid'>('open');
  const [pay, setPay] = useState<string | null>(null);
  const due = (id: string) => { const rc = s.receivables.find(x => x.id === id)!; return Math.max(0, rc.amount - s.payments.filter(p => p.receivableId === id && p.status === 'ok').reduce((a, p) => a + p.amount, 0)) };
  const list = s.receivables.filter(x => x.status === view).sort((a, b) => b.at - a.at);
  const totalOpen = s.receivables.filter(x => x.status === 'open').reduce((a, x) => a + due(x.id), 0);
  const cur = pay ? s.receivables.find(x => x.id === pay) : null;
  const order = cur ? s.orders.find(o => o.id === cur.orderId) : null;
  return (
    <div className="col gap16">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div className="seg"><button className={view === 'open' ? 'on' : ''} onClick={() => setView('open')}>Pendientes</button><button className={view === 'paid' ? 'on' : ''} onClick={() => setView('paid')}>Pagadas (30 días)</button></div>
        <div className="grow" />
        <div className="card tight row"><HandCoins size={18} /><span className="muted small">Por cobrar</span><b className="mono">{money(totalOpen)}</b></div>
      </div>
      {list.length === 0 && <div className="card empty">{view === 'open' ? 'No hay cuentas por cobrar pendientes.' : 'No hay cuentas pagadas recientes.'}</div>}
      <div className="board">
        {list.map(rc => {
          const c = s.customers.find(x => x.id === rc.customerId); const d = due(rc.id);
          const abonos = s.payments.filter(p => p.receivableId === rc.id && p.status === 'ok');
          return (
            <div key={rc.id} className={'ocard ' + (rc.status === 'paid' ? 'green' : 'orange')} style={{ cursor: 'default' }}>
              <div className="row between"><b style={{ font: '700 16px var(--title)' }}>{c?.name || 'Cliente'}</b><span className={'chip ' + (rc.status === 'paid' ? 'ok' : 'warn')}>{rc.status === 'paid' ? 'Pagada' : 'Pendiente'}</span></div>
              <div className="faint small">{[c?.docNumber && `${c.docType} ${c.docNumber}`, c?.phone].filter(Boolean).join(' · ')}</div>
              <div className="row between"><span className="muted small">Pedido #{rc.orderNumber} · {fmtDateTime(rc.at)}</span></div>
              <div className="row between"><span className="muted">Adeudado</span><span className="mono">{money(rc.amount)}</span></div>
              {abonos.map(p => <div key={p.id} className="row between small"><span className="faint">Abono {fmtDateTime(p.createdAt)} · {emp(p.cashierId)}</span><span className="mono">{money(p.amount)}</span></div>)}
              <div className="row between"><span className="muted">Saldo</span><b className="mono" style={{ fontSize: 18 }}>{money(d)}</b></div>
              <div className="faint tiny">Motivo: {rc.reason}<br />Autorizó {emp(rc.authorizedBy)} · solicitó {emp(rc.requestedBy)}</div>
              {rc.status === 'open' && can('orders.charge') && <button className="btn primary" disabled={!s.myShift} title={s.myShift ? '' : 'Abre tu caja para recibir el pago'} onClick={() => setPay(rc.id)}><Wallet size={16} />Registrar pago</button>}
            </div>
          );
        })}
      </div>
      {cur && order && <PaymentModal order={order} receivable={{ id: cur.id, due: due(cur.id) }} onClose={() => setPay(null)} onBlocked={() => setPay(null)} onDone={() => setPay(null)} />}
      {cur && !order && <div className="banner warn">El pedido de esta cuenta ya no está en la vista reciente. Recarga la página.</div>}
    </div>
  );
}
