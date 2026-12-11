// Punto de entrada para hostings de Node.js (Hostinger, Render, VPS): `node server.js`.
// Ejecuta el servidor TypeScript con tsx y sirve la aplicación web ya compilada (web/dist).
import { register } from 'tsx/esm/api';

register();
console.log(`RYYCO POS: iniciando con Node ${process.version} en ${process.cwd()}`);
process.on('uncaughtException', e => { console.error('Error no controlado:', e); process.exit(1) });
const { start } = await import('./server/src/index.ts');
start();
