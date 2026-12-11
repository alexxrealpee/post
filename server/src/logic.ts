// Reglas del negocio. Cada función corre dentro de mutate() y valida todo del lado del servidor.
import {
  type Order, type OrderItem, type OrderType, type Ticket, type Payment, type PaymentLine, type Shift, type Handover,
  type Counts, type CashCount, type Station, type Thresholds, type Notification, type Role, type Product, type StockReason, type Ingredient,
  DENOMINATIONS, countTotal, itemTotal, orderTotal, blocksCharge, splitStatus,
} from '@pos/shared';
import { uid, audit, receiptToken, HttpError, type RestaurantData } from './store.js';
import { can, need, type Ctx } from './auth.js';

const bad = (code: string, msg: string, extra?: Record<string, unknown>) => new HttpError(400, code, msg, extra);
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown, min = 0, max = 1e9) => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < min || n > max) throw bad('BAD_NUMBER', 'Valor numérico inválido'); return n };

export function notify(r: RestaurantData, n: Omit<Notification, 'id' | 'at' | 'readBy'>) {
  r.notifications.push({ id: uid('n_'), at: Date.now(), readBy: [], ...n });
  if (r.notifications.length > 3000) r.notifications.splice(0, r.notifications.length - 3000);
}
export const findOrder = (r: RestaurantData, id: string) => { const o = r.orders.find(x => x.id === id); if (!o) throw new HttpError(404, 'NO_ORDER', 'Pedido no encontrado'); return o };
export const openOrder = (r: RestaurantData, id: string) => { const o = findOrder(r, id); if (o.status !== 'open') throw bad('ORDER_CLOSED', 'El pedido ya está cerrado'); return o };
// Los reembolsos no reabren el saldo del pedido: se registran aparte para el reporte y la caja.
export const paidAmount = (r: RestaurantData, o: Order) => r.payments.filter(p => p.orderId === o.id && p.status === 'ok').reduce((a, p) => a + p.amount, 0);
export const balance = (r: RestaurantData, o: Order) => Math.max(0, orderTotal(o) - paidAmount(r, o));

function stationOf(r: RestaurantData, p: Product): Station {
  if (p.station) return p.station;
  return r.categories.find(c => c.id === p.categoryId)?.station || 'kitchen';
}
function thresholdsOf(r: RestaurantData, p: Product): Thresholds {
  return p.thresholds || r.categories.find(c => c.id === p.categoryId)?.thresholds || r.settings.thresholds;
}

// ---------------- inventario ----------------
export function stockMove(r: RestaurantData, ctx: Ctx, p: Product, qty: number, reason: StockReason, orderId: string | null, note = '') {
  if (qty) p.stock = Math.round((p.stock + qty) * 1000) / 1000;
  r.stockMoves.push({ id: uid('sm_'), productId: p.id, name: p.name, qty, after: p.stock, reason, orderId, note, by: ctx.me.id, at: Date.now() });
  if (r.stockMoves.length > 20000) r.stockMoves.splice(0, r.stockMoves.length - 20000);
  if (p.trackStock) {
    if (p.stock <= 0 && p.available) { p.available = false; notify(r, { toEmployeeId: null, toRole: 'owner', kind: 'stock.out', text: `${p.name} se agotó y quedó marcado como no disponible`, orderId }) }
    else if (qty < 0 && p.stock > 0 && p.stock <= p.lowStock && p.stock - qty > p.lowStock) notify(r, { toEmployeeId: null, toRole: 'owner', kind: 'stock.low', text: `Quedan ${p.stock} de ${p.name}`, orderId });
  }
}
/** Unidades apartadas en pedidos abiertos que todavía no descuentan inventario. */
function reserved(r: RestaurantData, productId: string) {
  return r.orders.filter(o => o.status === 'open').reduce((a, o) => a + o.items.filter(i => i.productId === productId && i.status === 'pending').reduce((x, i) => x + i.qty, 0), 0);
}
/** Descuenta inventario una sola vez por producto vendido (marca stockApplied). */
function applyStock(r: RestaurantData, ctx: Ctx, o: Order, items: OrderItem[]) {
  for (const i of items) {
    if (i.stockApplied) continue;
    const p = r.products.find(x => x.id === i.productId);
    i.stockApplied = true;
    if (p?.trackStock) stockMove(r, ctx, p, -i.qty, 'sale', o.id);
    if (p) recipeMove(r, ctx, p, -i.qty, 'sale', o.id, `${i.qty}× ${p.name}`);
  }
}
/** Movimiento de insumos según la receta del producto (units negativas = consumo). */
export function recipeMove(r: RestaurantData, ctx: Ctx, p: Product, units: number, reason: StockReason, orderId: string | null, note = '') {
  for (const l of p.recipe || []) {
    const ing = r.ingredients.find(x => x.id === l.ingredientId); if (!ing) continue;
    ingredientMove(r, ctx, ing, units * l.qty, reason, orderId, note);
  }
}
export function ingredientMove(r: RestaurantData, ctx: Ctx, ing: Ingredient, qty: number, reason: StockReason, orderId: string | null, note = '') {
  const before = ing.stock;
  if (qty) ing.stock = Math.round((ing.stock + qty) * 1000) / 1000;
  r.stockMoves.push({ id: uid('sm_'), productId: ing.id, target: 'ingredient', name: ing.name, qty: Math.round(qty * 1000) / 1000, after: ing.stock, reason, orderId, note, by: ctx.me.id, at: Date.now() });
  if (r.stockMoves.length > 20000) r.stockMoves.splice(0, r.stockMoves.length - 20000);
  if (qty < 0 && before > ing.lowStock && ing.stock <= ing.lowStock) notify(r, { toEmployeeId: null, toRole: 'owner', kind: 'stock.low', text: ing.stock <= 0 ? `Se agotó el insumo ${ing.name}` : `Quedan ${ing.stock} ${ing.unit} de ${ing.name}`, orderId });
}
/** Insumo apartado por productos aún no enviados en pedidos abiertos. */
function reservedIngredients(r: RestaurantData) {
  const res: Record<string, number> = {};
  for (const o of r.orders) if (o.status === 'open') for (const i of o.items) if (i.status === 'pending') {
    const p = r.products.find(x => x.id === i.productId);
    for (const l of p?.recipe || []) res[l.ingredientId] = (res[l.ingredientId] || 0) + l.qty * i.qty;
  }
  return res;
}
/** Si cambian los productos de una cuenta dividida que aún no tiene pagos por persona, la división se rehace. */
function touchSplit(r: RestaurantData, o: Order) {
  if (!o.split) return;
  if (!r.payments.some(p => p.orderId === o.id && p.status === 'ok' && p.partId)) o.split = null;
}

