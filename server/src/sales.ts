// Segunda etapa: venta rápida, clientes con identificación, cuentas divididas,
// cuentas por cobrar e inventario. Todo corre dentro de mutate(): si algo falla, nada queda a medias.
import {
  normDoc, orderTotal, itemTotal, blocksCharge, splitStatus,
  type Customer, type DocType, type Order, type SplitPart, type Split, type Receivable, type PaymentLine, type Payment,
} from '@pos/shared';
import { uid, audit, HttpError, type RestaurantData } from './store.js';
import { need, can, type Ctx } from './auth.js';
import { createOrder, addItem, sendToKitchen, pay, findOrder, openOrder, balance, myOpenShift, notify, stockMove } from './logic.js';

const bad = (code: string, msg: string, extra?: Record<string, unknown>) => new HttpError(400, code, msg, extra);
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown, min = 0, max = 1e9) => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < min || n > max) throw bad('BAD_NUMBER', 'Valor numérico inválido'); return n };
const DOC_TYPES: DocType[] = ['CC', 'CE', 'NIT', 'TI', 'PAS', 'PPT'];
const phoneOf = (v: unknown) => str(v, 30).replace(/[^\d+]/g, '');

// ---------------- clientes ----------------
export function cleanCustomer(b: any) {
  const docNumber = normDoc(b.docNumber);
  const docType: DocType | '' = DOC_TYPES.includes(b.docType) ? b.docType : docNumber ? 'CC' : '';
  return {
    name: str(b.name, 80), phone: phoneOf(b.phone), address: str(b.address, 200), reference: str(b.reference, 200), notes: str(b.notes, 300),
    docType, docNumber,
  };
}
export const findByDoc = (r: RestaurantData, doc: string) => (doc ? r.customers.find(c => c.docNumber === doc) : undefined);

/** Crea un cliente sin duplicar: misma identificación o mismo celular = mismo cliente. */
export function upsertCustomer(r: RestaurantData, ctx: Ctx, b: any, mode: 'create' | 'reuse'): { customer: Customer; created: boolean } {
  if (!can(ctx, 'customers.manage') && !can(ctx, 'orders.take')) need(ctx, 'customers.manage');
  const d = cleanCustomer(b);
  const byDoc = findByDoc(r, d.docNumber);
  const byPhone = d.phone ? r.customers.find(c => c.phone === d.phone) : undefined;
  const existing = byDoc || (byPhone && (!d.docNumber || !byPhone.docNumber) ? byPhone : undefined);
  if (existing) {
    if (mode === 'create') throw new HttpError(409, 'DUP_CUSTOMER', byDoc ? 'Ya existe un cliente con esa identificación' : 'Ya existe un cliente con ese celular', { existingId: existing.id });
    // Completa datos que falten, sin sobrescribir lo que ya estaba.
    for (const k of ['name', 'phone', 'address', 'docType', 'docNumber'] as const) if (!existing[k] && d[k]) (existing as any)[k] = d[k];
    return { customer: existing, created: false };
  }
  if (!d.name && !d.docNumber && !d.phone) throw bad('NEED_CUSTOMER_DATA', 'Escribe al menos el nombre, el celular o la identificación');
  const c: Customer = { id: uid('c_'), ...d, name: d.name || 'Cliente sin nombre', createdAt: Date.now(), createdBy: ctx.me.id, ryycoId: null };
  r.customers.push(c);
  audit(r, ctx.me.id, 'customer.create', 'customer', c.id, { hasDoc: !!c.docNumber });
  return { customer: c, created: true };
}

