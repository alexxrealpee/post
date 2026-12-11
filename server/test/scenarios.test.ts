// Escenarios obligatorios del documento de actualización, probados contra la API real
// con varios "dispositivos" (sesiones) al mismo tiempo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-'));
process.env.POS_DATA_DIR = dir;
let base = '';
let server: import('node:http').Server;
let store: typeof import('../src/store.js');
let rid = '';
const PIN = { owner: '2468', staff: '1357' };

class Device {
  cookie = ''; constructor(public terminal: string) {}
  async req(method: string, url: string, body?: unknown) {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-pos': '1', 'x-terminal': this.terminal, cookie: this.cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0];
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text) } catch { json = text }
    return { status: res.status, json };
  }
  ok = async (method: string, url: string, body?: unknown) => { const r = await this.req(method, url, body); assert.ok(r.status < 300, `${method} ${url} → ${r.status} ${JSON.stringify(r.json)}`); return r.json };
  async login(name: string, pin: string) {
    const staff = (await this.req('GET', `/api/public/staff/${rid}`)).json.staff;
    const e = staff.find((s: any) => s.name === name); assert.ok(e, 'no existe ' + name);
    return this.req('POST', '/api/public/login', { rid, employeeId: e.id, pin, terminal: this.terminal });
  }
  state = () => this.ok('GET', '/api/state');
}
const owner = new Device('pc-dueño'), cashier = new Device('pc-caja'), waiter = new Device('cel-mesero'), kitchen = new Device('tablet-cocina'), cashier2 = new Device('pc-caja-2'), waiter2 = new Device('cel-mesero-2');
let ids: Record<string, string> = {};

before(async () => {
  store = await import('../src/store.js');
  const { createApp } = await import('../src/index.js');
  store.load();
  server = createApp().listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const s = await owner.req('POST', '/api/public/setup', { restaurantName: 'Prueba', ownerName: 'Dueña', pin: PIN.owner });
  rid = s.json.restaurantId;
  assert.equal((await owner.login('Dueña', PIN.owner)).status, 200);
});
after(() => { server.close(); store.flushSync() });

test('13. el dueño crea empleados personalizados, carta y clientes reales', async () => {
  for (const [name, role] of [['Sofía', 'cashier'], ['Tomás', 'cashier'], ['Lucía', 'waiter'], ['Mateo', 'waiter'], ['Chef Ana', 'kitchen']])
    await owner.ok('POST', '/api/employees', { name, role, pin: PIN.staff });
  const cat = await owner.ok('POST', '/api/categories', { name: 'Platos', station: 'kitchen' });
  const bar = await owner.ok('POST', '/api/categories', { name: 'Bebidas', station: 'direct' });
  ids.pollo = (await owner.ok('POST', '/api/products', { name: 'Pollo asado', categoryId: cat.id, price: 20000 })).id;
  ids.papas = (await owner.ok('POST', '/api/products', { name: 'Papas', categoryId: cat.id, price: 6000 })).id;
  ids.gaseosa = (await owner.ok('POST', '/api/products', { name: 'Gaseosa', categoryId: bar.id, price: 4000 })).id;
  const c = await owner.ok('POST', '/api/customers', { name: 'Carmen Rosero', phone: '3001234567', address: 'Cra 6 #10-20, Ipiales', reference: 'Frente al parque' });
  ids.customer = c.id;
  const st = await owner.state();
  assert.ok(st.employees.some((e: any) => e.name === 'Lucía' && e.role === 'waiter'));
  assert.ok(st.employees.every((e: any) => !('pinHash' in e) && !('salt' in e)), 'el PIN nunca viaja al navegador');
  const raw = fs.readFileSync(path.join(dir, 'db.json'), 'utf8');
  store.flushSync();
  assert.ok(!fs.readFileSync(path.join(dir, 'db.json'), 'utf8').includes(PIN.staff + '"'), 'el PIN no se guarda en texto plano');
  void raw;
  for (const [d, n] of [[cashier, 'Sofía'], [waiter, 'Lucía'], [kitchen, 'Chef Ana'], [cashier2, 'Tomás'], [waiter2, 'Mateo']] as const)
    assert.equal((await d.login(n, PIN.staff)).status, 200, n);
  ids.mesa1 = st.floors[0].items.find((i: any) => i.type === 'mesa').id;
});