// ---------------- pedidos ----------------
export function createOrder(r: RestaurantData, ctx: Ctx, b: any): Order {
  need(ctx, 'orders.take');
  const type = b.type as OrderType;
  if (!['table', 'takeaway', 'delivery', 'counter'].includes(type)) throw bad('BAD_TYPE', 'Tipo de atención inválido');
  let floorId: string | null = null, tableId: string | null = null;
  if (type === 'table') {
    const floor = r.floors.find(f => f.items.some(i => i.id === b.tableId && i.type === 'mesa'));
    if (!floor) throw bad('NO_TABLE', 'Elige una mesa del plano');
    floorId = floor.id; tableId = b.tableId;
    const existing = r.orders.find(o => o.status === 'open' && o.tableId === tableId);
    if (existing) return existing; // evita dos pedidos abiertos en la misma mesa
  }
  // Mesero: si quien abre es mesero, es él. Si no, debe elegirse explícitamente (nunca el primero de la lista).
  let waiterId: string | null = null;
  if (ctx.me.role === 'waiter') waiterId = ctx.me.id;
  else if (b.waiterId) {
    const w = r.employees.find(e => e.id === b.waiterId && e.active);
    if (!w) throw bad('NO_WAITER', 'Mesero no válido');
    waiterId = w.id;
  } else if (type === 'table') throw bad('NEED_WAITER', 'Indica quién atiende la mesa');
  let customerId: string | null = null;
  if (b.customerId) { if (!r.customers.some(c => c.id === b.customerId)) throw bad('NO_CUSTOMER', 'Cliente no encontrado'); customerId = b.customerId }
  let delivery: Order['delivery'] = null;
  if (type === 'delivery') {
    const c = r.customers.find(x => x.id === customerId);
    const address = str(b.address, 200) || c?.address || ''; const phone = str(b.phone, 30) || c?.phone || '';
    if (!customerId) throw bad('NEED_CUSTOMER', 'Para domicilio registra o elige el cliente');
    if (!address || !phone) throw bad('NEED_ADDRESS', 'Para domicilio se necesitan teléfono y dirección');
    delivery = { address, phone, reference: str(b.reference, 200) || c?.reference || '', fee: b.fee != null ? int(b.fee, 0, 1e6) : r.settings.deliveryFee, status: 'pending', courier: str(b.courier, 60) };
  }
  const o: Order = {
    id: uid('o_'), number: ++r.seq.order, type, status: 'open', floorId, tableId, waiterId, customerId,
    createdAt: Date.now(), createdBy: ctx.me.id, firstSentAt: null, servedAt: null, paidAt: null,
    pickupAt: type === 'takeaway' && b.pickupAt ? int(b.pickupAt, 0, 9e15) : null, delivery, items: [], note: str(b.note, 300),
    receiptType: 'simple', split: null, discount: null, prints: [], receiptToken: receiptToken(),
    tax: r.settings.tax?.enabled ? { ...r.settings.tax } : null,
  };
  r.orders.push(o);
  audit(r, ctx.me.id, 'order.create', 'order', o.id, { type, tableId, waiterId });
  return o;
}