/** Búsqueda limitada: por identificación exacta, o por nombre / celular (mínimo 3 caracteres). */
export function searchCustomers(r: RestaurantData, ctx: Ctx, q: { doc?: string; q?: string; limit?: number }) {
  if (!can(ctx, 'customers.manage') && !can(ctx, 'orders.take')) need(ctx, 'customers.manage');
  const doc = normDoc(q.doc);
  if (doc) { const c = findByDoc(r, doc); return c ? [c] : [] }
  const t = str(q.q, 60).toLowerCase(); const digits = t.replace(/\D/g, '');
  const full = can(ctx, 'customers.manage');
  if (t.length < (full ? 0 : 3)) return [];
  const lim = Math.min(full ? 200 : 8, q.limit || 8);
  const res = r.customers.filter(c => !t || c.name.toLowerCase().includes(t) || (digits.length >= 3 && (c.phone.includes(digits) || c.docNumber.includes(digits))));
  return res.sort((a, b) => a.name.localeCompare(b.name)).slice(0, lim);
}

// ---------------- venta rápida ----------------
/**
 * Un solo paso: crea la venta de mostrador, agrega los productos, envía a cocina lo que corresponde
 * (respeta comandas y estaciones), descuenta inventario una vez y registra el pago en la caja del cajero.
 * Si cualquier parte falla, mutate() revierte todo.
 */
export function quickSale(r: RestaurantData, ctx: Ctx, b: any) {
  need(ctx, 'orders.take'); need(ctx, 'orders.charge');
  const key = str(b.idempotencyKey, 80);
  if (key.length < 8) throw bad('NEED_KEY', 'Falta el identificador del cobro');
  const seen = r.idem[key];
  if (seen) { const p = r.payments.find(x => x.id === seen.paymentId)!; return { payment: p, order: findOrder(r, p.orderId), duplicate: true } }
  if (!myOpenShift(r, ctx.me.id)) throw bad('NO_SHIFT', 'Abre tu caja antes de cobrar');
  const items: any[] = Array.isArray(b.items) ? b.items.slice(0, 80) : [];
  if (!items.length) throw bad('EMPTY', 'Agrega al menos un producto');
  let customerId: string | null = null;
  if (b.customerId) { if (!r.customers.some(c => c.id === b.customerId)) throw bad('NO_CUSTOMER', 'Cliente no encontrado'); customerId = b.customerId }
  else if (b.customer && (b.customer.name || b.customer.docNumber || b.customer.phone)) customerId = upsertCustomer(r, ctx, b.customer, 'reuse').customer.id;
  const o = createOrder(r, ctx, { type: 'counter', customerId, note: b.note });
  o.quick = true; o.receiptType = b.receiptType === 'nominal' ? 'nominal' : 'simple';
  for (const it of items) addItem(r, ctx, o.id, it);
  sendToKitchen(r, ctx, o.id);
  const res = pay(r, ctx, o.id, { idempotencyKey: key, lines: b.lines, cashReceived: b.cashReceived });
  audit(r, ctx.me.id, 'sale.quick', 'order', o.id, { number: o.number, total: orderTotal(o) });
  return res;
}

