import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, Minus, Plus, Trash2, Star, ShoppingCart, Wallet, CheckCircle2, Loader2, Split, X, LayoutGrid, List, PauseCircle, PlayCircle, StickyNote, BadgePercent, Receipt as ReceiptIcon, Users, TrendingUp, ClipboardList, Smile, ChefHat, CupSoda } from 'lucide-react';
import { money, orderBreakdown, recipeCapacity, type Product, type ReceiptType, type Station, type HeldSale } from '@pos/shared';
import { useStore } from '../store';
import { useNav } from '../App';
import { Modal, ProductArt, CashBox, MoneyInput, useToast, fmtTime } from '../ui';
import { api, ApiError, newKey } from '../api';
import { ProductOptions } from './OrderPanel';
import { RatingModal } from './Payment';
import { ReceiptDrawer } from './Receipt';
import { DiscountModal, type DiscountDraft } from './Discount';
import { CustomerQuick, type SaleCustomer } from './CustomerPicker';

type Line = { key: string; productId: string; name: string; unit: number; qty: number; variantId?: string; addonIds: string[]; note: string; extra: string; station: Station };
type PayLine = { methodId: string; amount: number; reference: string };
type Opts = { qty: number; variantId?: string; addonIds: string[]; note: string };
const STATION_LABEL: Record<Station, string> = { kitchen: 'Cocina', bar: 'Bar', direct: 'Entrega directa' };
const pref = (k: string, d: string) => { try { return localStorage.getItem(k) || d } catch { return d } };
const setPref = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* */ } };

/**
 * Ventas: catálogo · pedido activo · cobro. Un solo envío registra la venta, manda a cocina lo que corresponde,
 * descuenta inventario (producto y receta) y suma a la caja. La venta en curso se puede suspender y recuperar.
 */
