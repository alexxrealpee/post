// Base de datos JSON del MVP.
// - Un solo archivo (data/db.json) con los datos separados por restaurante.
// - Escritura atómica: se escribe un temporal, se sincroniza al disco y se renombra.
// - Todas las mutaciones corren completas dentro de mutate() sin esperas (Node es de un solo hilo),
//   así que cada operación es atómica y dos solicitudes simultáneas no se mezclan.
// - Copias de seguridad por hora (se conservan las últimas 48) y recuperación si el archivo se daña.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  Settings, Employee, EmployeeSecret, Floor, Category, Product, Customer, Order, Ticket, Payment, Refund,
  Shift, Handover, Rating, AuditEntry, Notification, Receivable, StockMove, Ingredient, HeldSale,
} from '@pos/shared';

export interface RestaurantData {
  id: string; createdAt: number; rev: number;
  settings: Settings;
  employees: Employee[]; secrets: Record<string, EmployeeSecret>;
  floors: Floor[]; categories: Category[]; products: Product[]; customers: Customer[];
  orders: Order[]; tickets: Ticket[]; payments: Payment[]; refunds: Refund[];
  shifts: Shift[]; handovers: Handover[]; ratings: Rating[];
  audit: AuditEntry[]; notifications: Notification[];
  receivables: Receivable[]; stockMoves: StockMove[];
  ingredients: Ingredient[]; held: HeldSale[];
  seq: { order: number; ticket: number };
  idem: Record<string, { paymentId: string; at: number }>;
}
export interface Session { rid: string; employeeId: string; createdAt: number; expiresAt: number; terminal: string; ip: string }
export interface DB { version: 1; restaurants: Record<string, RestaurantData>; sessions: Record<string, Session>; ipFails: Record<string, { n: number; until: number }> }

/**
 * Carpeta de datos. Si la de POS_DATA_DIR no se puede crear o escribir (ruta mal escrita, sin permisos),
 * se usa ./data y queda un aviso en el registro, en vez de que el servidor no arranque.
 */
function pickDataDir() {
  const wanted = path.resolve(process.env.POS_DATA_DIR || path.join(process.cwd(), 'data'));
  try { fs.mkdirSync(wanted, { recursive: true }); fs.accessSync(wanted, fs.constants.W_OK); return wanted }
  catch (e: any) {
    const fallback = path.resolve(process.cwd(), 'data');
    console.warn(`Aviso: no se pudo usar POS_DATA_DIR=${wanted} (${e?.code || e}). Se usa ${fallback}.`);
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}
export const DATA_DIR = pickDataDir();
const DB_FILE = path.join(DATA_DIR, 'db.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

export const uid = (p = '') => p + crypto.randomBytes(9).toString('base64url');

function empty(): DB { return { version: 1, restaurants: {}, sessions: {}, ipFails: {} } }

function readJson(file: string): DB | null {
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return d && d.version === 1 ? d : null } catch { return null }
}

let db: DB = empty();
let dirty = false; let timer: NodeJS.Timeout | null = null;
export const startupNotes: string[] = [];

/** Completa campos nuevos en datos guardados por versiones anteriores, sin perder nada. */
export const receiptToken = () => crypto.randomBytes(12).toString('base64url');
export function normalize(r: RestaurantData) {
  r.receivables ||= []; r.stockMoves ||= []; r.ingredients ||= []; r.held ||= [];
  const st = r.settings as any;
  st.branch ??= 'Principal'; st.nit ??= ''; st.address ??= ''; st.phone ??= ''; st.receiptFooter ??= '¡Gracias por tu visita!';
  st.tax ??= { enabled: false, name: 'Impoconsumo', rate: 8, included: true };
  for (const p of r.products) { p.trackStock ??= false; p.stock ??= 0; p.lowStock ??= 5; p.recipe ??= [] }
  for (const o of r.orders) { o.receiptToken ??= receiptToken(); o.prints ??= []; o.discount ??= null; o.tax ??= null }
  for (const c of r.customers) { c.docType ??= ''; c.docNumber ??= '' }
  for (const o of r.orders) { o.receiptType ??= 'simple'; o.split ??= null }
  for (const p of r.payments) { p.partId ??= null; p.receivableId ??= null }
  return r;
}

export function load() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true }); fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) { db = empty(); flushNow(); return }
  const d = readJson(DB_FILE);
  if (d) { db = d; Object.values(db.restaurants).forEach(normalize); return }
  // Archivo dañado: se recupera la copia de seguridad más reciente que se pueda leer.
  const backups = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.json')).sort().reverse();
  for (const b of backups) {
    const r = readJson(path.join(BACKUP_DIR, b));
    if (r) {
      fs.copyFileSync(DB_FILE, path.join(DATA_DIR, `db.damaged-${Date.now()}.json`));
      db = r; Object.values(db.restaurants).forEach(normalize); startupNotes.push(`db.json estaba dañado; se recuperó la copia ${b}`); flushNow();
      for (const rest of Object.values(db.restaurants)) audit(rest, null, 'incident.db_recovered', 'db', b);
      return;
    }
  }
  throw new Error('db.json está dañado y no hay copias de seguridad legibles. Revisa la carpeta data/.');
}