// ---------------- dividir cuenta ----------------
const ROUND = 100; // los valores por persona se redondean a $100 y la diferencia la absorbe la última parte
export function setSplit(r: RestaurantData, ctx: Ctx, orderId: string, b: any) {
  if (!can(ctx, 'orders.charge')) need(ctx, 'orders.take');
  const o = openOrder(r, orderId);
  const ps = r.payments.filter(p => p.orderId === o.id && p.status === 'ok');
  if (ps.some(p => p.partId)) throw bad('SPLIT_LOCKED', 'Ya hay pagos por persona; no se puede volver a dividir');
  if (o.items.some(blocksCharge)) throw bad('PENDING_KITCHEN', 'Hay productos que todavía no han sido enviados a cocina. Envíalos antes de continuar con el cobro.');
  const base = balance(r, o);
  if (base <= 0) throw bad('NOTHING_DUE', 'No hay saldo para dividir');
  const mode = b.mode;
  const label = (x: any, i: number) => str(x?.label, 40) || `Persona ${i + 1}`;
  let parts: SplitPart[] = [];
  if (mode === 'equal') {
    const n = int(b.people, 2, 40);
    const each = Math.floor(base / n / ROUND) * ROUND || Math.floor(base / n);
    parts = Array.from({ length: n }, (_, i) => ({ id: uid('sp_'), label: label(b.labels?.[i] && { label: b.labels[i] }, i), amount: i === n - 1 ? base - each * (n - 1) : each, items: [] }));
  } else if (mode === 'custom') {
    const list: any[] = Array.isArray(b.parts) ? b.parts.slice(0, 40) : [];
    if (list.length < 1) throw bad('NEED_PARTS', 'Agrega al menos una persona');
    parts = list.map((x, i) => ({ id: uid('sp_'), label: label(x, i), amount: int(x.amount, 1, 1e9), items: [] }));
    const sum = parts.reduce((a, p) => a + p.amount, 0);
    if (sum > base) throw bad('SPLIT_OVER', `Los valores suman más que la cuenta (sobran ${sum - base})`);
  } else if (mode === 'items') {
    if (ps.length) throw bad('HAS_PAYMENTS', 'La división por productos se hace antes de recibir pagos');
    const list: any[] = Array.isArray(b.parts) ? b.parts.slice(0, 40) : [];
    if (list.length < 2) throw bad('NEED_PARTS', 'Se necesitan al menos dos personas');
    const live = o.items.filter(i => i.status !== 'cancelled');
    const assigned: Record<string, number> = {};
    parts = list.map((x, i) => {
      const its = (Array.isArray(x.items) ? x.items : []).map((a: any) => {
        const it = live.find(l => l.id === a.itemId);
        if (!it) throw bad('NO_ITEM', 'Producto no válido en la división');
        const units = Math.round(Number(a.units) * 1000) / 1000;
        if (!(units > 0) || units > it.qty) throw bad('BAD_UNITS', `Cantidad inválida de ${it.name}`);
        assigned[it.id] = (assigned[it.id] || 0) + units;
        return { itemId: it.id, name: it.name, units, amount: (itemTotal(it) / it.qty) * units };
      });
      return { id: uid('sp_'), label: label(x, i), amount: 0, items: its };
    });
    for (const it of live) {
      const a = Math.round((assigned[it.id] || 0) * 1000) / 1000;
      if (a > it.qty + 0.01) throw bad('DOUBLE_ASSIGNED', `${it.name} quedó asignado de más (${a} de ${it.qty})`);
      if (a < it.qty - 0.01) throw bad('UNASSIGNED', `Falta asignar ${Math.round((it.qty - a) * 100) / 100} de ${it.name}`, { itemId: it.id });
    }
    const fee = o.delivery?.fee || 0;
    for (const p of parts) p.amount = Math.round(p.items.reduce((a, x) => a + x.amount, 0) + fee / parts.length);
    // Ajuste de centavos: la suma debe ser exactamente el total.
    const diff = base - parts.reduce((a, p) => a + p.amount, 0); parts[0].amount += diff;
    for (const p of parts) for (const x of p.items) x.amount = Math.round(x.amount);
    if (parts.some(p => p.amount <= 0)) throw bad('EMPTY_PART', 'Cada persona debe tener al menos un producto');
  } else throw bad('BAD_MODE', 'Modo de división inválido');
  const split: Split = { mode, base, parts, at: Date.now(), by: ctx.me.id };
  o.split = split;
  audit(r, ctx.me.id, 'order.split', 'order', o.id, { mode, base, parts: parts.map(p => [p.label, p.amount]) });
  return o;
}
export function clearSplit(r: RestaurantData, ctx: Ctx, orderId: string) {
  if (!can(ctx, 'orders.charge')) need(ctx, 'orders.take');
  const o = openOrder(r, orderId);
  if (r.payments.some(p => p.orderId === o.id && p.status === 'ok' && p.partId)) throw bad('SPLIT_LOCKED', 'Ya hay pagos por persona; la división no se puede quitar');
  o.split = null; audit(r, ctx.me.id, 'order.split_clear', 'order', o.id);
  return o;
}

