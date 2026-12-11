import { useEffect, useState } from 'react';
import { X, Printer, Download, ShieldCheck, History } from 'lucide-react';
import QRCode from 'qrcode';
import { money, itemTotal, orderBreakdown, RECEIPT_LABEL, ORDER_STATUS_LABEL, type Order, type ClientState } from '@pos/shared';
import { useStore } from '../store';
import { api } from '../api';
import { fmtDateTime, useToast } from '../ui';

const verifyUrl = (o: Order) => (o.receiptToken ? `${location.origin}/v/${o.receiptToken}` : '');
const shortId = (o: Order) => (o.receiptToken || o.id).slice(0, 8).toUpperCase();

/** Datos del comprobante en un solo lugar: los usan la vista previa, la impresión y el PDF. */
function receiptData(o: Order, s: ClientState, emp: (id: string | null | undefined) => string, title: string) {
  const ps = s.payments.filter(p => p.orderId === o.id && p.status === 'ok');
  const b = orderBreakdown(o);
  const cu = s.customers.find(c => c.id === o.customerId);
  const paid = ps.reduce((a, p) => a + p.amount, 0);
  return {
    st: s.settings, b, ps, cu, title, paid,
    copy: (o.prints?.length || 0) + 1,
    items: o.items.filter(i => i.status !== 'cancelled').map(i => ({ name: i.name + (i.addons.length ? ` (+${i.addons.map(a => a.name).join(', ')})` : ''), qty: i.qty, total: itemTotal(i) })),
    cashier: emp(ps[ps.length - 1]?.cashierId || o.createdBy),
    date: o.paidAt || Date.now(),
    change: ps.reduce((a, p) => a + p.change, 0),
    received: ps.reduce((a, p) => a + p.cashReceived, 0),
    due: Math.max(0, b.total - paid),
  };
}

export function ReceiptView({ order }: { order: Order }) {
  const { s, emp, tableName } = useStore();
  const d = receiptData(order, s, emp, tableName(order));
  const [qr, setQr] = useState('');
  useEffect(() => { const u = verifyUrl(order); if (u) QRCode.toDataURL(u, { margin: 0, width: 160, errorCorrectionLevel: 'M' }).then(setQr).catch(() => setQr('')) }, [order.receiptToken]); // eslint-disable-line
  const R = ({ l, r, b }: { l: React.ReactNode; r: React.ReactNode; b?: boolean }) => <div className="rr" style={b ? { fontWeight: 700 } : undefined}><span>{l}</span><span>{r}</span></div>;
  return (
    <div className="receipt" id="receipt-print">
      <div className="center">
        <b style={{ fontSize: 15 }}>{d.st.name}</b>
        {d.st.branch && <div>Sucursal {d.st.branch}</div>}
        {d.st.nit && <div>NIT {d.st.nit}</div>}
        {d.st.address && <div>{d.st.address}</div>}
        {d.st.phone && <div>Tel. {d.st.phone}</div>}
      </div>
      <div className="rsep" />
      <div className="center"><b>COMPROBANTE INTERNO DE VENTA</b><div className="tiny">No es factura electrónica de venta</div></div>
      {d.copy > 1 && <div className="center"><b>COPIA N.º {d.copy}</b></div>}
      <div className="rsep" />
      <R l={`Pedido #${order.number}`} r={d.title} />
      <R l="Transacción" r={shortId(order)} />
      <R l="Fecha" r={fmtDateTime(d.date)} />
      <R l="Atendió" r={d.cashier} />
      <div className="rsep" />
      {d.items.map((i, k) => <R key={k} l={`${i.qty} ${i.name}`} r={money(i.total)} />)}
      <div className="rsep" />
      <R l="Subtotal" r={money(d.b.subtotal)} />
      {d.b.discount > 0 && <R l={`Descuento${order.discount?.kind === 'percent' ? ` ${order.discount.value} %` : ''}`} r={'−' + money(d.b.discount)} />}
      {d.b.tax > 0 && <R l={`${d.b.taxName} ${d.b.taxRate} %${d.b.taxIncluded ? ' (incluido)' : ''}`} r={money(d.b.tax)} />}
      {d.b.fee > 0 && <R l="Domicilio" r={money(d.b.fee)} />}
      <div className="rtotal"><span>TOTAL</span><span>{money(d.b.total)}</span></div>
      {d.ps.flatMap(p => p.lines.map((l, j) => <R key={p.id + j} l={`${p.splitLabel && j === 0 ? p.splitLabel + ': ' : ''}${l.methodName}${l.reference ? ' ' + l.reference : ''}`} r={money(l.amount)} />))}
      {d.received > 0 && <R l="Efectivo recibido" r={money(d.received)} />}
      {d.change > 0 && <R l="Cambio" r={money(d.change)} />}
      {d.due > 0 && <R b l={order.status === 'credit' ? 'SALDO POR COBRAR' : 'SALDO PENDIENTE'} r={money(d.due)} />}
      <div className="rsep" />
      <div>{RECEIPT_LABEL[order.receiptType || 'simple']}</div>
      <div>Cliente: {d.cu ? d.cu.name : 'Consumidor final'}</div>
      {d.cu && order.receiptType === 'nominal' && d.cu.docNumber && <div>{d.cu.docType} {d.cu.docNumber}</div>}
      {order.status !== 'paid' && order.status !== 'open' && <div>Estado: {ORDER_STATUS_LABEL[order.status]}</div>}
      {qr && <div className="center" style={{ marginTop: 10 }}><img src={qr} alt="Código QR para verificar el comprobante" width={96} height={96} /><div className="tiny">Escanea para verificar este comprobante</div></div>}
      <div className="center" style={{ marginTop: 8 }}>{d.st.receiptFooter}</div>
      <div className="center tiny" style={{ marginTop: 6, opacity: .7 }}>RYYCO POS</div>
    </div>
  );
}