export function QuickSalePage() {
  const { s, refresh, can } = useStore();
  const { go, openOrder } = useNav();
  const toast = useToast();
  const [cart, setCart] = useState<Line[]>([]);
  const [cat, setCat] = useState('all'); const [q, setQ] = useState('');
  const [view, setView] = useState<'grid' | 'list'>(() => pref('ryyco-pos-catalog', 'grid') as 'grid' | 'list');
  const [opts, setOpts] = useState<Product | null>(null);
  const [cust, setCust] = useState<SaleCustomer | null>(null);
  const [receipt, setReceipt] = useState<ReceiptType>('simple');
  const methods = s.settings.paymentMethods.filter(m => m.active);
  const cashId = methods.find(m => m.kind === 'cash')?.id || methods[0]?.id;
  const [mixed, setMixed] = useState(false);
  const [method, setMethod] = useState(cashId);
  const [lines, setLines] = useState<PayLine[]>([]);
  const [ref, setRef] = useState('');
  const [received, setReceived] = useState(0);
  const [discount, setDiscount] = useState<DiscountDraft | null>(null);
  const [discModal, setDiscModal] = useState(false);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ orderId: string; number: number; change: number; total: number } | null>(null);
  const [drawer, setDrawer] = useState<string | null>(null);
  const [autoReceipt, setAutoReceipt] = useState(() => pref('ryyco-pos-auto-receipt', '1') === '1');
  const [rating, setRating] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [heldOpen, setHeldOpen] = useState(false);
  const [reset, setReset] = useState(0);
  const key = useRef(newKey());
  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 760px)').matches);
  useEffect(() => { const mq = matchMedia('(max-width: 760px)'); const h = () => setMobile(mq.matches); mq.addEventListener('change', h); return () => mq.removeEventListener('change', h) }, []);
  const search = useRef<HTMLInputElement>(null);
  const [tablet, setTablet] = useState(() => matchMedia('(min-width: 761px) and (max-width: 1180px)').matches);
  useEffect(() => { const mq = matchMedia('(min-width: 761px) and (max-width: 1180px)'); const h = () => setTablet(mq.matches); mq.addEventListener('change', h); return () => mq.removeEventListener('change', h) }, []);

  // ---- totales con descuento e impuesto (misma regla que el servidor) ----
  const b = orderBreakdown({
    items: cart.map(l => ({ unitPrice: l.unit, qty: l.qty, addons: [], status: 'pending' })) as any, delivery: null,
    discount: discount ? { ...discount, by: '', approvedBy: '', at: 0 } : null,
    tax: s.settings.tax?.enabled ? s.settings.tax : null,
  });
  const total = b.total;
  const count = cart.reduce((a, l) => a + l.qty, 0);
  const m = (id: string) => methods.find(x => x.id === id);
  const payLines: PayLine[] = mixed ? lines : [{ methodId: method, amount: total, reference: ref }];
  const cashLine = payLines.find(l => m(l.methodId)?.kind === 'cash');
  const sum = payLines.reduce((a, l) => a + l.amount, 0);
  const problem = !s.myShift ? 'Abre tu caja para cobrar'
    : !cart.length ? 'Agrega productos'
    : sum !== total ? `Los métodos suman ${money(sum)} de ${money(total)}`
    : payLines.find(l => m(l.methodId)?.requiresReference && m(l.methodId)?.kind !== 'cash' && l.reference.trim().length < 3) ? 'Escribe la referencia del pago'
    : cashLine && received > 0 && received < cashLine.amount ? `Faltan ${money(cashLine.amount - received)} en efectivo`
    : receipt === 'nominal' && !cust?.hasDoc ? 'El comprobante con datos necesita la identificación del cliente'
    : '';

  // ---- disponibilidad: existencias del producto y de los insumos de su receta, descontando lo que ya está en la cuenta ----
  const stationOf = (p: Product): Station => p.station || s.categories.find(c => c.id === p.categoryId)?.station || 'kitchen';
  const inCart = (pid: string) => cart.filter(l => l.productId === pid).reduce((a, l) => a + l.qty, 0);
  const usage = useMemo(() => {
    const u: Record<string, number> = {};
    for (const l of cart) for (const r of s.products.find(p => p.id === l.productId)?.recipe || []) u[r.ingredientId] = (u[r.ingredientId] || 0) + r.qty * l.qty;
    return u;
  }, [cart, s.products]);
  const free = useCallback((p: Product) => Math.min(p.trackStock ? p.stock - inCart(p.id) : Infinity, recipeCapacity(p, s.ingredients, usage)), [cart, usage, s.ingredients]); // eslint-disable-line
  const products = useMemo(() => {
    const ql = q.trim().toLowerCase();
    // Con búsqueda: primero lo que empieza por el texto, luego lo que lo contiene en el nombre y al final en la descripción.
    const rank = (p: Product) => !ql ? 0 : p.name.toLowerCase().startsWith(ql) ? 0 : p.name.toLowerCase().includes(ql) ? 1 : 2;
    const order = (p: Product) => s.categories.find(x => x.id === p.categoryId)?.order ?? 0;
    return s.products.filter(p => (cat === 'all' || p.categoryId === cat) && (!ql || p.name.toLowerCase().includes(ql) || p.desc.toLowerCase().includes(ql)))
      .sort((a, c) => rank(a) - rank(c) || order(a) - order(c));
  }, [s.products, s.categories, cat, q]);

  const lineFrom = (p: Product, o?: Opts): Line => {
    const v = p.variants.find(x => x.id === o?.variantId); const ads = p.addons.filter(a => o?.addonIds.includes(a.id));
    return {
      key: [p.id, v?.id || '', ads.map(a => a.id).join(','), o?.note || ''].join('|'), productId: p.id, name: p.name + (v ? ` · ${v.name}` : ''),
      unit: p.price + (v?.priceDelta || 0) + ads.reduce((a, x) => a + x.price, 0), qty: o?.qty || 1, variantId: v?.id, addonIds: ads.map(a => a.id), note: o?.note || '',
      extra: ads.map(a => '+ ' + a.name).join(', '), station: stationOf(p),
    };
  };
  const add = (p: Product, o?: Opts) => {
    setDrawer(null);
    if (!p.available) return toast(`${p.name} no está disponible`, 'bad');
    if (!o && (p.variants.length || p.addons.length)) return setOpts(p);
    const qty = o?.qty || 1;
    if (free(p) < qty) return toast(free(p) > 0 ? `Solo alcanzan ${free(p)} de ${p.name}` : `${p.name} está agotado`, 'bad');
    const nl = lineFrom(p, o);
    setDone(null);
    setCart(c => { const ex = c.find(l => l.key === nl.key); return ex ? c.map(l => l === ex ? { ...l, qty: l.qty + qty } : l) : [...c, nl] });
  };
  const setQty = (k: string, n: number) => setCart(c => n <= 0 ? c.filter(l => l.key !== k) : c.map(l => {
    if (l.key !== k) return l; const p = s.products.find(x => x.id === l.productId);
    if (p && n > l.qty && free(p) < n - l.qty) { toast(`No alcanza para más ${p.name}`, 'bad'); return l }
    return { ...l, qty: n };
  }));
  const setNote = (k: string, note: string) => setCart(c => c.map(l => l.key === k ? { ...l, note: note.slice(0, 140) } : l));
  const clear = () => { setCart([]); setReceived(0); setRef(''); setMixed(false); setLines([]); setMethod(cashId); setCust(null); setReceipt('simple'); setDiscount(null); setReset(x => x + 1); key.current = newKey() };
  const itemsBody = () => cart.map(l => ({ productId: l.productId, qty: l.qty, variantId: l.variantId, addonIds: l.addonIds, note: l.note }));

  // ---- suspender y recuperar ----
  const hold = async (label?: string) => {
    if (!cart.length) return false;
    try {
      await api('POST', '/sales/held', { label: label || (cust?.label ? `${cust.label}` : `En espera ${fmtTime(Date.now())}`), total, items: itemsBody(), customer: cust, receiptType: receipt });
      clear(); toast('Venta en espera. Recupérala desde «En espera».', 'ok'); refresh(); return true;
    } catch (e: any) { toast(e.message, 'bad'); return false }
  };
  const resume = async (h: HeldSale, discard = false) => {
    if (!discard && cart.length && !(await hold())) return;
    try {
      const r = await api<HeldSale>('POST', `/sales/held/${h.id}/take`, { discard });
      setHeldOpen(false); refresh();
      if (discard) return toast('Venta en espera descartada');
      const ls = r.items.map(it => { const p = s.products.find(x => x.id === it.productId); return p ? lineFrom(p, { qty: it.qty, variantId: it.variantId, addonIds: it.addonIds, note: it.note }) : null }).filter(Boolean) as Line[];
      setCart(ls); setCust((r.customer as SaleCustomer) || null); setReceipt(r.receiptType); setReset(x => x + 1); setDone(null);
      toast(`Recuperada: ${r.label}`, 'ok');
    } catch (e: any) { toast(e.message, 'bad'); refresh() }
  };
  // «Nueva venta» (barra superior o F2): la venta en curso no se pierde, queda en espera.
  useEffect(() => {
    const h = async () => { if (cart.length) await hold(); else clear(); setDrawer(null); setDone(null); search.current?.focus() };
    window.addEventListener('pos:new-sale', h); return () => window.removeEventListener('pos:new-sale', h);
  });

  const charge = async () => {
    if (problem || busy) return;
    setBusy(true);
    try {
      const body = {
        idempotencyKey: key.current, receiptType: receipt, items: itemsBody(),
        customerId: cust?.customerId, customer: cust?.customer, discount,
        lines: payLines.map(l => ({ ...l, reference: m(l.methodId)?.kind === 'cash' ? '' : l.reference })),
        cashReceived: cashLine ? (received || cashLine.amount) : undefined,
      };
      const r = await api('POST', '/sales/quick', body);
      setDone({ orderId: r.order.id, number: r.order.number, change: r.payment.change, total: r.payment.amount });
      clear(); setSheet(false);
      toast(r.payment.change ? `Venta #${r.order.number} registrada · Cambio ${money(r.payment.change)}` : `Venta #${r.order.number} registrada`, 'ok');
      await refresh();
      if (autoReceipt) setDrawer(r.order.id);
      search.current?.focus();
    } catch (e: any) {
      toast(e.message, 'bad');
      if (e instanceof ApiError && e.code === 'NO_SHIFT') go('caja');
      refresh();
    } finally { setBusy(false) }
  };
  /** Para dividir o cobrar por partes: la cuenta pasa a ser un pedido (con su comanda) y se abre. */
  const toOrder = async () => {
    if (!cart.length || busy) return;
    setBusy(true);
    try {
      const o = await api('POST', '/sales/to-order', { idempotencyKey: key.current, items: itemsBody(), customerId: cust?.customerId, customer: cust?.customer, receiptType: receipt, discount });
      clear(); setSheet(false); await refresh(); openOrder(o.id);
      toast(`Pedido #${o.number} creado. Usa «Dividir cuenta» o cobra por partes.`, 'ok');
    } catch (e: any) { toast(e.message, 'bad') } finally { setBusy(false) }
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'F9' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); charge() }
      if (e.key === 'F4') { e.preventDefault(); hold() }
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '')) { e.preventDefault(); search.current?.focus() }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  });

  const cartList = (
    <>
      {cart.length === 0 && !done && <div className="empty small">Toca un producto para agregarlo.<br /><span className="faint">/ buscar · Enter agrega el primero · F4 suspender · F9 cobrar · F2 nueva venta</span></div>}
      {cart.map(l => (
        <div key={l.key} className="line">
          <div className="grow">
            <div style={{ fontWeight: 600 }}>{l.name}</div>
            {l.extra && <div className="faint tiny">{l.extra}</div>}
            <div className="row gap4 wrap" style={{ marginTop: 3 }}>
              <span className="mono small muted">{money(l.unit)}</span>
              <span className={'chip ' + (l.station === 'direct' ? '' : 'accent')} style={{ height: 20 }} title={l.station === 'direct' ? 'Se entrega sin pasar por cocina' : 'La comanda sale al cobrar'}>{l.station === 'bar' ? <CupSoda size={11} /> : l.station === 'kitchen' ? <ChefHat size={11} /> : null}{STATION_LABEL[l.station]}</span>
            </div>
            {noteFor === l.key ? <input className="input" style={{ height: 32, marginTop: 6 }} autoFocus placeholder="Observación para cocina" value={l.note} onChange={e => setNote(l.key, e.target.value)} onBlur={() => setNoteFor(null)} onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') setNoteFor(null) }} />
              : l.note && <div className="tiny" style={{ color: 'var(--orange)', marginTop: 3 }}>Nota: {l.note}</div>}
          </div>
          <div className="col" style={{ alignItems: 'flex-end', gap: 6 }}>
            <span className="mono small">{money(l.unit * l.qty)}</span>
            <div className="row gap4">
              <button className="btn sm icon ghost" onClick={() => setNoteFor(noteFor === l.key ? null : l.key)} aria-label="Observación" title="Observación"><StickyNote size={14} /></button>
              <span className="qty"><button onClick={() => setQty(l.key, l.qty - 1)} aria-label="Quitar uno">{l.qty === 1 ? <Trash2 size={12} /> : <Minus size={13} />}</button><span>{l.qty}</span><button onClick={() => setQty(l.key, l.qty + 1)} aria-label="Agregar uno"><Plus size={13} /></button></span>
            </div>
          </div>
        </div>
      ))}
    </>
  );
  const totalsBox = (
    <div className="col gap4">
      <div className="row between small"><span className="muted">Subtotal</span><span className="mono">{money(b.subtotal)}</span></div>
      <div className="row between small">
        <button className="btn sm ghost" style={{ padding: '0 6px', height: 24, color: b.discount ? 'var(--ok)' : undefined }} disabled={!cart.length} onClick={() => setDiscModal(true)}><BadgePercent size={14} />{b.discount ? `Descuento${discount?.kind === 'percent' ? ` ${discount.value} %` : ''}` : 'Agregar descuento'}</button>
        <span className="mono">{b.discount ? '−' + money(b.discount) : money(0)}</span>
      </div>
      {s.settings.tax?.enabled && <div className="row between small"><span className="muted">{b.taxName} {b.taxRate} %{b.taxIncluded ? ' (incluido)' : ''}</span><span className="mono">{money(b.tax)}</span></div>}
      <div className="row between"><span className="muted">{count} producto{count === 1 ? '' : 's'}</span><b style={{ font: '700 26px var(--title)' }}>{money(total)}</b></div>
    </div>
  );

  const payPane = (
    <div className="col gap12">
      <div className="pay-cart col" style={{ display: 'none' }}>{cartList}{cart.length > 0 && totalsBox}</div>
      <CustomerQuick value={cust} onChange={setCust} needDoc={receipt === 'nominal'} resetKey={reset} />
      <div className="seg" style={{ width: '100%' }}>{(['simple', 'nominal'] as ReceiptType[]).map(t => <button key={t} style={{ flex: 1 }} className={receipt === t ? 'on' : ''} onClick={() => setReceipt(t)}>{t === 'simple' ? 'Comprobante simple' : 'Con datos del cliente'}</button>)}</div>
      {!mixed ? <>
        <div className="methods">{methods.map(x => <button key={x.id} className={'btn ' + (method === x.id ? 'primary' : '')} onClick={() => setMethod(x.id)}>{x.name}</button>)}</div>
        {m(method)?.kind !== 'cash' && <input className="input mono" placeholder={`Referencia o aprobación${m(method)?.requiresReference ? ' (obligatoria)' : ''}`} value={ref} onChange={e => setRef(e.target.value)} />}
      </> : (
        <div className="col gap4">
          {lines.map((l, i) => (
            <div key={i} className="row" style={{ gap: 6 }}>
              <select className="input" style={{ flex: 1.2 }} value={l.methodId} onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, methodId: e.target.value } : x))}>{methods.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
              <div style={{ flex: 1 }}><MoneyInput value={l.amount} onChange={v => setLines(ls => { const n = ls.map((x, j) => j === i ? { ...x, amount: v } : x); if (n.length === 2 && i === 0) n[1] = { ...n[1], amount: Math.max(0, total - v) }; return n })} /></div>
              {m(l.methodId)?.kind !== 'cash' && <input className="input mono" style={{ flex: 1 }} placeholder="Ref." value={l.reference} onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, reference: e.target.value } : x))} />}
              <button className="btn icon ghost sm" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))} aria-label="Quitar"><X size={14} /></button>
            </div>
          ))}
          <div className="row between"><button className="btn sm ghost" onClick={() => setLines(ls => [...ls, { methodId: methods.find(x => !ls.some(l => l.methodId === x.id))?.id || cashId, amount: Math.max(0, total - ls.reduce((a, l) => a + l.amount, 0)), reference: '' }])}><Plus size={14} />Otro método</button>
            <span className={'small ' + (sum === total ? 'faint' : '')} style={sum !== total ? { color: 'var(--bad)' } : undefined}>{sum === total ? 'Completo' : sum < total ? `Faltan ${money(total - sum)}` : `Sobran ${money(sum - total)}`}</span></div>
        </div>
      )}
      <div className="row wrap gap4">
        <button className="btn sm ghost" onClick={() => { if (!mixed) setLines([{ methodId: cashId, amount: total, reference: '' }]); setMixed(!mixed) }}><Split size={14} />{mixed ? 'Un solo método' : 'Pago mixto'}</button>
        <button className="btn sm ghost" disabled={!cart.length || busy} onClick={toOrder} title="La cuenta pasa a pedido para dividirla o cobrarla por partes"><Users size={14} />Dividir o pagar por partes</button>
      </div>
      {cashLine && cashLine.amount > 0 && <CashBox total={cashLine.amount} received={received} onReceived={setReceived} />}
    </div>
  );

  const chargeBtn = (
    <button className="btn primary lg block" disabled={!!problem || busy} onClick={charge} title={problem || 'F9'}>
      {busy ? <Loader2 size={18} className="spin" /> : <Wallet size={18} />}Cobrar {money(total)}
    </button>
  );
  const doneCard = done && (
    <div className="success-card">
      <div className="row"><CheckCircle2 size={22} color="var(--ok)" /><b className="grow">Venta #{done.number} registrada</b><span className="mono">{money(done.total)}</span></div>
      {done.change > 0 && <div className="row between"><span>Cambio entregado</span><b className="mono" style={{ fontSize: 18 }}>{money(done.change)}</b></div>}
      <div className="row wrap">
        <button className="btn sm" onClick={() => setDrawer(done.orderId)}><ReceiptIcon size={14} />Comprobante</button>
        <button className="btn sm" onClick={() => setRating(true)}><Star size={14} />Calificar atención</button>
        <button className="btn sm ghost" onClick={() => setDone(null)}>Listo</button>
      </div>
      <label className="check tiny"><input type="checkbox" checked={autoReceipt} onChange={e => { setAutoReceipt(e.target.checked); setPref('ryyco-pos-auto-receipt', e.target.checked ? '1' : '0') }} />Mostrar el comprobante al cobrar</label>
    </div>
  );
  const drawerOrder = drawer && s.orders.find(o => o.id === drawer);
  const held = s.heldSales;

  const productCard = (p: Product) => {
    const f = free(p); const out = !p.available || f <= 0; const n = inCart(p.id);
    const stockChip = !!(p.trackStock || p.recipe?.length) && (out ? <span className="chip bad">Agotado</span> : f <= (p.trackStock ? p.lowStock : 5) ? <span className="chip warn">Quedan {f}</span> : null);
    if (view === 'list') return (
      <button key={p.id} className={'prow ' + (out ? 'off' : '')} onClick={() => add(p)} aria-disabled={out}>
        <span className="grow ellipsis"><b>{p.name}</b>{(p.variants.length > 0 || p.addons.length > 0) && <span className="faint tiny"> · opciones</span>}</span>
        {!p.available && !stockChip ? <span className="chip bad">No disponible</span> : stockChip}
        <span className="mono small">{money(p.price)}</span>
        {n > 0 ? <span className="qbadge static">{n}</span> : <span className="plus"><Plus size={14} /></span>}
      </button>
    );
    return (
      <button key={p.id} className={'prod ' + (out ? 'off' : '')} onClick={() => add(p)} aria-disabled={out}>
        <div className="ph"><ProductArt photo={p.photo} illustration={p.illustration} name={p.name} />{out && <span className="soldout">Agotado</span>}</div>
        <span className="nm">{p.name}</span>
        <span className="row between"><span className="pr">{money(p.price)}</span>{!out && <span className="plus"><Plus size={14} /></span>}</span>
        {n > 0 && <span className="qbadge">{n}</span>}
        {stockChip && !out && <span className="stock">{stockChip}</span>}
      </button>
    );
  };

  return (
    <>
      {!s.myShift && <div className="banner warn row" style={{ marginBottom: 12 }}><span className="grow">Tu caja está cerrada. Ábrela para empezar a vender.</span><button className="btn sm primary" onClick={() => go('caja')}>Abrir caja</button></div>}
      <div className="qs">
        <section>
          <div className="pane-h">
            <div className="rel grow"><Search size={16} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--faint)' }} />
              <input ref={search} className="input" style={{ paddingLeft: 34 }} placeholder="Buscar producto  ( / )" value={q} onChange={e => setQ(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { const p = products.find(x => x.available && free(x) > 0); if (p) { add(p); setQ('') } } if (e.key === 'Escape') setQ('') }} /></div>
            <div className="seg" role="group" aria-label="Vista del catálogo">
              <button className={view === 'grid' ? 'on' : ''} onClick={() => { setView('grid'); setPref('ryyco-pos-catalog', 'grid') }} aria-label="Cuadrícula" title="Cuadrícula"><LayoutGrid size={15} /></button>
              <button className={view === 'list' ? 'on' : ''} onClick={() => { setView('list'); setPref('ryyco-pos-catalog', 'list') }} aria-label="Vista compacta" title="Vista compacta"><List size={15} /></button>
            </div>
          </div>
          <div className="cats" style={{ background: 'var(--panel)', borderBottom: '1px solid var(--line)', paddingBottom: 10 }}>
            <button className={cat === 'all' ? 'on' : ''} onClick={() => setCat('all')}>Todo</button>
            {s.categories.map(c => <button key={c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>{c.name}</button>)}
          </div>
          <div className={view === 'grid' ? 'products' : 'plist'} style={{ flex: 1 }}>
            {products.map(productCard)}
            {products.length === 0 && <div className="empty" style={{ gridColumn: '1 / -1' }}>{s.products.length ? 'Sin resultados' : 'La carta está vacía.'}</div>}
          </div>
          {can('reports.view') && <TodayStrip />}
        </section>
        <section className="qs-cart">
          <div className="pane-h"><ShoppingCart size={17} /><b className="grow">Pedido activo</b>
            <div className="rel" onClick={e => e.stopPropagation()}>
              {held.length > 0 && <button className="btn sm" onClick={() => setHeldOpen(o => !o)}><PlayCircle size={14} />En espera · {held.length}</button>}
              {heldOpen && !mobile && !tablet && <HeldMenu held={held} onPick={h => resume(h)} onDiscard={h => resume(h, true)} onClose={() => setHeldOpen(false)} />}
            </div>
            {cart.length > 0 && <button className="btn sm ghost" onClick={() => hold()} title="Suspender (F4)"><PauseCircle size={14} />Suspender</button>}
          </div>
          <div className="pane-b" style={{ paddingTop: 0 }}>{cartList}</div>
          <div className="pane-f">{totalsBox}</div>
        </section>
        <section className="qs-pay">
          <div className="pane-h"><Wallet size={17} /><b className="grow">Cobro</b>
            {/* En tableta la columna del pedido se integra aquí: también los controles de ventas en espera. */}
            <span className="held-alt rel" onClick={e => e.stopPropagation()}>
              {held.length > 0 && <button className="btn sm" onClick={() => setHeldOpen(o => !o)}><PlayCircle size={14} />En espera · {held.length}</button>}
              {heldOpen && !mobile && <HeldMenu held={held} onPick={h => resume(h)} onDiscard={h => resume(h, true)} onClose={() => setHeldOpen(false)} />}
              {cart.length > 0 && <button className="btn sm ghost" onClick={() => hold()} title="Suspender (F4)"><PauseCircle size={14} />Suspender</button>}
            </span></div>
          <div className="pane-b">{doneCard}{(!done || cart.length > 0) && !mobile && payPane}</div>
          <div className="pane-f">{problem && cart.length > 0 && <span className="small center" style={{ color: 'var(--bad)' }}>{problem}</span>}{chargeBtn}</div>
        </section>
      </div>
      <div className="mbar">
        {held.length > 0 && <button className="btn lg icon" onClick={() => setHeldOpen(o => !o)} aria-label="Ventas en espera"><PlayCircle size={18} /></button>}
        {done && !cart.length ? <button className="btn ok lg grow" onClick={() => setDrawer(done.orderId)}><CheckCircle2 size={18} />Venta #{done.number}{done.change ? ` · Cambio ${money(done.change)}` : ''}</button>
          : <button className="btn primary lg grow" disabled={!cart.length} onClick={() => setSheet(true)}><ShoppingCart size={18} />{count ? `Cobrar ${count} · ${money(total)}` : 'Agrega productos'}</button>}
      </div>
      {heldOpen && mobile && <Modal title="Ventas en espera" onClose={() => setHeldOpen(false)}><HeldMenu inline held={held} onPick={h => resume(h)} onDiscard={h => resume(h, true)} onClose={() => setHeldOpen(false)} /></Modal>}
      {sheet && <Modal title={`Venta · ${money(total)}`} onClose={() => setSheet(false)} footer={<div className="col grow">{problem && <span className="small center" style={{ color: 'var(--bad)' }}>{problem}</span>}<div className="row"><button className="btn lg" onClick={async () => { if (await hold()) setSheet(false) }}><PauseCircle size={16} /></button><div className="grow">{chargeBtn}</div></div></div>}>
        <div className="col gap12">{cartList}{totalsBox}{payPane}</div>
      </Modal>}
      {opts && <ProductOptions p={opts} onClose={() => setOpts(null)} onAdd={o => { add(opts, o); setOpts(null) }} />}
      {discModal && <DiscountModal subtotal={b.subtotal} initial={discount} onClose={() => setDiscModal(false)} onApply={d => { setDiscount(d); setDiscModal(false); if (d && !can('discounts.apply')) toast('El descuento se valida con el PIN al cobrar') }} />}
      {drawerOrder && <ReceiptDrawer order={drawerOrder} onClose={() => setDrawer(null)} />}
      {rating && done && <RatingModal orderId={done.orderId} onClose={() => setRating(false)} />}
    </>
  );
}

