// Segunda etapa: venta rápida, clientes, cambio, división de cuenta, cierre de mesa,
// cuentas por cobrar, caja e inventario. Contra la API real y con varios dispositivos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-s2-'));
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
  rid = (await owner.req('POST', '/api/public/setup', { restaurantName: 'Prueba 2', ownerName: 'Dueña', pin: PIN.owner })).json.restaurantId;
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

test('1 y 12. venta rápida sin cliente: un solo paso, comanda a cocina, caja e inventario', async () => {
  const before = await expected('Sofía');
  const r = await cashier.ok('POST', '/api/sales/quick', { idempotencyKey: key(), items: [{ productId: P.bandeja, qty: 1 }, { productId: P.gaseosa, qty: 2 }], lines: [{ methodId: M['Efectivo'], amount: 38000 }], cashReceived: 50000 });
  assert.equal(r.order.status, 'paid'); assert.equal(r.order.customerId, null); assert.equal(r.order.type, 'counter');
  assert.equal(r.payment.change, 12000);
  const ks = await kitchen.state();
  const t = ks.tickets.filter((x: any) => x.orderId === r.order.id);
  assert.equal(t.length, 1, 'la bandeja va a cocina'); assert.equal(t[0].itemIds.length, 1, 'la gaseosa (entrega directa) no');
  assert.equal((await prod(P.gaseosa)).stock, 8, 'inventario descontado');
  assert.equal((await prod(P.bandeja)).stock, 49);
  assert.equal(await expected('Sofía') - before, 38000, 'a la caja entra solo el efectivo neto (no los 50.000 recibidos)');
  // El pedido pagado se puede entregar cuando cocina termina
  await kitchen.ok('POST', `/api/kitchen/tickets/${t[0].id}`, { status: 'ready' });
  await cashier.ok('POST', `/api/orders/${r.order.id}/deliver`, {});
});

test('4. cambio en efectivo: dinero insuficiente no deja cerrar la venta', async () => {
  await cashier.err('POST', '/api/sales/quick', { idempotencyKey: key(), items: [{ productId: P.bandeja, qty: 1 }], lines: [{ methodId: M['Efectivo'], amount: 30000 }], cashReceived: 20000 }, 'LOW_CASH');
  await cashier.err('POST', '/api/sales/quick', { idempotencyKey: key(), items: [{ productId: P.bandeja, qty: 1 }], lines: [{ methodId: M['Efectivo'], amount: 20000 }], cashReceived: 20000 }, 'MISMATCH');
  assert.equal((await prod(P.bandeja)).stock, 49, 'una venta rechazada no toca el inventario');
  const ok = await cashier.ok('POST', '/api/sales/quick', { idempotencyKey: key(), items: [{ productId: P.bandeja, qty: 1 }], lines: [{ methodId: M['Efectivo'], amount: 30000 }], cashReceived: 50000 });
  assert.equal(ok.payment.change, 20000);
});

