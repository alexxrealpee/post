// Tercera etapa: descuentos con permiso, impuestos, comprobante (QR, reimpresión), ventas en espera,
// recetas e insumos, carrito a pedido y cierre de caja. Contra la API real.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-s3-'));
process.env.POS_DATA_DIR = dir;
let base = '', rid = '';
let server: import('node:http').Server;
let store: typeof import('../src/store.js');
const PIN = { owner: '2468', staff: '1357', admin: '9753' };
let k = 0; const key = () => `test-key-${Date.now()}-${++k}`;

class Device {
  cookie = ''; constructor(public terminal: string) {}
  async req(method: string, url: string, body?: unknown) {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-pos': '1', 'x-terminal': this.terminal, cookie: this.cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0];
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text) } catch { json = text }
    return { status: res.status, json };
  }
  ok = async (method: string, url: string, body?: unknown) => { const r = await this.req(method, url, body); assert.ok(r.status < 300, `${method} ${url} → ${r.status} ${JSON.stringify(r.json)}`); return r.json };
  err = async (method: string, url: string, body: unknown, code: string) => { const r = await this.req(method, url, body); assert.equal(r.json?.error?.code, code, `${url}: ${JSON.stringify(r.json)}`); return r };
  async login(name: string, pin: string) {
    const staff = (await this.req('GET', `/api/public/staff/${rid}`)).json.staff;
    const e = staff.find((s: any) => s.name === name); assert.ok(e, 'no existe ' + name);
    const r = await this.req('POST', '/api/public/login', { rid, employeeId: e.id, pin, terminal: this.terminal }); assert.equal(r.status, 200);
  }
  state = () => this.ok('GET', '/api/state');
}
const owner = new Device('pc-dueño'), cashier = new Device('caja-1'), cashier2 = new Device('caja-2'), waiter = new Device('cel-mesero'), kitchen = new Device('cocina');
const P: Record<string, string> = {}; let M: Record<string, string> = {}; let tables: string[] = [];
const prod = async (id: string) => (await owner.state()).products.find((p: any) => p.id === id);
const expected = async (cashierName: string) => { const s = await owner.state(); const me = s.employees.find((e: any) => e.name === cashierName); return s.shifts.find((x: any) => x.cashierId === me.id && !x.closedAt).expectedCash };

before(async () => {
  store = await import('../src/store.js');
  const { createApp } = await import('../src/index.js');
  store.load();
  server = createApp().listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  rid = (await owner.req('POST', '/api/public/setup', { restaurantName: 'Prueba 3', ownerName: 'Dueña', pin: PIN.owner })).json.restaurantId;
  await owner.login('Dueña', PIN.owner);
  for (const [name, role, pin] of [['Sofía', 'cashier', PIN.staff], ['Tomás', 'cashier', PIN.staff], ['Lucía', 'waiter', PIN.staff], ['Chef', 'kitchen', PIN.staff], ['Admin', 'admin', PIN.admin]])
    await owner.ok('POST', '/api/employees', { name, role, pin });
  const platos = await owner.ok('POST', '/api/categories', { name: 'Platos', station: 'kitchen' });
  const bebidas = await owner.ok('POST', '/api/categories', { name: 'Bebidas', station: 'direct' });
  P.bandeja = (await owner.ok('POST', '/api/products', { name: 'Bandeja', categoryId: platos.id, price: 30000 })).id;
  P.alitas = (await owner.ok('POST', '/api/products', { name: 'Alitas', categoryId: platos.id, price: 20000 })).id;
  P.gaseosa = (await owner.ok('POST', '/api/products', { name: 'Gaseosa', categoryId: bebidas.id, price: 4000 })).id;
  await owner.ok('POST', `/api/inventory/${P.gaseosa}`, { trackStock: true, lowStock: 2, kind: 'entry', qty: 10, note: 'Compra inicial' });
  await owner.ok('POST', `/api/inventory/${P.bandeja}`, { trackStock: true, kind: 'entry', qty: 50, note: 'Porciones del día' });
  await cashier.login('Sofía', PIN.staff); await cashier2.login('Tomás', PIN.staff); await waiter.login('Lucía', PIN.staff); await kitchen.login('Chef', PIN.staff);
  await cashier.ok('POST', '/api/cash/open', { counts: { b50000: 2 } });
  await cashier2.ok('POST', '/api/cash/open', { counts: { b50000: 2 } });
  const st = await cashier.state();
  M = Object.fromEntries(st.settings.paymentMethods.map((m: any) => [m.name, m.id]));
  tables = st.floors[0].items.filter((i: any) => i.type === 'mesa').map((i: any) => i.id);
});
after(() => { server.close(); store.flushSync() });