export function updateOrder(r: RestaurantData, ctx: Ctx, id: string, b: any) {
  need(ctx, 'orders.take');
  const o = openOrder(r, id);
  if ('waiterId' in b) {
    if (b.waiterId === null) { if (o.type === 'table') throw bad('NEED_WAITER', 'La mesa necesita un mesero'); o.waiterId = null }
    else { const w = r.employees.find(e => e.id === b.waiterId && e.active); if (!w) throw bad('NO_WAITER', 'Mesero no válido'); o.waiterId = w.id }
  }
  if ('customerId' in b) {
    if (b.customerId && !r.customers.some(c => c.id === b.customerId)) throw bad('NO_CUSTOMER', 'Cliente no encontrado');
    if (!b.customerId && o.type === 'delivery') throw bad('NEED_CUSTOMER', 'El domicilio necesita cliente');
    o.customerId = b.customerId || null;
  }
  if ('note' in b) o.note = str(b.note, 300);
  if ('pickupAt' in b && o.type === 'takeaway') o.pickupAt = b.pickupAt ? int(b.pickupAt, 0, 9e15) : null;
  if (o.delivery && b.delivery) {
    const d = b.delivery;
    if ('address' in d) o.delivery.address = str(d.address, 200);
    if ('reference' in d) o.delivery.reference = str(d.reference, 200);
    if ('phone' in d) o.delivery.phone = str(d.phone, 30);
    if ('fee' in d) o.delivery.fee = int(d.fee, 0, 1e6);
    if ('courier' in d) o.delivery.courier = str(d.courier, 60);
    if ('status' in d) {
      if (!['pending', 'preparing', 'on_the_way', 'delivered', 'failed'].includes(d.status)) throw bad('BAD_STATUS', 'Estado de entrega inválido');
      o.delivery.status = d.status;
      if (d.status === 'delivered' && !o.servedAt) o.servedAt = Date.now();
    }
  }
  if ('tableId' in b && o.type === 'table' && b.tableId !== o.tableId) {
    const floor = r.floors.find(f => f.items.some(i => i.id === b.tableId && i.type === 'mesa'));
    if (!floor) throw bad('NO_TABLE', 'Mesa no válida');
    if (r.orders.some(x => x.status === 'open' && x.tableId === b.tableId)) throw bad('TABLE_BUSY', 'Esa mesa ya tiene un pedido abierto');
    o.tableId = b.tableId; o.floorId = floor.id;
  }
  audit(r, ctx.me.id, 'order.update', 'order', o.id, b);
  return o;
}

export function addItem(r: RestaurantData, ctx: Ctx, orderId: string, b: any) {
  need(ctx, 'orders.take');
  const o = openOrder(r, orderId);
  const p = r.products.find(x => x.id === b.productId);
  if (!p) throw bad('NO_PRODUCT', 'Producto no encontrado');
  if (!p.available) throw bad('UNAVAILABLE', `${p.name} no está disponible`);
  const qty = int(b.qty ?? 1, 1, 99);
  if (p.trackStock) {
    const free = p.stock - reserved(r, p.id);
    if (free < qty) throw bad('NO_STOCK', free > 0 ? `Solo quedan ${free} de ${p.name}` : `${p.name} está agotado`);
  }
  if (p.recipe?.length) {
    const res = reservedIngredients(r);
    for (const l of p.recipe) {
      const ing = r.ingredients.find(x => x.id === l.ingredientId); if (!ing) continue;
      const free = ing.stock - (res[ing.id] || 0);
      if (free < l.qty * qty) throw bad('NO_STOCK', `No alcanza ${ing.name} para ${qty} ${p.name} (quedan ${Math.max(0, Math.round(free * 100) / 100)} ${ing.unit})`);
    }
  }
  const variant = b.variantId ? p.variants.find(v => v.id === b.variantId) : null;
  if (b.variantId && !variant) throw bad('NO_VARIANT', 'Variación no válida');
  const addons = (Array.isArray(b.addonIds) ? b.addonIds : []).map((id: string) => { const a = p.addons.find(x => x.id === id); if (!a) throw bad('NO_ADDON', 'Adición no válida'); return { name: a.name, price: a.price } });
  const note = str(b.note, 140);
  const name = p.name + (variant ? ` · ${variant.name}` : '');
  const unitPrice = p.price + (variant?.priceDelta || 0);
  const sig = (i: OrderItem) => i.productId === p.id && i.variant === (variant?.name || null) && i.note === note && JSON.stringify(i.addons) === JSON.stringify(addons);
  // Solo se agrupa con una línea que todavía no se ha enviado: lo enviado nunca se modifica.
  const same = o.items.find(i => i.status === 'pending' && sig(i));
  if (same) { same.qty = Math.min(99, same.qty + qty); same.addedAt = Date.now(); same.addedBy = ctx.me.id }
  else o.items.push({
    id: uid('li_'), productId: p.id, name, unitPrice, qty, variant: variant?.name || null, addons, note,
    station: stationOf(r, p), status: 'pending', ticketId: null, addedBy: ctx.me.id, addedAt: Date.now(),
    sentAt: null, startedAt: null, readyAt: null, deliveredAt: null, preparedBy: null, cancel: null, thresholds: thresholdsOf(r, p),
  });
  touchSplit(r, o);
  audit(r, ctx.me.id, 'order.item_add', 'order', o.id, { product: p.name, qty, afterSend: !!o.firstSentAt });
  return o;
}