function flushNow() {
  const tmp = DB_FILE + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  fs.writeSync(fd, JSON.stringify(db));
  fs.fsyncSync(fd); fs.closeSync(fd);
  fs.renameSync(tmp, DB_FILE);
  dirty = false;
  backupIfDue();
}
let lastBackupHour = '';
function backupIfDue() {
  const hour = new Date().toISOString().slice(0, 13).replace(/[-:T]/g, '');
  if (hour === lastBackupHour) return;
  lastBackupHour = hour;
  try {
    fs.copyFileSync(DB_FILE, path.join(BACKUP_DIR, `db-${hour}.json`));
    const all = fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith('db-')).sort();
    for (const f of all.slice(0, Math.max(0, all.length - 48))) fs.unlinkSync(path.join(BACKUP_DIR, f));
  } catch { /* la copia de seguridad no debe tumbar el servidor */ }
}
function scheduleSave() {
  dirty = true;
  if (timer) return;
  timer = setTimeout(() => { timer = null; if (dirty) flushNow() }, 40);
}
export function flushSync() { if (timer) { clearTimeout(timer); timer = null } if (dirty) flushNow() }
process.on('exit', flushSync);

export function getDB() { return db }
export function restaurant(rid: string): RestaurantData {
  const r = db.restaurants[rid];
  if (!r) throw new HttpError(404, 'NO_RESTAURANT', 'Restaurante no encontrado');
  return r;
}

type Listener = (rid: string, rev: number) => void;
const listeners = new Set<Listener>();
export function onChange(l: Listener) { listeners.add(l); return () => listeners.delete(l) }

/** Ejecuta una mutación atómica sobre un restaurante, guarda y avisa a los clientes conectados. */
export function mutate<T>(rid: string, fn: (r: RestaurantData) => T): T {
  const r = restaurant(rid);
  const snapshot = JSON.stringify(r); // si algo falla a mitad de camino se deshace todo
  try {
    const out = fn(r);
    r.rev++;
    scheduleSave();
    for (const l of listeners) l(rid, r.rev);
    return out;
  } catch (e) {
    db.restaurants[rid] = JSON.parse(snapshot);
    throw e;
  }
}
export function mutateGlobal<T>(fn: (d: DB) => T): T { const out = fn(db); scheduleSave(); return out }

export function audit(r: RestaurantData, actorId: string | null, action: string, entity: string, entityId: string, data?: unknown) {
  r.audit.push({ id: uid('a_'), at: Date.now(), actorId, action, entity, entityId, data });
  if (r.audit.length > 20000) r.audit.splice(0, r.audit.length - 20000);
}

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public extra?: Record<string, unknown>) { super(message) }
}

/** Solo para pruebas: arranca con una base vacía en memoria/disco temporal. */
export function resetForTests() { db = empty(); dirty = true; flushSync() }
