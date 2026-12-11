// Punto de entrada para hostings de Node.js (Hostinger, Render, VPS): `node server.js`.
// Ejecuta el servidor TypeScript con tsx y sirve la aplicación web ya compilada (web/dist).
import { register } from 'tsx/esm/api';

register();
const { start } = await import('./server/src/index.ts');
start();