test('2 y 3. cliente por cédula: se recupera sin duplicar, y se crea si no existe', async () => {
  const c = await cashier.ok('POST', '/api/customers', { name: 'Carmen Rosero', phone: '300 123 4567', docType: 'CC', docNumber: '1.085.123.456' });
  assert.equal(c.docNumber, '1085123456');
  const found = await cashier.ok('GET', '/api/customers?doc=1085123456');
  assert.equal(found.length, 1); assert.equal(found[0].name, 'Carmen Rosero');
  await cashier.err('POST', '/api/customers', { name: 'Carmen R.', docType: 'CC', docNumber: '1085123456' }, 'DUP_CUSTOMER');
  const sale = await cashier.ok('POST', '/api/sales/quick', { idempotencyKey: key(), receiptType: 'nominal', customer: { docType: 'CC', docNumber: '1085123456' }, items: [{ productId: P.alitas, qty: 1 }], lines: [{ methodId: M['Nequi'], amount: 20000, reference: 'NEQ-7788' }] });
  assert.equal(sale.order.customerId, c.id, 'reutiliza el cliente existente');
  const nuevo = await cashier.ok('POST', '/api/sales/quick', { idempotencyKey: key(), receiptType: 'nominal', customer: { docType: 'CC', docNumber: '27123456', name: 'Jorge Benavides', phone: '3115550000' }, items: [{ productId: P.alitas, qty: 1 }], lines: [{ methodId: M['Efectivo'], amount: 20000 }] });
  const again = await cashier.ok('GET', '/api/customers?doc=27123456');
  assert.equal(again[0].id, nuevo.order.customerId);
  await cashier.err('POST', '/api/sales/quick', { idempotencyKey: key(), receiptType: 'nominal', customer: { name: 'Sin cédula' }, items: [{ productId: P.alitas, qty: 1 }], lines: [{ methodId: M['Efectivo'], amount: 20000 }] }, 'NEED_CUSTOMER_DOC');
  // Un mesero solo ve resultados puntuales, no la base completa
  assert.deepEqual(await waiter.ok('GET', '/api/customers?q='), []);
  const st = await waiter.state();
  assert.ok(!st.customers.some((x: any) => x.name === 'Jorge Benavides'), 'el estado no incluye clientes que no están en pedidos visibles');
});

async function tableOrder(items: [string, number][], t = 0) {
  const o = await waiter.ok('POST', '/api/orders', { type: 'table', tableId: tables[t] });
  for (const [p, q] of items) await waiter.ok('POST', `/api/orders/${o.id}/items`, { productId: p, qty: q });
  await waiter.ok('POST', `/api/orders/${o.id}/send`);
  return o.id as string;
}

test('5. partes iguales con redondeo', async () => {
  const id = await tableOrder([[P.bandeja, 4]], 0); // 120.000
  const o = await cashier.ok('POST', `/api/orders/${id}/split`, { mode: 'equal', people: 4 });
  assert.deepEqual(o.split.parts.map((p: any) => p.amount), [30000, 30000, 30000, 30000]);
  await cashier.ok('POST', `/api/orders/${id}/items`, { productId: P.gaseosa, qty: 1 }); // 124.000: sin pagos, se rehace
  assert.equal((await cashier.state()).orders.find((x: any) => x.id === id).split, null);
  await cashier.ok('POST', `/api/orders/${id}/send`);
  const o2 = await cashier.ok('POST', `/api/orders/${id}/split`, { mode: 'equal', people: 3 }); // 124.000 / 3
  assert.deepEqual(o2.split.parts.map((p: any) => p.amount), [41300, 41300, 41400]);
  assert.equal(o2.split.parts.reduce((a: number, p: any) => a + p.amount, 0), 124000);
  // 8, 9 y 14. cada persona paga con su método; una combina efectivo y crédito; nada se cobra dos veces
  const [a, b, c] = o2.split.parts;
  await cashier.ok('POST', `/api/orders/${id}/payments`, { idempotencyKey: key(), partId: a.id, amount: a.amount, lines: [{ methodId: M['Tarjeta débito'], amount: a.amount, reference: 'DEB-1' }] });
  await cashier.err('POST', `/api/orders/${id}/payments`, { idempotencyKey: key(), partId: a.id, amount: 1000, lines: [{ methodId: M['Efectivo'], amount: 1000 }] }, 'OVERPAY_PART');
  const kb = key();
  const [x, y] = await Promise.all([cashier.req('POST', `/api/orders/${id}/payments`, { idempotencyKey: kb, partId: b.id, amount: b.amount, cashReceived: 30000, lines: [{ methodId: M['Efectivo'], amount: 20000 }, { methodId: M['Tarjeta crédito'], amount: 21300, reference: 'VISA-9' }] }),
    cashier.req('POST', `/api/orders/${id}/payments`, { idempotencyKey: kb, partId: b.id, amount: b.amount, cashReceived: 30000, lines: [{ methodId: M['Efectivo'], amount: 20000 }, { methodId: M['Tarjeta crédito'], amount: 21300, reference: 'VISA-9' }] })]);
  assert.equal(x.json.payment.id, y.json.payment.id, 'doble clic = un solo pago');
  assert.equal(x.json.payment.change, 10000, 'el cambio sale solo de la parte en efectivo');
  await cashier2.ok('POST', `/api/orders/${id}/payments`, { idempotencyKey: key(), partId: c.id, amount: 20000, lines: [{ methodId: M['Nequi'], amount: 20000, reference: 'NEQ-1' }] });
  let st = await owner.state(); let ord = st.orders.find((q: any) => q.id === id);
  assert.equal(ord.status, 'open');
  const ps = st.payments.filter((p: any) => p.orderId === id);
  assert.equal(ps.length, 3); assert.ok(ps.every((p: any) => p.shiftId && p.cashierId && p.terminal));
  await cashier2.ok('POST', `/api/orders/${id}/payments`, { idempotencyKey: key(), partId: c.id, amount: 21400, lines: [{ methodId: M['Transferencia bancaria'], amount: 21400, reference: 'TRF-1' }] });
  st = await owner.state(); ord = st.orders.find((q: any) => q.id === id);
  assert.equal(ord.status, 'paid', 'con todas las partes pagadas se libera la mesa');
  assert.equal(st.payments.filter((p: any) => p.orderId === id && p.status === 'ok').reduce((s: number, p: any) => s + p.amount, 0), 124000, 'sin ingresos duplicados');
});

