import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Zap, HandCoins, Boxes, LayoutGrid, ClipboardList, ChefHat, Wallet, BarChart3, ShieldCheck, BookOpen, Users, UserCog, Settings as Cog, Bell, LogOut, Moon, Sun, PanelLeftClose, PanelLeft, KeyRound, Loader2, MoreHorizontal } from 'lucide-react';
import { ROLE_LABEL, type ClientState, type Permission } from '@pos/shared';
import { api } from './api';
import { StoreProvider, useStore } from './store';
import { Avatar, Modal, useToast, beep, fmtTime } from './ui';
import { Login } from './pages/Login';
import { FloorPage } from './pages/Floor';
import { OrdersPage } from './pages/Orders';
import { OrderPanel } from './pages/OrderPanel';
import { KitchenPage } from './pages/Kitchen';
import { CashPage } from './pages/Cash';
import { QuickSalePage } from './pages/QuickSale';

const DashboardPage = lazy(() => import('./pages/Dashboard'));
const AuditPage = lazy(() => import('./pages/CashAudit'));
const MenuPage = lazy(() => import('./pages/Menu'));
const CustomersPage = lazy(() => import('./pages/Customers'));
const EmployeesPage = lazy(() => import('./pages/Employees'));
const SettingsPage = lazy(() => import('./pages/Settings'));
const ReceivablesPage = lazy(() => import('./pages/Receivables'));
const InventoryPage = lazy(() => import('./pages/Inventory'));

type PageId = 'venta' | 'cartera' | 'inventario' | 'salon' | 'pedidos' | 'cocina' | 'caja' | 'panel' | 'turnos' | 'carta' | 'clientes' | 'equipo' | 'ajustes';
const PAGES: { id: PageId; label: string; icon: any; need: Permission[]; el: () => ReactNode }[] = [
  { id: 'venta', label: 'Venta rápida', icon: Zap, need: ['orders.charge'], el: () => <QuickSalePage /> },
  { id: 'salon', label: 'Salón', icon: LayoutGrid, need: ['orders.take', 'floor.manage'], el: () => <FloorPage /> },
  { id: 'pedidos', label: 'Pedidos', icon: ClipboardList, need: ['orders.take', 'orders.charge'], el: () => <OrdersPage /> },
  { id: 'cocina', label: 'Cocina', icon: ChefHat, need: ['kitchen.work'], el: () => <KitchenPage /> },
  { id: 'caja', label: 'Caja', icon: Wallet, need: ['cash.operate'], el: () => <CashPage /> },
  { id: 'cartera', label: 'Cuentas por cobrar', icon: HandCoins, need: ['orders.charge', 'debts.authorize'], el: () => <ReceivablesPage /> },
  { id: 'panel', label: 'Panel del negocio', icon: BarChart3, need: ['reports.view'], el: () => <DashboardPage /> },
  { id: 'turnos', label: 'Turnos y arqueos', icon: ShieldCheck, need: ['cash.audit'], el: () => <AuditPage /> },
  { id: 'carta', label: 'Carta', icon: BookOpen, need: ['menu.manage'], el: () => <MenuPage /> },
  { id: 'inventario', label: 'Inventario', icon: Boxes, need: ['inventory.manage'], el: () => <InventoryPage /> },
  { id: 'clientes', label: 'Clientes', icon: Users, need: ['customers.manage'], el: () => <CustomersPage /> },
  { id: 'equipo', label: 'Empleados', icon: UserCog, need: ['employees.manage'], el: () => <EmployeesPage /> },
  { id: 'ajustes', label: 'Configuración', icon: Cog, need: ['settings.manage'], el: () => <SettingsPage /> },
];

interface Nav { go: (p: PageId) => void; openOrder: (id: string | null) => void; page: PageId }
const NavCtx = createContext<Nav>({ go: () => {}, openOrder: () => {}, page: 'salon' });
export const useNav = () => useContext(NavCtx);

