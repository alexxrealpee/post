import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_PERMISSIONS, type Role, type Employee, type Product, type Category, type Floor, type Customer, type Station, type Thresholds,
  type PaymentKind, permissionsOf,
} from '@pos/shared';
import { getDB, mutate, mutateGlobal, restaurant, audit, uid, HttpError, UPLOAD_DIR, startupNotes, onChange, type RestaurantData } from './store.js';
import { login, logout, requireSession, need, can, hashPin, validPinFormat, type Ctx } from './auth.js';
import * as L from './logic.js';
import * as S from './sales.js';
import { checkApprover } from './auth.js';
import { buildState } from './view.js';
import { report, exportCsv } from './reports.js';
import { defaultSettings, defaultFloor } from './defaults.js';
import { loadDemoMenu } from './demo.js';

export const api = express.Router();
api.use(express.json({ limit: '4mb' }));

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown, min = 0, max = 1e9) => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, 'BAD_NUMBER', 'Valor numérico inválido'); return n };
const ROLES: Role[] = ['owner', 'admin', 'cashier', 'waiter', 'kitchen'];
const STATIONS: Station[] = ['kitchen', 'bar', 'direct'];
type H = (req: Request, res: Response) => unknown;
const wrap = (fn: H) => (req: Request, res: Response, next: NextFunction) => { try { const out = fn(req, res); if (out !== undefined && !res.headersSent) res.json(out) } catch (e) { next(e) } };
const C = (req: Request) => req.ctx as Ctx;
/** Ejecuta la mutación con el contexto fresco (el objeto restaurante puede cambiar tras una reversión). */
const M = <T>(req: Request, fn: (r: RestaurantData, ctx: Ctx) => T) => mutate(C(req).rid, r => fn(r, { ...C(req), r }));

// ---------------- público ----------------
api.get('/health', (_req, res) => res.json({ ok: true, time: Date.now(), notes: startupNotes }));
api.get('/public/bootstrap', (_req, res) => {
  const rs = Object.values(getDB().restaurants);
  res.json({ needsSetup: rs.length === 0, restaurants: rs.map(r => ({ id: r.id, name: r.settings.name, branch: r.settings.branch || '' })) });
});
api.post('/public/setup', wrap(req => {
  if (Object.keys(getDB().restaurants).length) throw new HttpError(403, 'ALREADY_SETUP', 'El sistema ya tiene un restaurante configurado');
  const name = str(req.body.restaurantName, 60), owner = str(req.body.ownerName, 40), pin = req.body.pin;
  if (!name || !owner) throw new HttpError(400, 'NEED_DATA', 'Escribe el nombre del restaurante y del propietario');
  if (!validPinFormat(pin)) throw new HttpError(400, 'BAD_PIN', 'El PIN debe tener de 4 a 6 números');
  const r = createRestaurant(name);
  mutate(r.id, rr => {
    const id = addEmployee(rr, { name: owner, role: 'owner' }, pin); audit(rr, id, 'restaurant.setup', 'restaurant', rr.id);
    if (req.body.demoMenu) loadDemoMenu(rr, id);
  });
  return { ok: true, restaurantId: r.id };
}));
api.get('/public/staff/:rid', wrap(req => {
  const r = restaurant(String(req.params.rid));
  return { name: r.settings.name, staff: r.employees.filter(e => e.active).map(e => ({ id: e.id, name: e.name, role: e.role, photo: e.photo })) };
}));
api.get('/public/receipt/:token', wrap(req => {
  const t = str(req.params.token, 40);
  for (const r of Object.values(getDB().restaurants)) { const v = S.publicReceipt(r, t); if (v) return v }
  throw new HttpError(404, 'NOT_FOUND', 'Comprobante no encontrado');
}));
api.post('/public/login', wrap((req, res) => {
  login(str(req.body.rid, 60), str(req.body.employeeId, 60), req.body.pin, str(req.body.terminal, 40) || 'web', req.ip || 'ip', res);
  return { ok: true };
}));
api.post('/logout', wrap((req, res) => { logout(req, res); return { ok: true } }));

// ---------------- con sesión ----------------
api.use(requireSession);
api.get('/state', wrap(req => buildState(C(req).r, C(req))));

