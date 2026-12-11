import { lightFor, blocksCharge, orderTotal, type Order, type OrderItem, type Light, type Payment, type Thresholds } from '@pos/shared';

/** Minutos desde que se envió el producto a cocina hasta ahora (o hasta que quedó listo). */
export const itemMinutes = (i: OrderItem, now: number) => i.sentAt ? ((i.readyAt || now) - i.sentAt) / 60000 : 0;

/** Semáforo del pedido: el producto más atrasado que sigue en cocina. */
export function kitchenLight(o: Order, now: number): { light: Light; minutes: number; t: Thresholds } | null {
  let worst: { light: Light; minutes: number; t: Thresholds; rank: number } | null = null;
  const rank: Record<Light, number> = { green: 0, yellow: 1, orange: 2, red: 3 };
  for (const i of o.items) {
    if (i.status !== 'sent' && i.status !== 'preparing') continue;
    const m = itemMinutes(i, now); const l = lightFor(m, i.thresholds);
    if (!worst || rank[l] > worst.rank || (rank[l] === worst.rank && m > worst.minutes)) worst = { light: l, minutes: m, t: i.thresholds, rank: rank[l] };
  }
  return worst;
}

export function orderFlags(o: Order, payments: Payment[]) {
  const paid = payments.filter(p => p.orderId === o.id && p.status === 'ok').reduce((a, p) => a + p.amount, 0);
  const total = orderTotal(o);
  const live = o.items.filter(i => i.status !== 'cancelled');
  return {
    total, paid, due: Math.max(0, total - paid),
    pending: o.items.filter(blocksCharge),
    pendingDirect: o.items.filter(i => i.status === 'pending' && i.station === 'direct'),
    inKitchen: o.items.filter(i => i.status === 'sent' || i.status === 'preparing'),
    ready: o.items.filter(i => i.status === 'ready'),
    count: live.reduce((a, i) => a + i.qty, 0),
    empty: live.length === 0,
  };
}