function useTheme() {
  const [theme, setTheme] = useState<string>(() => { try { return localStorage.getItem('ryyco-pos-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') } catch { return 'light' } });
  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem('ryyco-pos-theme', theme) } catch { /* */ } }, [theme]);
  return [theme, () => setTheme(t => t === 'dark' ? 'light' : 'dark')] as const;
}

export function App() {
  const [theme, toggleTheme] = useTheme();
  const [state, setState] = useState<ClientState | null | 'login'>(null);
  const load = useCallback(() => api<ClientState>('GET', '/state').then(setState).catch(() => setState('login')), []);
  useEffect(() => { load() }, [load]);
  const logout = useCallback(() => setState('login'), []);
  if (state === null) return <div className="login"><Loader2 className="spin" /></div>;
  if (state === 'login') return <Login onLogged={load} theme={theme} toggleTheme={toggleTheme} />;
  return <StoreProvider key={state.me.id} initial={state} onLogout={logout}><Shell theme={theme} toggleTheme={toggleTheme} /></StoreProvider>;
}

function Shell({ theme, toggleTheme }: { theme: string; toggleTheme: () => void }) {
  const { s, can, conn, logout, act } = useStore();
  const toast = useToast();
  const pages = useMemo(() => PAGES.filter(p => p.need.some(can)), [can]);
  const first = (s.me.role === 'kitchen' ? 'cocina' : s.me.role === 'owner' || s.me.role === 'admin' ? 'panel' : s.me.role === 'cashier' ? 'venta' : 'salon') as PageId;
  const [page, setPage] = useState<PageId>(() => { const h = location.hash.slice(1) as PageId; return pages.some(p => p.id === h) ? h : pages.some(p => p.id === first) ? first : pages[0]?.id });
  const [order, setOrder] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('ryyco-pos-side') === '1' } catch { return false } });
  const [menu, setMenu] = useState<'' | 'bell' | 'user' | 'more'>('');
  const [pinModal, setPinModal] = useState(false);
  const go = useCallback((p: PageId) => { setPage(p); setMenu(''); history.replaceState(null, '', '#' + p) }, []);
  const nav = useMemo<Nav>(() => ({ go, openOrder: setOrder, page }), [go, page]);
  useEffect(() => {
    const h = () => { const id = location.hash.slice(1) as PageId; if (pages.some(p => p.id === id)) { setPage(id); setOrder(null) } };
    window.addEventListener('hashchange', h); return () => window.removeEventListener('hashchange', h);
  }, [pages]);

  // Avisos nuevos para mí: sonido y aviso en pantalla.
  const unread = s.notifications.filter(n => !n.readBy.includes(s.me.id));
  const seen = useRef(new Set(s.notifications.map(n => n.id)));
  useEffect(() => {
    const fresh = unread.filter(n => !seen.current.has(n.id));
    fresh.forEach(n => seen.current.add(n.id));
    if (fresh.length) { beep(fresh.some(n => n.kind === 'order.ready') ? 3 : 2); toast(fresh[fresh.length - 1].text) }
  }, [s.notifications]); // eslint-disable-line

  // Atajos: Alt + número cambia de sección.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.altKey && /^[1-9]$/.test(e.key)) { const p = pages[Number(e.key) - 1]; if (p) { e.preventDefault(); go(p.id) } }
      if (e.altKey && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); setCollapsed(c => !c) }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [pages, go]);
  useEffect(() => { try { localStorage.setItem('ryyco-pos-side', collapsed ? '1' : '0') } catch { /* */ } }, [collapsed]);

  const cur = pages.find(p => p.id === page) || pages[0];
  const kitchenCount = s.tickets.filter(t => t.kind === 'cancel' ? !t.ackAt : s.orders.find(o => o.id === t.orderId)?.items.some(i => t.itemIds.includes(i.id) && (i.status === 'sent' || i.status === 'preparing'))).length;
  const badge = (id: PageId) => id === 'cartera' ? s.receivables.filter(x => x.status === 'open').length : id === 'cocina' ? kitchenCount : id === 'pedidos' ? s.orders.filter(o => o.status === 'open' && o.items.some(i => i.status === 'ready')).length : 0;
  const mobile = pages.slice(0, pages.length > 5 ? 4 : 5);
  const more = pages.slice(mobile.length);

  if (!cur) return <div className="login"><div className="card box"><h2>Sin secciones</h2><p className="muted">Tu cargo no tiene permisos asignados. Pide al propietario que te los active.</p><button className="btn" onClick={logout}>Salir</button></div></div>;

  return (
    <NavCtx.Provider value={nav}>
      <div className={'app ' + (collapsed ? 'collapsed' : '')} onClick={() => menu && setMenu('')}>
        <aside className="side">
          <div className="brand"><span className="logo">R</span><span className="ellipsis">{s.settings.name}</span></div>
          <nav aria-label="Secciones">
            {pages.map((p, i) => (
              <button key={p.id} className={'navbtn ' + (p.id === cur.id ? 'on' : '')} onClick={() => go(p.id)} title={p.label}>
                <p.icon size={19} /><span className="lbl">{p.label}</span>{badge(p.id) > 0 && <span className="badge">{badge(p.id)}</span>}{i < 9 && <span className="kbd">Alt {i + 1}</span>}
              </button>
            ))}
          </nav>
          <div className="foot"><button className="navbtn" style={{ width: '100%' }} onClick={() => setCollapsed(c => !c)} title="Alt + B">{collapsed ? <PanelLeft size={19} /> : <PanelLeftClose size={19} />}<span className="lbl">Contraer menú</span></button></div>
        </aside>
        <header className="top">
          <span className="logo show-m">R</span>
          <h1 className="grow">{cur.label}</h1>
          <span className={'chip ' + (conn === 'online' ? 'ok' : conn === 'offline' ? 'bad' : 'warn')} title="Conexión con el servidor"><span className={'dot ' + (conn === 'online' ? 'green' : conn === 'offline' ? 'red' : 'yellow')} /><span className="hide-m">{conn === 'online' ? 'En línea' : conn === 'offline' ? 'Sin conexión' : 'Conectando'}</span></span>
          {can('cash.operate') && <button className={'chip ' + (s.myShift ? 'ok' : '')} style={{ border: 0, cursor: 'pointer' }} onClick={() => go('caja')}><Wallet size={13} /><span className="hide-m">{s.myShift ? 'Caja abierta' : 'Caja cerrada'}</span></button>}
          <div className="rel" onClick={e => e.stopPropagation()}>
            <button className="btn ghost icon" aria-label="Avisos" onClick={() => setMenu(menu === 'bell' ? '' : 'bell')}><Bell size={19} />{unread.length > 0 && <span className="badge" style={{ position: 'absolute', top: 2, right: 2, minWidth: 16, height: 16, borderRadius: 8, background: 'var(--bad)', color: '#fff', fontSize: 10, display: 'grid', placeItems: 'center', padding: '0 4px' }}>{unread.length}</span>}</button>
            {menu === 'bell' && (
              <div className="pop" style={{ width: 340 }}>
                <div className="row between" style={{ padding: '6px 8px' }}><b>Avisos</b>{unread.length > 0 && <button className="btn sm ghost" onClick={() => act('POST', '/notifications/read', { ids: unread.map(n => n.id) })}>Marcar leídos</button>}</div>
                {s.notifications.length === 0 && <div className="empty small">Sin avisos recientes</div>}
                <div style={{ maxHeight: 360, overflow: 'auto' }}>
                  {s.notifications.slice().reverse().slice(0, 30).map(n => (
                    <button key={n.id} className="item" onClick={() => { act('POST', '/notifications/read', { ids: [n.id] }); if (n.orderId && s.orders.some(o => o.id === n.orderId && o.status === 'open') && can('orders.take')) setOrder(n.orderId); setMenu('') }}>
                      <span className={'dot ' + (n.readBy.includes(s.me.id) ? 'gray' : n.kind.includes('cancel') ? 'red' : 'green')} />
                      <span className="grow"><span className="small" style={{ fontWeight: n.readBy.includes(s.me.id) ? 400 : 600 }}>{n.text}</span><br /><span className="faint tiny">{fmtTime(n.at)}</span></span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="rel" onClick={e => e.stopPropagation()}>
            <button className="btn ghost" style={{ padding: '0 6px' }} onClick={() => setMenu(menu === 'user' ? '' : 'user')}><Avatar e={s.me} /><span className="hide-m" style={{ textAlign: 'left', lineHeight: 1.2 }}>{s.me.name}<br /><span className="faint tiny">{ROLE_LABEL[s.me.role]}</span></span></button>
            {menu === 'user' && (
              <div className="pop">
                <button className="item" onClick={() => { toggleTheme(); setMenu('') }}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}Tema {theme === 'dark' ? 'claro' : 'oscuro'}</button>
                <button className="item" onClick={() => { setPinModal(true); setMenu('') }}><KeyRound size={16} />Cambiar mi PIN</button>
                <div className="divider" />
                <button className="item" onClick={logout}><LogOut size={16} />Cerrar sesión</button>
              </div>
            )}
          </div>
        </header>
        <main className="main">
          {conn === 'offline' && <div className="banner bad" style={{ marginBottom: 12 }}>Sin conexión con el servidor. Los cambios no se guardan hasta que vuelva la conexión; reintentando…</div>}
          <Suspense fallback={<Loader2 className="spin" />}>{cur.el()}</Suspense>
        </main>
        <nav className="bottom-nav" aria-label="Secciones">
          {mobile.map(p => <button key={p.id} className={p.id === cur.id ? 'on' : ''} onClick={() => go(p.id)}><p.icon size={21} />{p.label.split(' ')[0]}{badge(p.id) > 0 && <span className="badge">{badge(p.id)}</span>}</button>)}
          {more.length > 0 && <div className="rel" style={{ flex: 1, display: 'flex' }} onClick={e => e.stopPropagation()}>
            <button className={more.some(p => p.id === cur.id) ? 'on' : ''} onClick={() => setMenu(menu === 'more' ? '' : 'more')}><MoreHorizontal size={21} />Más</button>
            {menu === 'more' && <div className="pop" style={{ top: 'auto', bottom: 'calc(100% + 8px)' }}>{more.map(p => <button key={p.id} className="item" onClick={() => go(p.id)}><p.icon size={17} />{p.label}</button>)}</div>}
          </div>}
        </nav>
      </div>
      {order && <OrderPanel id={order} onClose={() => setOrder(null)} />}
      {pinModal && <ChangePin onClose={() => setPinModal(false)} />}
    </NavCtx.Provider>
  );
}

function ChangePin({ onClose }: { onClose: () => void }) {
  const { s, act, can } = useStore(); const [f, setF] = useState({ current: '', pin: '', pin2: '' });
  const own = !can('employees.manage');
  const ok = /^\d{4,6}$/.test(f.pin) && f.pin === f.pin2 && (!own || f.current.length >= 4);
  const d = (v: string) => v.replace(/\D/g, '').slice(0, 6);
  return (
    <Modal title="Cambiar mi PIN" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!ok} onClick={async () => { if (await act('POST', `/employees/${s.me.id}/pin`, f, 'PIN actualizado')) onClose() }}>Guardar</button></>}>
      <div className="col gap12">
        {own && <label className="field"><span>PIN actual</span><input className="input mono" type="password" inputMode="numeric" value={f.current} onChange={e => setF({ ...f, current: d(e.target.value) })} /></label>}
        <label className="field"><span>Nuevo PIN (4 a 6 números)</span><input className="input mono" type="password" inputMode="numeric" value={f.pin} onChange={e => setF({ ...f, pin: d(e.target.value) })} /></label>
        <label className="field"><span>Repite el nuevo PIN</span><input className="input mono" type="password" inputMode="numeric" value={f.pin2} onChange={e => setF({ ...f, pin2: d(e.target.value) })} /></label>
      </div>
    </Modal>
  );
}