// Tiempo real: Server-Sent Events. Cada cambio avisa la nueva versión y el navegador pide el estado.
api.get('/stream', (req, res) => {
  const ctx = C(req);
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write(`event: rev\ndata: ${restaurant(ctx.rid).rev}\n\n`);
  const off = onChange((rid, rev) => { if (rid === ctx.rid) res.write(`event: rev\ndata: ${rev}\n\n`) });
  const ping = setInterval(() => res.write(`: ping ${Date.now()}\n\n`), 20000);
  req.on('close', () => { off(); clearInterval(ping) });
});

// Pedidos y comandas
api.post('/orders', wrap(req => M(req, (r, c) => L.createOrder(r, c, req.body))));
api.patch('/orders/:id', wrap(req => M(req, (r, c) => L.updateOrder(r, c, String(req.params.id), req.body))));
api.post('/orders/:id/items', wrap(req => M(req, (r, c) => L.addItem(r, c, String(req.params.id), req.body))));
api.patch('/orders/:id/items/:item', wrap(req => M(req, (r, c) => L.editPendingItem(r, c, String(req.params.id), String(req.params.item), req.body))));
api.post('/orders/:id/items/:item/cancel', wrap(req => M(req, (r, c) => L.cancelItem(r, c, String(req.params.id), String(req.params.item), req.body))));
api.post('/orders/:id/send', wrap(req => M(req, (r, c) => L.sendToKitchen(r, c, String(req.params.id)))));
api.post('/orders/:id/deliver', wrap(req => M(req, (r, c) => L.deliverItems(r, c, String(req.params.id), req.body))));
api.post('/orders/:id/cancel', wrap(req => M(req, (r, c) => L.discardOrder(r, c, String(req.params.id), req.body))));
api.post('/orders/:id/payments', wrap(req => M(req, (r, c) => L.pay(r, c, String(req.params.id), req.body))));
api.post('/payments/:id/void', wrap(req => M(req, (r, c) => L.voidPayment(r, c, String(req.params.id), req.body))));
api.post('/payments/:id/refund', wrap(req => M(req, (r, c) => L.refundPayment(r, c, String(req.params.id), req.body))));
api.post('/payments/:id/verify', wrap(req => M(req, (r, c) => L.verifyLine(r, c, String(req.params.id), int(req.body.line, 0, 20)))));
api.post('/ratings', wrap(req => M(req, (r, c) => L.rate(r, c, req.body))));

// Venta rápida, división de cuenta, cierre de mesa y cuentas por cobrar
const discountApprover = (req: Request) => req.body?.discount && Number(req.body.discount.value) > 0 ? checkApprover(C(req), req.body.discount.approverId, req.body.discount.approverPin, 'discounts.apply').id : null;
api.post('/sales/quick', wrap(req => { const ap = discountApprover(req); return M(req, (r, c) => S.quickSale(r, c, { ...req.body, _approver: ap })) }));
api.post('/sales/to-order', wrap(req => { const ap = discountApprover(req); return M(req, (r, c) => S.cartToOrder(r, c, { ...req.body, _approver: ap })) }));
api.post('/sales/held', wrap(req => M(req, (r, c) => S.holdSale(r, c, req.body))));
api.post('/sales/held/:id/take', wrap(req => M(req, (r, c) => S.takeHeld(r, c, String(req.params.id), !!req.body?.discard))));
api.post('/orders/:id/discount', wrap(req => {
  const ap = Number(req.body?.value) > 0 ? checkApprover(C(req), req.body.approverId, req.body.approverPin, 'discounts.apply').id : null;
  return M(req, (r, c) => S.applyDiscount(r, c, String(req.params.id), req.body, ap));
}));
api.post('/orders/:id/receipt', wrap(req => M(req, (r, c) => S.logReceipt(r, c, String(req.params.id), req.body))));
api.post('/ingredients', wrap(req => M(req, (r, c) => S.saveIngredient(r, c, null, req.body))));
api.put('/ingredients/:id', wrap(req => M(req, (r, c) => S.saveIngredient(r, c, String(req.params.id), req.body))));
api.post('/ingredients/:id/move', wrap(req => M(req, (r, c) => S.moveIngredient(r, c, String(req.params.id), req.body))));
api.put('/products/:id/recipe', wrap(req => M(req, (r, c) => S.setRecipe(r, c, String(req.params.id), req.body))));
api.post('/orders/:id/split', wrap(req => M(req, (r, c) => S.setSplit(r, c, String(req.params.id), req.body))));
api.delete('/orders/:id/split', wrap(req => M(req, (r, c) => S.clearSplit(r, c, String(req.params.id)))));
api.post('/orders/:id/close', wrap(req => {
  // La autorización (PIN del administrador) se verifica antes y por fuera de la operación.
  const approver = req.body.debt ? checkApprover(C(req), req.body.approverId, req.body.approverPin, 'debts.authorize').id : null;
  return M(req, (r, c) => S.closeOrder(r, c, String(req.params.id), req.body, approver));
}));
api.post('/receivables/:id/payments', wrap(req => M(req, (r, c) => S.payReceivable(r, c, String(req.params.id), req.body))));
api.post('/inventory/:id', wrap(req => M(req, (r, c) => S.adjustStock(r, c, String(req.params.id), req.body))));
api.get('/inventory/moves', wrap(req => {
  const c = C(req); need(c, 'inventory.manage');
  const pid = String(req.query.product || '');
  return c.r.stockMoves.filter(m => !pid || m.productId === pid).slice(-500).reverse();
}));

