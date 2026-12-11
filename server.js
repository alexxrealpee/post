// Punto de entrada para hostings de Node.js (Hostinger, Render, VPS): `node server.js`.
// Está en CommonJS y sin await de nivel superior porque algunos hostings (LiteSpeed/Passenger)
// cargan el archivo de entrada con require(). El servidor (TypeScript, ESM) se carga con import().
console.log(`RYYCO POS: iniciando con Node ${process.version} en ${process.cwd()}`);
process.on('uncaughtException', e => { console.error('Error no controlado:', e); });
process.on('unhandledRejection', e => { console.error('Promesa rechazada:', e); });

(async () => {
  const { register } = await import('tsx/esm/api');
  register();
  const { start } = await import('./server/src/index.ts');
  start();
})().catch(e => { console.error('No se pudo iniciar RYYCO POS:', e); process.exit(1); });
