import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ClientState, Order, Permission, Floor } from '@pos/shared';
import { api, ApiError, setUnauthorizedHandler } from './api';
import { useToast } from './ui';

export type Conn = 'online' | 'connecting' | 'offline';
interface Store {
  s: ClientState; conn: Conn; now: number;
  refresh: () => Promise<void>;
  /** Ejecuta una acción en el servidor, avisa errores y refresca. Devuelve null si falló. */
  act: <T = any>(method: string, url: string, body?: unknown, okMsg?: string) => Promise<T | null>;
  can: (p: Permission) => boolean;
  emp: (id: string | null | undefined) => string;
  tableName: (o: Order) => string;
  logout: () => Promise<void>;
}
const Ctx = createContext<Store | null>(null);
export const useStore = () => { const v = useContext(Ctx); if (!v) throw new Error('sin store'); return v };

export function orderTitle(o: Order, floors: Floor[]) {
  if (o.type === 'table') {
    const f = floors.find(x => x.id === o.floorId); const t = f?.items.find(i => i.id === o.tableId);
    return `Mesa ${t?.label ?? '?'}${floors.length > 1 && f ? ' · ' + f.name : ''}`;
  }
  return { counter: 'Mostrador', takeaway: 'Para llevar', delivery: 'Domicilio' }[o.type] + ` #${o.number}`;
}

export function StoreProvider({ initial, onLogout, children }: { initial: ClientState; onLogout: () => void; children: ReactNode }) {
  const [s, setS] = useState(initial);
  const [conn, setConn] = useState<Conn>('connecting');
  const [now, setNow] = useState(Date.now());
  const toast = useToast();
  const revRef = useRef(initial.rev);
  const busy = useRef<Promise<void> | null>(null);
  const again = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) { again.current = true; return busy.current }
    busy.current = (async () => {
      try {
        do {
          again.current = false;
          const st = await api<ClientState>('GET', '/state');
          revRef.current = st.rev; setS(st); setConn('online');
        } while (again.current);
      } catch (e) { if (e instanceof ApiError && e.status === 0) setConn('offline') }
      finally { busy.current = null }
    })();
    return busy.current;
  }, []);

  useEffect(() => { setUnauthorizedHandler(onLogout) }, [onLogout]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(t) }, []);

  // Tiempo real: el servidor avisa cada cambio por Server-Sent Events y aquí se trae el estado ya filtrado por rol.
  useEffect(() => {
    let es: EventSource | null = null; let closed = false; let retry: any;
    const open = () => {
      es = new EventSource('/api/stream');
      es.addEventListener('rev', ev => { setConn('online'); if (Number((ev as MessageEvent).data) !== revRef.current) refresh() });
      es.onerror = () => { setConn('offline'); es?.close(); if (!closed) retry = setTimeout(() => { setConn('connecting'); refresh(); open() }, 3000) };
    };
    open();
    const poll = setInterval(refresh, 60000); // respaldo por si un proxy corta el canal
    const vis = () => { if (document.visibilityState === 'visible') refresh() };
    document.addEventListener('visibilitychange', vis);
    return () => { closed = true; es?.close(); clearTimeout(retry); clearInterval(poll); document.removeEventListener('visibilitychange', vis) };
  }, [refresh]);

  const act = useCallback(async <T,>(method: string, url: string, body?: unknown, okMsg?: string) => {
    try {
      const r = await api<T>(method, url, body);
      if (okMsg) toast(okMsg, 'ok');
      refresh();
      return r;
    } catch (e: any) {
      if (e instanceof ApiError && e.code === 'PENDING_KITCHEN') throw e; // la pantalla de cobro lo maneja
      toast(e.message || 'No se pudo completar la acción', 'bad');
      if (e instanceof ApiError && e.status === 0) setConn('offline');
      refresh();
      return null;
    }
  }, [refresh, toast]);

  const value = useMemo<Store>(() => ({
    s, conn, now, refresh, act,
    can: p => s.me.permissions.includes(p),
    emp: id => s.employees.find(e => e.id === id)?.name || 'Sin asignar',
    tableName: o => orderTitle(o, s.floors),
    logout: async () => { try { await api('POST', '/logout') } catch { /* igual se cierra */ } onLogout() },
  }), [s, conn, now, refresh, act, onLogout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