test('6. división por productos, con producto compartido', async () => {
  const id = await tableOrder([[P.bandeja, 1], [P.alitas, 1], [P.gaseosa, 2]], 1); // 30.000 + 20.000 + 8.000
  const o = (await cashier.state()).orders.find((q: any) => q.id === id);
  const it = (n: string) => o.items.find((i: any) => i.name === n).id;
  await cashier.err('POST', `/api/orders/${id}/split`, { mode: 'items', parts: [{ label: 'Ana', items: [{ itemId: it('Bandeja'), units: 1 }] }, { label: 'Luis', items: [{ itemId: it('Alitas'), units: 1 }] }] }, 'UNASSIGNED');
  await cashier.err('POST', `/api/orders/${id}/split`, { mode: 'items', parts: [{ label: 'Ana', items: [{ itemId: it('Bandeja'), units: 1 }, { itemId: it('Gaseosa'), units: 2 }] }, { label: 'Luis', items: [{ itemId: it('Alitas'), units: 1 }, { itemId: it('Bandeja'), units: 1 }] }] }, 'DOUBLE_ASSIGNED');
  const s = await cashier.ok('POST', `/api/orders/${id}/split`, { mode: 'items', parts: [
    { label: 'Ana', items: [{ itemId: it('Bandeja'), units: 1 }, { itemId: it('Gaseosa'), units: 1 }, { itemId: it('Alitas'), units: 0.5 }] },
    { label: 'Luis', items: [{ itemId: it('Gaseosa'), units: 1 }, { itemId: it('Alitas'), units: 0.5 }] },
  ] });
  assert.deepEqual(s.split.parts.map((p: any) => [p.label, p.amount]), [['Ana', 44000], ['Luis', 14000]]);
  for (const p of s.split.parts) await cashier.ok('POST', `/api/orders/${id}/payments`, { idempotencyKey: key(), partId: p.id, amount: p.amount, lines: [{ methodId: M['Efectivo'], amount: p.amount }] });
  assert.equal((await owner.state()).orders.find((q: any) => q.id === id).status, 'paid');
});