/** Cambia cantidad o nota de una línea que aún no se envía. */
export function editPendingItem(r: RestaurantData, ctx: Ctx, orderId: string, itemId: string, b: any) {
  need(ctx, 'orders.take');
  const o = openOrder(r, orderId);
  const i = o.items.find(x => x.id === itemId);
  if (!i) throw bad('NO_ITEM', 'Producto no encontrado en el pedido');
  if (i.status !== 'pending') throw bad('ALREADY_SENT', 'Ese producto ya se envió a cocina; para quitarlo hay que cancelarlo con un motivo');
  if ('note' in b) i.note = str(b.note, 140);
  if ('qty' in b) {
    const q = int(b.qty, 0, 99);
    if (q === 0) o.items = o.items.filter(x => x.id !== i.id); else i.qty = q;
    touchSplit(r, o);
  }
  audit(r, ctx.me.id, 'order.item_edit', 'order', o.id, { item: i.name, ...b });
  return o;
}

export function sendToKitchen(r: RestaurantData, ctx: Ctx, orderId: string) {
  need(ctx, 'orders.take');
  const o = openOrder(r, orderId);
  const now = Date.now();
  const pend = o.items.filter(i => i.status === 'pending');
  if (!pend.length) throw bad('NOTHING_PENDING', 'No hay productos nuevos para enviar');
  const toKitchen = pend.filter(i => i.station !== 'direct');
  for (const i of pend.filter(x => x.station === 'direct')) { i.status = 'delivered'; i.sentAt = now; i.deliveredAt = now }
  let ticket: Ticket | null = null;
  if (toKitchen.length) {
    ticket = { id: uid('tk_'), seq: ++r.seq.ticket, orderId: o.id, kind: o.firstSentAt ? 'additional' : 'initial', itemIds: toKitchen.map(i => i.id), createdAt: now, createdBy: ctx.me.id, ackAt: null };
    r.tickets.push(ticket);
    for (const i of toKitchen) { i.status = 'sent'; i.sentAt = now; i.ticketId = ticket.id }
    notify(r, { toEmployeeId: null, toRole: 'kitchen', kind: ticket.kind === 'additional' ? 'ticket.additional' : 'ticket.new', text: `${ticket.kind === 'additional' ? 'Comanda adicional' : 'Nueva comanda'} · pedido #${o.number}`, orderId: o.id });
  }
  if (!o.firstSentAt) o.firstSentAt = now;
  applyStock(r, ctx, o, pend);
  audit(r, ctx.me.id, 'order.send', 'order', o.id, { ticket: ticket?.seq ?? null, items: toKitchen.map(i => `${i.qty}× ${i.name}`), direct: pend.length - toKitchen.length });
  return { order: o, ticket };
}

/** Cancela unidades de una línea. Si ya se envió exige permiso y motivo, y avisa a cocina. */
export function cancelItem(r: RestaurantData, ctx: Ctx, orderId: string, itemId: string, b: any) {
  need(ctx, 'orders.take');
  const o = openOrder(r, orderId);
  const i = o.items.find(x => x.id === itemId);
  if (!i || i.status === 'cancelled') throw bad('NO_ITEM', 'Producto no encontrado en el pedido');
  const qty = int(b.qty ?? i.qty, 1, i.qty);
  if (i.status === 'pending') return editPendingItem(r, ctx, orderId, itemId, { qty: i.qty - qty });
  if (i.status === 'delivered' && i.station === 'direct' && !can(ctx, 'orders.cancelSent')) throw new HttpError(403, 'FORBIDDEN', 'Necesitas autorización para cancelar productos entregados');
  need(ctx, 'orders.cancelSent');
  const reason = str(b.reason, 200);
  if (reason.length < 3) throw bad('NEED_REASON', 'Escribe el motivo de la cancelación');
  const now = Date.now();
  let target = i;
  if (qty < i.qty) { // se separa la parte cancelada para no tocar el resto
    target = { ...i, id: uid('li_'), qty }; i.qty -= qty; o.items.splice(o.items.indexOf(i) + 1, 0, target);
  }
  const prev = target.status;
  target.status = 'cancelled'; target.cancel = { by: ctx.me.id, at: now, reason };
  // Inventario: si cocina no lo había empezado vuelve a existencias; si ya se preparó queda como pérdida.
  const prod = r.products.find(x => x.id === target.productId);
  const back = prev === 'sent' || (prev === 'delivered' && target.station === 'direct');
  if (target.stockApplied && prod?.trackStock) {
    if (back) stockMove(r, ctx, prod, qty, 'cancel_return', o.id, reason);
    else stockMove(r, ctx, prod, 0, 'waste', o.id, `${qty} u. · ${reason}`);
  }
  // Insumos de la receta: vuelven si cocina no había empezado; si ya se preparó, quedan como pérdida.
  if (target.stockApplied && prod?.recipe?.length) {
    if (back) recipeMove(r, ctx, prod, qty, 'cancel_return', o.id, reason);
    else for (const l of prod.recipe) { const ing = r.ingredients.find(x => x.id === l.ingredientId); if (ing) ingredientMove(r, ctx, ing, 0, 'waste', o.id, `${l.qty * qty} ${ing.unit} · ${reason}`) }
  }
  touchSplit(r, o);
  if (i.station !== 'direct') {
    const t: Ticket = { id: uid('tk_'), seq: ++r.seq.ticket, orderId: o.id, kind: 'cancel', itemIds: [target.id], createdAt: now, createdBy: ctx.me.id, reason, cancelled: [{ name: target.name, qty }], ackAt: null };
    r.tickets.push(t);
    notify(r, { toEmployeeId: null, toRole: 'kitchen', kind: 'ticket.cancel', text: `Cancelación · pedido #${o.number}: ${qty}× ${target.name}`, orderId: o.id });
  }
  audit(r, ctx.me.id, 'order.item_cancel', 'order', o.id, { item: target.name, qty, reason, previousStatus: i.status });
  settle(r, o);
  return o;
}

