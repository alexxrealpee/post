import { useEffect, useMemo, useRef, useState } from 'react';
import { BadgePercent, Users, DoorOpen, Search, Send, Wallet, X, Minus, Plus, Ban, CheckCheck, StickyNote, UserRound, ChevronUp, ChevronDown, Printer, AlertTriangle } from 'lucide-react';
import { ITEM_STATUS_LABEL, ORDER_TYPE_LABEL, ORDER_STATUS_LABEL, splitStatus, orderBreakdown, money, itemTotal, type Order, type OrderItem, type Product } from '@pos/shared';
import { useStore } from '../store';
import { useNav } from '../App';
import { Modal, ReasonModal, ProductArt, Light, fmtTime, useToast } from '../ui';
import { orderFlags, itemMinutes } from '../util';
import { WaiterPicker } from './Floor';
import { CustomerPicker } from './CustomerPicker';
import { PaymentModal, RatingModal } from './Payment';
import { ReceiptDrawer } from './Receipt';
import { DiscountModal } from './Discount';
import { SplitModal, SplitBoard, CloseOrderModal } from './Split';
import { ApiError } from '../api';

export function OrderPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { s, can, act, now, emp, tableName } = useStore();
  const { go } = useNav();
  const toast = useToast();
  const o = s.orders.find(x => x.id === id);
  const [cat, setCat] = useState<string>('all');
  const [q, setQ] = useState('');
  const [opts, setOpts] = useState<Product | null>(null);
  const [cancel, setCancel] = useState<OrderItem | null>(null);
  const [discard, setDiscard] = useState(false);
  const [block, setBlock] = useState(false);
  const [paying, setPaying] = useState(false);
  const [rating, setRating] = useState<string | null>(null);
  const [receipt, setReceipt] = useState(false);
  const [disc, setDisc] = useState(false);
  const [waiterPick, setWaiterPick] = useState(false);
  const [custPick, setCustPick] = useState(false);
  const [note, setNote] = useState<OrderItem | null>(null);
  const [min, setMin] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [board, setBoard] = useState(false);
  const [closing, setClosing] = useState(false);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') { e.preventDefault(); search.current?.focus() } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);
  const products = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return s.products.filter(p => (cat === 'all' || p.categoryId === cat) && (!ql || p.name.toLowerCase().includes(ql)))
      .sort((a, b) => (s.categories.find(c => c.id === a.categoryId)?.order ?? 0) - (s.categories.find(c => c.id === b.categoryId)?.order ?? 0));
  }, [s.products, s.categories, cat, q]);

  if (!o) return <Modal title="Pedido" onClose={onClose}><div className="empty">Este pedido ya no está disponible.</div></Modal>;
  const f = orderFlags(o, s.payments);
  const open = o.status === 'open';
  const editable = open && can('orders.take');
  const pendingQty = (pid: string) => o.items.filter(i => i.productId === pid && i.status === 'pending').reduce((a, i) => a + i.qty, 0);
  const cu = s.customers.find(c => c.id === o.customerId);

  const add = (p: Product) => {
    if (!editable) return;
    if (!p.available) return toast('Producto agotado', 'bad');
    if (p.variants.length || p.addons.length) return setOpts(p);
    act('POST', `/orders/${o.id}/items`, { productId: p.id, qty: 1 });
  };
  const send = () => act('POST', `/orders/${o.id}/send`, undefined, f.pending.length ? 'Enviado a cocina' : 'Registrado');
  const charge = () => {
    if (f.pending.length) return setBlock(true);
    if (!s.myShift) { toast('Para cobrar primero abre tu caja', 'bad'); return go('caja') }
    if (o.split) return setBoard(true);
    setPaying(true);
  };
  const split = () => { if (f.pending.length) return setBlock(true); setSplitting(true) };
  const release = async () => {
    if (f.pending.length) return setBlock(true);
    if (f.due > 0) return setClosing(true);
    if (await act('POST', `/orders/${o.id}/close`, {}, o.type === 'table' ? 'Mesa liberada' : 'Pedido cerrado')) onClose();
  };
  const sst = o.split ? splitStatus(o, s.payments) : null;
  const ob = orderBreakdown(o);
  const groups: [string, OrderItem[]][] = [
    ['Por enviar', o.items.filter(i => i.status === 'pending')],
    ['En cocina', o.items.filter(i => i.status === 'sent' || i.status === 'preparing')],
    ['Listos para entregar', o.items.filter(i => i.status === 'ready')],
    ['Entregados', o.items.filter(i => i.status === 'delivered')],
    ['Cancelados', o.items.filter(i => i.status === 'cancelled')],
  ];

  return (
    <Modal size="full" onClose={onClose} title={<span className="row wrap" style={{ gap: 8 }}>{tableName(o)}<span className="chip">{ORDER_TYPE_LABEL[o.type]}</span>{!open && <span className={'chip ' + (o.status === 'paid' ? 'ok' : o.status === 'credit' ? 'warn' : 'bad')}>{ORDER_STATUS_LABEL[o.status]}</span>}</span>}>
      <div className="order-layout">
        <section className="order-menu" aria-label="Carta">
          {editable ? <>
            <div className="row" style={{ padding: '12px 14px 0' }}>
              <div className="rel grow"><Search size={16} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--faint)' }} /><input ref={search} className="input" style={{ paddingLeft: 34 }} placeholder="Buscar producto  ( / )" value={q} onChange={e => setQ(e.target.value)} /></div>
            </div>
            <div className="cats">
              <button className={cat === 'all' ? 'on' : ''} onClick={() => setCat('all')}>Todo</button>
              {s.categories.map(c => <button key={c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>{c.name}</button>)}
            </div>
            <div className="products">
              {products.map(p => (
                <button key={p.id} className={'prod ' + (p.available ? '' : 'off')} onClick={() => add(p)} title={p.desc}>
                  <div className="ph"><ProductArt photo={p.photo} illustration={p.illustration} name={p.name} /></div>
                  <span className="nm">{p.name}</span>
                  <span className="row between"><span className="pr">{money(p.price)}</span>{!p.available && <span className="chip bad">Agotado</span>}{(p.variants.length > 0 || p.addons.length > 0) && p.available && <span className="faint tiny">opciones</span>}</span>
                  {pendingQty(p.id) > 0 && <span className="qbadge">{pendingQty(p.id)}</span>}
                </button>
              ))}
              {products.length === 0 && <div className="empty" style={{ gridColumn: '1 / -1' }}>{s.products.length ? 'Sin resultados' : 'La carta está vacía. El propietario la crea en «Carta».'}</div>}
            </div>
          </> : (
            <div style={{ padding: 18 }} className="col gap12">
              {!open && <div className={'banner ' + (o.status === 'credit' ? 'warn' : '')}>{o.status === 'paid' ? `Pedido pagado a las ${fmtTime(o.paidAt)}.` : o.status === 'credit' ? `Cerrado a las ${fmtTime(o.paidAt)} con saldo autorizado como cuenta por cobrar.` : 'Pedido anulado.'} Solo lectura.</div>}
              {o.split && <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setBoard(true)}>Ver cuenta dividida</button>}
              {o.items.some(i => i.status === 'ready') && o.status !== 'cancelled' && can('orders.take') && <button className="btn ok" style={{ alignSelf: 'flex-start' }} onClick={() => act('POST', `/orders/${o.id}/deliver`, {}, 'Entregado')}><CheckCheck size={16} />Entregar productos listos</button>}
              <PaymentsList order={o} />
              {(o.status === 'paid' || o.status === 'credit') && <div className="row wrap"><button className="btn" onClick={() => setReceipt(true)}><Printer size={16} />Comprobante{o.prints?.length ? ` · impreso ${o.prints.length}` : ''}</button>
                {can('orders.charge') && !s.ratings.some(r => r.orderId === o.id) && <button className="btn" onClick={() => setRating(o.id)}>Calificar atención</button>}</div>}
            </div>
          )}
        </section>

        <section className={'order-ticket ' + (min ? 'min' : '')} aria-label="Pedido">
          <div className="row wrap" style={{ padding: '12px 14px', borderBottom: '1px solid var(--line)', gap: 6 }}>
            <button className="btn sm show-m icon" onClick={() => setMin(m => !m)} aria-label="Mostrar u ocultar productos">{min ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</button>
            {o.type === 'table' && <button className="chip" style={{ border: 0, cursor: editable ? 'pointer' : 'default' }} onClick={() => editable && setWaiterPick(true)}><UserRound size={12} />{o.waiterId ? emp(o.waiterId) : 'Elegir mesero'}</button>}
            <button className="chip" style={{ border: 0, cursor: editable ? 'pointer' : 'default' }} onClick={() => editable && setCustPick(true)}>{cu ? cu.name : 'Consumidor final'}</button>
            {o.delivery && <span className="chip accent" title={o.delivery.reference}>{o.delivery.address}</span>}
            <span className="faint tiny grow right">Abierto {fmtTime(o.createdAt)} por {emp(o.createdBy)}</span>
          </div>
          <div className="lines">
            {f.empty && o.items.length === 0 && <div className="empty">Toca los productos de la carta para agregarlos.</div>}
            {groups.map(([title, items]) => items.length > 0 && (
              <div key={title}>
                <div className="row between" style={{ marginTop: 10 }}><b className="small muted">{title}</b>
                  {title === 'Listos para entregar' && editable && <button className="btn sm ok" onClick={() => act('POST', `/orders/${o.id}/deliver`, {}, 'Marcado como entregado')}><CheckCheck size={14} />Entregar todo</button>}
                </div>
                {items.map(i => <Line key={i.id} i={i} now={now} editable={editable} canCancel={can('orders.cancelSent')}
                  onQty={qq => act('PATCH', `/orders/${o.id}/items/${i.id}`, { qty: qq })} onNote={() => setNote(i)}
                  onCancel={() => i.status === 'pending' ? act('PATCH', `/orders/${o.id}/items/${i.id}`, { qty: 0 }) : setCancel(i)}
                  onDeliver={() => act('POST', `/orders/${o.id}/deliver`, { itemIds: [i.id] })} />)}
              </div>
            ))}
          </div>
          <div className="totals">
            {(ob.discount > 0 || ob.tax > 0 || open) && !f.empty && <div className="row between small"><span className="muted">Subtotal</span><span className="mono">{money(ob.subtotal)}</span></div>}
            {!f.empty && (ob.discount > 0 || (open && f.paid === 0 && !o.split)) && <div className="row between small">
              {open && f.paid === 0 && !o.split ? <button className="btn sm ghost" style={{ padding: '0 6px', height: 24, color: ob.discount ? 'var(--ok)' : undefined }} onClick={() => setDisc(true)}><BadgePercent size={14} />{ob.discount ? `Descuento${o.discount?.kind === 'percent' ? ` ${o.discount.value} %` : ''}` : 'Agregar descuento'}</button> : <span className="muted">Descuento</span>}
              <span className="mono">{ob.discount ? '−' + money(ob.discount) : money(0)}</span></div>}
            {ob.tax > 0 && <div className="row between small"><span className="muted">{ob.taxName} {ob.taxRate} %{ob.taxIncluded ? ' (incluido)' : ''}</span><span className="mono">{money(ob.tax)}</span></div>}
            {o.delivery && o.delivery.fee > 0 && <div className="row between small"><span className="muted">Domicilio</span><span className="mono">{money(o.delivery.fee)}</span></div>}
            {f.paid > 0 && <div className="row between small"><span className="muted">Ya pagado</span><span className="mono">{money(f.paid)}</span></div>}
            <div className="row between"><span className="muted">{f.paid > 0 ? 'Saldo' : 'Total'}</span><span className="big">{money(f.paid > 0 ? f.due : f.total)}</span></div>
            {open && <>
              {editable && (f.pending.length > 0 || f.pendingDirect.length > 0) && <button className="btn primary lg block" onClick={send}><Send size={18} />{f.pending.length ? `Enviar a cocina (${f.pending.reduce((a, i) => a + i.qty, 0)})` : 'Registrar entrega directa'}</button>}
              {sst && <button className="btn block" style={{ height: 'auto', padding: '8px 12px', flexWrap: 'wrap' }} onClick={() => setBoard(true)}><Users size={16} />Cuenta dividida · {sst.donePeople} de {sst.parts.length} pagaron<span className="faint small">{money(sst.paid)} de {money(sst.total)}</span></button>}
              <div className="row">
                {can('orders.charge') && <button className="btn dark lg grow" disabled={f.empty || f.due <= 0} onClick={charge}><Wallet size={18} />{o.split ? 'Cobrar por persona' : `Cobrar ${money(f.due)}`}</button>}
                {editable && <button className="btn lg icon danger" title="Anular pedido" onClick={() => setDiscard(true)}><Ban size={18} /></button>}
              </div>
              <div className="row">
                {(can('orders.charge') || can('orders.take')) && !o.split && f.due > 0 && !f.empty && <button className="btn grow" onClick={split}><Users size={16} />Dividir cuenta</button>}
                {!f.empty && <button className="btn grow" onClick={release}><DoorOpen size={16} />{o.type === 'table' ? 'Liberar mesa' : 'Cerrar pedido'}</button>}
              </div>
              {f.pending.length > 0 && can('orders.charge') && <div className="faint tiny center">Hay productos sin enviar a cocina: el cobro queda bloqueado hasta enviarlos.</div>}
            </>}
          </div>
        </section>
      </div>

      {opts && <ProductOptions p={opts} onClose={() => setOpts(null)} onAdd={async b => { if (await act('POST', `/orders/${o.id}/items`, { productId: opts.id, ...b })) setOpts(null) }} />}
      {note && <NoteModal i={note} onClose={() => setNote(null)} onSave={async v => { if (await act('PATCH', `/orders/${o.id}/items/${note.id}`, { note: v })) setNote(null) }} />}
      {cancel && <CancelItem i={cancel} onClose={() => setCancel(null)} onConfirm={async (qty, reason) => { if (await act('POST', `/orders/${o.id}/items/${cancel.id}/cancel`, { qty, reason }, 'Cancelado. Cocina fue notificada.')) setCancel(null) }} />}
      {discard && <ReasonModal title="Anular pedido completo" danger confirm="Anular pedido" hint="Si algo ya se envió a cocina, cocina recibe el aviso. Queda registrado con tu nombre." onClose={() => setDiscard(false)} onConfirm={async r => { if (await act('POST', `/orders/${o.id}/cancel`, { reason: r }, 'Pedido anulado')) { setDiscard(false); onClose() } }} />}
      {block && (
        <Modal title="Productos sin enviar" icon={<AlertTriangle color="var(--warn)" />} onClose={() => setBlock(false)} footer={<>
          <button className="btn" onClick={() => setBlock(false)}>Revisar pedido</button>
          <button className="btn primary" onClick={async () => { setBlock(false); await act('POST', `/orders/${o.id}/send`, undefined, 'Enviado a cocina') }}><Send size={16} />Enviar pendientes a cocina</button>
        </>}>
          <p style={{ marginTop: 0 }}><b>Hay productos que todavía no han sido enviados a cocina. Envíalos antes de continuar con el cobro.</b></p>
          <ul className="small">{f.pending.map(i => <li key={i.id}>{i.qty}× {i.name}{i.note ? ` — ${i.note}` : ''}</li>)}</ul>
        </Modal>
      )}
      {paying && <PaymentModal order={o} onClose={() => setPaying(false)} onBlocked={() => { setPaying(false); setBlock(true) }} onDone={full => { setPaying(false); if (full) setRating(o.id) }} />}
      {splitting && <SplitModal order={o} onClose={() => setSplitting(false)} onDone={() => { setSplitting(false); setBoard(true) }} />}
      {board && o.split && <SplitBoard order={o} onClose={() => setBoard(false)} />}
      {closing && <CloseOrderModal order={o} onClose={() => setClosing(false)} onClosed={() => { setClosing(false); onClose() }} />}
      {rating && <RatingModal orderId={rating} onClose={() => { setRating(null); setReceipt(o.status !== 'open') }} />}
      {receipt && <ReceiptDrawer order={o} onClose={() => setReceipt(false)} />}
      {disc && <DiscountModal subtotal={ob.subtotal} initial={o.discount ? { kind: o.discount.kind, value: o.discount.value, reason: o.discount.reason } : null} onClose={() => setDisc(false)}
        onApply={async d => { if (await act('POST', `/orders/${o.id}/discount`, d ? d : { value: 0 }, d ? 'Descuento aplicado' : 'Descuento quitado')) setDisc(false) }} />}
      {waiterPick && <WaiterPicker title="Cambiar mesero" onClose={() => setWaiterPick(false)} onPick={async w => { await act('PATCH', `/orders/${o.id}`, { waiterId: w.id }, `Ahora atiende ${w.name}`); setWaiterPick(false) }} />}
      {custPick && <Modal title="Cliente del pedido" onClose={() => setCustPick(false)} footer={o.type !== 'delivery' && o.customerId ? <button className="btn" onClick={async () => { await act('PATCH', `/orders/${o.id}`, { customerId: null }); setCustPick(false) }}>Dejar como consumidor final</button> : undefined}>
        <CustomerPicker value={null} needAddress={o.type === 'delivery'} onChange={async c => { if (c && await act('PATCH', `/orders/${o.id}`, { customerId: c.id }, 'Cliente asignado')) setCustPick(false) }} />
      </Modal>}
    </Modal>
  );
}