// Cocina
api.post('/kitchen/items/:order/:item', wrap(req => M(req, (r, c) => L.kitchenItem(r, c, String(req.params.order), String(req.params.item), str(req.body.status, 20)))));
api.post('/kitchen/tickets/:id', wrap(req => M(req, (r, c) => L.kitchenTicket(r, c, String(req.params.id), str(req.body.status, 20)))));

// Caja (arqueo ciego)
api.post('/cash/open', wrap(req => M(req, (r, c) => L.openShift(r, c, req.body))));
api.post('/cash/close', wrap(req => M(req, (r, c) => L.closeShift(r, c, req.body))));
// Movimientos de un turno: cada cobro con lo recibido, el cambio entregado y el neto que queda en caja.
api.get('/cash/shifts/:id/moves', wrap(req => {
  const c = C(req); need(c, 'cash.audit');
  const r = c.r; const sh = r.shifts.find(x => x.id === req.params.id); if (!sh) throw new HttpError(404, 'NO_SHIFT', 'Turno no encontrado');
  const num = (id: string) => r.orders.find(o => o.id === id)?.number ?? null;
  const pays = r.payments.filter(p => p.shiftId === sh.id).map(p => ({ id: p.id, at: p.createdAt, kind: p.receivableId ? 'abono' : 'venta', order: num(p.orderId), label: p.splitLabel, status: p.status, amount: p.amount,
    lines: p.lines.map(l => ({ method: l.methodName, kind: l.kind, amount: l.amount, verified: l.verified })), received: p.cashReceived, change: p.change, cashNet: p.status === 'ok' ? p.lines.filter(l => l.kind === 'cash').reduce((a, l) => a + l.amount, 0) : 0 }));
  const refunds = r.refunds.filter(f => f.shiftId === sh.id).map(f => ({ id: f.id, at: f.at, order: num(f.orderId), amount: f.amount, kind: f.kind, reason: f.reason }));
  return { base: sh.opening.total, pays, refunds, expected: L.expectedCash(r, sh) };
}));
api.post('/cash/edit-count', wrap(req => M(req, (r, c) => L.editCount(r, c, req.body))));

api.post('/notifications/read', wrap(req => M(req, (r, c) => {
  const ids: string[] = Array.isArray(req.body.ids) ? req.body.ids : [];
  for (const n of r.notifications) if (ids.includes(n.id) && !n.readBy.includes(c.me.id)) n.readBy.push(c.me.id);
  return { ok: true };
})));