export function discardOrder(r: RestaurantData, ctx: Ctx, orderId: string, b: any) {
  need(ctx, 'orders.take');
  const o = openOrder(r, orderId);
  if (paidAmount(r, o) > 0) throw bad('HAS_PAYMENTS', 'El pedido tiene pagos; anúlalos antes de cancelarlo');
  const sent = o.items.filter(i => !['pending', 'cancelled'].includes(i.status));
  if (sent.length) {
    need(ctx, 'orders.cancelSent');
    const reason = str(b.reason, 200); if (reason.length < 3) throw bad('NEED_REASON', 'Escribe el motivo de la cancelación');
    for (const i of sent) cancelItem(r, ctx, o.id, i.id, { qty: i.qty, reason });
  }
  o.status = 'cancelled';
  audit(r, ctx.me.id, 'order.cancel', 'order', o.id, { reason: str(b.reason, 200) });
  return o;
}

/** Si tras una cancelación lo pagado ya cubre el total, el pedido queda pagado. */
function settle(r: RestaurantData, o: Order) {
  const t = orderTotal(o);
  if (o.status === 'open' && t > 0 && paidAmount(r, o) >= t && !o.items.some(blocksCharge)) { o.status = 'paid'; o.paidAt = Date.now() }
}

// ---------------- cocina ----------------
export function kitchenItem(r: RestaurantData, ctx: Ctx, orderId: string, itemId: string, status: string) {
  need(ctx, 'kitchen.work');
  const o = findOrder(r, orderId);
  const i = o.items.find(x => x.id === itemId);
  if (!i) throw bad('NO_ITEM', 'Producto no encontrado');
  const now = Date.now();
  const flow: Record<string, string[]> = { preparing: ['sent'], ready: ['sent', 'preparing'], sent: ['preparing'] };
  if (!flow[status]?.includes(i.status)) throw bad('BAD_FLOW', `No se puede pasar de «${i.status}» a «${status}»`);
  if (status === 'preparing') { i.status = 'preparing'; i.startedAt = now; i.preparedBy = ctx.me.id }
  if (status === 'ready') { i.status = 'ready'; i.readyAt = now; i.startedAt = i.startedAt || i.sentAt; i.preparedBy = i.preparedBy || ctx.me.id }
  if (status === 'sent') { i.status = 'sent'; i.startedAt = null }
  audit(r, ctx.me.id, 'kitchen.' + status, 'order', o.id, { item: i.name, qty: i.qty });
  if (status === 'ready' && i.ticketId) {
    const t = r.tickets.find(x => x.id === i.ticketId)!;
    const items = o.items.filter(x => t.itemIds.includes(x.id) && x.status !== 'cancelled');
    if (items.every(x => ['ready', 'delivered'].includes(x.status))) {
      const where = o.type === 'table' ? `mesa ${tableLabel(r, o)}` : `pedido #${o.number}`;
      if (o.waiterId) notify(r, { toEmployeeId: o.waiterId, toRole: null, kind: 'order.ready', text: `Listo para entregar · ${where}`, orderId: o.id });
      else notify(r, { toEmployeeId: null, toRole: 'cashier', kind: 'order.ready', text: `Listo para entregar · ${where}`, orderId: o.id });
    }
  }
  return o;
}
export function kitchenTicket(r: RestaurantData, ctx: Ctx, ticketId: string, status: string) {
  need(ctx, 'kitchen.work');
  const t = r.tickets.find(x => x.id === ticketId);
  if (!t) throw bad('NO_TICKET', 'Comanda no encontrada');
  if (t.kind === 'cancel') { t.ackAt = Date.now(); audit(r, ctx.me.id, 'kitchen.ack_cancel', 'ticket', t.id); return t }
  const o = findOrder(r, t.orderId);
  for (const i of o.items.filter(x => t.itemIds.includes(x.id))) {
    if (status === 'preparing' && i.status === 'sent') kitchenItem(r, ctx, o.id, i.id, 'preparing');
    if (status === 'ready' && ['sent', 'preparing'].includes(i.status)) kitchenItem(r, ctx, o.id, i.id, 'ready');
  }
  return t;
}
export function tableLabel(r: RestaurantData, o: Order) {
  for (const f of r.floors) { const it = f.items.find(i => i.id === o.tableId); if (it) return it.label }
  return '?';
}

