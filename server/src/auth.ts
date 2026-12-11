// Autenticación con PIN: hash scrypt con sal por empleado, límite de intentos, sesiones en cookie httpOnly.
import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { permissionsOf, type Permission, type Employee } from '@pos/shared';
import { getDB, mutateGlobal, restaurant, HttpError, audit, mutate, type RestaurantData } from './store.js';

const SESSION_HOURS = Number(process.env.POS_SESSION_HOURS || 14);
const MAX_FAILS = 5;              // intentos seguidos por empleado antes de bloquear
const LOCK_MINUTES = 5;
const IP_MAX_FAILS = 25;          // por dirección IP en 15 minutos
export const COOKIE = 'pos_sid';

export function hashPin(pin: string, salt = crypto.randomBytes(16).toString('base64')) {
  const pinHash = crypto.scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 }).toString('base64');
  return { pinHash, salt };
}
export function validPinFormat(pin: unknown): pin is string { return typeof pin === 'string' && /^\d{4,6}$/.test(pin) }

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('base64url');

export function login(rid: string, employeeId: string, pin: string, terminal: string, ip: string, res: Response) {
  const d = getDB(); const now = Date.now();
  const ipf = d.ipFails[ip];
  if (ipf && ipf.until > now && ipf.n >= IP_MAX_FAILS) throw new HttpError(429, 'IP_LOCKED', 'Demasiados intentos desde este equipo. Espera unos minutos.');
  const r = restaurant(rid);
  const emp = r.employees.find(e => e.id === employeeId);
  const sec = emp && r.secrets[emp.id];
  if (!emp || !sec || !emp.active) throw new HttpError(404, 'NO_EMPLOYEE', 'Empleado no disponible');
  if (sec.lockedUntil > now) {
    const mins = Math.ceil((sec.lockedUntil - now) / 60000);
    throw new HttpError(429, 'LOCKED', `Demasiados intentos. Intenta de nuevo en ${mins} min.`);
  }
  const { pinHash } = hashPin(String(pin), sec.salt);
  const ok = typeof pin === 'string' && crypto.timingSafeEqual(Buffer.from(pinHash), Buffer.from(sec.pinHash));
  if (!ok) {
    mutate(rid, rr => {
      const s = rr.secrets[emp.id]; s.failed++;
      if (s.failed >= MAX_FAILS) { s.lockedUntil = now + LOCK_MINUTES * 60000 * Math.min(4, Math.ceil(s.failed / MAX_FAILS)); }
      audit(rr, null, 'incident.login_failed', 'employee', emp.id, { ip, terminal, failed: s.failed });
    });
    mutateGlobal(g => { const f = g.ipFails[ip]; g.ipFails[ip] = f && f.until > now ? { n: f.n + 1, until: f.until } : { n: 1, until: now + 15 * 60000 } });
    const left = Math.max(0, MAX_FAILS - restaurant(rid).secrets[emp.id].failed);
    throw new HttpError(401, 'BAD_PIN', left > 0 ? `PIN incorrecto. Te quedan ${left} intentos.` : `PIN incorrecto. Acceso bloqueado por ${LOCK_MINUTES} min.`);
  }
  mutate(rid, rr => { rr.secrets[emp.id].failed = 0; rr.secrets[emp.id].lockedUntil = 0; audit(rr, emp.id, 'session.login', 'employee', emp.id, { terminal, ip }) });
  const token = crypto.randomBytes(32).toString('base64url');
  mutateGlobal(g => {
    for (const [k, s] of Object.entries(g.sessions)) if (s.expiresAt < now) delete g.sessions[k];
    g.sessions[sha(token)] = { rid, employeeId: emp.id, createdAt: now, expiresAt: now + SESSION_HOURS * 3600000, terminal, ip };
  });
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: process.env.POS_SECURE_COOKIE === '1', maxAge: SESSION_HOURS * 3600000, path: '/' });
}

