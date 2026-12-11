import { useState } from 'react';
import { Plus, Store, ShoppingBag, Bike, LayoutGrid, Clock } from 'lucide-react';
import { ORDER_TYPE_LABEL, DELIVERY_STATUS_LABEL, ORDER_STATUS_LABEL, money, type OrderType, type DeliveryStatus, type Customer } from '@pos/shared';
import { useStore } from '../store';
import { useNav } from '../App';
import { Modal, Light, fmtTime, fmtMin } from '../ui';
import { kitchenLight, orderFlags } from '../util';
import { CustomerPicker } from './CustomerPicker';

export function OrdersPage() {
  const { s, can, now, emp, tableName, act } = useStore();
  const { openOrder, go } = useNav();
  const [filter, setFilter] = useState<'all' | OrderType>('all');
  const [view, setView] = useState<'open' | 'paid'>('open');
  const [creating, setCreating] = useState(false);
  // Una venta pagada con productos aún en cocina sigue visible hasta entregarse.
  const pendingDelivery = (o: typeof s.orders[number]) => o.status === 'paid' && o.items.some(i => ['sent', 'preparing', 'ready'].includes(i.status));
  const list = s.orders.filter(o => (view === 'open' ? o.status === 'open' || pendingDelivery(o) : o.status !== 'open' && !pendingDelivery(o)) && (filter === 'all' || o.type === filter)).sort((a, b) => view === 'open' ? a.createdAt - b.createdAt : b.createdAt - a.createdAt);
  const counts = (t: OrderType) => s.orders.filter(o => o.status === 'open' && o.type === t).length;

  return (
    <div>
      <div className="page-head">
        <div className="seg">
          <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>Todos</button>
          {(['table', 'counter', 'takeaway', 'delivery'] as OrderType[]).map(t => <button key={t} className={filter === t ? 'on' : ''} onClick={() => setFilter(t)}>{ORDER_TYPE_LABEL[t]}{counts(t) ? ` · ${counts(t)}` : ''}</button>)}
        </div>
        <div className="seg"><button className={view === 'open' ? 'on' : ''} onClick={() => setView('open')}>Abiertos</button><button className={view === 'paid' ? 'on' : ''} onClick={() => setView('paid')}>Cerrados hoy</button></div>
        <div className="grow" />
        {can('orders.take') && <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} />Nuevo pedido</button>}
      </div>
      {list.length === 0 && <div className="card empty">{view === 'open' ? 'No hay pedidos abiertos.' : 'Aún no hay pedidos cerrados.'}</div>}
      <div className="board">
        {list.map(o => {
          const f = orderFlags(o, s.payments); const kl = kitchenLight(o, now);
          const cu = s.customers.find(c => c.id === o.customerId);
          return (
            <button key={o.id} className={'ocard ' + (kl?.light || 'none')} onClick={() => o.status === 'open' ? openOrder(o.id) : openOrder(o.id)}>
              <div className="row between"><b style={{ font: '700 16px var(--title)' }}>{tableName(o)}</b><span className="mono">{money(f.total)}</span></div>
              <div className="row wrap gap4">
                <span className="chip">{ORDER_TYPE_LABEL[o.type]}</span>
                {o.status !== 'open' && <span className={'chip ' + (o.status === 'paid' ? 'ok' : o.status === 'credit' ? 'warn' : 'bad')}>{o.status === 'credit' ? 'Saldo por cobrar' : ORDER_STATUS_LABEL[o.status]}</span>}
                {pendingDelivery(o) && <span className="chip accent">Por entregar</span>}
                {o.split && <span className="chip">Dividida</span>}
                {o.waiterId && <span className="chip">{emp(o.waiterId)}</span>}
                {cu && <span className="chip">{cu.name}</span>}
                {o.delivery && <span className="chip accent">{DELIVERY_STATUS_LABEL[o.delivery.status]}</span>}
                {o.pickupAt && <span className="chip"><Clock size={12} />Recoge {fmtTime(o.pickupAt)}</span>}
              </div>
              {o.status === 'open' && <div className="row wrap gap4 small">
                {f.pending.length > 0 && <span className="chip warn">{f.pending.length} sin enviar</span>}
                {f.inKitchen.length > 0 && kl && <Light minutes={kl.minutes} t={kl.t} />}
                {f.ready.length > 0 && <span className="chip ok">{f.ready.length} listo{f.ready.length > 1 ? 's' : ''}</span>}
                {f.paid > 0 && <span className="chip">Pagado {money(f.paid)}</span>}
                {f.empty && <span className="chip">Sin productos</span>}
              </div>}
              <div className="faint tiny">Abierto {fmtTime(o.createdAt)} · {fmtMin((now - o.createdAt) / 60000)} · {f.count} producto{f.count === 1 ? '' : 's'}</div>
              {o.delivery && o.status === 'open' && can('orders.take') && (
                <select className="input" style={{ height: 32 }} value={o.delivery.status} onClick={e => e.stopPropagation()} onChange={e => act('PATCH', `/orders/${o.id}`, { delivery: { status: e.target.value as DeliveryStatus } }, 'Estado del domicilio actualizado')}>
                  {Object.entries(DELIVERY_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              )}
            </button>
          );
        })}
      </div>
      {creating && <NewOrder onClose={() => setCreating(false)} onTable={() => { setCreating(false); go('salon') }} onCreated={id => { setCreating(false); openOrder(id) }} />}
    </div>
  );
}

function NewOrder({ onClose, onTable, onCreated }: { onClose: () => void; onTable: () => void; onCreated: (id: string) => void }) {
  const { act } = useStore();
  const [type, setType] = useState<OrderType | null>(null);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [pickup, setPickup] = useState(20);
  const [note, setNote] = useState('');
  const create = async (t: OrderType) => {
    const body: any = { type: t, customerId: customer?.id || null, note };
    if (t === 'takeaway' && pickup) body.pickupAt = Date.now() + pickup * 60000;
    const r = await act('POST', '/orders', body); if (r) onCreated(r.id);
  };
  const opt = (t: OrderType | 'table', icon: any, title: string, desc: string) => {
    const I = icon;
    return <button className="ocard none" style={{ borderLeftWidth: 1 }} onClick={() => t === 'table' ? onTable() : t === 'counter' ? create('counter') : setType(t)}><div className="row"><I size={22} /><b style={{ fontSize: 15 }}>{title}</b></div><span className="muted small">{desc}</span></button>;
  };
  return (
    <Modal title={type ? ORDER_TYPE_LABEL[type] : 'Nuevo pedido'} onClose={onClose} footer={type && <><button className="btn" onClick={() => setType(null)}>Atrás</button><button className="btn primary" disabled={type === 'delivery' && !customer} onClick={() => create(type)}>Crear pedido</button></>}>
      {!type ? (
        <div className="board" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
          {opt('table', LayoutGrid, 'Mesa', 'Elige la mesa en el salón')}
          {opt('counter', Store, 'Mostrador', 'Cliente en caja, se cobra de inmediato. Consumidor final.')}
          {opt('takeaway', ShoppingBag, 'Para llevar', 'Con hora de recogida, cliente opcional')}
          {opt('delivery', Bike, 'Domicilio', 'Exige cliente con teléfono y dirección')}
        </div>
      ) : (
        <div className="col gap12">
          {type === 'takeaway' && <div className="field"><span>¿En cuánto tiempo recoge?</span><div className="seg">{[0, 10, 20, 30, 45, 60].map(m => <button key={m} className={pickup === m ? 'on' : ''} onClick={() => setPickup(m)}>{m ? `${m} min` : 'Sin hora'}</button>)}</div></div>}
          <div className="field"><span>Cliente{type === 'delivery' ? '' : ' (opcional: si no, consumidor final)'}</span><CustomerPicker value={customer} onChange={setCustomer} needAddress={type === 'delivery'} /></div>
          <label className="field"><span>Nota del pedido</span><input className="input" value={note} onChange={e => setNote(e.target.value)} placeholder="Opcional" /></label>
        </div>
      )}
    </Modal>
  );
}
