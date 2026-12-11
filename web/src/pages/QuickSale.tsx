import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Minus, Plus, Trash2, Printer, Star, ShoppingCart, Wallet, CheckCircle2, Loader2, Split, X } from 'lucide-react';
import { money, RECEIPT_LABEL, type Product, type ReceiptType, type PaymentKind } from '@pos/shared';
import { useStore } from '../store';
import { useNav } from '../App';
import { Modal, ProductArt, CashBox, MoneyInput, useToast } from '../ui';
import { api, ApiError, newKey } from '../api';
import { ProductOptions } from './OrderPanel';
import { Receipt, RatingModal } from './Payment';
import { CustomerQuick, type SaleCustomer } from './CustomerPicker';

type Line = { key: string; productId: string; name: string; unit: number; qty: number; variantId?: string; addonIds: string[]; note: string; extra: string };
type PayLine = { methodId: string; amount: number; reference: string };

/**
 * Venta rápida: productos → cliente (opcional) → método → cobrar.
 * Un solo envío al servidor registra la venta, manda a cocina lo que corresponda, descuenta inventario y suma a la caja.
 */
export function QuickSalePage() {
  const { s, refresh } = useStore();
  const { go } = useNav();
  const toast = useToast();
  const [cart, setCart] = useState<Line[]>([]);
  const [cat, setCat] = useState('all'); const [q, setQ] = useState('');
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
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ orderId: string; number: number; change: number; total: number } | null>(null);
  const [showReceipt, setShowReceipt] = useState(false); const [rating, setRating] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [reset, setReset] = useState(0);
  const key = useRef(newKey());
  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 760px)').matches);
  useEffect(() => { const mq = matchMedia('(max-width: 760px)'); const h = () => setMobile(mq.matches); mq.addEventListener('change', h); return () => mq.removeEventListener('change', h) }, []);
  const search = useRef<HTMLInputElement>(null);

  const total = cart.reduce((a, l) => a + l.unit * l.qty, 0);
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

  const products = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return s.products.filter(p => (cat === 'all' || p.categoryId === cat) && (!ql || p.name.toLowerCase().includes(ql)))
      .sort((a, b) => (s.categories.find(c => c.id === a.categoryId)?.order ?? 0) - (s.categories.find(c => c.id === b.categoryId)?.order ?? 0));
  }, [s.products, s.categories, cat, q]);
  const inCart = (pid: string) => cart.filter(l => l.productId === pid).reduce((a, l) => a + l.qty, 0);
  const free = (p: Product) => p.trackStock ? p.stock - inCart(p.id) : Infinity;

  const add = (p: Product, o?: { qty: number; variantId?: string; addonIds: string[]; note: string }) => {
    if (!p.available) return toast(`${p.name} no está disponible`, 'bad');
    if (!o && (p.variants.length || p.addons.length)) return setOpts(p);
    const qty = o?.qty || 1;
    if (free(p) < qty) return toast(free(p) > 0 ? `Solo quedan ${free(p)} de ${p.name}` : `${p.name} está agotado`, 'bad');
    const v = p.variants.find(x => x.id === o?.variantId); const ads = p.addons.filter(a => o?.addonIds.includes(a.id));
    const k = [p.id, v?.id || '', ads.map(a => a.id).join(','), o?.note || ''].join('|');
    setDone(null);
    setCart(c => { const ex = c.find(l => l.key === k); return ex ? c.map(l => l === ex ? { ...l, qty: l.qty + qty } : l) : [...c, { key: k, productId: p.id, name: p.name + (v ? ` · ${v.name}` : ''), unit: p.price + (v?.priceDelta || 0) + ads.reduce((a, x) => a + x.price, 0), qty, variantId: v?.id, addonIds: ads.map(a => a.id), note: o?.note || '', extra: [ads.map(a => '+ ' + a.name).join(', '), o?.note].filter(Boolean).join(' · ') }] });
  };
  const setQty = (k: string, n: number) => setCart(c => n <= 0 ? c.filter(l => l.key !== k) : c.map(l => {
    if (l.key !== k) return l; const p = s.products.find(x => x.id === l.productId);
    if (p && n > l.qty && free(p) < n - l.qty) { toast(`Solo quedan ${p.stock} de ${p.name}`, 'bad'); return l }
    return { ...l, qty: n };
  }));
  const clear = () => { setCart([]); setReceived(0); setRef(''); setMixed(false); setLines([]); setMethod(cashId); setCust(null); setReceipt('simple'); setReset(x => x + 1); key.current = newKey() };

  const charge = async () => {
    if (problem || busy) return;
    setBusy(true);
    try {
      const body = {
        idempotencyKey: key.current, receiptType: receipt,
        items: cart.map(l => ({ productId: l.productId, qty: l.qty, variantId: l.variantId, addonIds: l.addonIds, note: l.note })),
        customerId: cust?.customerId, customer: cust?.customer,
        lines: payLines.map(l => ({ ...l, reference: m(l.methodId)?.kind === 'cash' ? '' : l.reference })),
        cashReceived: cashLine ? (received || cashLine.amount) : undefined,
      };
      const r = await api('POST', '/sales/quick', body);
      setDone({ orderId: r.order.id, number: r.order.number, change: r.payment.change, total: r.payment.amount });
      clear(); setSheet(false);
      toast(r.payment.change ? `Venta #${r.order.number} registrada · Cambio ${money(r.payment.change)}` : `Venta #${r.order.number} registrada`, 'ok');
      refresh(); search.current?.focus();
    } catch (e: any) {
      toast(e.message, 'bad');
      if (e instanceof ApiError && e.code === 'NO_SHIFT') go('caja');
      refresh();
    } finally { setBusy(false) }
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'F9' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); charge() }
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '')) { e.preventDefault(); search.current?.focus() }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  });

  const cartList = (
    <>
      {cart.length === 0 && !done && <div className="empty small">Toca los productos para agregarlos.<br /><span className="faint">Atajos: / buscar · F9 o Ctrl+Enter cobrar</span></div>}
      {cart.map(l => (
        <div key={l.key} className="line">
          <div className="grow"><div style={{ fontWeight: 600 }}>{l.name}</div>{l.extra && <div className="faint tiny">{l.extra}</div>}<div className="mono small muted">{money(l.unit)}</div></div>
          <div className="col" style={{ alignItems: 'flex-end', gap: 6 }}>
            <span className="mono small">{money(l.unit * l.qty)}</span>
            <span className="qty"><button onClick={() => setQty(l.key, l.qty - 1)} aria-label="Quitar uno">{l.qty === 1 ? <Trash2 size={12} /> : <Minus size={13} />}</button><span>{l.qty}</span><button onClick={() => setQty(l.key, l.qty + 1)} aria-label="Agregar uno"><Plus size={13} /></button></span>
          </div>
        </div>
      ))}
    </>
  );

  const payPane = (
    <div className="col gap12">
      <div className="pay-cart col" style={{ display: 'none' }}>{cartList}</div>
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
      <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => { if (!mixed) setLines([{ methodId: cashId, amount: total, reference: '' }]); setMixed(!mixed) }}><Split size={14} />{mixed ? 'Un solo método' : 'Pago mixto (varios métodos)'}</button>
      {cashLine && cashLine.amount > 0 && <CashBox total={cashLine.amount} received={received} onReceived={setReceived} />}
    </div>
  );

  const chargeBtn = (
    <button className="btn primary lg block" disabled={!!problem || busy} onClick={charge} title={problem}>
      {busy ? <Loader2 size={18} className="spin" /> : <Wallet size={18} />}Cobrar {money(total)}
    </button>
  );
  const doneCard = done && (
    <div className="success-card">
      <div className="row"><CheckCircle2 size={22} color="var(--ok)" /><b className="grow">Venta #{done.number} registrada</b><span className="mono">{money(done.total)}</span></div>
      {done.change > 0 && <div className="row between"><span>Cambio entregado</span><b className="mono" style={{ fontSize: 18 }}>{money(done.change)}</b></div>}
      <div className="row wrap">
        <button className="btn sm" onClick={() => setShowReceipt(true)}><Printer size={14} />Comprobante</button>
        <button className="btn sm" onClick={() => setRating(true)}><Star size={14} />Calificar atención</button>
        <button className="btn sm ghost" onClick={() => setDone(null)}>Listo</button>
      </div>
    </div>
  );
  const doneOrder = done && s.orders.find(o => o.id === done.orderId);

  return (
    <>
      {!s.myShift && <div className="banner warn row" style={{ marginBottom: 12 }}><span className="grow">Tu caja está cerrada. Ábrela para empezar a vender.</span><button className="btn sm primary" onClick={() => go('caja')}>Abrir caja</button></div>}
      <div className="qs">
        <section>
          <div className="pane-h">
            <div className="rel grow"><Search size={16} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--faint)' }} /><input ref={search} className="input" style={{ paddingLeft: 34 }} placeholder="Buscar producto  ( / )" value={q} onChange={e => setQ(e.target.value)} /></div>
          </div>
          <div className="cats" style={{ background: 'var(--panel)', borderBottom: '1px solid var(--line)', paddingBottom: 10 }}>
            <button className={cat === 'all' ? 'on' : ''} onClick={() => setCat('all')}>Todo</button>
            {s.categories.map(c => <button key={c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>{c.name}</button>)}
          </div>
          <div className="products" style={{ flex: 1 }}>
            {products.map(p => {
              const f = free(p); const out = !p.available || f <= 0;
              return (
                <button key={p.id} className={'prod ' + (out ? 'off' : '')} onClick={() => add(p)}>
                  <div className="ph"><ProductArt photo={p.photo} illustration={p.illustration} name={p.name} /></div>
                  <span className="nm">{p.name}</span>
                  <span className="pr">{money(p.price)}</span>
                  {inCart(p.id) > 0 && <span className="qbadge">{inCart(p.id)}</span>}
                  {p.trackStock && <span className={'chip stock ' + (f <= 0 ? 'bad' : f <= p.lowStock ? 'warn' : '')}>{f <= 0 ? 'Agotado' : `Quedan ${f}`}</span>}
                </button>
              );
            })}
          </div>
        </section>
        <section className="qs-cart">
          <div className="pane-h"><ShoppingCart size={17} /><b className="grow">Venta actual</b>{cart.length > 0 && <button className="btn sm ghost" onClick={clear}>Vaciar</button>}</div>
          <div className="pane-b" style={{ paddingTop: 0 }}>{cartList}</div>
          <div className="pane-f"><div className="row between"><span className="muted">{count} producto{count === 1 ? '' : 's'}</span><b style={{ font: '700 24px var(--title)' }}>{money(total)}</b></div></div>
        </section>
        <section className="qs-pay">
          <div className="pane-h"><Wallet size={17} /><b>Cobro</b></div>
          <div className="pane-b">{doneCard}{(!done || cart.length > 0) && !mobile && payPane}</div>
          <div className="pane-f">{problem && cart.length > 0 && <span className="small center" style={{ color: 'var(--bad)' }}>{problem}</span>}{chargeBtn}</div>
        </section>
      </div>
      <div className="mbar">
        {done && !cart.length ? <button className="btn ok lg grow" onClick={() => setShowReceipt(true)}><CheckCircle2 size={18} />Venta #{done.number}{done.change ? ` · Cambio ${money(done.change)}` : ''}</button>
          : <button className="btn primary lg grow" disabled={!cart.length} onClick={() => setSheet(true)}><ShoppingCart size={18} />{count ? `Cobrar ${count} · ${money(total)}` : 'Agrega productos'}</button>}
      </div>
      {sheet && <Modal title={`Venta · ${money(total)}`} onClose={() => setSheet(false)} footer={<div className="col grow">{problem && <span className="small center" style={{ color: 'var(--bad)' }}>{problem}</span>}{chargeBtn}</div>}>
        <div className="col gap12">{cartList}{payPane}</div>
      </Modal>}
      {opts && <ProductOptions p={opts} onClose={() => setOpts(null)} onAdd={o => { add(opts, o); setOpts(null) }} />}
      {showReceipt && doneOrder && <Modal title="Comprobante" onClose={() => setShowReceipt(false)} footer={<><button className="btn" onClick={() => setShowReceipt(false)}>Cerrar</button><button className="btn primary" onClick={() => window.print()}><Printer size={16} />Imprimir</button></>}><Receipt order={doneOrder} /></Modal>}
      {rating && done && <RatingModal orderId={done.orderId} onClose={() => setRating(false)} />}
    </>
  );
}
export type { PaymentKind };
export { RECEIPT_LABEL };
