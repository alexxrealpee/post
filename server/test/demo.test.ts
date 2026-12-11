// Carta de ejemplo del asadero: se carga en la configuración inicial, no se duplica y sirve para vender.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

process.env.POS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-demo-'));
let base = '', cookie = '', server: import('node:http').Server, store: typeof import('../src/store.js');
const req = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-pos': '1', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
  return { status: r.status, json: await r.json() };
};
before(async () => {
  store = await import('../src/store.js'); const { createApp } = await import('../src/index.js'); store.load();
  server = createApp().listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); store.flushSync() });

test('la carta de ejemplo del asadero se carga al configurar y permite vender', async () => {
  const s = await req('POST', '/api/public/setup', { restaurantName: 'Asadero', ownerName: 'Dueño', pin: '2468', demoMenu: true });
  const staff = (await req('GET', `/api/public/staff/${s.json.restaurantId}`)).json.staff;
  await req('POST', '/api/public/login', { rid: s.json.restaurantId, employeeId: staff[0].id, pin: '2468' });
  let st = (await req('GET', '/api/state')).json;
  assert.ok(st.products.length >= 25); assert.equal(st.categories.length, 5); assert.ok(st.ingredients.length >= 5);
  assert.equal((await req('POST', '/api/demo/menu')).json.products, 0, 'no duplica');
  await req('POST', '/api/cash/open', { counts: { b50000: 2 } });
  const p = st.products.find((x: any) => x.name === '1/4 de pollo asado');
  const cash = st.settings.paymentMethods.find((m: any) => m.kind === 'cash').id;
  const sale = await req('POST', '/api/sales/quick', { idempotencyKey: 'demo-sale-001', items: [{ productId: p.id, qty: 2, variantId: p.variants[1].id }], lines: [{ methodId: cash, amount: 30000 }], cashReceived: 50000 });
  assert.equal(sale.status, 200, JSON.stringify(sale.json)); assert.equal(sale.json.payment.change, 20000);
  st = (await req('GET', '/api/state')).json;
  assert.equal(st.ingredients.find((i: any) => i.name === 'Pollo asado (cuartos)').stock, 158);
});