function Line({ i, now, editable, canCancel, onQty, onNote, onCancel, onDeliver }: { i: OrderItem; now: number; editable: boolean; canCancel: boolean; onQty: (q: number) => void; onNote: () => void; onCancel: () => void; onDeliver: () => void }) {
  return (
    <div className={'line ' + i.status}>
      <span className="q">{i.qty}×</span>
      <div className="grow">
        <div className="nm" style={{ fontWeight: 600 }}>{i.name}</div>
        {i.addons.length > 0 && <div className="faint tiny">+ {i.addons.map(a => a.name).join(', ')}</div>}
        {i.note && <div className="tiny" style={{ color: 'var(--orange)' }}>Nota: {i.note}</div>}
        <div className="row wrap gap4" style={{ marginTop: 3 }}>
          <span className={'st ' + i.status}>{i.station === 'direct' && i.status === 'pending' ? 'Entrega directa' : ITEM_STATUS_LABEL[i.status]}</span>
          {(i.status === 'sent' || i.status === 'preparing') && <Light minutes={itemMinutes(i, now)} t={i.thresholds} />}
          {i.status === 'cancelled' && i.cancel && <span className="faint tiny">{i.cancel.reason}</span>}
        </div>
      </div>
      <div className="col" style={{ alignItems: 'flex-end', gap: 6 }}>
        <span className="mono small">{money(itemTotal(i))}</span>
        {editable && i.status === 'pending' && <div className="row gap4">
          <button className="btn sm icon ghost" onClick={onNote} aria-label="Nota"><StickyNote size={14} /></button>
          <span className="qty"><button onClick={() => onQty(i.qty - 1)} aria-label="Quitar uno"><Minus size={13} /></button><span>{i.qty}</span><button onClick={() => onQty(i.qty + 1)} aria-label="Agregar uno"><Plus size={13} /></button></span>
        </div>}
        {editable && i.status === 'ready' && <button className="btn sm" onClick={onDeliver}>Entregar</button>}
        {editable && canCancel && ['sent', 'preparing', 'ready'].includes(i.status) && <button className="btn sm ghost danger" onClick={onCancel}><X size={13} />Cancelar</button>}
      </div>
    </div>
  );
}