// ---------------- cierre de mesa y cuentas por cobrar ----------------
export const PENDING_MSG = 'Esta cuenta tiene un saldo pendiente. Completa los pagos antes de liberar la mesa.';

/** Cierra el pedido y libera la mesa. Con saldo pendiente solo procede con autorización de un administrador. */
export function closeOrder(r: RestaurantData, ctx: Ctx, orderId: string, b: any, approverId: string | null) {
  if (!can(ctx, 'orders.charge')) need(ctx, 'orders.take');
  const o = openOrder(r, orderId);
  if (o.items.some(blocksCharge)) throw bad('PENDING_KITCHEN', 'Hay productos que todavía no han sido enviados a cocina. Envíalos antes de continuar con el cobro.');
  const due = balance(r, o);
  if (due <= 0) {
    if (orderTotal(o) <= 0 && !o.items.some(i => i.status !== 'cancelled')) { o.status = 'cancelled'; audit(r, ctx.me.id, 'order.close_empty', 'order', o.id); return { order: o, receivable: null } }
    o.status = 'paid'; o.paidAt = o.paidAt || Date.now(); return { order: o, receivable: null };
  }
  if (!b.debt) throw bad('PENDING_BALANCE', PENDING_MSG, { due });
  if (!approverId) throw new HttpError(403, 'NEED_APPROVER', 'Se necesita la autorización de un administrador');
  const c = r.customers.find(x => x.id === b.customerId);
  if (!c) throw bad('NEED_CUSTOMER', 'Identifica al cliente responsable del saldo');
  if (!c.phone && !c.docNumber) throw bad('NEED_CUSTOMER_CONTACT', 'El cliente responsable necesita celular o identificación');
  const reason = str(b.reason, 300); if (reason.length < 5) throw bad('NEED_REASON', 'Escribe el motivo');
  const now = Date.now();
  const rc: Receivable = { id: uid('cx_'), orderId: o.id, orderNumber: o.number, customerId: c.id, amount: due, reason, requestedBy: ctx.me.id, authorizedBy: approverId, at: now, status: 'open', paidAt: null };
  r.receivables.push(rc);
  o.customerId = o.customerId || c.id; o.status = 'credit'; o.paidAt = now; o.servedAt = o.servedAt || now;
  audit(r, ctx.me.id, 'debt.authorize', 'receivable', rc.id, { order: o.number, amount: due, customer: c.name, authorizedBy: approverId, reason });
  notify(r, { toEmployeeId: null, toRole: 'owner', kind: 'debt.new', text: `Cuenta por cobrar de ${c.name}: pedido #${o.number}`, orderId: o.id });
  return { order: o, receivable: rc };
}

export const receivableDue = (r: RestaurantData, rc: Receivable) => Math.max(0, rc.amount - r.payments.filter(p => p.receivableId === rc.id && p.status === 'ok').reduce((a, p) => a + p.amount, 0));

