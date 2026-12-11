// Arma el estado que recibe cada navegador, filtrado por permisos EN EL SERVIDOR.
// Un cajero nunca recibe el efectivo esperado, las diferencias ni los conteos de otros.
import { permissionsOf, type ClientState, type Shift, type Handover } from '@pos/shared';
import type { RestaurantData } from './store.js';
import type { Ctx } from './auth.js';
import { expectedCash, myOpenShift } from './logic.js';

const RECENT_MS = 16 * 3600000;

export function buildState(r: RestaurantData, ctx: Ctx): ClientState {
  const p = ctx.perms, now = Date.now();
  const audit = p.has('cash.audit');
  const seeDebts = p.has('orders.charge') || p.has('debts.authorize') || p.has('reports.view');
  const receivables = seeDebts ? r.receivables.filter(x => x.status === 'open' || (x.paidAt || 0) > now - 30 * 86400000) : [];
  const recvOrders = new Set(receivables.map(x => x.orderId));
  const orders = r.orders.filter(o => o.status === 'open' || (o.paidAt || o.createdAt) > now - RECENT_MS || recvOrders.has(o.id));
  const ids = new Set(orders.map(o => o.id));
  const mine = myOpenShift(r, ctx.me.id);
  const fullShift = (s: Shift): Shift => ({ ...s, expectedCash: expectedCash(r, s), diff: s.closing ? s.closing.total - expectedCash(r, s) : undefined });
  const ho = r.handovers.find(h => h.toId === ctx.me.id && !h.incoming);
  const staffSafe = p.has('employees.manage');
  // Sin permisos de caja o reportes, solo los clientes de pedidos abiertos.
  const custIds = new Set([...orders.filter(o => seeDebts || o.status === 'open').map(o => o.customerId), ...receivables.map(x => x.customerId)].filter(Boolean) as string[]);
  return {
    rev: r.rev, restaurantId: r.id,
    me: { ...ctx.me, permissions: [...p] },
    settings: r.settings,
    employees: r.employees.map(e => staffSafe ? e : { ...e, schedule: [], grants: [], revokes: [] }),
    floors: r.floors, categories: r.categories, products: r.products,
    // Solo los clientes que aparecen en pedidos visibles o cuentas por cobrar. La base completa se consulta por búsqueda.
    customers: r.customers.filter(c => custIds.has(c.id)),
    orders, tickets: r.tickets.filter(t => ids.has(t.orderId)),
    payments: p.has('orders.charge') || p.has('reports.view') ? r.payments.filter(x => ids.has(x.orderId)) : [],
    refunds: p.has('reports.view') ? r.refunds.filter(x => ids.has(x.orderId)) : [],
    // Turno propio: solo saber que está abierto y desde cuándo. Sin conteos, sin esperado, sin diferencias.
    myShift: mine ? { id: mine.id, cashierId: mine.cashierId, terminal: mine.terminal, openedAt: mine.openedAt, closedAt: null, assignedBase: 0, opening: { counts: {}, total: 0, at: mine.opening.at, by: mine.cashierId, edits: [] }, closing: null, receivedHandoverId: null, handoverOutId: null } : null,
    openShifts: r.shifts.filter(s => !s.closedAt).map(s => ({ id: s.id, cashierId: s.cashierId, openedAt: s.openedAt })),
    pendingHandoverForMe: ho ? { id: ho.id, fromId: ho.fromId, at: ho.at } : null, // sin valores ni billetes
    shifts: audit ? r.shifts.slice(-300).map(fullShift) : [],
    handovers: audit ? r.handovers.slice(-300) as Handover[] : [],
    ratings: p.has('reports.view') ? r.ratings.filter(x => x.at > now - 30 * 86400000) : [],
    receivables,
    // Insumos: nombre y existencias, para mostrar qué productos alcanzan. El costo solo lo ve inventario.
    ingredients: r.ingredients.map(i => (p.has('inventory.manage') ? i : { ...i, cost: 0 })),
    heldSales: p.has('orders.charge') ? r.held : [],
    stockMoves: p.has('inventory.manage') ? r.stockMoves.slice(-200) : [],
    notifications: r.notifications.filter(n => n.at > now - 12 * 3600000 && (n.toEmployeeId === ctx.me.id || (n.toRole && (n.toRole === ctx.me.role || (n.toRole === 'cashier' && p.has('orders.charge')) || (n.toRole === 'kitchen' && p.has('kitchen.work')) || (n.toRole === 'owner' && (p.has('reports.view') || p.has('inventory.manage'))))))),
  };
}
export { permissionsOf };
