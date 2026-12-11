// Tipos y reglas compartidas entre el servidor y la aplicación web de RYYCO POS.
// La estructura imita colecciones de Firestore para facilitar la migración futura.

export type Role = 'owner' | 'admin' | 'cashier' | 'waiter' | 'kitchen';
export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Propietario', admin: 'Administrador', cashier: 'Cajero', waiter: 'Mesero', kitchen: 'Cocina',
};

export type Permission =
  | 'orders.take'        // tomar pedidos
  | 'orders.charge'      // cobrar (requiere caja abierta propia)
  | 'orders.cancelSent'  // cancelar productos ya enviados a cocina
  | 'kitchen.work'       // marcar en preparación / listo
  | 'cash.operate'       // abrir, cerrar y entregar caja
  | 'cash.audit'         // ver esperado, diferencias y editar arqueos
  | 'payments.void'      // anular pagos y hacer reembolsos
  | 'reports.view'       // dashboard e información financiera
  | 'employees.manage'
  | 'menu.manage'
  | 'floor.manage'
  | 'customers.manage'
  | 'settings.manage'
  | 'debts.authorize'    // autorizar cuentas por cobrar (dejar saldo pendiente)
  | 'discounts.apply'    // aplicar descuentos a una venta
  | 'inventory.manage';  // existencias, entradas y ajustes de inventario

export const ALL_PERMISSIONS: Permission[] = [
  'orders.take', 'orders.charge', 'orders.cancelSent', 'kitchen.work', 'cash.operate', 'cash.audit',
  'payments.void', 'reports.view', 'employees.manage', 'menu.manage', 'floor.manage', 'customers.manage', 'settings.manage',
  'debts.authorize', 'inventory.manage', 'discounts.apply',
];
export const PERMISSION_LABEL: Record<Permission, string> = {
  'orders.take': 'Tomar pedidos', 'orders.charge': 'Cobrar', 'orders.cancelSent': 'Cancelar productos enviados',
  'kitchen.work': 'Trabajar en cocina', 'cash.operate': 'Abrir, cerrar y entregar caja', 'cash.audit': 'Ver arqueos y diferencias',
  'payments.void': 'Anular pagos y reembolsar', 'reports.view': 'Ver reportes y finanzas', 'employees.manage': 'Administrar empleados',
  'menu.manage': 'Administrar la carta', 'floor.manage': 'Organizar el plano', 'customers.manage': 'Administrar clientes',
  'settings.manage': 'Configuración del restaurante', 'debts.authorize': 'Autorizar cuentas por cobrar',
  'inventory.manage': 'Administrar inventario', 'discounts.apply': 'Aplicar descuentos',
};

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: [...ALL_PERMISSIONS],
  admin: ['orders.take', 'orders.charge', 'orders.cancelSent', 'kitchen.work', 'cash.operate', 'cash.audit', 'payments.void',
    'reports.view', 'menu.manage', 'floor.manage', 'customers.manage', 'debts.authorize', 'inventory.manage', 'discounts.apply'],
  cashier: ['orders.take', 'orders.charge', 'cash.operate', 'customers.manage'],
  // El mesero puede buscar y registrar clientes en sus pedidos, pero no administrar la base completa.
  waiter: ['orders.take'],
  kitchen: ['kitchen.work'],
};

export interface Employee {
  id: string; name: string; role: Role; active: boolean; photo: string | null;
  /** Permisos extra o quitados respecto al cargo. */
  grants: Permission[]; revokes: Permission[];
  schedule: { day: number; from: string; to: string }[]; // 0=domingo
  createdAt: number;
}
/** Solo en el servidor: nunca se envía al navegador. */
export interface EmployeeSecret { pinHash: string; salt: string; failed: number; lockedUntil: number }

export function permissionsOf(e: Pick<Employee, 'role' | 'grants' | 'revokes'>): Permission[] {
  const set = new Set<Permission>([...ROLE_PERMISSIONS[e.role], ...(e.grants || [])]);
  for (const p of e.revokes || []) if (e.role !== 'owner') set.delete(p);
  return [...set];
}

export type Station = 'kitchen' | 'bar' | 'direct';
export interface Thresholds { green: number; yellow: number; orange: number } // minutos: >orange = rojo