// Clientes (datos personales: solo búsquedas puntuales, nunca la base completa a quien no la administra)
api.get('/customers', wrap(req => S.searchCustomers(C(req).r, C(req), { q: String(req.query.q || ''), doc: String(req.query.doc || ''), limit: Number(req.query.limit) || 8 })));
api.post('/customers', wrap(req => M(req, (r, c) => S.upsertCustomer(r, c, req.body, 'create').customer)));
api.put('/customers/:id', wrap(req => M(req, (r, c) => {
  need(c, 'customers.manage');
  const cu = r.customers.find(x => x.id === req.params.id); if (!cu) throw new HttpError(404, 'NO_CUSTOMER', 'Cliente no encontrado');
  const d = S.cleanCustomer(req.body);
  if (!d.name) throw new HttpError(400, 'NEED_NAME', 'Escribe el nombre del cliente');
  if (d.docNumber && r.customers.some(x => x.id !== cu.id && x.docNumber === d.docNumber)) throw new HttpError(409, 'DUP_CUSTOMER', 'Otro cliente ya tiene esa identificación');
  if (d.phone && r.customers.some(x => x.id !== cu.id && x.phone === d.phone)) throw new HttpError(409, 'DUP_CUSTOMER', 'Otro cliente ya tiene ese celular');
  Object.assign(cu, d); audit(r, c.me.id, 'customer.update', 'customer', cu.id); return cu;
})));
api.get('/customers/:id/history', wrap(req => {
  const c = C(req); if (!can(c, 'customers.manage') && !can(c, 'orders.take')) need(c, 'customers.manage');
  const r = c.r; const os = r.orders.filter(o => o.customerId === req.params.id).sort((a, b) => b.createdAt - a.createdAt);
  return { orders: os.map(o => ({ id: o.id, number: o.number, type: o.type, status: o.status, createdAt: o.createdAt, total: L.orderTotal(o), items: o.items.filter(i => i.status !== 'cancelled').map(i => `${i.qty}× ${i.name}`) })), spent: os.filter(o => o.status === 'paid').reduce((a, o) => a + L.orderTotal(o), 0) };
}));

// Empleados
function addEmployee(r: RestaurantData, b: Partial<Employee>, pin: string) {
  const e: Employee = { id: uid('e_'), name: str(b.name, 40), role: b.role as Role, active: b.active ?? true, photo: b.photo || null, grants: [], revokes: [], schedule: [], createdAt: Date.now() };
  if (!e.name) throw new HttpError(400, 'NEED_NAME', 'Escribe el nombre del empleado');
  if (!ROLES.includes(e.role)) throw new HttpError(400, 'BAD_ROLE', 'Cargo no válido');
  r.employees.push(e);
  r.secrets[e.id] = { ...hashPin(pin), failed: 0, lockedUntil: 0 };
  return e.id;
}
function applyEmployee(r: RestaurantData, ctx: Ctx, e: Employee, b: any) {
  if ('name' in b) { const n = str(b.name, 40); if (!n) throw new HttpError(400, 'NEED_NAME', 'Escribe el nombre'); e.name = n }
  if ('role' in b) {
    if (!ROLES.includes(b.role)) throw new HttpError(400, 'BAD_ROLE', 'Cargo no válido');
    if ((b.role === 'owner' || e.role === 'owner') && ctx.me.role !== 'owner') throw new HttpError(403, 'FORBIDDEN', 'Solo el propietario asigna ese cargo');
    e.role = b.role;
  }
  if ('active' in b) { if (e.id === ctx.me.id && !b.active) throw new HttpError(400, 'SELF', 'No puedes desactivarte a ti mismo'); e.active = !!b.active }
  if ('photo' in b) e.photo = typeof b.photo === 'string' && b.photo.startsWith('/uploads/') ? b.photo : null;
  if ('grants' in b) e.grants = (b.grants || []).filter((p: any) => ALL_PERMISSIONS.includes(p));
  if ('revokes' in b) e.revokes = (b.revokes || []).filter((p: any) => ALL_PERMISSIONS.includes(p));
  if ('schedule' in b) e.schedule = (Array.isArray(b.schedule) ? b.schedule : []).slice(0, 21).map((s: any) => ({ day: int(s.day, 0, 6), from: /^\d\d:\d\d$/.test(s.from) ? s.from : '08:00', to: /^\d\d:\d\d$/.test(s.to) ? s.to : '17:00' }));
  if (!r.employees.some(x => x.role === 'owner' && x.active)) throw new HttpError(400, 'LAST_OWNER', 'Debe quedar al menos un propietario activo');
}
api.post('/employees', wrap(req => M(req, (r, c) => {
  need(c, 'employees.manage');
  if (!validPinFormat(req.body.pin)) throw new HttpError(400, 'BAD_PIN', 'El PIN debe tener de 4 a 6 números');
  if (['owner'].includes(req.body.role) && c.me.role !== 'owner') throw new HttpError(403, 'FORBIDDEN', 'Solo el propietario crea propietarios');
  const id = addEmployee(r, req.body, req.body.pin);
  applyEmployee(r, c, r.employees.find(e => e.id === id)!, req.body);
  audit(r, c.me.id, 'employee.create', 'employee', id, { role: req.body.role }); return { id };
})));
api.put('/employees/:id', wrap(req => M(req, (r, c) => {
  need(c, 'employees.manage');
  const e = r.employees.find(x => x.id === req.params.id); if (!e) throw new HttpError(404, 'NO_EMPLOYEE', 'Empleado no encontrado');
  applyEmployee(r, c, e, req.body); audit(r, c.me.id, 'employee.update', 'employee', e.id, { ...req.body, photo: undefined }); return e;
})));
api.post('/employees/:id/pin', wrap(req => M(req, (r, c) => {
  const self = req.params.id === c.me.id;
  if (!self) need(c, 'employees.manage');
  if (!validPinFormat(req.body.pin)) throw new HttpError(400, 'BAD_PIN', 'El PIN debe tener de 4 a 6 números');
  if (self && !can(c, 'employees.manage')) {
    const sec = r.secrets[c.me.id]; if (hashPin(String(req.body.current || ''), sec.salt).pinHash !== sec.pinHash) throw new HttpError(400, 'BAD_PIN', 'Tu PIN actual no coincide');
  }
  if (!r.employees.some(e => e.id === req.params.id)) throw new HttpError(404, 'NO_EMPLOYEE', 'Empleado no encontrado');
  r.secrets[String(req.params.id)] = { ...hashPin(req.body.pin), failed: 0, lockedUntil: 0 };
  audit(r, c.me.id, 'employee.pin_change', 'employee', String(req.params.id)); return { ok: true };
})));
api.get('/employees/:id/activity', wrap(req => {
  const c = C(req); if (!can(c, 'employees.manage') && !can(c, 'reports.view')) need(c, 'employees.manage');
  const r = c.r, id = String(req.params.id), since = Date.now() - 30 * 86400000;
  const orders = r.orders.filter(o => o.createdAt > since);
  const items = orders.flatMap(o => o.items);
  return {
    log: r.audit.filter(a => a.actorId === id).slice(-150).reverse(),
    stats: {
      ordersTaken: orders.filter(o => o.createdBy === id || o.waiterId === id).length,
      itemsAdded: items.filter(i => i.addedBy === id).reduce((a, i) => a + i.qty, 0),
      itemsPrepared: items.filter(i => i.preparedBy === id && i.readyAt).reduce((a, i) => a + i.qty, 0),
      payments: r.payments.filter(p => p.cashierId === id && p.status === 'ok' && p.createdAt > since).length,
      charged: r.payments.filter(p => p.cashierId === id && p.status === 'ok' && p.createdAt > since).reduce((a, p) => a + p.amount, 0),
      shifts: r.shifts.filter(s => s.cashierId === id && s.openedAt > since).length,
      logins: r.audit.filter(a => a.actorId === id && a.action === 'session.login' && a.at > since).length,
    },
  };
}));