/** Panel lateral desplegable: no quita espacio de trabajo; se cierra con Esc o al seguir vendiendo. */
export function ReceiptDrawer({ order, onClose }: { order: Order; onClose: () => void }) {
  const { s, emp, act, tableName } = useStore();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose]);
  const print = async () => {
    await act('POST', `/orders/${order.id}/receipt`, { action: 'print' });
    document.body.classList.add('printing-receipt');
    setTimeout(() => { window.print(); document.body.classList.remove('printing-receipt') }, 60);
  };
  const download = async () => {
    setBusy(true);
    try {
      await downloadPdf(order, s, emp, tableName(order));
      await act('POST', `/orders/${order.id}/receipt`, { action: 'download' });
    } catch (e: any) { toast('No se pudo generar el PDF: ' + (e?.message || ''), 'bad') }
    finally { setBusy(false) }
  };
  const prints = order.prints || [];
  return (
    <aside className="drawer" role="dialog" aria-label="Comprobante de venta">
      <div className="mh"><ShieldCheck size={18} /><h2 className="grow">Comprobante</h2><button className="btn ghost icon" onClick={onClose} aria-label="Cerrar"><X size={18} /></button></div>
      <div className="drawer-b">
        <ReceiptView order={order} />
        {prints.length > 0 && <div className="card tight small col gap4" style={{ marginTop: 12 }}>
          <b className="row gap4"><History size={14} />Impresiones y descargas</b>
          {prints.slice().reverse().slice(0, 6).map((p, i) => <div key={i} className="faint">{fmtDateTime(p.at)} · {p.action === 'print' ? 'Impresión' : 'Descarga'} · {emp(p.by)} · {p.terminal}</div>)}
        </div>}
      </div>
      <div className="mf">
        <button className="btn grow" disabled={busy} onClick={download}><Download size={16} />PDF</button>
        <button className="btn primary grow" onClick={print}><Printer size={16} />{prints.length ? 'Reimprimir' : 'Imprimir'}</button>
      </div>
    </aside>
  );
}