export function ProductOptions({ p, onClose, onAdd }: { p: Product; onClose: () => void; onAdd: (b: { qty: number; variantId?: string; addonIds: string[]; note: string }) => void }) {
  const [v, setV] = useState(p.variants[0]?.id); const [ad, setAd] = useState<string[]>([]); const [qty, setQty] = useState(1); const [note, setNote] = useState('');
  const unit = p.price + (p.variants.find(x => x.id === v)?.priceDelta || 0) + p.addons.filter(a => ad.includes(a.id)).reduce((a, x) => a + x.price, 0);
  return (
    <Modal title={p.name} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={() => onAdd({ qty, variantId: v, addonIds: ad, note })}>Agregar {money(unit * qty)}</button></>}>
      <div className="col gap16">
        {p.desc && <div className="muted">{p.desc}</div>}
        {p.isCombo && p.comboItems && <div className="banner info small">Incluye: {p.comboItems}</div>}
        {p.variants.length > 0 && <div className="field"><span>Elige una opción</span><div className="seg">{p.variants.map(x => <button key={x.id} className={v === x.id ? 'on' : ''} onClick={() => setV(x.id)}>{x.name}{x.priceDelta ? ` (+${money(x.priceDelta)})` : ''}</button>)}</div></div>}
        {p.addons.length > 0 && <div className="field"><span>Adiciones</span><div className="col gap4">{p.addons.map(a => <label key={a.id} className="check"><input type="checkbox" checked={ad.includes(a.id)} onChange={e => setAd(e.target.checked ? [...ad, a.id] : ad.filter(x => x !== a.id))} />{a.name} <span className="faint mono">+{money(a.price)}</span></label>)}</div></div>}
        <label className="field"><span>Nota para cocina</span><input className="input" maxLength={140} placeholder="Ej.: sin salsa, bien dorado" value={note} onChange={e => setNote(e.target.value)} /></label>
        <div className="row"><span className="muted">Cantidad</span><span className="qty"><button onClick={() => setQty(Math.max(1, qty - 1))}><Minus size={13} /></button><span>{qty}</span><button onClick={() => setQty(Math.min(99, qty + 1))}><Plus size={13} /></button></span></div>
      </div>
    </Modal>
  );
}