test('17. un empleado no accede a información administrativa', async () => {
  assert.equal((await waiter.req('GET', '/api/reports')).status, 403);
  assert.equal((await cashier.req('GET', '/api/reports')).status, 403);
  assert.equal((await cashier.req('PUT', '/api/settings', { assignedBase: 1 })).status, 403);
  assert.equal((await waiter.req('POST', '/api/employees', { name: 'X', role: 'owner', pin: '1111' })).status, 403);
  assert.equal((await kitchen.req('POST', '/api/orders', { type: 'counter' })).status, 403);
  assert.equal((await cashier.req('GET', '/api/audit')).status, 403);
  const st = await cashier.state();
  assert.equal(st.shifts.length, 0); assert.equal(st.handovers.length, 0); assert.equal(st.ratings.length, 0);
  const noCookie = await new Device('x').req('GET', '/api/state');
  assert.equal(noCookie.status, 401);
  const csrf = await fetch(base + '/api/orders', { method: 'POST', headers: { 'content-type': 'application/json', cookie: waiter.cookie }, body: '{"type":"counter"}' });
  assert.equal(csrf.status, 403, 'sin cabecera propia no se aceptan mutaciones');
});

test('límite de intentos de PIN', async () => {
  const d = new Device('intruso');
  let last = 0;
  for (let i = 0; i < 6; i++) last = (await d.login('Mateo', '0000')).status;
  assert.equal(last, 429, 'tras 5 intentos fallidos se bloquea');
  assert.equal((await d.login('Mateo', PIN.staff)).status, 429, 'ni con el PIN correcto mientras está bloqueado');
  // desbloqueo administrativo para seguir con las pruebas
  store.mutate(rid, r => { const e = r.employees.find(x => x.name === 'Mateo')!; r.secrets[e.id].lockedUntil = 0; r.secrets[e.id].failed = 0 });
});

test('1, 2 y 6. el mesero pide desde el celular, el cajero y cocina lo ven en tiempo real, sin perder datos', async () => {
  // El cajero escucha el canal en tiempo real
  const ctl = new AbortController();
  const stream = await fetch(base + '/api/stream', { headers: { cookie: kitchen.cookie }, signal: ctl.signal });
  const reader = stream.body!.getReader(); const dec = new TextDecoder(); let buf = '';
  const nextRev = async () => { for (;;) { const m = /event: rev\ndata: (\d+)/.exec(buf); if (m) { buf = buf.slice(m.index + m[0].length); return +m[1] } const { value } = await reader.read(); buf += dec.decode(value) } };
  const rev0 = await nextRev();
  const o = await waiter.ok('POST', '/api/orders', { type: 'table', tableId: ids.mesa1 });
  ids.order = o.id;
  assert.equal(o.waiterId, (await waiter.state()).me.id, 'el pedido queda a nombre de quien lo tomó');
  assert.ok((await nextRev()) > rev0, 'cocina recibe el aviso de cambio');
  // Dos personas agregan al mismo tiempo desde dos aparatos
  await Promise.all([
    waiter.ok('POST', `/api/orders/${o.id}/items`, { productId: ids.pollo, qty: 2 }),
    cashier.ok('POST', `/api/orders/${o.id}/items`, { productId: ids.papas, qty: 1, note: 'sin sal' }),
    waiter2.ok('POST', `/api/orders/${o.id}/items`, { productId: ids.gaseosa, qty: 2 }),
  ]);
  const seen = (await cashier.state()).orders.find((x: any) => x.id === o.id);
  assert.equal(seen.items.length, 3, 'ningún producto se perdió');
  await waiter.ok('POST', `/api/orders/${o.id}/send`);
  const ks = await kitchen.state();
  const tk = ks.tickets.filter((t: any) => t.orderId === o.id);
  assert.equal(tk.length, 1); assert.equal(tk[0].kind, 'initial');
  assert.equal(tk[0].itemIds.length, 2, 'la gaseosa (entrega directa) no va a cocina');
  assert.ok(ks.notifications.some((n: any) => n.kind === 'ticket.new'));
  ctl.abort();
});