function HeldMenu({ held, onPick, onDiscard, onClose, inline }: { held: HeldSale[]; onPick: (h: HeldSale) => void; onDiscard: (h: HeldSale) => void; onClose: () => void; inline?: boolean }) {
  const { emp } = useStore();
  const body = (
    <div className="col gap4">
      {held.length === 0 && <div className="faint small" style={{ padding: 8 }}>No hay ventas en espera.</div>}
      {held.map(h => (
        <div key={h.id} className="row" style={{ padding: '6px 8px' }}>
          <button className="item grow" style={{ padding: 0 }} onClick={() => onPick(h)}>
            <PlayCircle size={18} color="var(--accent)" />
            <span className="grow"><b className="small">{h.label}</b><br /><span className="faint tiny">{h.items.reduce((a, i) => a + i.qty, 0)} productos · {money(h.total)} · {emp(h.by)} · {fmtTime(h.at)}</span></span>
          </button>
          <button className="btn sm ghost icon" onClick={() => { if (confirm(`¿Descartar «${h.label}»?`)) onDiscard(h) }} aria-label="Descartar"><Trash2 size={14} /></button>
        </div>
      ))}
      {!inline && <button className="btn sm ghost" onClick={onClose}>Cerrar</button>}
    </div>
  );
  return inline ? body : <div className="pop" style={{ width: 320 }}>{body}</div>;
}

/** Resumen del día para quien tiene permiso de reportes (al cajero no se le muestra: arqueo ciego). */
function TodayStrip() {
  const { s } = useStore();
  const [d, setD] = useState<any>(null);
  const last = useRef(0);
  useEffect(() => {
    if (Date.now() - last.current < 10000 && d) return;
    last.current = Date.now();
    const from = new Date(); from.setHours(0, 0, 0, 0);
    api('GET', `/reports?from=${from.getTime()}&to=${Date.now()}`).then(setD).catch(() => {});
  }, [s.rev]); // eslint-disable-line
  if (!d) return null;
  return (
    <div className="today">
      <span><TrendingUp size={16} /><span><span className="faint tiny">Ventas hoy</span><b>{money(d.kpi.sales)}</b></span></span>
      <span><ClipboardList size={16} /><span><span className="faint tiny">Pedidos</span><b>{d.kpi.orders}</b></span></span>
      <span><Smile size={16} /><span><span className="faint tiny">Satisfacción</span><b>{d.kpi.ratingCount ? `${d.kpi.ratingAvg.toFixed(1)} / 5` : '—'}</b></span></span>
    </div>
  );
}
