// Carta de ejemplo de un asadero de pollo, para simular la operación de un restaurante.
// Se puede cargar desde el asistente de primera configuración o desde «Productos y carta».
// Solo agrega lo que falta (por nombre): no duplica ni borra productos existentes.
import type { Product, Station, Ingredient, Unit, Thresholds } from '@pos/shared';
import { uid, audit, type RestaurantData } from './store.js';

export function loadDemoMenu(r: RestaurantData, actorId: string | null) {
  const before = { products: r.products.length, ingredients: r.ingredients.length };

  const cat = (name: string, station: Station, thresholds: Thresholds | null = null) => {
    const ex = r.categories.find(c => c.name.toLowerCase() === name.toLowerCase());
    if (ex) return ex.id;
    const c = { id: uid('cat_'), name, order: r.categories.length, station, thresholds };
    r.categories.push(c); return c.id;
  };
  const ing = (name: string, unit: Unit, stock: number, lowStock: number, cost: number) => {
    const ex = r.ingredients.find(i => i.name.toLowerCase() === name.toLowerCase());
    if (ex) return ex.id;
    const i: Ingredient = { id: uid('in_'), name, unit, stock, lowStock, cost, active: true };
    r.ingredients.push(i); return i.id;
  };
  const P = (categoryId: string, illustration: string, name: string, price: number, desc: string, extra: Partial<Product> = {}) => {
    if (r.products.some(p => p.name.toLowerCase() === name.toLowerCase())) return;
    r.products.push({
      id: uid('pr_'), categoryId, name, desc, price, photo: null, available: true, prepMinutes: null, station: null,
      variants: [], addons: [], isCombo: false, comboItems: '', thresholds: null, ryycoId: null, illustration,
      trackStock: false, stock: 0, lowStock: 5, recipe: [], ...extra,
    });
  };
  const v = (name: string, priceDelta = 0) => ({ id: uid('v_'), name, priceDelta });
  const a = (name: string, price: number) => ({ id: uid('ad_'), name, price });

  // Categorías: lo asado y los acompañamientos van a cocina; bebidas y postres se entregan directo.
  const asados = cat('Pollo asado', 'kitchen', { green: 8, yellow: 15, orange: 22 });
  const combos = cat('Combos', 'kitchen');
  const acomp = cat('Acompañamientos', 'kitchen');
  const bebidas = cat('Bebidas', 'direct', { green: 3, yellow: 6, orange: 10 });
  const postres = cat('Postres', 'direct');

  // Insumos (existencias de un día normal).
  const cuarto = ing('Pollo asado (cuartos)', 'u', 160, 24, 6500);
  const papa = ing('Papa criolla y pastusa', 'g', 30000, 5000, 4);
  const arepa = ing('Arepas', 'u', 120, 20, 500);
  const yuca = ing('Yuca', 'g', 10000, 2000, 4);
  const alas = ing('Alitas', 'u', 120, 24, 1100);
  const pechuga = ing('Pechugas', 'u', 30, 6, 7000);
  const R = (...lines: [string, number][]) => lines.map(([ingredientId, qty]) => ({ ingredientId, qty }));

  const salsas = [a('Salsa de la casa', 0), a('Ají casero', 0), a('Salsa BBQ', 1000), a('Queso gratinado', 2500)];
  P(asados, 'presa', '1/4 de pollo asado', 14000, 'Con papa salada, arepa y salsa de la casa',
    { variants: [v('Pierna-pernil'), v('Pecho-ala', 1000)], addons: salsas, prepMinutes: 8, recipe: R([cuarto, 1], [papa, 200], [arepa, 1]) });
  P(asados, 'presa2', '1/2 pollo asado', 25000, 'Medio pollo con papa salada, arepas y salsas', { addons: salsas, prepMinutes: 10, recipe: R([cuarto, 2], [papa, 350], [arepa, 2]) });
  P(asados, 'balde', 'Pollo asado entero', 46000, 'Pollo entero al carbón con papa, arepas y salsas', { addons: salsas, prepMinutes: 12, recipe: R([cuarto, 4], [papa, 600], [arepa, 4]) });
  P(asados, 'alitas', 'Alitas asadas', 16000, 'Alitas al carbón con salsa BBQ', { variants: [v('x6'), v('x12', 14000)], prepMinutes: 12, recipe: R([alas, 6]) });
  P(asados, 'pechuga', 'Pechuga asada', 19000, 'Pechuga a la brasa con ensalada y papa', { prepMinutes: 14, recipe: R([pechuga, 1], [papa, 200]) });
  P(asados, 'burger', 'Sándwich de pollo asado', 13000, 'Pollo desmechado, queso y vegetales', { prepMinutes: 8 });

  P(combos, 'combo', 'Combo personal', 18000, '1/4 de pollo + papa a la francesa + gaseosa personal',
    { isCombo: true, comboItems: '1/4 de pollo asado, papa a la francesa, gaseosa personal', recipe: R([cuarto, 1], [papa, 250], [arepa, 1]) });
  P(combos, 'familiar', 'Combo familiar', 58000, 'Pollo entero + papa familiar + arepas + gaseosa 1,5 L',
    { isCombo: true, comboItems: 'Pollo asado entero, papa familiar, 4 arepas, gaseosa 1,5 L', prepMinutes: 14, recipe: R([cuarto, 4], [papa, 900], [arepa, 4]) });
  P(combos, 'infantil', 'Combo infantil', 13000, 'Presa pequeña + papas + jugo en caja',
    { isCombo: true, comboItems: 'Presa de pollo, papas a la francesa, jugo en caja', recipe: R([cuarto, 1], [papa, 150]) });
  P(combos, 'papafam', 'Combo pareja', 32000, '1/2 pollo + papa + 2 limonadas',
    { isCombo: true, comboItems: '1/2 pollo asado, papa salada, 2 arepas, 2 limonadas', recipe: R([cuarto, 2], [papa, 350], [arepa, 2]) });

  P(acomp, 'papas', 'Papa a la francesa', 6000, 'Porción grande', { recipe: R([papa, 250]) });
  P(acomp, 'papas', 'Papa salada', 4000, 'Papa criolla y pastusa cocida', { recipe: R([papa, 250]) });
  P(acomp, 'arepa', 'Arepa', 2000, 'Arepa asada', { recipe: R([arepa, 1]) });
  P(acomp, 'papas', 'Yuca frita', 5000, 'Con ají', { recipe: R([yuca, 250]) });
  P(acomp, 'ensalada', 'Ensalada fresca', 4000, 'Repollo, zanahoria y tomate');
  P(acomp, 'salsa', 'Arroz blanco', 3500, 'Porción');
  P(acomp, 'te', 'Consomé de pollo', 3000, 'Taza caliente');

  P(bebidas, 'gaseosa', 'Gaseosa personal', 4000, '400 ml', { trackStock: true, stock: 48, lowStock: 12 });
  P(bebidas, 'litro', 'Gaseosa 1,5 L', 8000, 'Para compartir', { trackStock: true, stock: 18, lowStock: 6 });
  P(bebidas, 'limonada', 'Limonada natural', 5000, '', { station: 'bar' });
  P(bebidas, 'coco', 'Limonada de coco', 7000, '', { station: 'bar' });
  P(bebidas, 'jugo', 'Jugo natural', 6000, 'Mora, maracuyá o lulo', { station: 'bar', variants: [v('En agua'), v('En leche', 1000)] });
  P(bebidas, 'agua', 'Agua', 3000, '600 ml', { trackStock: true, stock: 24, lowStock: 6 });
  P(bebidas, 'gaseosa', 'Cerveza', 5000, 'Nacional, botella', { trackStock: true, stock: 36, lowStock: 12 });

  P(postres, 'helado', 'Arroz con leche', 4500, 'Casero');
  P(postres, 'brownie', 'Brownie con helado', 8000, '', { station: 'kitchen' });

  const added = { products: r.products.length - before.products, ingredients: r.ingredients.length - before.ingredients };
  audit(r, actorId, 'menu.demo_load', 'menu', r.id, added);
  return added;
}