export function logout(req: Request, res: Response) {
  const t = readToken(req);
  if (t) mutateGlobal(g => { delete g.sessions[sha(t)] });
  res.clearCookie(COOKIE, { path: '/' });
}

function readToken(req: Request): string | null {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return decodeURIComponent(v.join('='));
  }
  return null;
}

export interface Ctx { rid: string; me: Employee; perms: Set<Permission>; terminal: string; r: RestaurantData }
declare module 'express-serve-static-core' { interface Request { ctx?: Ctx } }

/** Exige sesión válida; el restaurante sale SIEMPRE de la sesión, nunca del navegador. */
export function requireSession(req: Request, _res: Response, next: NextFunction) {
  try {
    const t = readToken(req);
    const s = t ? getDB().sessions[sha(t)] : undefined;
    if (!s || s.expiresAt < Date.now()) throw new HttpError(401, 'NO_SESSION', 'Tu sesión terminó. Ingresa de nuevo con tu PIN.');
    const r = restaurant(s.rid);
    const me = r.employees.find(e => e.id === s.employeeId);
    if (!me || !me.active) throw new HttpError(401, 'NO_SESSION', 'Tu usuario está desactivado.');
    req.ctx = { rid: s.rid, me, perms: new Set(permissionsOf(me)), terminal: String(req.headers['x-terminal'] || s.terminal || 'web').slice(0, 40), r };
    // Protección contra CSRF: toda mutación debe traer la cabecera propia de la app.
    if (req.method !== 'GET' && req.headers['x-pos'] !== '1') throw new HttpError(403, 'CSRF', 'Solicitud no permitida');
    next();
  } catch (e) { next(e) }
}

export function can(ctx: Ctx, p: Permission) { return ctx.perms.has(p) }
export function need(ctx: Ctx, p: Permission) {
  if (!ctx.perms.has(p)) {
    // Se registra después, fuera de la transacción que se va a revertir.
    setImmediate(() => { try { mutate(ctx.rid, r => audit(r, ctx.me.id, 'incident.forbidden', 'permission', p)) } catch { /* sin efecto */ } });
    throw new HttpError(403, 'FORBIDDEN', 'No tienes permiso para esta acción.');
  }
}

/**
 * Autorización en el momento: un administrador escribe su PIN en el equipo del cajero.
 * Se verifica fuera de la transacción de la venta para que los intentos fallidos queden contados aunque la operación no siga.
 */
export function checkApprover(ctx: Ctx, approverId: unknown, pin: unknown, perm: Permission): Employee {
  if (ctx.perms.has(perm)) return ctx.me;
  const r = restaurant(ctx.rid); const now = Date.now();
  const emp = r.employees.find(e => e.id === approverId && e.active);
  const sec = emp && r.secrets[emp.id];
  if (!emp || !sec || !permissionsOf(emp).includes(perm)) throw new HttpError(403, 'NEED_APPROVER', 'Se necesita la autorización de un administrador');
  if (sec.lockedUntil > now) throw new HttpError(429, 'LOCKED', 'El PIN del administrador está bloqueado por intentos fallidos. Intenta más tarde.');
  const { pinHash } = hashPin(String(pin ?? ''), sec.salt);
  if (typeof pin !== 'string' || !crypto.timingSafeEqual(Buffer.from(pinHash), Buffer.from(sec.pinHash))) {
    mutate(ctx.rid, rr => {
      const s = rr.secrets[emp.id]; s.failed++;
      if (s.failed >= MAX_FAILS) s.lockedUntil = now + LOCK_MINUTES * 60000;
      audit(rr, ctx.me.id, 'incident.approval_failed', 'employee', emp.id, { perm, terminal: ctx.terminal });
    });
    throw new HttpError(401, 'BAD_APPROVER_PIN', 'PIN de autorización incorrecto');
  }
  mutate(ctx.rid, rr => { rr.secrets[emp.id].failed = 0 });
  return emp;
}