export interface Category {
  id: string; name: string; order: number; station: Station; thresholds: Thresholds | null;
}
export interface Variant { id: string; name: string; priceDelta: number }
export interface Addon { id: string; name: string; price: number }
export interface Product {
  id: string; categoryId: string; name: string; desc: string; price: number; photo: string | null;
  available: boolean; prepMinutes: number | null; station: Station | null; // null = usa la de la categoría
  variants: Variant[]; addons: Addon[]; isCombo: boolean; comboItems: string; thresholds: Thresholds | null;
  ryycoId: string | null; // para sincronizar con la carta de RYYCO sin duplicar
  illustration?: string;
  /** Inventario por unidad de producto. Si trackStock es falso no se controla. */
  trackStock: boolean; stock: number; lowStock: number;
  /** Receta: insumos que consume cada unidad vendida. */
  recipe: RecipeLine[];
}
export type Unit = 'u' | 'g' | 'kg' | 'ml' | 'l';
export const UNIT_LABEL: Record<Unit, string> = { u: 'unidades', g: 'gramos', kg: 'kilos', ml: 'mililitros', l: 'litros' };
export interface Ingredient { id: string; name: string; unit: Unit; stock: number; lowStock: number; cost: number; active: boolean }
export interface RecipeLine { ingredientId: string; qty: number }
/** Cuántas unidades de un producto alcanzan con los insumos disponibles (Infinity si no tiene receta). */
export function recipeCapacity(p: Pick<Product, 'recipe'>, ingredients: Pick<Ingredient, 'id' | 'stock'>[], reserved: Record<string, number> = {}) {
  let cap = Infinity;
  for (const l of p.recipe || []) {
    const ing = ingredients.find(x => x.id === l.ingredientId); if (!ing || l.qty <= 0) continue;
    cap = Math.min(cap, Math.floor(((ing.stock - (reserved[ing.id] || 0)) + 1e-9) / l.qty));
  }
  return Math.max(0, cap);
}
export type StockReason = 'sale' | 'cancel_return' | 'waste' | 'entry' | 'adjust';
export const STOCK_REASON_LABEL: Record<StockReason, string> = {
  sale: 'Venta', cancel_return: 'Devuelto por cancelación', waste: 'Pérdida', entry: 'Entrada', adjust: 'Ajuste',
};
export interface StockMove { id: string; productId: string; target?: 'product' | 'ingredient'; name: string; qty: number; after: number; reason: StockReason; orderId: string | null; note: string; by: string; at: number }

export interface FloorItem {
  id: string; type: 'mesa' | 'caja' | 'cocina' | 'bano' | 'entrada' | 'escalera';
  shape?: 'round' | 'square' | 'long'; label: string; seats?: number; x: number; y: number;
}
export interface Floor { id: string; name: string; bg: string | null; items: FloorItem[]; order: number }

export type DocType = 'CC' | 'CE' | 'NIT' | 'TI' | 'PAS' | 'PPT';
export const DOC_TYPE_LABEL: Record<DocType, string> = { CC: 'Cédula de ciudadanía', CE: 'Cédula de extranjería', NIT: 'NIT', TI: 'Tarjeta de identidad', PAS: 'Pasaporte', PPT: 'Permiso de protección temporal' };
export interface Customer {
  id: string; name: string; phone: string; address: string; reference: string; notes: string;
  docType: DocType | ''; docNumber: string;
  createdAt: number; createdBy: string; ryycoId: string | null;
}
/** Comprobante: simple (consumidor final) o con datos del cliente (exige identificación). */
export type ReceiptType = 'simple' | 'nominal';
export const RECEIPT_LABEL: Record<ReceiptType, string> = { simple: 'Comprobante simple', nominal: 'Comprobante con datos del cliente' };
export const normDoc = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 20);