function NoteModal({ i, onClose, onSave }: { i: OrderItem; onClose: () => void; onSave: (v: string) => void }) {
  const [v, setV] = useState(i.note);
  return <Modal title={`Nota: ${i.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={() => onSave(v)}>Guardar</button></>}>
    <input className="input" autoFocus maxLength={140} value={v} onChange={e => setV(e.target.value)} placeholder="Ej.: sin cebolla" />
  </Modal>;
}

function CancelItem({ i, onClose, onConfirm }: { i: OrderItem; onClose: () => void; onConfirm: (qty: number, reason: string) => void }) {
  const [qty, setQty] = useState(i.qty); const [r, setR] = useState('');
  return (
    <Modal title={`Cancelar ${i.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Volver</button><button className="btn danger solid" disabled={r.trim().length < 3} onClick={() => onConfirm(qty, r.trim())}>Cancelar {qty} y avisar a cocina</button></>}>
      <div className="col gap12">
        <div className="banner warn small">Este producto ya fue enviado ({ITEM_STATUS_LABEL[i.status].toLowerCase()}). Cocina recibirá una comanda de cancelación y quedará registrado quién lo canceló.</div>
        {i.qty > 1 && <div className="row"><span className="muted">¿Cuántos cancelar?</span><span className="qty"><button onClick={() => setQty(Math.max(1, qty - 1))}><Minus size={13} /></button><span>{qty}</span><button onClick={() => setQty(Math.min(i.qty, qty + 1))}><Plus size={13} /></button></span><span className="faint small">de {i.qty}</span></div>}
        <label className="field"><span>Motivo (obligatorio)</span><textarea className="input" autoFocus value={r} onChange={e => setR(e.target.value)} placeholder="Ej.: el cliente cambió de opinión" /></label>
      </div>
    </Modal>
  );
}

function PaymentsList({ order }: { order: Order }) {
  const { s, emp } = useStore();
  const ps = s.payments.filter(p => p.orderId === order.id);
  if (!ps.length) return <div className="faint small">Sin pagos registrados.</div>;
  return (
    <div className="card tight col gap4">
      <b className="small">Pagos</b>
      {ps.map(p => <div key={p.id} className="small row between wrap" style={{ textDecoration: p.status === 'voided' ? 'line-through' : undefined }}>
        <span>{fmtTime(p.createdAt)} · {emp(p.cashierId)}{p.splitLabel ? ` · ${p.splitLabel}` : ''}</span>
        <span>{p.lines.map(l => `${l.methodName} ${money(l.amount)}${l.verified || l.kind === 'cash' ? '' : ' (por verificar)'}`).join(' + ')}</span>
      </div>)}
    </div>
  );
}
export { ApiError };