/** PDF de 80 mm (mismo ancho del papel térmico). */
async function downloadPdf(o: Order, s: ClientState, emp: (id: string | null | undefined) => string, title: string) {
  const { jsPDF } = await import('jspdf');
  const d = receiptData(o, s, emp, title);
  const W = 80, M = 5, LH = 4.2;
  const lines: { t: string; r?: string; bold?: boolean; center?: boolean; size?: number }[] = [];
  const C = (t: string, bold = false, size = 8.5) => lines.push({ t, center: true, bold, size });
  const L = (t: string, r?: string, bold = false) => lines.push({ t, r, bold });
  const SEP = () => lines.push({ t: '-'.repeat(44), center: true, size: 7 });
  C(d.st.name, true, 11); if (d.st.branch) C('Sucursal ' + d.st.branch); if (d.st.nit) C('NIT ' + d.st.nit); if (d.st.address) C(d.st.address); if (d.st.phone) C('Tel. ' + d.st.phone);
  SEP(); C('COMPROBANTE INTERNO DE VENTA', true); C('No es factura electrónica de venta', false, 7.5); if (d.copy > 1) C(`COPIA N.º ${d.copy}`, true); SEP();
  L(`Pedido #${o.number}`, title); L('Transacción', shortId(o)); L('Fecha', fmtDateTime(d.date)); L('Atendió', d.cashier); SEP();
  for (const i of d.items) L(`${i.qty} ${i.name}`, money(i.total));
  SEP(); L('Subtotal', money(d.b.subtotal));
  if (d.b.discount) L('Descuento', '-' + money(d.b.discount));
  if (d.b.tax) L(`${d.b.taxName} ${d.b.taxRate} %${d.b.taxIncluded ? ' (incluido)' : ''}`, money(d.b.tax));
  if (d.b.fee) L('Domicilio', money(d.b.fee));
  L('TOTAL', money(d.b.total), true);
  for (const p of d.ps) p.lines.forEach((l, j) => L(`${p.splitLabel && j === 0 ? p.splitLabel + ': ' : ''}${l.methodName}${l.reference ? ' ' + l.reference : ''}`, money(l.amount)));
  if (d.received) L('Efectivo recibido', money(d.received)); if (d.change) L('Cambio', money(d.change));
  if (d.due) L(o.status === 'credit' ? 'SALDO POR COBRAR' : 'SALDO PENDIENTE', money(d.due), true);
  SEP(); L(RECEIPT_LABEL[o.receiptType || 'simple']); L('Cliente: ' + (d.cu ? d.cu.name : 'Consumidor final'));
  if (d.cu && o.receiptType === 'nominal' && d.cu.docNumber) L(`${d.cu.docType} ${d.cu.docNumber}`);
  const qr = verifyUrl(o) ? await QRCode.toDataURL(verifyUrl(o), { margin: 0, width: 240 }) : '';
  const H = M * 2 + lines.length * LH + (qr ? 34 : 0) + 14;
  const pdf = new jsPDF({ unit: 'mm', format: [W, Math.max(H, 90)] });
  let y = M + 3;
  for (const l of lines) {
    pdf.setFont('courier', l.bold ? 'bold' : 'normal'); pdf.setFontSize(l.size || 8.5);
    if (l.center) pdf.text(l.t, W / 2, y, { align: 'center', maxWidth: W - 2 * M });
    else { pdf.text(l.t.slice(0, l.r ? 30 : 44), M, y); if (l.r) pdf.text(l.r, W - M, y, { align: 'right' }) }
    y += LH;
  }
  if (qr) { pdf.addImage(qr, 'PNG', W / 2 - 13, y + 1, 26, 26); y += 30; pdf.setFontSize(7); pdf.setFont('courier', 'normal'); pdf.text('Escanea para verificar este comprobante', W / 2, y, { align: 'center' }); y += 4 }
  pdf.setFontSize(8); pdf.text(d.st.receiptFooter || '', W / 2, y + 2, { align: 'center' }); pdf.setFontSize(7); pdf.text('RYYCO POS', W / 2, y + 6, { align: 'center' });
  pdf.save(`comprobante-${o.number}-${shortId(o)}.pdf`);
}

/** Página pública que abre el QR: confirma el comprobante sin datos personales. */
export function VerifyPage({ token }: { token: string }) {
  const [d, setD] = useState<any>(undefined);
  useEffect(() => { api('GET', `/public/receipt/${encodeURIComponent(token)}`).then(setD).catch(() => setD(null)) }, [token]);
  return (
    <div className="login"><div className="box card col gap12" style={{ textAlign: 'center', alignItems: 'center' }}>
      <img src="/ryyco-hat.svg" width={48} height={48} alt="" />
      {d === undefined ? <p className="muted">Verificando…</p> : d === null ? <>
        <h2>Comprobante no encontrado</h2><p className="muted">El código no corresponde a una venta registrada.</p>
      </> : <>
        <span className={'chip ' + (d.status === 'paid' ? 'ok' : d.status === 'credit' ? 'warn' : 'bad')}>{d.status === 'paid' ? 'Comprobante válido' : d.status === 'credit' ? 'Válido · con saldo por cobrar' : 'Venta anulada'}</span>
        <h2>{d.restaurant}</h2>
        <div className="muted small">{[d.branch && 'Sucursal ' + d.branch, d.nit && 'NIT ' + d.nit].filter(Boolean).join(' · ')}</div>
        <div className="card tight col gap4" style={{ width: '100%' }}>
          <div className="row between"><span className="muted">Pedido</span><b>#{d.number}</b></div>
          <div className="row between"><span className="muted">Fecha</span><span>{fmtDateTime(d.date)}</span></div>
          <div className="row between"><span className="muted">Productos</span><span>{d.items}</span></div>
          <div className="row between"><span className="muted">Total</span><b className="mono">{money(d.total)}</b></div>
        </div>
        <p className="faint small">{d.document}. RYYCO POS</p>
      </>}
    </div></div>
  );
}