// Configuración
api.put('/settings', wrap(req => M(req, (r, c) => {
  need(c, 'settings.manage');
  const b = req.body, s = r.settings;
  if ('name' in b) { const n = str(b.name, 60); if (n) s.name = n }
  if ('assignedBase' in b) s.assignedBase = int(b.assignedBase, 0, 1e9);
  if ('deliveryFee' in b) s.deliveryFee = int(b.deliveryFee, 0, 1e7);
  if ('thresholds' in b) s.thresholds = cleanThresholds(b.thresholds)!;
  for (const k of ['branch', 'nit', 'address', 'phone', 'receiptFooter'] as const) if (k in b) (s as any)[k] = str(b[k], k === 'receiptFooter' ? 160 : 80);
  if ('tax' in b && b.tax) s.tax = { enabled: !!b.tax.enabled, name: str(b.tax.name, 30) || 'Impuesto', rate: Math.max(0, Math.min(30, Number(b.tax.rate) || 0)), included: b.tax.included !== false };
  if ('ratingTags' in b) s.ratingTags = (b.ratingTags || []).map((t: any) => str(t, 40)).filter(Boolean).slice(0, 12);
  if ('paymentMethods' in b) {
    const kinds: PaymentKind[] = ['cash', 'debit', 'credit', 'wallet', 'transfer', 'other'];
    s.paymentMethods = (b.paymentMethods || []).slice(0, 20).map((m: any) => {
      const old = s.paymentMethods.find(x => x.id === m.id);
      return { id: old?.id || uid('pm_'), name: str(m.name, 40) || 'Método', kind: kinds.includes(m.kind) ? m.kind : 'other', active: !!m.active, requiresReference: !!m.requiresReference };
    });
    if (!s.paymentMethods.some(m => m.active)) throw new HttpError(400, 'NEED_METHOD', 'Debe quedar al menos un método de pago activo');
  }
  audit(r, c.me.id, 'settings.update', 'settings', r.id, Object.keys(b)); return s;
})));
function cleanThresholds(t: any): Thresholds | null {
  if (!t) return null;
  const g = int(t.green, 1, 600), y = int(t.yellow, 1, 600), o = int(t.orange, 1, 600);
  if (!(g < y && y < o)) throw new HttpError(400, 'BAD_THRESHOLDS', 'Los tiempos deben ir de menor a mayor: verde < amarillo < naranja');
  return { green: g, yellow: y, orange: o };
}