test('7. valores personalizados y saldo pendiente sin asignar', async () => {
  const id = await tableOrder([[P.bandeja, 5]], 2); // 150.000
  await cashier.err('POST', `/api/orders/${id}/split`, { mode: 'custom', parts: [{ amount: 100000 }, { amount: 60000 }] }, 'SPLIT_OVER');
  const s = await cashier.ok('POST', `/api/orders/${id}/split`, { mode: 'custom', parts: [{ label: 'Persona 1', amount: 50000 }, { label: 'Persona 2', amount: 30000 }, { label: 'Persona 3', amount: 60000 }] });
  assert.equal(150000 - s.split.parts.reduce((a: number, p: any) => a + p.amount, 0), 10000, 'quedan 10.000 sin asignar, visibles');
  const p1 = s.split.parts[0];
  await cashier.ok('POST', `/api/orders/${id}/payments`, { idempotencyKey: key(), partId: p1.id, amount: 20000, lines: [{ methodId: M['Efectivo'], amount: 20000 }] });
  const { splitStatus } = await import('@pos/shared');
  const st = await cashier.state(); const o = st.orders.find((q: any) => q.id === id);
  const ss = splitStatus(o, st.payments);
  assert.equal(ss.parts[0].status, 'partial'); assert.equal(ss.parts[0].due, 30000);
  assert.equal(ss.unassigned, 10000); assert.equal(ss.due, 130000);
});

test('10 y 11. la mesa no se libera con saldo; cuenta por cobrar autorizada y pago posterior', async () => {
  const id = await tableOrder([[P.alitas, 2]], 3); // 40.000
  await cashier.ok('POST', `/api/orders/${id}/payments`, { idempotencyKey: key(), amount: 15000, lines: [{ methodId: M['Efectivo'], amount: 15000 }] });
  const blocked = await cashier.err('POST', `/api/orders/${id}/close`, {}, 'PENDING_BALANCE');
  assert.equal(blocked.json.error.message, 'Esta cuenta tiene un saldo pendiente. Completa los pagos antes de liberar la mesa.');
  const cust = await cashier.ok('POST', '/api/customers', { name: 'Pedro Erazo', phone: '3201112233' });
  await cashier.err('POST', `/api/orders/${id}/close`, { debt: true, customerId: cust.id, reason: 'Pagará mañana' }, 'NEED_APPROVER');
  const st = await owner.state(); const admin = st.employees.find((e: any) => e.name === 'Admin');
  await cashier.err('POST', `/api/orders/${id}/close`, { debt: true, customerId: cust.id, reason: 'Pagará mañana', approverId: admin.id, approverPin: '0000' }, 'BAD_APPROVER_PIN');
  const before = await expected('Sofía');
  const r = await cashier.ok('POST', `/api/orders/${id}/close`, { debt: true, customerId: cust.id, reason: 'Cliente frecuente, pagará mañana', approverId: admin.id, approverPin: PIN.admin });
  assert.equal(r.order.status, 'credit'); assert.equal(r.receivable.amount, 25000); assert.equal(r.receivable.authorizedBy, admin.id);
  assert.equal(await expected('Sofía'), before, 'una deuda no entra a la caja');
  const again = await waiter.ok('POST', '/api/orders', { type: 'table', tableId: tables[3] });
  assert.notEqual(again.id, id, 'la mesa quedó libre');
  // Pago posterior, en otra caja y en dos abonos
  const b2 = await expected('Tomás');
  await cashier2.ok('POST', `/api/receivables/${r.receivable.id}/payments`, { idempotencyKey: key(), lines: [{ methodId: M['Efectivo'], amount: 10000 }] });
  await cashier2.err('POST', `/api/receivables/${r.receivable.id}/payments`, { idempotencyKey: key(), lines: [{ methodId: M['Efectivo'], amount: 20000 }] }, 'OVERPAY');
  const fin = await cashier2.ok('POST', `/api/receivables/${r.receivable.id}/payments`, { idempotencyKey: key(), lines: [{ methodId: M['Daviplata'], amount: 15000, reference: 'DVP-5' }] });
  assert.equal(fin.receivable.status, 'paid');
  assert.equal(await expected('Tomás') - b2, 10000, 'solo el abono en efectivo suma a la caja');
  const log = await owner.ok('GET', '/api/audit?prefix=debt.');
  assert.ok(log.length >= 3, 'historial completo de la deuda');
  const rep = await owner.ok('GET', '/api/reports?from=' + (Date.now() - 3600000));
  assert.equal(rep.kpi.receivablesOpen, 0); assert.equal(rep.kpi.creditInPeriod, 25000);
  // El cajero sigue sin ver el esperado de caja
  const cs = await cashier.state();
  assert.equal(cs.shifts.length, 0); assert.equal(cs.myShift.expectedCash, undefined);
});