test('3, 4, 5. producto agregado después del envío: bloquea el cobro y sale en comanda adicional sin duplicar', async () => {
  await cashier.ok('POST', '/api/cash/open', { counts: { b50000: 2 } });
  const o = ids.order;
  await waiter.ok('POST', `/api/orders/${o}/items`, { productId: ids.pollo, qty: 1 }); // mismo producto que ya se envió
  let st = await cashier.state(); let ord = st.orders.find((x: any) => x.id === o);
  assert.equal(ord.items.filter((i: any) => i.productId === ids.pollo).length, 2, 'lo nuevo es una línea aparte, lo enviado no se toca');
  const blocked = await cashier.req('POST', `/api/orders/${o}/payments`, { idempotencyKey: 'k-blocked-1', lines: [{ methodId: st.settings.paymentMethods[0].id, amount: 10 }] });
  assert.equal(blocked.status, 400); assert.equal(blocked.json.error.code, 'PENDING_KITCHEN');
  assert.match(blocked.json.error.message, /todavía no han sido enviados a cocina/);
  await waiter.ok('POST', `/api/orders/${o}/send`);
  st = await kitchen.state();
  const tks = st.tickets.filter((t: any) => t.orderId === o).sort((a: any, b: any) => a.seq - b.seq);
  assert.equal(tks.length, 2); assert.equal(tks[1].kind, 'additional');
  ord = st.orders.find((x: any) => x.id === o);
  const add = ord.items.filter((i: any) => tks[1].itemIds.includes(i.id));
  assert.deepEqual(add.map((i: any) => [i.name, i.qty]), [['Pollo asado', 1]], 'solo la cantidad nueva');
  assert.equal(ord.items.filter((i: any) => tks[0].itemIds.includes(i.id)).reduce((a: number, i: any) => a + i.qty, 0), 3, 'la comanda inicial sigue igual');
  // Cocina trabaja: en preparación → listo, y avisa al mesero
  for (const t of tks) await kitchen.ok('POST', `/api/kitchen/tickets/${t.id}`, { status: 'preparing' });
  for (const t of tks) await kitchen.ok('POST', `/api/kitchen/tickets/${t.id}`, { status: 'ready' });
  const ws = await waiter.state();
  assert.ok(ws.notifications.some((n: any) => n.kind === 'order.ready'), 'el mesero recibe "listo para entregar"');
  await waiter.ok('POST', `/api/orders/${o}/deliver`, {});
  // Cancelación de algo ya enviado: exige permiso y motivo, y genera comanda de cancelación
  const pz = (await waiter.state()).orders.find((x: any) => x.id === o).items.find((i: any) => i.name === 'Papas');
  assert.equal((await waiter.req('POST', `/api/orders/${o}/items/${pz.id}/cancel`, { qty: 1, reason: 'cliente no quiso' })).status, 403);
  assert.equal((await owner.req('POST', `/api/orders/${o}/items/${pz.id}/cancel`, { qty: 1, reason: '' })).status, 400);
  await owner.ok('POST', `/api/orders/${o}/items/${pz.id}/cancel`, { qty: 1, reason: 'El cliente ya no la quiso' });
  const kc = (await kitchen.state()).tickets.filter((t: any) => t.orderId === o && t.kind === 'cancel');
  assert.equal(kc.length, 1); assert.equal(kc[0].cancelled[0].qty, 1);
});