// Plano
api.put('/floors', wrap(req => M(req, (r, c) => {
  need(c, 'floor.manage');
  const types = ['mesa', 'caja', 'cocina', 'bano', 'entrada', 'escalera'];
  const floors: Floor[] = (Array.isArray(req.body.floors) ? req.body.floors : []).slice(0, 20).map((f: any, i: number) => ({
    id: str(f.id, 40) || uid('f_'), name: str(f.name, 30) || `Piso ${i + 1}`, order: i,
    bg: typeof f.bg === 'string' && f.bg.startsWith('/uploads/') ? f.bg : null,
    items: (Array.isArray(f.items) ? f.items : []).slice(0, 200).filter((it: any) => types.includes(it.type)).map((it: any) => ({
      id: str(it.id, 40) || uid('i_'), type: it.type, label: str(it.label, 14) || '?', x: Math.max(0, Math.min(100, Number(it.x) || 50)), y: Math.max(0, Math.min(100, Number(it.y) || 50)),
      ...(it.type === 'mesa' ? { shape: ['round', 'square', 'long'].includes(it.shape) ? it.shape : 'round', seats: int(it.seats ?? 4, 1, 30) } : {}),
    })),
  }));
  if (!floors.length) throw new HttpError(400, 'NEED_FLOOR', 'Debe quedar al menos un piso');
  const tableIds = new Set(floors.flatMap(f => f.items.map(i => i.id)));
  const busy = r.orders.find(o => o.status === 'open' && o.tableId && !tableIds.has(o.tableId));
  if (busy) throw new HttpError(400, 'TABLE_BUSY', `No puedes quitar una mesa con pedido abierto (pedido #${busy.number})`);
  r.floors = floors; audit(r, c.me.id, 'floor.update', 'floors', r.id, { floors: floors.length }); return { ok: true };
})));

// Carta de ejemplo (asadero de pollo): solo agrega lo que falta.
api.post('/demo/menu', wrap(req => M(req, (r, c) => { if (!can(c, 'menu.manage')) need(c, 'settings.manage'); return loadDemoMenu(r, c.me.id) })));

