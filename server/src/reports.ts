// Indicadores calculados con los datos reales registrados. Nada se inventa:
// si no hay datos de un periodo, los valores salen en cero.
import { orderTotal, itemTotal, type Order, ORDER_TYPE_LABEL } from '@pos/shared';
import type { RestaurantData } from './store.js';
import { expectedCash } from './logic.js';
import { orderBreakdown } from '@pos/shared';
import { receivableDue } from './sales.js';

const DAY = 86400000;
const tz = process.env.POS_TZ || 'America/Bogota';
const dayKey = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
const hourOf = (t: number) => Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(t));
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function periodData(r: RestaurantData, from: number, to: number) {
  // Venta = pedido cerrado (pagado o con saldo autorizado como cuenta por cobrar).
  const orders = r.orders.filter(o => (o.status === 'paid' || o.status === 'credit') && o.paidAt! >= from && o.paidAt! < to);
  // Dinero = pagos recibidos en el periodo (una deuda no es dinero hasta que se abona).
  const payments = r.payments.filter(p => p.status === 'ok' && p.createdAt >= from && p.createdAt < to);
  const sales = orders.reduce((a, o) => a + orderTotal(o), 0);
  return { orders, payments, sales };
}

export function report(r: RestaurantData, from: number, to: number) {
  const cur = periodData(r, from, to);
  const len = to - from;
  const prev = periodData(r, from - len, from);
  const name = (id: string | null) => r.employees.find(e => e.id === id)?.name || 'Sin asignar';
  const sum = (o: Order) => orderTotal(o);

  const byDay: Record<string, { sales: number; orders: number }> = {};
  for (let t = from; t < to; t += DAY) byDay[dayKey(t)] = { sales: 0, orders: 0 };
  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, orders: 0, sales: 0 }));
  const byType: Record<string, { sales: number; orders: number }> = {};
  const byWaiter: Record<string, { sales: number; orders: number }> = {};
  const byCashier: Record<string, { sales: number; payments: number }> = {};
  const byMethod: Record<string, { amount: number; kind: string; verified: number }> = {};
  const products: Record<string, { name: string; qty: number; sales: number }> = {};
  const tables = new Set<string>();
  const prep: number[] = [], service: number[] = [], wait: number[] = [], occupancy: number[] = [];

  for (const o of cur.orders) {
    const s = sum(o); const k = dayKey(o.paidAt!);
    (byDay[k] ||= { sales: 0, orders: 0 }).sales += s; byDay[k].orders++;
    const h = byHour[hourOf(o.createdAt)]; h.orders++; h.sales += s;
    const tl = ORDER_TYPE_LABEL[o.type]; (byType[tl] ||= { sales: 0, orders: 0 }).sales += s; byType[tl].orders++;
    const w = name(o.waiterId); (byWaiter[w] ||= { sales: 0, orders: 0 }).sales += s; byWaiter[w].orders++;
    if (o.tableId) tables.add(o.tableId + '@' + dayKey(o.createdAt));
    for (const i of o.items) {
      if (i.status === 'cancelled') continue;
      const pr = (products[i.productId] ||= { name: i.name.split(' · ')[0], qty: 0, sales: 0 }); pr.qty += i.qty; pr.sales += itemTotal(i);
      if (i.sentAt && i.readyAt) prep.push((i.readyAt - (i.startedAt || i.sentAt)) / 60000);
      if (i.sentAt && i.readyAt) wait.push((i.readyAt - i.sentAt) / 60000);
    }
    service.push(((o.servedAt || o.paidAt!) - o.createdAt) / 60000);
    if (o.type === 'table') occupancy.push((o.paidAt! - o.createdAt) / 60000);
  }
  for (const p of cur.payments) {
    const c = name(p.cashierId); (byCashier[c] ||= { sales: 0, payments: 0 }).sales += p.amount; byCashier[c].payments++;
    for (const l of p.lines) { const m = (byMethod[l.methodName] ||= { amount: 0, kind: l.kind, verified: 0 }); m.amount += l.amount; if (l.verified) m.verified += l.amount }
  }
  // Productos con cero ventas también cuentan como "menos vendidos".
  for (const p of r.products) products[p.id] ||= { name: p.name, qty: 0, sales: 0 };
  const plist = Object.values(products).sort((a, b) => b.qty - a.qty || b.sales - a.sales);

  const shifts = r.shifts.filter(s => s.closedAt && s.closedAt >= from && s.closedAt < to).map(s => {
    const exp = expectedCash(r, s);
    return { id: s.id, cashier: name(s.cashierId), openedAt: s.openedAt, closedAt: s.closedAt, base: s.opening.total, expected: exp, counted: s.closing!.total, diff: s.closing!.total - exp };
  });
  const handovers = r.handovers.filter(h => h.at >= from && h.at < to).map(h => ({ id: h.id, from: name(h.fromId), to: name(h.toId), at: h.at, outgoing: h.outgoing.total, incoming: h.incoming?.total ?? null, diff: h.incoming ? h.incoming.total - h.outgoing.total : null }));
  const ratings = r.ratings.filter(x => x.at >= from && x.at < to);
  const ratingByCashier: Record<string, { n: number; avg: number }> = {};
  for (const x of ratings) { const c = name(x.cashierId); const e = (ratingByCashier[c] ||= { n: 0, avg: 0 }); e.avg = (e.avg * e.n + x.stars) / (e.n + 1); e.n++ }
  const cancelled = r.orders.flatMap(o => o.items.filter(i => i.cancel && i.cancel.at >= from && i.cancel.at < to).map(i => ({ order: o.number, item: i.name, qty: i.qty, reason: i.cancel!.reason, by: name(i.cancel!.by), at: i.cancel!.at })));

  return {
    from, to,
    kpi: {
      sales: cur.sales, orders: cur.orders.length, avgTicket: cur.orders.length ? cur.sales / cur.orders.length : 0,
      prevSales: prev.sales, prevOrders: prev.orders.length, prevAvgTicket: prev.orders.length ? prev.sales / prev.orders.length : 0,
      tablesServed: tables.size, avgPrepMin: avg(prep), avgKitchenWaitMin: avg(wait), avgServiceMin: avg(service), avgOccupancyMin: avg(occupancy),
      cashShort: shifts.filter(s => s.diff < 0).reduce((a, s) => a + s.diff, 0), cashOver: shifts.filter(s => s.diff > 0).reduce((a, s) => a + s.diff, 0),
      ratingAvg: avg(ratings.map(x => x.stars)), ratingCount: ratings.length,
      received: cur.payments.reduce((a, p) => a + p.amount, 0),
      discounts: cur.orders.reduce((a, o) => a + orderBreakdown(o).discount, 0),
      taxes: cur.orders.reduce((a, o) => a + orderBreakdown(o).tax, 0),
      creditInPeriod: r.receivables.filter(x => x.at >= from && x.at < to).reduce((a, x) => a + x.amount, 0),
      receivablesOpen: r.receivables.filter(x => x.status === 'open').reduce((a, x) => a + receivableDue(r, x), 0),
      receivablesOpenCount: r.receivables.filter(x => x.status === 'open').length,
    },
    byDay: Object.entries(byDay).sort().map(([day, v]) => ({ day, ...v })),
    byHour, byType: Object.entries(byType).map(([name, v]) => ({ name, ...v })),
    byWaiter: Object.entries(byWaiter).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.sales - a.sales),
    byCashier: Object.entries(byCashier).map(([name, v]) => ({ name, ...v, rating: ratingByCashier[name] || null })).sort((a, b) => b.sales - a.sales),
    byMethod: Object.entries(byMethod).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.amount - a.amount),
    topProducts: plist.slice(0, 10), bottomProducts: plist.slice(-10).reverse(),
    shifts, handovers, cancelled,
    ratings: { avg: avg(ratings.map(x => x.stars)), count: ratings.length, dist: [1, 2, 3, 4, 5].map(s => ratings.filter(x => x.stars === s).length), recent: ratings.slice(-10).reverse().map(x => ({ ...x, cashier: name(x.cashierId) })) },
  };
}