test('10 y 11. pago mixto efectivo + débito, y débito distinto de crédito', async () => {
  const st = await cashier.state();
  const ord = st.orders.find((x: any) => x.id === ids.order);
  const total = ord.items.filter((i: any) => i.status !== 'cancelled').reduce((a: number, i: any) => a + i.unitPrice * i.qty, 0);
  assert.equal(total, 3 * 20000 + 2 * 4000); // 68.000 (papas canceladas)
  const m = Object.fromEntries(st.settings.paymentMethods.map((x: any) => [x.kind + (x.name.includes('crédito') ? 'C' : ''), x.id]));
  assert.ok(m.debit && m.creditC && m.debit !== m.creditC, 'débito y crédito son métodos separados');
  const noRef = await cashier.req('POST', `/api/orders/${ids.order}/payments`, { idempotencyKey: 'k-noref-1', lines: [{ methodId: m.cash, amount: 28000 }, { methodId: m.debit, amount: 40000 }] });
  assert.equal(noRef.json.error.code, 'NEED_REFERENCE');
  const p = await cashier.ok('POST', `/api/orders/${ids.order}/payments`, { idempotencyKey: 'k-mixto-1', cashReceived: 30000, lines: [{ methodId: m.cash, amount: 28000 }, { methodId: m.debit, amount: 40000, reference: 'APROB 123456' }] });
  assert.equal(p.payment.change, 2000, 'calcula el cambio');
  assert.equal(p.order.status, 'paid');
  assert.equal(p.payment.lines.find((l: any) => l.kind === 'debit').verified, false, 'un pago electrónico registrado a mano no queda verificado');
  assert.equal(p.payment.terminal, 'pc-caja');
  // Una cuenta dividida con crédito
  const o2 = await cashier.ok('POST', '/api/orders', { type: 'counter' });
  await cashier.ok('POST', `/api/orders/${o2.id}/items`, { productId: ids.gaseosa, qty: 5 });
  await cashier.ok('POST', `/api/orders/${o2.id}/send`);
  await cashier.ok('POST', `/api/orders/${o2.id}/payments`, { idempotencyKey: 'k-split-1', amount: 10000, splitLabel: 'Parte 1 de 2', lines: [{ methodId: m.creditC, amount: 10000, reference: 'VISA 9911' }] });
  const half = await cashier.ok('POST', `/api/orders/${o2.id}/payments`, { idempotencyKey: 'k-split-2', amount: 10000, splitLabel: 'Parte 2 de 2', lines: [{ methodId: m.cash, amount: 10000 }] });
  assert.equal(half.order.status, 'paid');
  const rep = await owner.ok('GET', '/api/reports?from=' + (Date.now() - 3600000));
  const names = rep.byMethod.map((x: any) => x.name);
  assert.ok(names.includes('Tarjeta débito') && names.includes('Tarjeta crédito'));
});