/** Abono o pago de una cuenta por cobrar: entra a la caja del cajero el día que se recibe. */
export function payReceivable(r: RestaurantData, ctx: Ctx, id: string, b: any) {
  need(ctx, 'orders.charge');
  const key = str(b.idempotencyKey, 80);
  if (key.length < 8) throw bad('NEED_KEY', 'Falta el identificador del cobro');
  const seen = r.idem[key];
  if (seen) return { payment: r.payments.find(x => x.id === seen.paymentId)!, duplicate: true };
  const shift = myOpenShift(r, ctx.me.id); if (!shift) throw bad('NO_SHIFT', 'Abre tu caja antes de cobrar');
  const rc = r.receivables.find(x => x.id === id); if (!rc) throw new HttpError(404, 'NO_RECEIVABLE', 'Cuenta por cobrar no encontrada');
  const due = receivableDue(r, rc); if (rc.status === 'paid' || due <= 0) throw bad('NOTHING_DUE', 'Esta cuenta ya está pagada');
  const lines: PaymentLine[] = (Array.isArray(b.lines) ? b.lines : []).map((l: any) => {
    const m = r.settings.paymentMethods.find(x => x.id === l.methodId && x.active); if (!m) throw bad('BAD_METHOD', 'Método de pago no disponible');
    const reference = str(l.reference, 60);
    if (m.requiresReference && m.kind !== 'cash' && reference.length < 3) throw bad('NEED_REFERENCE', `Escribe la referencia de ${m.name}`);
    return { methodId: m.id, methodName: m.name, kind: m.kind, amount: int(l.amount, 1, 1e9), reference, verified: m.kind === 'cash' };
  });
  if (!lines.length) throw bad('NO_LINES', 'Indica cómo paga el cliente');
  if (lines.filter(l => l.kind === 'cash').length > 1) throw bad('ONE_CASH', 'Usa una sola línea de efectivo');
  const amount = lines.reduce((a, l) => a + l.amount, 0);
  if (amount > due) throw bad('OVERPAY', `El saldo es ${due}`);
  const cash = lines.find(l => l.kind === 'cash');
  const cashReceived = cash ? (b.cashReceived != null ? int(b.cashReceived, 0, 1e9) : cash.amount) : 0;
  if (cash && cashReceived < cash.amount) throw bad('LOW_CASH', 'El efectivo recibido es menor que el valor en efectivo');
  const p: Payment = { id: uid('p_'), orderId: rc.orderId, shiftId: shift.id, cashierId: ctx.me.id, terminal: ctx.terminal, createdAt: Date.now(), amount, lines, cashReceived, change: cash ? cashReceived - cash.amount : 0, status: 'ok', voided: null, splitLabel: 'Abono a cuenta por cobrar', idempotencyKey: key, partId: null, receivableId: rc.id };
  r.payments.push(p); r.idem[key] = { paymentId: p.id, at: p.createdAt };
  if (receivableDue(r, rc) <= 0) { rc.status = 'paid'; rc.paidAt = p.createdAt }
  audit(r, ctx.me.id, 'debt.payment', 'receivable', rc.id, { order: rc.orderNumber, amount, left: receivableDue(r, rc) });
  return { payment: p, receivable: rc, duplicate: false };
}

// ---------------- inventario ----------------
export function adjustStock(r: RestaurantData, ctx: Ctx, productId: string, b: any) {
  need(ctx, 'inventory.manage');
  const p = r.products.find(x => x.id === productId); if (!p) throw new HttpError(404, 'NO_PRODUCT', 'Producto no encontrado');
  if ('trackStock' in b) p.trackStock = !!b.trackStock;
  if ('lowStock' in b) p.lowStock = int(b.lowStock, 0, 1e6);
  const kind = b.kind as 'entry' | 'adjust' | 'waste' | undefined;
  if (kind) {
    const note = str(b.note, 200);
    if (kind === 'entry') stockMove(r, ctx, p, int(b.qty, 1, 1e6), 'entry', null, note);
    else if (kind === 'waste') { if (note.length < 3) throw bad('NEED_REASON', 'Escribe el motivo de la pérdida'); stockMove(r, ctx, p, -int(b.qty, 1, 1e6), 'waste', null, note) }
    else if (kind === 'adjust') { if (note.length < 3) throw bad('NEED_REASON', 'Escribe el motivo del ajuste'); const to = int(b.to, 0, 1e6); stockMove(r, ctx, p, to - p.stock, 'adjust', null, `Conteo físico: ${note}`) }
    if (p.trackStock && p.stock > 0 && !p.available && b.reactivate !== false) p.available = true;
  }
  audit(r, ctx.me.id, 'inventory.update', 'product', p.id, { kind: kind || 'config', stock: p.stock, trackStock: p.trackStock });
  return p;
}
export { orderTotal };
export type { Order };
