// Crea un restaurante de demostración para pruebas piloto.
// Los PIN NO están en el repositorio: se pasan por variable de entorno o se generan al azar y se muestran una sola vez.
//   DEMO_PIN=4321 OWNER_PIN=1234 npm run seed:demo
import crypto from 'node:crypto';
import { load, mutate, getDB, uid, flushSync } from './store.js';
import { createRestaurant, addEmployee } from './api.js';
import type { Product, Station } from '@pos/shared';

load();
if (Object.keys(getDB().restaurants).length && !process.argv.includes('--force')) {
  console.log('Ya existe un restaurante en data/db.json. Usa --force para agregar otro de demostración.');
  process.exit(0);
}
const rnd = () => String(crypto.randomInt(0, 10000)).padStart(4, '0');
const demoPin = process.env.DEMO_PIN, ownerPin = process.env.OWNER_PIN || process.env.DEMO_PIN;
const pins: [string, string, string][] = [];

const r = createRestaurant('Pollo Crocante (demo)');
mutate(r.id, rr => {
  const add = (name: string, role: any, own?: string) => { const pin = own || rnd(); const id = addEmployee(rr, { name, role }, pin); pins.push([name, role, pin]); return id };
  add('Propietario', 'owner', ownerPin);
  add('Administrador', 'admin', demoPin);
  for (const n of ['Alex', 'Angie', 'Diego']) add(n, 'cashier', demoPin);
  for (const n of ['Mesero 1', 'Mesero 2']) add(n, 'waiter', demoPin);
  add('Cocina', 'kitchen', demoPin);

  const cat = (name: string, station: Station) => { const c = { id: uid('cat_'), name, order: rr.categories.length, station, thresholds: null }; rr.categories.push(c); return c.id };
  const pollo = cat('Pollo', 'kitchen'), combos = cat('Combos', 'kitchen'), adic = cat('Adicionales', 'kitchen'), beb = cat('Bebidas', 'direct'), post = cat('Postres', 'direct');
  rr.categories.find(c => c.id === beb)!.thresholds = { green: 3, yellow: 6, orange: 10 };
  const P = (categoryId: string, illustration: string, name: string, price: number, desc = '', extra: Partial<Product> = {}) => rr.products.push({
    id: uid('pr_'), categoryId, name, desc, price, photo: null, available: true, prepMinutes: null, station: null,
    variants: [], addons: [], isCombo: false, comboItems: '', thresholds: null, ryycoId: null, illustration, trackStock: false, stock: 0, lowStock: 5, recipe: [], ...extra,
  });
  const salsas = [{ id: uid('ad_'), name: 'Salsa BBQ extra', price: 1500 }, { id: uid('ad_'), name: 'Queso gratinado', price: 3000 }];
  P(pollo, 'presa2', 'Pollo apanado 2 presas', 16900, 'Pierna y contramuslo crocantes', { addons: salsas, prepMinutes: 12 });
  P(pollo, 'presa4', 'Pollo apanado 4 presas', 29900, 'Para compartir', { addons: salsas, prepMinutes: 15 });
  P(pollo, 'balde', 'Balde 8 presas', 54900, 'Pollo apanado entero', { prepMinutes: 20, thresholds: { green: 15, yellow: 25, orange: 35 } });
  P(pollo, 'alitas', 'Alitas BBQ', 18900, 'Bañadas en salsa BBQ con ajonjolí', { variants: [{ id: uid('v_'), name: 'x6', priceDelta: 0 }, { id: uid('v_'), name: 'x12', priceDelta: 15000 }] });
  P(pollo, 'nuggets', 'Nuggets x8', 14900, 'Con salsa de la casa');
  P(pollo, 'pechuga', 'Pechuga a la plancha', 19900, 'Con ensalada fresca');
  P(pollo, 'burger', 'Hamburguesa de pollo', 17900, 'Filete apanado, queso y lechuga', { addons: salsas });
  P(combos, 'combo', 'Combo personal', 21900, '2 presas + papas + gaseosa', { isCombo: true, comboItems: '2 presas, papas a la francesa, gaseosa personal' });
  P(combos, 'familiar', 'Combo familiar', 72900, '8 presas + papas familiares + gaseosa 1,5 L', { isCombo: true, comboItems: '8 presas, papas familiares, gaseosa 1,5 L', prepMinutes: 22 });
  P(combos, 'infantil', 'Combo infantil', 15900, 'Nuggets + papas + jugo en caja', { isCombo: true, comboItems: 'Nuggets x4, papas, jugo en caja' });
  P(adic, 'papas', 'Papas a la francesa', 6900); P(adic, 'arepa', 'Arepa', 2500); P(adic, 'ensalada', 'Ensalada de repollo', 4500);
  P(beb, 'gaseosa', 'Gaseosa personal', 4500, '', { trackStock: true, stock: 48, lowStock: 12 }); P(beb, 'litro', 'Gaseosa 1,5 L', 8900, '', { trackStock: true, stock: 18, lowStock: 6 });
  P(beb, 'limonada', 'Limonada natural', 6500, '', { station: 'bar' }); P(beb, 'jugo', 'Jugo natural', 6900, 'Mango, mora o maracuyá', { station: 'bar', variants: [{ id: uid('v_'), name: 'En agua', priceDelta: 0 }, { id: uid('v_'), name: 'En leche', priceDelta: 1000 }] });
  P(beb, 'agua', 'Agua', 3500, '', { trackStock: true, stock: 30, lowStock: 8 });
  P(post, 'helado', 'Helado de vainilla', 4900);
  // Insumos y recetas de ejemplo: cada venta descuenta los insumos de su receta.
  const ING = (name: string, unit: 'u' | 'g', stock: number, lowStock: number, cost: number) => { const i = { id: uid('in_'), name, unit, stock, lowStock, cost, active: true }; rr.ingredients.push(i); return i.id };
  const presa = ING('Presas de pollo', 'u', 200, 30, 3500), papa = ING('Papa precocida', 'g', 25000, 4000, 9), ala = ING('Alitas', 'u', 120, 24, 1200);
  const rec = (name: string, lines: [string, number][]) => { const p = rr.products.find(x => x.name === name); if (p) p.recipe = lines.map(([ingredientId, qty]) => ({ ingredientId, qty })) };
  rec('Pollo apanado 2 presas', [[presa, 2]]); rec('Pollo apanado 4 presas', [[presa, 4]]); rec('Balde 8 presas', [[presa, 8]]);
  rec('Alitas BBQ', [[ala, 6]]); rec('Combo personal', [[presa, 2], [papa, 150]]); rec('Combo familiar', [[presa, 8], [papa, 600]]);
  rec('Papas a la francesa', [[papa, 200]]); P(post, 'brownie', 'Brownie con helado', 8900, '', { station: 'kitchen' });
});
flushSync();
console.log(`\nRestaurante de demostración creado: ${r.settings.name}\n`);
console.log('Usuarios y PIN (guárdalos ahora: no se vuelven a mostrar y en la base solo queda su huella cifrada):');
for (const [n, role, pin] of pins) console.log(`  ${n.padEnd(14)} ${role.padEnd(8)} PIN ${pin}`);
