import type { Settings, Floor, PaymentMethod } from '@pos/shared';
import { uid } from './store.js';

export const DEFAULT_METHODS: Omit<PaymentMethod, 'id'>[] = [
  { name: 'Efectivo', kind: 'cash', active: true, requiresReference: false },
  { name: 'Tarjeta débito', kind: 'debit', active: true, requiresReference: true },
  { name: 'Tarjeta crédito', kind: 'credit', active: true, requiresReference: true },
  { name: 'Nequi', kind: 'wallet', active: true, requiresReference: true },
  { name: 'Daviplata', kind: 'wallet', active: true, requiresReference: true },
  { name: 'Transferencia bancaria', kind: 'transfer', active: true, requiresReference: true },
  { name: 'Otro', kind: 'other', active: false, requiresReference: false },
];

export function defaultSettings(name: string): Settings {
  return {
    name, currency: 'COP', assignedBase: 100000, deliveryFee: 7000,
    thresholds: { green: 10, yellow: 20, orange: 30 },
    paymentMethods: DEFAULT_METHODS.map((m, i) => ({ id: 'pm_' + i + '_' + uid(), ...m })),
    ratingTags: ['Amable', 'Rápido', 'Buena actitud', 'Explicó bien la cuenta', 'Se demoró', 'Poco amable'],
    branch: 'Principal', nit: '', address: '', phone: '', receiptFooter: '¡Gracias por tu visita!',
    // Impuesto al consumo: desactivado hasta que el restaurante lo configure según su régimen.
    tax: { enabled: false, name: 'Impoconsumo', rate: 8, included: true },
  };
}

export function defaultFloor(): Floor {
  return {
    id: uid('f_'), name: 'Piso 1', bg: null, order: 0, items: [
      { id: uid('i_'), type: 'caja', label: 'Caja', x: 14, y: 11 },
      { id: uid('i_'), type: 'cocina', label: 'Cocina', x: 86, y: 12 },
      { id: uid('i_'), type: 'entrada', label: 'Entrada', x: 50, y: 96 },
      ...[[33, 33, 'round', 4], [53, 33, 'round', 4], [72, 36, 'square', 4], [33, 60, 'square', 4], [53, 60, 'round', 2], [74, 62, 'long', 6]]
        .map(([x, y, shape, seats], i) => ({ id: uid('t_'), type: 'mesa' as const, shape: shape as 'round', label: String(i + 1), seats: seats as number, x: x as number, y: y as number })),
    ],
  };
}