export function deliverItems(r: RestaurantData, ctx: Ctx, orderId: string, b: any) {
  need(ctx, 'orders.take');
  // Una venta rápida queda pagada mientras cocina prepara: también se puede entregar.
  const o = findOrder(r, orderId);
  if (o.status === 'cancelled') throw bad('ORDER_CLOSED', 'El pedido fue anulado');
  const ids: string[] = Array.isArray(b.itemIds) ? b.itemIds : o.items.filter(i => i.status === 'ready').map(i => i.id);
  const now = Date.now(); let n = 0;
  for (const i of o.items) if (ids.includes(i.id) && i.status === 'ready') { i.status = 'delivered'; i.deliveredAt = now; n++ }
  if (!n) throw bad('NOTHING_READY', 'No hay productos listos para entregar');
  if (o.items.every(i => ['delivered', 'cancelled'].includes(i.status))) o.servedAt = o.servedAt || now;
  audit(r, ctx.me.id, 'order.deliver', 'order', o.id, { n });
  return o;
}

// ---------------- pagos ----------------
export function myOpenShift(r: RestaurantData, employeeId: string) { return r.shifts.find(s => s.cashierId === employeeId && !s.closedAt) || null }

export function pay(r: RestaurantData, ctx: Ctx, orderId: string, b: any) {
  need(ctx, 'orders.charge');
  const key = str(b.idempotencyKey, 80);
  if (key.length < 8) throw bad('NEED_KEY', 'Falta el identificador del cobro');
  const seen = r.idem[key];
  if (seen) { const p = r.payments.find(x => x.id === seen.paymentId)!; return { payment: p, order: findOrder(r, p.orderId), duplicate: true } }
  const shift = myOpenShift(r, ctx.me.id);
  if (!shift) throw bad('NO_SHIFT', 'Abre tu caja antes de cobrar');
  const o = openOrder(r, orderId);
  const pending = o.items.filter(blocksCharge);
  if (pending.length) throw bad('PENDING_KITCHEN', 'Hay productos que todavía no han sido enviados a cocina. Envíalos antes de continuar con el cobro.', { items: pending.map(i => `${i.qty}× ${i.name}`) });
  if (!o.items.some(i => i.status !== 'cancelled')) throw bad('EMPTY', 'El pedido no tiene productos');
  const bal = balance(r, o);
  if (bal <= 0) throw bad('NOTHING_DUE', 'Este pedido ya está pagado');
  const lines: PaymentLine[] = (Array.isArray(b.lines) ? b.lines : []).map((l: any) => {
    const m = r.settings.paymentMethods.find(x => x.id === l.methodId && x.active);
    if (!m) throw bad('BAD_METHOD', 'Método de pago no disponible');
    const amount = int(l.amount, 1, 1e9);
    const reference = str(l.reference, 60);
    if (m.requiresReference && m.kind !== 'cash' && reference.length < 3) throw bad('NEED_REFERENCE', `Escribe la referencia de ${m.name}`);
    return { methodId: m.id, methodName: m.name, kind: m.kind, amount, reference, verified: m.kind === 'cash' };
  });
  if (!lines.length) throw bad('NO_LINES', 'Indica cómo paga el cliente');
  if (lines.filter(l => l.kind === 'cash').length > 1) throw bad('ONE_CASH', 'Usa una sola línea de efectivo');
  const amount = lines.reduce((a, l) => a + l.amount, 0);
  const requested = b.amount != null ? int(b.amount, 1, 1e9) : bal; // parte de la cuenta (cuenta dividida)
  if (requested > bal) throw bad('OVERPAY', 'El valor supera el saldo del pedido');
  let partId: string | null = null;
  if (b.partId) {
    const st = splitStatus(o, r.payments).parts.find(x => x.id === b.partId);
    if (!st) throw bad('NO_PART', 'Esa parte de la cuenta no existe');
    if (requested > st.due) throw bad('OVERPAY_PART', `${st.label} debe ${st.due}; no puede pagar más`);
    partId = st.id;
  }
  if (b.receiptType === 'nominal' || b.receiptType === 'simple') o.receiptType = b.receiptType;
  if (o.receiptType === 'nominal') {
    const c = r.customers.find(x => x.id === o.customerId);
    if (!c || !c.docNumber || !c.docType) throw bad('NEED_CUSTOMER_DOC', 'Este comprobante requiere el tipo y número de identificación del cliente');
  }
  if (amount !== requested) throw bad('MISMATCH', `Los pagos suman ${amount} y deben sumar ${requested}`);
  const cashLine = lines.find(l => l.kind === 'cash');
  let cashReceived = 0, change = 0;
  if (cashLine) {
    cashReceived = b.cashReceived != null ? int(b.cashReceived, 0, 1e9) : cashLine.amount;
    if (cashReceived < cashLine.amount) throw bad('LOW_CASH', 'El efectivo recibido es menor que el valor en efectivo');
    change = cashReceived - cashLine.amount;
  }
  const p: Payment = {
    id: uid('p_'), orderId: o.id, shiftId: shift.id, cashierId: ctx.me.id, terminal: ctx.terminal, createdAt: Date.now(),
    amount, lines, cashReceived, change, status: 'ok', voided: null, splitLabel: str(b.splitLabel, 60), idempotencyKey: key,
    partId, receivableId: null,
  };
  r.payments.push(p); r.idem[key] = { paymentId: p.id, at: p.createdAt };
  if (balance(r, o) <= 0) { o.status = 'paid'; o.paidAt = p.createdAt; o.servedAt = o.servedAt || p.createdAt }
  audit(r, ctx.me.id, 'payment.create', 'payment', p.id, { order: o.number, amount, methods: lines.map(l => `${l.methodName} ${l.amount}`), change });
  return { payment: p, order: o, duplicate: false };
}

