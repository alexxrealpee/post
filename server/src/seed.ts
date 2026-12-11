// Crea un restaurante de demostración para pruebas piloto.
// Los PIN NO están en el repositorio: se pasan por variable de entorno o se generan al azar y se muestran una sola vez.
//   DEMO_PIN=4321 OWNER_PIN=1234 npm run seed:demo
import crypto from 'node:crypto';
import { load, mutate, getDB, flushSync } from './store.js';
import { createRestaurant, addEmployee } from './api.js';
import { loadDemoMenu } from './demo.js';

load();
if (Object.keys(getDB().restaurants).length && !process.argv.includes('--force')) {
  console.log('Ya existe un restaurante en data/db.json. Usa --force para agregar otro de demostración.');
  process.exit(0);
}
const rnd = () => String(crypto.randomInt(0, 10000)).padStart(4, '0');
const demoPin = process.env.DEMO_PIN, ownerPin = process.env.OWNER_PIN || process.env.DEMO_PIN;
const pins: [string, string, string][] = [];

const r = createRestaurant('Asadero RYYCO (demo)');
mutate(r.id, rr => {
  const add = (name: string, role: any, own?: string) => { const pin = own || rnd(); const id = addEmployee(rr, { name, role }, pin); pins.push([name, role, pin]); return id };
  add('Propietario', 'owner', ownerPin);
  add('Administrador', 'admin', demoPin);
  for (const n of ['Alex', 'Angie', 'Diego']) add(n, 'cashier', demoPin);
  for (const n of ['Mesero 1', 'Mesero 2']) add(n, 'waiter', demoPin);
  add('Cocina', 'kitchen', demoPin);

  loadDemoMenu(rr, null);
});
flushSync();
console.log(`\nRestaurante de demostración creado: ${r.settings.name}\n`);
console.log('Usuarios y PIN (guárdalos ahora: no se vuelven a mostrar y en la base solo queda su huella cifrada):');
for (const [n, role, pin] of pins) console.log(`  ${n.padEnd(14)} ${role.padEnd(8)} PIN ${pin}`);