// Carta
function cleanProduct(r: RestaurantData, b: any, old?: Product): Omit<Product, 'id'> {
  const name = str(b.name, 60); if (!name) throw new HttpError(400, 'NEED_NAME', 'Escribe el nombre del producto');
  if (!r.categories.some(c => c.id === b.categoryId)) throw new HttpError(400, 'NEED_CATEGORY', 'Elige una categoría');
  return {
    categoryId: b.categoryId, name, desc: str(b.desc, 160), price: int(b.price, 0, 1e8),
    photo: typeof b.photo === 'string' && b.photo.startsWith('/uploads/') ? b.photo : null,
    available: b.available !== false, prepMinutes: b.prepMinutes ? int(b.prepMinutes, 1, 600) : null,
    station: STATIONS.includes(b.station) ? b.station : null,
    variants: (Array.isArray(b.variants) ? b.variants : []).slice(0, 12).map((v: any) => ({ id: str(v.id, 40) || uid('v_'), name: str(v.name, 40), priceDelta: int(v.priceDelta ?? 0, -1e7, 1e7) })).filter((v: any) => v.name),
    addons: (Array.isArray(b.addons) ? b.addons : []).slice(0, 20).map((a: any) => ({ id: str(a.id, 40) || uid('ad_'), name: str(a.name, 40), price: int(a.price ?? 0, 0, 1e7) })).filter((a: any) => a.name),
    isCombo: !!b.isCombo, comboItems: str(b.comboItems, 200), thresholds: b.thresholds ? cleanThresholds(b.thresholds) : null,
    ryycoId: old?.ryycoId ?? (str(b.ryycoId, 60) || null), illustration: old?.illustration,
    // Las existencias solo cambian por ventas o movimientos de inventario auditados.
    trackStock: old?.trackStock ?? false, stock: old?.stock ?? 0, lowStock: old?.lowStock ?? 5, recipe: old?.recipe ?? [],
  };
}
api.post('/categories', wrap(req => M(req, (r, c) => {
  need(c, 'menu.manage'); const name = str(req.body.name, 40); if (!name) throw new HttpError(400, 'NEED_NAME', 'Escribe el nombre de la categoría');
  const cat: Category = { id: uid('cat_'), name, order: r.categories.length, station: STATIONS.includes(req.body.station) ? req.body.station : 'kitchen', thresholds: req.body.thresholds ? cleanThresholds(req.body.thresholds) : null };
  r.categories.push(cat); audit(r, c.me.id, 'menu.category_create', 'category', cat.id); return cat;
})));
api.put('/categories/:id', wrap(req => M(req, (r, c) => {
  need(c, 'menu.manage'); const cat = r.categories.find(x => x.id === req.params.id); if (!cat) throw new HttpError(404, 'NO_CATEGORY', 'Categoría no encontrada');
  if ('name' in req.body) cat.name = str(req.body.name, 40) || cat.name;
  if ('station' in req.body && STATIONS.includes(req.body.station)) cat.station = req.body.station;
  if ('thresholds' in req.body) cat.thresholds = req.body.thresholds ? cleanThresholds(req.body.thresholds) : null;
  if ('order' in req.body) { const to = int(req.body.order, 0, 999); r.categories.splice(r.categories.indexOf(cat), 1); r.categories.splice(Math.min(to, r.categories.length), 0, cat); r.categories.forEach((x, i) => (x.order = i)) }
  audit(r, c.me.id, 'menu.category_update', 'category', cat.id); return cat;
})));
api.delete('/categories/:id', wrap(req => M(req, (r, c) => {
  need(c, 'menu.manage');
  if (r.products.some(p => p.categoryId === req.params.id)) throw new HttpError(400, 'NOT_EMPTY', 'Mueve o elimina primero los productos de esta categoría');
  r.categories = r.categories.filter(x => x.id !== req.params.id); audit(r, c.me.id, 'menu.category_delete', 'category', String(req.params.id)); return { ok: true };
})));
api.post('/products', wrap(req => M(req, (r, c) => {
  need(c, 'menu.manage'); const p: Product = { id: uid('pr_'), ...cleanProduct(r, req.body) }; r.products.push(p);
  audit(r, c.me.id, 'menu.product_create', 'product', p.id, { name: p.name, price: p.price }); return p;
})));
api.put('/products/:id', wrap(req => M(req, (r, c) => {
  need(c, 'menu.manage'); const p = r.products.find(x => x.id === req.params.id); if (!p) throw new HttpError(404, 'NO_PRODUCT', 'Producto no encontrado');
  const before = { price: p.price, available: p.available };
  Object.assign(p, cleanProduct(r, { ...p, ...req.body }, p));
  audit(r, c.me.id, 'menu.product_update', 'product', p.id, { before, after: { price: p.price, available: p.available } }); return p;
})));
api.delete('/products/:id', wrap(req => M(req, (r, c) => {
  need(c, 'menu.manage');
  r.products = r.products.filter(x => x.id !== req.params.id); audit(r, c.me.id, 'menu.product_delete', 'product', String(req.params.id)); return { ok: true };
})));

// Imágenes: se guardan como archivos aparte de la base de datos.
api.post('/uploads', wrap(req => {
  const c = C(req);
  if (!['menu.manage', 'employees.manage', 'floor.manage'].some(p => can(c, p as any))) need(c, 'menu.manage');
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.dataUrl || ''));
  if (!m) throw new HttpError(400, 'BAD_IMAGE', 'Sube una imagen JPG, PNG o WebP');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 2.5 * 1024 * 1024) throw new HttpError(400, 'TOO_BIG', 'La imagen pesa más de 2,5 MB');
  const dir = path.join(UPLOAD_DIR, c.rid); fs.mkdirSync(dir, { recursive: true });
  const file = uid() + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
  fs.writeFileSync(path.join(dir, file), buf);
  return { url: `/uploads/${c.rid}/${file}` };
}));