export function voidPayment(r: RestaurantData, ctx: Ctx, paymentId: string, b: any) {
  need(ctx, 'payments.void');
  const p = r.payments.find(x => x.id === paymentId);
  if (!p || p.status !== 'ok') throw bad('NO_PAYMENT', 'Pago no encontrado o ya anulado');
  const reason = str(b.reason, 200); if (reason.length < 3) throw bad('NEED_REASON', 'Escribe el motivo de la anulación');
  const shift = r.shifts.find(s => s.id === p.shiftId);
  if (shift?.closedAt) throw bad('SHIFT_CLOSED', 'El turno de ese pago ya cerró; usa un reembolso');
  p.status = 'voided'; p.voided = { by: ctx.me.id, at: Date.now(), reason };
  const o = findOrder(r, p.orderId);
  if (p.receivableId) { const rc = r.receivables.find(x => x.id === p.receivableId); if (rc) { rc.status = 'open'; rc.paidAt = null } }
  else if (o.status === 'paid') { o.status = 'open'; o.paidAt = null }
  audit(r, ctx.me.id, 'payment.void', 'payment', p.id, { order: o.number, amount: p.amount, reason });
  return p;
}
export function refundPayment(r: RestaurantData, ctx: Ctx, paymentId: string, b: any) {
  need(ctx, 'payments.void');
  const p = r.payments.find(x => x.id === paymentId);
  if (!p || p.status !== 'ok') throw bad('NO_PAYMENT', 'Pago no encontrado');
  const reason = str(b.reason, 200); if (reason.length < 3) throw bad('NEED_REASON', 'Escribe el motivo del reembolso');
  const done = r.refunds.filter(f => f.paymentId === p.id).reduce((a, f) => a + f.amount, 0);
  const amount = int(b.amount, 1, p.amount - done);
  const m = r.settings.paymentMethods.find(x => x.id === b.methodId);
  if (!m) throw bad('BAD_METHOD', 'Método de reembolso no válido');
  const shift = m.kind === 'cash' ? myOpenShift(r, ctx.me.id) : null;
  if (m.kind === 'cash' && !shift) throw bad('NO_SHIFT', 'Para devolver efectivo necesitas una caja abierta');
  const f = { id: uid('rf_'), paymentId: p.id, orderId: p.orderId, amount, methodId: m.id, kind: m.kind, reason, by: ctx.me.id, at: Date.now(), shiftId: shift?.id || null };
  r.refunds.push(f);
  audit(r, ctx.me.id, 'payment.refund', 'payment', p.id, { amount, method: m.name, reason });
  return f;
}
export function verifyLine(r: RestaurantData, ctx: Ctx, paymentId: string, idx: number) {
  need(ctx, 'cash.audit');
  const p = r.payments.find(x => x.id === paymentId); const l = p?.lines[idx];
  if (!p || !l) throw bad('NO_PAYMENT', 'Pago no encontrado');
  l.verified = true;
  audit(r, ctx.me.id, 'payment.verify', 'payment', p.id, { method: l.methodName, amount: l.amount, reference: l.reference });
  return p;
}

// ---------------- caja: arqueo ciego ----------------
function cleanCounts(c: any): Counts {
  const out: Counts = {};
  for (const d of DENOMINATIONS) { const n = Math.floor(Number(c?.[d.key]) || 0); if (n < 0 || n > 100000) throw bad('BAD_COUNT', 'Cantidad inválida'); if (n) out[d.key] = n }
  return out;
}
const cc = (counts: Counts, by: string): CashCount => ({ counts, total: countTotal(counts), at: Date.now(), by, edits: [] });

export function expectedCash(r: RestaurantData, s: Shift) {
  const cashIn = r.payments.filter(p => p.shiftId === s.id && p.status === 'ok').reduce((a, p) => a + p.lines.filter(l => l.kind === 'cash').reduce((x, l) => x + l.amount, 0), 0);
  const cashOut = r.refunds.filter(f => f.shiftId === s.id && f.kind === 'cash').reduce((a, f) => a + f.amount, 0);
  return s.opening.total + cashIn - cashOut;
}