const csvCell = (v: unknown) => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s };
const fmtT = (t: number | null) => (t ? new Date(t).toLocaleString('es-CO', { timeZone: tz }) : '');

export function exportCsv(r: RestaurantData, kind: string, from: number, to: number) {
  const name = (id: string | null) => r.employees.find(e => e.id === id)?.name || '';
  let rows: unknown[][] = [];
  if (kind === 'ventas') {
    rows.push(['Pedido', 'Tipo', 'Mesero', 'Cliente', 'Creado', 'Enviado a cocina', 'Pagado', 'Total']);
    for (const o of r.orders.filter(o => (o.status === 'paid' || o.status === 'credit') && o.paidAt! >= from && o.paidAt! < to))
      rows.push([o.number, ORDER_TYPE_LABEL[o.type], name(o.waiterId), r.customers.find(c => c.id === o.customerId)?.name || 'Consumidor final', fmtT(o.createdAt), fmtT(o.firstSentAt), fmtT(o.paidAt), orderTotal(o)]);
  } else if (kind === 'productos') {
    rows.push(['Pedido', 'Producto', 'Cantidad', 'Estado', 'Valor', 'Agregado por', 'Enviado', 'Listo', 'Entregado', 'Preparó', 'Motivo cancelación']);
    for (const o of r.orders.filter(o => o.createdAt >= from && o.createdAt < to))
      for (const i of o.items) rows.push([o.number, i.name, i.qty, i.status, itemTotal(i), name(i.addedBy), fmtT(i.sentAt), fmtT(i.readyAt), fmtT(i.deliveredAt), name(i.preparedBy), i.cancel?.reason || '']);
  } else if (kind === 'pagos') {
    rows.push(['Fecha', 'Pedido', 'Cajero', 'Terminal', 'Método', 'Tipo', 'Valor', 'Referencia', 'Verificado', 'Estado']);
    for (const p of r.payments.filter(p => p.createdAt >= from && p.createdAt < to)) {
      const o = r.orders.find(x => x.id === p.orderId);
      for (const l of p.lines) rows.push([fmtT(p.createdAt), o?.number, name(p.cashierId), p.terminal, l.methodName, l.kind, l.amount, l.reference, l.verified ? 'sí' : 'no', p.status]);
    }
  } else if (kind === 'caja') {
    rows.push(['Cajero', 'Apertura', 'Cierre', 'Base contada', 'Efectivo esperado', 'Efectivo contado', 'Diferencia', 'Entregó a']);
    for (const s of r.shifts.filter(s => s.closedAt && s.closedAt >= from && s.closedAt < to)) {
      const exp = expectedCash(r, s); const h = r.handovers.find(x => x.id === s.handoverOutId);
      rows.push([name(s.cashierId), fmtT(s.openedAt), fmtT(s.closedAt), s.opening.total, exp, s.closing!.total, s.closing!.total - exp, h ? name(h.toId) : '']);
    }
  } else throw new Error('Reporte no válido');
  return '﻿' + rows.map(r => r.map(csvCell).join(';')).join('\r\n');
}