let ING: Record<string, string> = {};
const ing = async (id: string) => (await owner.state()).ingredients.find((i: any) => i.id === id);

test('recetas: insumos se descuentan una vez por producto vendido y bloquean cuando no alcanzan', async () => {
  const pollo = await owner.ok('POST', '/api/ingredients', { name: 'Presas', unit: 'u', stock: 10, lowStock: 4 });
  const papa = await owner.ok('POST', '/api/ingredients', { name: 'Papa', unit: 'g', stock: 1000, lowStock: 200 });
  ING = { pollo: pollo.id, papa: papa.id };
  await owner.ok('PUT', `/api/products/${P.bandeja}/recipe`, { recipe: [{ ingredientId: pollo.id, qty: 2 }, { ingredientId: papa.id, qty: 150 }] });
  await owner.err('PUT', `/api/products/${P.bandeja}/recipe`, { recipe: [{ ingredientId: pollo.id, qty: 0 }] }, 'BAD_QTY');
  assert.equal((await waiter.req('PUT', `/api/products/${P.bandeja}/recipe`, { recipe: [] })).status, 403);
  // Venta en mesa dividida en 2 pagos: los insumos bajan una sola vez
  const o = await waiter.ok('POST', '/api/orders', { type: 'table', tableId: tables[0] });
  await waiter.ok('POST', `/api/orders/${o.id}/items`, { productId: P.bandeja, qty: 2 });
  await waiter.ok('POST', `/api/orders/${o.id}/send`);
  assert.equal((await ing(pollo.id)).stock, 6); assert.equal((await ing(papa.id)).stock, 700);
  const sp = await cashier.ok('POST', `/api/orders/${o.id}/split`, { mode: 'equal', people: 2 });
  for (const p of sp.split.parts) await cashier.ok('POST', `/api/orders/${o.id}/payments`, { idempotencyKey: key(), partId: p.id, amount: p.amount, lines: [{ methodId: M['Efectivo'], amount: p.amount }] });
  assert.equal((await ing(pollo.id)).stock, 6, 'dos pagos no descuentan dos veces');
  // Quedan 6 presas = 3 bandejas; pedir 4 se bloquea
  await cashier.err('POST', '/api/sales/quick', { idempotencyKey: key(), items: [{ productId: P.bandeja, qty: 4 }], lines: [{ methodId: M['Efectivo'], amount: 120000 }] }, 'NO_STOCK');
  // Cancelar antes de que cocina empiece devuelve los insumos
  const o2 = await waiter.ok('POST', '/api/orders', { type: 'table', tableId: tables[1] });
  await waiter.ok('POST', `/api/orders/${o2.id}/items`, { productId: P.bandeja, qty: 1 });
  await waiter.ok('POST', `/api/orders/${o2.id}/send`);
  assert.equal((await ing(pollo.id)).stock, 4);
  const it = (await owner.state()).orders.find((x: any) => x.id === o2.id).items[0];
  await owner.ok('POST', `/api/orders/${o2.id}/items/${it.id}/cancel`, { qty: 1, reason: 'Se arrepintió' });
  assert.equal((await ing(pollo.id)).stock, 6, 'vuelve a existencias');
  await owner.ok('POST', `/api/ingredients/${pollo.id}/move`, { kind: 'entry', qty: 40, note: 'Compra' });
  assert.equal((await ing(pollo.id)).stock, 46);
  const moves = await owner.ok('GET', `/api/inventory/moves?product=${pollo.id}`);
  assert.ok(moves.some((m: any) => m.reason === 'sale' && m.target === 'ingredient'));
  assert.equal((await cashier.state()).ingredients.find((i: any) => i.id === pollo.id).cost, 0, 'el cajero no ve costos');
});