test('18. un pago no se duplica con solicitudes simultáneas', async () => {
  const st = await cashier.state(); const cash = st.settings.paymentMethods.find((x: any) => x.kind === 'cash').id;
  const o = await cashier.ok('POST', '/api/orders', { type: 'counter' });
  await cashier.ok('POST', `/api/orders/${o.id}/items`, { productId: ids.gaseosa, qty: 1 });
  await cashier.ok('POST', `/api/orders/${o.id}/send`);
  const body = { idempotencyKey: 'k-doble-click', lines: [{ methodId: cash, amount: 4000 }] };
  const [a, b] = await Promise.all([cashier.req('POST', `/api/orders/${o.id}/payments`, body), cashier.req('POST', `/api/orders/${o.id}/payments`, body)]);
  assert.equal(a.json.payment.id, b.json.payment.id, 'el mismo cobro repetido devuelve el mismo pago');
  // Dos cajeros distintos intentan cobrar el mismo pedido a la vez
  await cashier2.ok('POST', '/api/cash/open', { counts: {} });
  const o3 = await cashier.ok('POST', '/api/orders', { type: 'counter' });
  await cashier.ok('POST', `/api/orders/${o3.id}/items`, { productId: ids.gaseosa, qty: 1 });
  await cashier.ok('POST', `/api/orders/${o3.id}/send`);
  const [x, y] = await Promise.all([
    cashier.req('POST', `/api/orders/${o3.id}/payments`, { idempotencyKey: 'k-c1-' + o3.id, lines: [{ methodId: cash, amount: 4000 }] }),
    cashier2.req('POST', `/api/orders/${o3.id}/payments`, { idempotencyKey: 'k-c2-' + o3.id, lines: [{ methodId: cash, amount: 4000 }] }),
  ]);
  assert.deepEqual([x.status, y.status].sort(), [200, 400], 'solo uno de los dos cobros pasa');
  const pays = (await owner.state()).payments.filter((p: any) => p.orderId === o3.id && p.status === 'ok');
  assert.equal(pays.length, 1);
});

test('7, 8 y 9. arqueo ciego, entrega de turno con conteo independiente y el dueño ve las diferencias', async () => {
  const cst = await cashier.state();
  assert.equal(cst.myShift.opening.total, 0, 'el cajero no recibe su base ni el esperado');
  assert.equal(cst.myShift.expectedCash, undefined);
  const close = await cashier.ok('POST', '/api/cash/close', { counts: { b50000: 2, b20000: 1, b10000: 1, b2000: 1, m500: 2 }, handoverToId: cst.employees.find((e: any) => e.name === 'Tomás').id });
  assert.deepEqual(Object.keys(close).sort(), ['message', 'ok']);
  assert.equal(close.message, 'Tu arqueo de caja ha sido registrado correctamente');
  assert.equal(JSON.stringify(close).includes('expected'), false);
  // Tomás tenía su propio turno abierto; lo cierra y luego recibe la caja de Sofía
  await cashier2.ok('POST', '/api/cash/close', { counts: {} });
  const t = await cashier2.state();
  assert.ok(t.pendingHandoverForMe, 'sabe que le entregaron la caja');
  assert.deepEqual(Object.keys(t.pendingHandoverForMe).sort(), ['at', 'fromId', 'id'], 'pero no cuánto ni qué billetes');
  const open = await cashier2.ok('POST', '/api/cash/open', { counts: { b50000: 2, b20000: 1, b10000: 1, b2000: 1 } }); // cuenta 1.000 menos
  assert.equal(open.message, 'Tu arqueo de caja ha sido registrado correctamente');
  const ow = await owner.state();
  const sofia = ow.shifts.find((s: any) => s.cashierId === cst.me.id && s.closedAt);
  // base 100.000 + efectivo de los cobros (28.000 + 10.000 + 4.000 + 4.000 si lo ganó Sofía)
  assert.equal(typeof sofia.expectedCash, 'number'); assert.equal(typeof sofia.diff, 'number');
  assert.equal(sofia.closing.total, 133000);
  const h = ow.handovers.at(-1);
  assert.equal(h.outgoing.total, 133000); assert.equal(h.incoming.total, 132000, 'conteo del entrante independiente: diferencia entre turnos visible para el dueño');
  // Corregir un arqueo confirmado exige permiso y deja auditoría
  assert.equal((await cashier2.req('POST', '/api/cash/edit-count', { shiftId: sofia.id, which: 'closing', counts: {}, reason: 'prueba de abuso' })).status, 403);
  await owner.ok('POST', '/api/cash/edit-count', { shiftId: sofia.id, which: 'closing', counts: { b50000: 2, b20000: 1, b10000: 1, b2000: 1, m500: 2 }, reason: 'Revisión con el cajero' });
  const log = await owner.ok('GET', '/api/audit?prefix=cash.edit');
  assert.equal(log.length, 1);
  const rep = await owner.ok('GET', '/api/reports?from=' + (Date.now() - 3600000));
  assert.ok(rep.shifts.length >= 1 && rep.handovers.length >= 1);
});