export type OrderType = 'table' | 'takeaway' | 'delivery' | 'counter';
export const ORDER_TYPE_LABEL: Record<OrderType, string> = {
  table: 'Mesa', takeaway: 'Para llevar', delivery: 'Domicilio', counter: 'Mostrador',
};
export type ItemStatus = 'pending' | 'sent' | 'preparing' | 'ready' | 'delivered' | 'cancelled';
export const ITEM_STATUS_LABEL: Record<ItemStatus, string> = {
  pending: 'Pendiente de envío', sent: 'Enviado a cocina', preparing: 'En preparación', ready: 'Listo',
  delivered: 'Entregado', cancelled: 'Cancelado',
};
export interface OrderItem {
  id: string; productId: string; name: string; unitPrice: number; qty: number;
  variant: string | null; addons: { name: string; price: number }[]; note: string;
  station: Station; status: ItemStatus; ticketId: string | null;
  addedBy: string; addedAt: number; sentAt: number | null; startedAt: number | null; readyAt: number | null;
  deliveredAt: number | null; preparedBy: string | null;
  cancel: { by: string; at: number; reason: string } | null;
  thresholds: Thresholds;
  /** Ya descontó inventario (una sola vez por producto vendido). */
  stockApplied?: boolean;
}
export interface Ticket {
  id: string; seq: number; orderId: string; kind: 'initial' | 'additional' | 'cancel';
  itemIds: string[]; createdAt: number; createdBy: string; reason?: string;
  /** Para cancelaciones: cuántas unidades se cancelaron de cada producto. */
  cancelled?: { name: string; qty: number }[];
  ackAt: number | null;
}
export type DeliveryStatus = 'pending' | 'preparing' | 'on_the_way' | 'delivered' | 'failed';
export const DELIVERY_STATUS_LABEL: Record<DeliveryStatus, string> = {
  pending: 'Pendiente', preparing: 'Preparando', on_the_way: 'En camino', delivered: 'Entregado', failed: 'No entregado',
};
/** División de la cuenta. Cada parte es una cuenta independiente dentro del mismo pedido. */
export type SplitMode = 'equal' | 'items' | 'custom';
export const SPLIT_MODE_LABEL: Record<SplitMode, string> = { equal: 'Partes iguales', items: 'Por productos', custom: 'Valores personalizados' };
export interface SplitPart { id: string; label: string; amount: number; items: { itemId: string; name: string; units: number; amount: number }[] }
export interface Split { mode: SplitMode; base: number; parts: SplitPart[]; at: number; by: string }
export type OrderStatus = 'open' | 'paid' | 'cancelled' | 'credit';
export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = { open: 'Abierto', paid: 'Pagado', cancelled: 'Anulado', credit: 'Cerrado con saldo por cobrar' };
export interface Order {
  id: string; number: number; type: OrderType; status: OrderStatus;
  floorId: string | null; tableId: string | null; waiterId: string | null; customerId: string | null;
  createdAt: number; createdBy: string; firstSentAt: number | null; servedAt: number | null; paidAt: number | null;
  pickupAt: number | null;
  delivery: { address: string; reference: string; phone: string; fee: number; status: DeliveryStatus; courier: string } | null;
  items: OrderItem[]; note: string;
  receiptType?: ReceiptType; split?: Split | null; quick?: boolean;
  discount?: Discount | null;
  /** Impuesto vigente al crear el pedido (si el restaurante lo tiene activo). */
  tax?: TaxConfig | null;
  /** Código para verificar el comprobante con el QR, sin datos personales. */
  receiptToken?: string;
  /** Trazabilidad de impresiones y descargas del comprobante. */
  prints?: { at: number; by: string; action: 'print' | 'download'; terminal: string }[];
}
export interface Discount { kind: 'percent' | 'amount'; value: number; reason: string; by: string; approvedBy: string; at: number }
export interface TaxConfig { enabled: boolean; name: string; rate: number; included: boolean }
/** Venta en espera: se suspende para atender a otro cliente y se recupera después (desde cualquier caja). */
export interface HeldSale { id: string; label: string; items: { productId: string; qty: number; variantId?: string; addonIds: string[]; note: string }[]; total: number; customer: unknown; receiptType: ReceiptType; by: string; terminal: string; at: number }