test('descuentos: requieren permiso o PIN de administrador, quedan en auditoría y se reflejan en el total', async () => {
  const st = await owner.state(); const admin = st.employees.find((e: any) => e.name === 'Admin');
  const body = (d: any) => ({ idempotencyKey: key(), items: [{ productId: P.alitas, qty: 2 }], discount: d, lines: [{ methodId: M['Efectivo'], amount: 36000 }] });
  await cashier.err('POST', '/api/sales/quick', body({ kind: 'percent', value: 10, reason: 'Cliente frecuente' }), 'NEED_APPROVER');
  await cashier.err('POST', '/api/sales/quick', body({ kind: 'percent', value: 10, reason: 'Cliente frecuente', approverId: admin.id, approverPin: '1111' }), 'BAD_APPROVER_PIN');
  const ok = await cashier.ok('POST', '/api/sales/quick', body({ kind: 'percent', value: 10, reason: 'Cliente frecuente', approverId: admin.id, approverPin: PIN.admin }));
  assert.equal(ok.payment.amount, 36000, '40.000 − 10 %');
  assert.equal(ok.order.discount.approvedBy, admin.id);
  // Descuento por valor en un pedido abierto, aplicado por el dueño (tiene el permiso)
  const o = await waiter.ok('POST', '/api/orders', { type: 'table', tableId: tables[2] });
  await waiter.ok('POST', `/api/orders/${o.id}/items`, { productId: P.alitas, qty: 1 });
  await waiter.err('POST', `/api/orders/${o.id}/discount`, { kind: 'amount', value: 5000, reason: 'Demora' }, 'NEED_APPROVER');
  const d = await owner.ok('POST', `/api/orders/${o.id}/discount`, { kind: 'amount', value: 5000, reason: 'Demora en cocina' });
  const { orderBreakdown } = await import('@pos/shared');
  assert.equal(orderBreakdown(d).total, 15000);
  await owner.err('POST', `/api/orders/${o.id}/discount`, { kind: 'amount', value: 50000, reason: 'Excesivo' }, 'BAD_DISCOUNT');
  const log = await owner.ok('GET', '/api/audit?prefix=order.discount');
  assert.equal(log.length, 2);
  const rep = await owner.ok('GET', '/api/reports?from=' + (Date.now() - 3600000));
  assert.ok(rep.kpi.discounts >= 4000);
});

test('impuesto: incluido en el precio o adicional, según la configuración', async () => {
  await owner.ok('PUT', '/api/settings', { tax: { enabled: true, name: 'Impoconsumo', rate: 8, included: true }, branch: 'Centro', nit: '900123456-7' });
  const inc = await cashier.ok('POST', '/api/sales/quick', { idempotencyKey: key(), items: [{ productId: P.bandeja, qty: 1 }], lines: [{ methodId: M['Efectivo'], amount: 30000 }] });
  const { orderBreakdown } = await import('@pos/shared');
  const b1 = orderBreakdown(inc.order);
  assert.equal(b1.total, 30000); assert.equal(b1.tax, 2222, 'incluido: 30.000 × 8/108');
  await owner.ok('PUT', '/api/settings', { tax: { enabled: true, name: 'Impoconsumo', rate: 8, included: false } });
  const add = await cashier.ok('POST', '/api/sales/quick', { idempotencyKey: key(), items: [{ productId: P.bandeja, qty: 1 }], lines: [{ methodId: M['Efectivo'], amount: 32400 }] });
  assert.equal(orderBreakdown(add.order).total, 32400, 'adicional: 30.000 + 8 %');
  await owner.ok('PUT', '/api/settings', { tax: { enabled: false, name: 'Impoconsumo', rate: 8, included: true } });
  ING.lastOrder = add.order.id; ING.lastToken = add.order.receiptToken;
});

test('comprobante: QR de verificación sin datos personales y reimpresión con trazabilidad', async () => {
  const v = await new Device('anon').ok('GET', `/api/public/receipt/${ING.lastToken}`);
  assert.equal(v.total, 32400); assert.equal(v.branch, 'Centro'); assert.match(v.document, /no es factura/);
  assert.ok(!JSON.stringify(v).includes('Sofía'), 'sin nombres del personal');
  assert.equal((await new Device('anon').req('GET', '/api/public/receipt/inventado123')).status, 404);
  const a = await cashier.ok('POST', `/api/orders/${ING.lastOrder}/receipt`, { action: 'print' });
  const b = await cashier2.ok('POST', `/api/orders/${ING.lastOrder}/receipt`, { action: 'download' });
  assert.equal(a.copy, 1); assert.equal(b.copy, 2);
  const log = await owner.ok('GET', '/api/audit?prefix=receipt.');
  assert.deepEqual(log.map((x: any) => x.action).sort(), ['receipt.print', 'receipt.reprint']);
});