test('12. pedidos de mesa, mostrador, para llevar y domicilio, varios a la vez', async () => {
  const c = await cashier2.ok('POST', '/api/orders', { type: 'counter' });
  const c2 = await cashier2.ok('POST', '/api/orders', { type: 'counter' });
  assert.notEqual(c.id, c2.id, 'varios pedidos de mostrador simultáneos, cada uno con su número');
  const t = await cashier2.ok('POST', '/api/orders', { type: 'takeaway', pickupAt: Date.now() + 1800000 });
  assert.ok(t.pickupAt);
  const bad = await cashier2.req('POST', '/api/orders', { type: 'delivery' });
  assert.equal(bad.json.error.code, 'NEED_CUSTOMER');
  const d = await cashier2.ok('POST', '/api/orders', { type: 'delivery', customerId: ids.customer });
  assert.equal(d.delivery.address, 'Cra 6 #10-20, Ipiales'); assert.equal(d.delivery.fee, 7000);
  await cashier2.ok('PATCH', `/api/orders/${d.id}`, { delivery: { status: 'on_the_way', courier: 'Domiciliario RYYCO' } });
  const noWaiter = await cashier2.req('POST', '/api/orders', { type: 'table', tableId: (await owner.state()).floors[0].items.filter((i: any) => i.type === 'mesa')[1].id });
  assert.equal(noWaiter.json.error.code, 'NEED_WAITER', 'no se asigna un mesero por defecto');
  const types = new Set((await owner.state()).orders.map((o: any) => o.type));
  for (const ty of ['table', 'counter', 'takeaway', 'delivery']) assert.ok(types.has(ty), ty);
  const hist = await owner.ok('GET', `/api/customers/${ids.customer}/history`);
  assert.equal(hist.orders.length, 1);
});

test('14. los cambios del plano se ven desde otro dispositivo', async () => {
  const st = await owner.state();
  const floors = structuredClone(st.floors);
  floors.push({ id: 'nuevo', name: 'Terraza', bg: null, items: [{ id: 'tx1', type: 'mesa', shape: 'round', label: '20', seats: 4, x: 40, y: 40 }] });
  floors[0].items.find((i: any) => i.type === 'mesa').x = 12.5;
  await owner.ok('PUT', '/api/floors', { floors });
  const w = await waiter.state();
  assert.equal(w.floors.length, 2); assert.equal(w.floors[1].name, 'Terraza'); assert.equal(w.floors[0].items.find((i: any) => i.type === 'mesa').x, 12.5);
  assert.equal((await waiter.req('PUT', '/api/floors', { floors })).status, 403);
});

test('16. la información persiste al reiniciar', async () => {
  const before = await owner.state();
  store.flushSync();
  store.load(); // vuelve a leer el archivo, como al reiniciar el servidor
  const after = await owner.state();
  assert.equal(after.orders.length, before.orders.length);
  assert.equal(after.employees.length, before.employees.length);
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).length >= 1, 'hay copia de seguridad');
});

test('dashboard con datos reales', async () => {
  const rep = await owner.ok('GET', '/api/reports?from=' + (Date.now() - 86400000));
  assert.ok(rep.kpi.sales > 0); assert.equal(rep.kpi.orders, (await owner.state()).orders.filter((o: any) => o.status === 'paid').length);
  assert.ok(rep.topProducts[0].qty > 0);
  const csv = await fetch(base + '/api/reports/export?kind=pagos&from=' + (Date.now() - 86400000), { headers: { cookie: owner.cookie } });
  assert.equal(csv.status, 200); assert.match(await csv.text(), /Tarjeta débito/);
});