// Reportes y auditoría
const range = (req: Request) => {
  const to = req.query.to ? int(req.query.to, 0, 9e15) : Date.now();
  const from = req.query.from ? int(req.query.from, 0, 9e15) : to - 86400000;
  if (from >= to || to - from > 400 * 86400000) throw new HttpError(400, 'BAD_RANGE', 'Rango de fechas inválido');
  return { from, to };
};
api.get('/reports', wrap(req => { const c = C(req); need(c, 'reports.view'); const { from, to } = range(req); return report(c.r, from, to) }));
api.get('/reports/export', (req, res, next) => {
  try {
    const c = C(req); need(c, 'reports.view'); const { from, to } = range(req); const kind = str(req.query.kind, 20);
    const csv = exportCsv(c.r, kind, from, to);
    mutate(c.rid, r => audit(r, c.me.id, 'report.export', 'report', kind));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ryyco-pos-${kind}-${new Date(from).toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  } catch (e) { next(e) }
});
api.get('/audit', wrap(req => {
  const c = C(req); if (!can(c, 'cash.audit') && !can(c, 'employees.manage')) need(c, 'cash.audit');
  const lim = req.query.limit ? int(req.query.limit, 1, 1000) : 200; const actor = str(req.query.actor, 40); const prefix = str(req.query.prefix, 40);
  return c.r.audit.filter(a => (!actor || a.actorId === actor) && (!prefix || a.action.startsWith(prefix))).slice(-lim).reverse();
}));

// Sucursales: cada una es un espacio aislado (caja, inventario, pedidos, clientes). Se crea copiando la carta y la configuración.
api.post('/branches', wrap(req => {
  const c = C(req); need(c, 'settings.manage');
  if (c.me.role !== 'owner') throw new HttpError(403, 'FORBIDDEN', 'Solo el propietario crea sucursales');
  const branch = str(req.body.branch, 60); if (!branch) throw new HttpError(400, 'NEED_NAME', 'Escribe el nombre de la sucursal');
  const src = restaurant(c.rid);
  if (Object.values(getDB().restaurants).some(r => r.settings.name === src.settings.name && r.settings.branch.toLowerCase() === branch.toLowerCase())) throw new HttpError(400, 'DUP', 'Ya existe una sucursal con ese nombre');
  const nr = createRestaurant(src.settings.name);
  mutate(nr.id, r => {
    r.settings = { ...structuredClone(src.settings), branch, address: '', phone: '' };
    r.categories = structuredClone(src.categories);
    r.products = structuredClone(src.products).map(p => ({ ...p, stock: 0 }));
    r.ingredients = structuredClone(src.ingredients).map(i => ({ ...i, stock: 0 }));
    const me = structuredClone(src.employees.find(e => e.id === c.me.id)!);
    r.employees = [me]; r.secrets = { [me.id]: structuredClone(src.secrets[me.id]) };
    audit(r, c.me.id, 'branch.create', 'restaurant', r.id, { from: c.rid, branch });
  });
  mutate(c.rid, r => audit(r, c.me.id, 'branch.create', 'restaurant', nr.id, { branch }));
  return { id: nr.id, branch };
}));

// ---------------- utilidades de creación ----------------
export function createRestaurant(name: string) {
  return mutateGlobal(d => {
    const id = uid('r_');
    const r: RestaurantData = {
      id, createdAt: Date.now(), rev: 1, settings: defaultSettings(name), employees: [], secrets: {}, floors: [defaultFloor()],
      categories: [], products: [], customers: [], orders: [], tickets: [], payments: [], refunds: [], shifts: [], handovers: [],
      ratings: [], audit: [], notifications: [], receivables: [], stockMoves: [], ingredients: [], held: [], seq: { order: 0, ticket: 0 }, idem: {},
    };
    d.restaurants[id] = r; return r;
  });
}
export { addEmployee, permissionsOf };

// Errores en JSON con mensaje en español
export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: { code: err.code, message: err.message, ...err.extra } });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'TOO_BIG', message: 'La solicitud es demasiado grande' } });
  console.error(err);
  res.status(500).json({ error: { code: 'SERVER', message: 'Error interno. Intenta de nuevo.' } });
}