export const REGISTERED = 'Tu arqueo de caja ha sido registrado correctamente';

export function openShift(r: RestaurantData, ctx: Ctx, b: any) {
  need(ctx, 'cash.operate');
  if (myOpenShift(r, ctx.me.id)) throw bad('SHIFT_OPEN', 'Ya tienes una caja abierta');
  const counts = cleanCounts(b.counts);
  const ho = r.handovers.find(h => h.toId === ctx.me.id && !h.incoming) || null;
  const s: Shift = {
    id: uid('s_'), cashierId: ctx.me.id, terminal: ctx.terminal, openedAt: Date.now(), closedAt: null,
    assignedBase: r.settings.assignedBase, opening: cc(counts, ctx.me.id), closing: null,
    receivedHandoverId: ho?.id || null, handoverOutId: null,
  };
  r.shifts.push(s);
  if (ho) { ho.incoming = cc(counts, ctx.me.id); ho.incomingShiftId = s.id } // conteo independiente: el entrante nunca ve el del saliente
  audit(r, ctx.me.id, 'cash.open', 'shift', s.id, { total: s.opening.total, handover: ho?.id || null });
  return { ok: true, message: REGISTERED };
}

export function closeShift(r: RestaurantData, ctx: Ctx, b: any) {
  need(ctx, 'cash.operate');
  const s = myOpenShift(r, ctx.me.id);
  if (!s) throw bad('NO_SHIFT', 'No tienes una caja abierta');
  const counts = cleanCounts(b.counts);
  s.closing = cc(counts, ctx.me.id); s.closedAt = Date.now();
  if (b.handoverToId) {
    const to = r.employees.find(e => e.id === b.handoverToId && e.active);
    if (!to || to.id === ctx.me.id) throw bad('BAD_HANDOVER', 'Elige a quién entregas la caja');
    const h: Handover = { id: uid('h_'), fromShiftId: s.id, fromId: ctx.me.id, toId: to.id, at: s.closedAt, outgoing: cc(counts, ctx.me.id), incoming: null, incomingShiftId: null };
    r.handovers.push(h); s.handoverOutId = h.id;
    notify(r, { toEmployeeId: to.id, toRole: null, kind: 'cash.handover', text: `${ctx.me.name} te entregó la caja. Cuenta el efectivo al abrir tu turno.`, orderId: null });
  }
  audit(r, ctx.me.id, 'cash.close', 'shift', s.id, { counted: s.closing.total, expected: expectedCash(r, s), handoverTo: b.handoverToId || null });
  return { ok: true, message: REGISTERED };
}

/** Solo administración: corrige un arqueo confirmado dejando registro del valor anterior. */
export function editCount(r: RestaurantData, ctx: Ctx, b: any) {
  need(ctx, 'cash.audit');
  const reason = str(b.reason, 200); if (reason.length < 5) throw bad('NEED_REASON', 'Escribe el motivo de la corrección');
  const counts = cleanCounts(b.counts);
  let target: CashCount | null = null;
  if (b.shiftId) { const s = r.shifts.find(x => x.id === b.shiftId); if (!s) throw bad('NO_SHIFT', 'Turno no encontrado'); target = b.which === 'closing' ? s.closing : s.opening }
  if (b.handoverId) { const h = r.handovers.find(x => x.id === b.handoverId); if (!h) throw bad('NO_HANDOVER', 'Entrega no encontrada'); target = b.which === 'incoming' ? h.incoming : h.outgoing }
  if (!target) throw bad('NO_COUNT', 'Ese arqueo no existe');
  target.edits.push({ by: ctx.me.id, at: Date.now(), reason, before: target.counts });
  target.counts = counts; target.total = countTotal(counts);
  audit(r, ctx.me.id, 'cash.edit_count', b.shiftId ? 'shift' : 'handover', b.shiftId || b.handoverId, { which: b.which, reason, total: target.total });
  return { ok: true };
}

export function rate(r: RestaurantData, ctx: Ctx, b: any) {
  const p = r.payments.filter(x => x.orderId === b.orderId && x.status === 'ok').pop();
  if (!p) throw bad('NO_PAYMENT', 'El pedido no tiene pagos');
  if (r.ratings.some(x => x.orderId === b.orderId)) throw bad('ALREADY_RATED', 'Este pedido ya fue calificado');
  const stars = int(b.stars, 1, 5);
  const tags = (Array.isArray(b.tags) ? b.tags : []).filter((t: unknown) => typeof t === 'string' && r.settings.ratingTags.includes(t as string)).slice(0, 6);
  r.ratings.push({ id: uid('rt_'), orderId: b.orderId, cashierId: p.cashierId, stars, tags, comment: str(b.comment, 300), at: Date.now() });
  return { ok: true };
}

export function roleTargets(r: RestaurantData, role: Role) { return r.employees.filter(e => e.role === role && e.active).map(e => e.id) }
export { itemTotal, orderTotal };
