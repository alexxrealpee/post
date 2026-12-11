import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { load, UPLOAD_DIR, flushSync, startupNotes } from './store.js';
import { api, errorHandler } from './api.js';
import { requireSession } from './auth.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.POS_TRUST_PROXY === '1' ? 1 : false);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; script-src 'self'");
    next();
  });
  app.use('/api', api);
  // Imágenes: solo con sesión del mismo restaurante.
  app.get('/uploads/:rid/:file', requireSession, (req, res) => {
    if (req.ctx!.rid !== req.params.rid || !/^[\w-]+\.(jpg|png|webp)$/.test(req.params.file)) return res.status(404).end();
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(path.join(UPLOAD_DIR, req.params.rid, req.params.file), err => { if (err && !res.headersSent) res.status(404).end() });
  });
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dist = path.resolve(here, '../../web/dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/|uploads\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}

/** Arranca el servidor. Lo usa `npm start` y también server.js (entrada para hostings como Hostinger). */
export function start() {
  load();
  const port = Number(process.env.PORT || 8787);
  const server = createApp().listen(port, () => {
    console.log(`RYYCO POS escuchando en el puerto ${port}`);
    for (const n of startupNotes) console.warn('Aviso:', n);
  });
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { flushSync(); process.exit(0) });
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) start();