test('12. inventario: una sola afectación por producto, devoluciones y agotado', async () => {
  const s0 = (await prod(P.gaseosa)).stock;
  const id = await tableOrder([[P.gaseosa, 3]], 4);
  assert.equal((await prod(P.gaseosa)).stock, s0 - 3);
  const o = await cashier.ok('POST', `/api/orders/${id}/split`, { mode: 'equal', people: 3 });
  for (const p of o.split.parts) await cashier.ok('POST', `/api/orders/${id}/payments`, { idempotencyKey: key(), partId: p.id, amount: p.amount, lines: [{ methodId: M['Efectivo'], amount: p.amount }] });
  assert.equal((await prod(P.gaseosa)).stock, s0 - 3, 'tres pagos no descuentan tres veces');
  // Cancelación de algo enviado que cocina no había empezado: vuelve a existencias
  const id2 = await tableOrder([[P.bandeja, 2]], 5);
  const b0 = (await prod(P.bandeja)).stock;
  const it = (await owner.state()).orders.find((q: any) => q.id === id2).items[0];
  await owner.ok('POST', `/api/orders/${id2}/items/${it.id}/cancel`, { qty: 1, reason: 'Cliente cambió' });
  assert.equal((await prod(P.bandeja)).stock, b0 + 1);
  // Agotar
  const left = (await prod(P.gaseosa)).stock;
  await cashier.ok('POST', '/api/sales/quick', { idempotencyKey: key(), items: [{ productId: P.gaseosa, qty: left }], lines: [{ methodId: M['Efectivo'], amount: left * 4000 }] });
  const g = await prod(P.gaseosa);
  assert.equal(g.stock, 0); assert.equal(g.available, false, 'se marca agotado solo');
  await cashier.err('POST', '/api/sales/quick', { idempotencyKey: key(), items: [{ productId: P.gaseosa, qty: 1 }], lines: [{ methodId: M['Efectivo'], amount: 4000 }] }, 'UNAVAILABLE');
  const moves = await owner.ok('GET', `/api/inventory/moves?product=${P.gaseosa}`);
  assert.ok(moves.some((m: any) => m.reason === 'sale'));
  assert.equal((await waiter.req('POST', `/api/inventory/${P.gaseosa}`, { kind: 'entry', qty: 5 })).status, 403);
});

test('13 y 14. sincronización entre dispositivos y venta rápida sin duplicar', async () => {
  const ctl = new AbortController();
  const stream = await fetch(base + '/api/stream', { headers: { cookie: owner.cookie }, signal: ctl.signal });
  const reader = stream.body!.getReader(); const dec = new TextDecoder(); let buf = '';
  const nextRev = async () => { for (;;) { const m = /event: rev\ndata: (\d+)/.exec(buf); if (m) { buf = buf.slice(m.index + m[0].length); return +m[1] } const { value } = await reader.read(); buf += dec.decode(value) } };
  const r0 = await nextRev();
  const kk = key();
  const body = { idempotencyKey: kk, items: [{ productId: P.alitas, qty: 1 }], lines: [{ methodId: M['Efectivo'], amount: 20000 }] };
  const before = (await owner.state()).orders.length;
  const [a, b] = await Promise.all([cashier.req('POST', '/api/sales/quick', body), cashier.req('POST', '/api/sales/quick', body)]);
  assert.equal(a.json.order.id, b.json.order.id); assert.equal(b.json.duplicate || a.json.duplicate, true);
  assert.ok((await nextRev()) > r0, 'el dueño recibe el aviso al instante');
  assert.equal((await owner.state()).orders.length, before + 1, 'una sola venta');
  ctl.abort();
});