export type PaymentKind = 'cash' | 'debit' | 'credit' | 'wallet' | 'transfer' | 'other';
export interface PaymentMethod { id: string; name: string; kind: PaymentKind; active: boolean; requiresReference: boolean }
export interface PaymentLine { methodId: string; methodName: string; kind: PaymentKind; amount: number; reference: string; verified: boolean }
export interface Payment {
  id: string; orderId: string; shiftId: string; cashierId: string; terminal: string; createdAt: number;
  amount: number; lines: PaymentLine[]; cashReceived: number; change: number;
  status: 'ok' | 'voided'; voided: { by: string; at: number; reason: string } | null;
  splitLabel: string; idempotencyKey: string;
  /** Parte de la cuenta dividida que paga, o cuenta por cobrar que abona. */
  partId?: string | null; receivableId?: string | null;
}
/** Cuenta por cobrar: saldo que un administrador autorizó dejar pendiente. No es dinero en caja. */
export interface Receivable {
  id: string; orderId: string; orderNumber: number; customerId: string; amount: number; reason: string;
  requestedBy: string; authorizedBy: string; at: number; status: 'open' | 'paid'; paidAt: number | null;
}
export interface Refund {
  id: string; paymentId: string; orderId: string; amount: number; methodId: string; kind: PaymentKind;
  reason: string; by: string; at: number; shiftId: string | null;
}

export type Counts = Record<string, number>;
export const DENOMINATIONS: { key: string; value: number; kind: 'billete' | 'moneda' }[] = [
  { key: 'b100000', value: 100000, kind: 'billete' }, { key: 'b50000', value: 50000, kind: 'billete' },
  { key: 'b20000', value: 20000, kind: 'billete' }, { key: 'b10000', value: 10000, kind: 'billete' },
  { key: 'b5000', value: 5000, kind: 'billete' }, { key: 'b2000', value: 2000, kind: 'billete' },
  { key: 'b1000', value: 1000, kind: 'billete' }, { key: 'm1000', value: 1000, kind: 'moneda' },
  { key: 'm500', value: 500, kind: 'moneda' }, { key: 'm200', value: 200, kind: 'moneda' },
  { key: 'm100', value: 100, kind: 'moneda' }, { key: 'm50', value: 50, kind: 'moneda' },
];
export function countTotal(c: Counts | null | undefined): number {
  if (!c) return 0;
  return DENOMINATIONS.reduce((a, d) => a + Math.max(0, Math.floor(+c[d.key] || 0)) * d.value, 0);
}

/** Arqueo: el cajero solo ve que fue registrado. El detalle completo es para cash.audit. */
export interface CashCount { counts: Counts; total: number; at: number; by: string; edits: { by: string; at: number; reason: string; before: Counts }[] }
export interface Shift {
  id: string; cashierId: string; terminal: string; openedAt: number; closedAt: number | null;
  assignedBase: number; opening: CashCount; closing: CashCount | null;
  receivedHandoverId: string | null; handoverOutId: string | null;
  /** Calculados por el servidor; nunca viajan al cajero. */
  expectedCash?: number; diff?: number;
}
export interface Handover {
  id: string; fromShiftId: string; fromId: string; toId: string; at: number;
  outgoing: CashCount; incoming: CashCount | null; incomingShiftId: string | null;
}

export interface Rating { id: string; orderId: string; cashierId: string; stars: number; tags: string[]; comment: string; at: number }
export interface AuditEntry { id: string; at: number; actorId: string | null; action: string; entity: string; entityId: string; data?: unknown }
export interface Notification { id: string; at: number; toEmployeeId: string | null; toRole: Role | null; kind: string; text: string; orderId: string | null; readBy: string[] }

export interface Settings {
  name: string; currency: 'COP'; assignedBase: number; thresholds: Thresholds; deliveryFee: number;
  paymentMethods: PaymentMethod[]; ratingTags: string[];
  /** Sucursal y datos que identifican al restaurante en el comprobante. */
  branch: string; nit: string; address: string; phone: string; receiptFooter: string;
  tax: TaxConfig;
}