test('ventas en espera: suspender y recuperar desde otra caja, una sola vez', async () => {
  const h = await cashier.ok('POST', '/api/sales/held', { label: 'Señora de rojo', total: 24000, items: [{ productId: P.alitas, qty: 1 }, { productId: P.gaseosa, qty: 1 }] });
  assert.equal((await cashier2.state()).heldSales.length, 1, 'la ve la otra caja');
  assert.equal((await waiter.state()).heldSales.length, 0);
  const [x, y] = await Promise.all([cashier.req('POST', `/api/sales/held/${h.id}/take`, {}), cashier2.req('POST', `/api/sales/held/${h.id}/take`, {})]);
  assert.deepEqual([x.status, y.status].sort(), [200, 404], 'solo una caja la recupera');
  assert.equal((await owner.state()).heldSales.length, 0);
  const log = await owner.ok('GET', '/api/audit?prefix=sale.');
  assert.ok(log.some((l: any) => l.action === 'sale.hold') && log.some((l: any) => l.action === 'sale.resume'));
});

test('carrito a pedido para pagos parciales y mixtos; cierre de caja con cuadre', async () => {
  const kk = key();
  const o = await cashier.ok('POST', '/api/sales/to-order', { idempotencyKey: kk, items: [{ productId: P.alitas, qty: 3 }] });
  const again = await cashier.ok('POST', '/api/sales/to-order', { idempotencyKey: kk, items: [{ productId: P.alitas, qty: 3 }] });
  assert.equal(o.id, again.id, 'no duplica el pedido');
  assert.equal(o.items[0].status, 'sent');
  await cashier.ok('POST', `/api/orders/${o.id}/payments`, { idempotencyKey: key(), amount: 25000, cashReceived: 30000, lines: [{ methodId: M['Efectivo'], amount: 25000 }] });
  const fin = await cashier.ok('POST', `/api/orders/${o.id}/payments`, { idempotencyKey: key(), lines: [{ methodId: M['Tarjeta débito'], amount: 35000, reference: 'DEB-77' }] });
  assert.equal(fin.order.status, 'paid');
  // Cierre: el cajero no ve valores; el dueño ve esperado y diferencia
  const st0 = await owner.state(); const sofia = st0.employees.find((e: any) => e.name === 'Sofía');
  const exp = st0.shifts.find((s: any) => s.cashierId === sofia.id && !s.closedAt).expectedCash;
  const counts: Record<string, number> = {}; let left = exp;
  for (const [k2, v] of [['b100000', 100000], ['b50000', 50000], ['b20000', 20000], ['b10000', 10000], ['b5000', 5000], ['b2000', 2000], ['b1000', 1000], ['m500', 500], ['m200', 200], ['m100', 100]] as const) { counts[k2] = Math.floor(left / v); left -= counts[k2] * v }
  const close = await cashier.ok('POST', '/api/cash/close', { counts });
  assert.deepEqual(Object.keys(close).sort(), ['message', 'ok']);
  const sh = (await owner.state()).shifts.find((s: any) => s.cashierId === sofia.id && s.closedAt);
  assert.equal(sh.diff, left ? -left : 0, 'cuadra salvo monedas menores');
});

test('sucursales: el dueño crea una sucursal aislada con la misma carta y entra con su PIN', async () => {
  assert.equal((await cashier.req('POST', '/api/branches', { branch: 'Norte' })).status, 403);
  const nb = await owner.ok('POST', '/api/branches', { branch: 'Norte' });
  const boot = await new Device('x').ok('GET', '/api/public/bootstrap');
  assert.ok(boot.restaurants.some((r: any) => r.id === nb.id && r.branch === 'Norte'));
  const d = new Device('pc-norte');
  const staff = (await d.req('GET', `/api/public/staff/${nb.id}`)).json.staff;
  assert.deepEqual(staff.map((s: any) => s.name), ['Dueña'], 'solo el dueño; el equipo de la otra sucursal no entra');
  assert.equal((await d.req('POST', '/api/public/login', { rid: nb.id, employeeId: staff[0].id, pin: PIN.owner })).status, 200);
  const st = await d.ok('GET', '/api/state');
  assert.equal(st.settings.branch, 'Norte'); assert.equal(st.orders.length, 0, 'pedidos aislados');
  assert.equal(st.products.length, (await owner.state()).products.length, 'misma carta');
  assert.ok(st.ingredients.every((i: any) => i.stock === 0), 'existencias propias, empiezan en cero');
  assert.equal((await owner.state()).restaurantId === nb.id, false);
});