/** Estado que el servidor envía al navegador según el rol (ya filtrado). */
export interface ClientState {
  rev: number; restaurantId: string; me: Employee & { permissions: Permission[] };
  settings: Settings; employees: Employee[]; floors: Floor[]; categories: Category[]; products: Product[];
  customers: Customer[]; orders: Order[]; tickets: Ticket[]; payments: Payment[]; refunds: Refund[];
  /** Turno abierto del usuario (sin esperado ni diferencias si no tiene cash.audit). */
  myShift: Shift | null; openShifts: { id: string; cashierId: string; openedAt: number }[];
  pendingHandoverForMe: { id: string; fromId: string; at: number } | null;
  shifts: Shift[]; handovers: Handover[]; // vacíos salvo cash.audit
  ratings: Rating[]; notifications: Notification[];
  receivables: Receivable[]; stockMoves: StockMove[];
  ingredients: Ingredient[]; heldSales: HeldSale[];
}

// ---------- utilidades ----------
export const money = (v: number) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(Math.round(v || 0));
export function itemTotal(i: Pick<OrderItem, 'unitPrice' | 'qty' | 'addons'>) {
  return (i.unitPrice + (i.addons || []).reduce((a, x) => a + x.price, 0)) * i.qty;
}
/** Subtotal, descuento, impuesto (incluido o adicional), domicilio y total de un pedido. */
export function orderBreakdown(o: Pick<Order, 'items' | 'delivery'> & { discount?: Discount | null; tax?: TaxConfig | null }) {
  const subtotal = o.items.filter(i => i.status !== 'cancelled').reduce((a, i) => a + itemTotal(i), 0);
  const d = o.discount;
  const discount = !d ? 0 : Math.min(subtotal, d.kind === 'percent' ? Math.round((subtotal * d.value) / 100) : d.value);
  const net = subtotal - discount;
  const t = o.tax && o.tax.enabled && o.tax.rate > 0 ? o.tax : null;
  const tax = !t ? 0 : t.included ? Math.round((net * t.rate) / (100 + t.rate)) : Math.round((net * t.rate) / 100);
  const fee = o.delivery?.fee || 0;
  return { subtotal, discount, net, tax, taxName: t?.name || '', taxRate: t?.rate || 0, taxIncluded: !!t?.included, fee, total: net + (t && !t.included ? tax : 0) + fee };
}
export function orderTotal(o: Pick<Order, 'items' | 'delivery'> & { discount?: Discount | null; tax?: TaxConfig | null }) {
  return orderBreakdown(o).total;
}
export type Light = 'green' | 'yellow' | 'orange' | 'red';
export const LIGHT_LABEL: Record<Light, string> = { green: 'A tiempo', yellow: 'Atención', orange: 'Demorado', red: 'Crítico' };
export function lightFor(minutes: number, t: Thresholds): Light {
  if (minutes < t.green) return 'green';
  if (minutes < t.yellow) return 'yellow';
  if (minutes < t.orange) return 'orange';
  return 'red';
}
/** Un producto bloquea el cobro si va a cocina/bar y no se ha enviado. */
export function blocksCharge(i: Pick<OrderItem, 'status' | 'station'>) { return i.status === 'pending' && i.station !== 'direct' }

/** Saldo de cada parte de una cuenta dividida y lo que no quedó asignado. */
export function splitStatus(o: Pick<Order, 'split' | 'items' | 'delivery' | 'id' | 'discount' | 'tax'>, payments: Pick<Payment, 'orderId' | 'status' | 'amount' | 'partId' | 'lines'>[]) {
  const ok = payments.filter(p => p.orderId === o.id && p.status === 'ok');
  const total = orderTotal(o), paid = ok.reduce((a, p) => a + p.amount, 0);
  const parts = (o.split?.parts || []).map(pt => {
    const ps = ok.filter(p => p.partId === pt.id);
    const pp = ps.reduce((a, p) => a + p.amount, 0);
    const status: 'pending' | 'partial' | 'paid' = pp <= 0 ? 'pending' : pp >= pt.amount ? 'paid' : 'partial';
    return { ...pt, paid: pp, due: Math.max(0, pt.amount - pp), status, methods: [...new Set(ps.flatMap(p => p.lines.map(l => l.methodName)))] };
  });
  const due = Math.max(0, total - paid);
  const unassigned = Math.max(0, due - parts.reduce((a, p) => a + p.due, 0));
  return { total, paid, due, parts, unassigned, donePeople: parts.filter(p => p.status === 'paid').length };
}
export const PART_STATUS_LABEL = { pending: 'Pendiente', partial: 'Pago parcial', paid: 'Pagado' } as const;
