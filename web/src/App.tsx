import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ShoppingCart, Plus, CalendarDays, Boxes, LayoutGrid, ChefHat, Wallet, BarChart3, Users, Settings as Cog, Bell, LogOut, Moon, Sun, PanelLeftClose, PanelLeft, KeyRound, Loader2, MoreHorizontal } from 'lucide-react';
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
type Page = { id: PageId; label: string; need: Permission[]; el: () => ReactNode };
/** Ocho módulos; cada uno agrupa sus secciones. Solo se muestran los autorizados para el usuario. */
const MODULES: { id: string; label: string; icon: any; pages: Page[] }[] = [
  { id: 'ventas', label: 'Ventas', icon: ShoppingCart, pages: [
    { id: 'venta', label: 'Venta rápida', need: ['orders.charge'], el: () => <QuickSalePage /> },
    { id: 'pedidos', label: 'Pedidos', need: ['orders.take', 'orders.charge'], el: () => <OrdersPage /> }] },
  { id: 'mesas', label: 'Mesas', icon: LayoutGrid, pages: [{ id: 'salon', label: 'Salón', need: ['orders.take', 'floor.manage'], el: () => <FloorPage /> }] },
  { id: 'cocina', label: 'Cocina', icon: ChefHat, pages: [{ id: 'cocina', label: 'Pantalla de cocina', need: ['kitchen.work'], el: () => <KitchenPage /> }] },
  { id: 'caja', label: 'Caja', icon: Wallet, pages: [
    { id: 'caja', label: 'Mi caja', need: ['cash.operate'], el: () => <CashPage /> },
    { id: 'turnos', label: 'Turnos y arqueos', need: ['cash.audit'], el: () => <AuditPage /> },
    { id: 'cartera', label: 'Cuentas por cobrar', need: ['orders.charge', 'debts.authorize'], el: () => <ReceivablesPage /> }] },
  { id: 'inventarios', label: 'Inventarios', icon: Boxes, pages: [
    { id: 'inventario', label: 'Existencias e insumos', need: ['inventory.manage'], el: () => <InventoryPage /> },
    { id: 'carta', label: 'Productos y carta', need: ['menu.manage'], el: () => <MenuPage /> }] },
  { id: 'clientes', label: 'Clientes', icon: Users, pages: [{ id: 'clientes', label: 'Clientes', need: ['customers.manage'], el: () => <CustomersPage /> }] },
  { id: 'reportes', label: 'Reportes', icon: BarChart3, pages: [{ id: 'panel', label: 'Panel del negocio', need: ['reports.view'], el: () => <DashboardPage /> }] },
  { id: 'config', label: 'Configuración', icon: Cog, pages: [
    { id: 'ajustes', label: 'Restaurante', need: ['settings.manage'], el: () => <SettingsPage /> },
    { id: 'equipo', label: 'Empleados', need: ['employees.manage'], el: () => <EmployeesPage /> }] },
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

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(t) }, []);
  return <span className="clock hide-m"><CalendarDays size={15} /><span><b>{(d => d.charAt(0).toUpperCase() + d.slice(1))(now.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' }))}</b><br />{now.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}</span></span>;
}
export const newSale = () => window.dispatchEvent(new CustomEvent('pos:new-sale'));

function Shell({ theme, toggleTheme }: { theme: string; toggleTheme: () => void }) {
  const { s, can, conn, logout, act } = useStore();
  const toast = useToast();
  const modules = useMemo(() => MODULES.map(m => ({ ...m, pages: m.pages.filter(p => p.need.some(can)) })).filter(m => m.pages.length), [can]);
  const pages = useMemo(() => modules.flatMap(m => m.pages), [modules]);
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
  const canSell = pages.some(p => p.id === 'venta');
  const startSale = useCallback(() => { setOrder(null); go('venta'); setTimeout(newSale, 30) }, [go]);

  // Avisos nuevos para mí: sonido y aviso en pantalla.
  const unread = s.notifications.filter(n => !n.readBy.includes(s.me.id));
  const seen = useRef(new Set(s.notifications.map(n => n.id)));
  useEffect(() => {
    const fresh = unread.filter(n => !seen.current.has(n.id));
    fresh.forEach(n => seen.current.add(n.id));
    if (fresh.length) { beep(fresh.some(n => n.kind === 'order.ready') ? 3 : 2); toast(fresh[fresh.length - 1].text) }
  }, [s.notifications]); // eslint-disable-line

  // Teclado: Alt + número cambia de módulo, Alt + B contrae el menú, F2 nueva venta.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.altKey && /^[1-9]$/.test(e.key)) { const m = modules[Number(e.key) - 1]; if (m) { e.preventDefault(); go(m.pages[0].id) } }
      if (e.altKey && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); setCollapsed(c => !c) }
      if (e.key === 'F2' && canSell) { e.preventDefault(); startSale() }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [modules, go, canSell, startSale]);
  useEffect(() => { try { localStorage.setItem('ryyco-pos-side', collapsed ? '1' : '0') } catch { /* */ } }, [collapsed]);

  const cur = pages.find(p => p.id === page) || pages[0];
  const curMod = modules.find(m => m.pages.some(p => p.id === cur?.id));
  const kitchenCount = s.tickets.filter(t => t.kind === 'cancel' ? !t.ackAt : s.orders.find(o => o.id === t.orderId)?.items.some(i => t.itemIds.includes(i.id) && (i.status === 'sent' || i.status === 'preparing'))).length;
  const pbadge = (id: PageId) => id === 'cartera' ? s.receivables.filter(x => x.status === 'open').length : id === 'cocina' ? kitchenCount : id === 'pedidos' ? s.orders.filter(o => o.status === 'open' && o.items.some(i => i.status === 'ready')).length : 0;
  const mbadge = (m: typeof modules[number]) => m.pages.reduce((a, p) => a + pbadge(p.id), 0);
  const mobile = modules.slice(0, modules.length > 5 ? 4 : 5);
  const more = modules.slice(mobile.length);

  if (!cur || !curMod) return <div className="login"><div className="card box"><h2>Sin secciones</h2><p className="muted">Tu cargo no tiene permisos asignados. Pide al propietario que te los active.</p><button className="btn" onClick={logout}>Salir</button></div></div>;

  return (
    <NavCtx.Provider value={nav}>
      <div className={'app ' + (collapsed ? 'collapsed' : '')} onClick={() => menu && setMenu('')}>
        <aside className="side">
          <div className="brand">
            <img className="brand-logo" src={theme === 'dark' ? '/ryyco-logo.svg' : '/ryyco-logo-light.svg'} alt="RYYCO" />
            <img className="brand-hat" src="/ryyco-hat.svg" alt="RYYCO" />
            <span className="brand-pos">POS</span>
          </div>
          <nav aria-label="Módulos">
            {modules.map((m, i) => (
              <button key={m.id} className={'navbtn ' + (m.id === curMod.id ? 'on' : '')} onClick={() => go(m.pages[0].id)} title={m.label} aria-current={m.id === curMod.id ? 'page' : undefined}>
                <m.icon size={19} /><span className="lbl">{m.label}</span>{mbadge(m) > 0 && <span className="badge">{mbadge(m)}</span>}{i < 9 && <span className="kbd">Alt {i + 1}</span>}
              </button>
            ))}
          </nav>
          <div className="foot">
            <div className="branch-card"><span className="dot green" /><span className="lbl"><b className="ellipsis">{s.settings.name}</b><span className="faint tiny ellipsis">Sucursal {s.settings.branch || 'principal'}</span></span></div>
            <button className="navbtn" style={{ width: '100%' }} onClick={() => setCollapsed(c => !c)} title="Alt + B">{collapsed ? <PanelLeft size={19} /> : <PanelLeftClose size={19} />}<span className="lbl">Contraer menú</span></button>
          </div>
        </aside>
        <header className="top">
          <img className="show-m" src="/ryyco-hat.svg" width={30} height={30} alt="RYYCO" />
          <div className="grow" style={{ minWidth: 0, lineHeight: 1.15 }}>
            <h1 className="ellipsis">{s.settings.name}</h1>
            <span className="faint small ellipsis" style={{ display: 'block' }}>Sucursal {s.settings.branch || 'principal'} · {curMod.label}</span>
          </div>
          <Clock />
          <span className={'chip ' + (conn === 'online' ? 'ok' : conn === 'offline' ? 'bad' : 'warn')} title="Conexión con el servidor"><span className={'dot ' + (conn === 'online' ? 'green' : conn === 'offline' ? 'red' : 'yellow')} /><span className="hide-m">{conn === 'online' ? 'En línea' : conn === 'offline' ? 'Sin conexión' : 'Conectando'}</span></span>
          {can('cash.operate') && <button className={'chip ' + (s.myShift ? 'ok' : 'warn')} style={{ border: 0, cursor: 'pointer' }} onClick={() => go('caja')} title="Estado de tu turno de caja"><Wallet size={13} /><span className="hide-m">{s.myShift ? 'Turno abierto' : 'Caja cerrada'}</span></button>}
          {canSell && <button className="btn primary sm" onClick={startSale} title="Nueva venta (F2)"><Plus size={16} /><span className="hide-m">Nueva venta</span></button>}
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
                <div className="item" style={{ cursor: 'default' }}><Avatar e={s.me} /><span>{s.me.name}<br /><span className="faint tiny">{ROLE_LABEL[s.me.role]} · {s.settings.name}</span></span></div>
                <div className="divider" />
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
          {curMod.pages.length > 1 && <div className="subnav seg" role="tablist" aria-label={curMod.label}>{curMod.pages.map(p => <button key={p.id} role="tab" aria-selected={p.id === cur.id} className={p.id === cur.id ? 'on' : ''} onClick={() => go(p.id)}>{p.label}{pbadge(p.id) > 0 && <span className="chip bad" style={{ height: 18, marginLeft: 6 }}>{pbadge(p.id)}</span>}</button>)}</div>}
          <Suspense fallback={<Loader2 className="spin" />}>{cur.el()}</Suspense>
        </main>
        <nav className="bottom-nav" aria-label="Módulos">
          {mobile.map(m => <button key={m.id} className={m.id === curMod.id ? 'on' : ''} onClick={() => go(m.pages[0].id)}><m.icon size={21} />{m.label.split(' ')[0]}{mbadge(m) > 0 && <span className="badge">{mbadge(m)}</span>}</button>)}
          {more.length > 0 && <div className="rel" style={{ flex: 1, display: 'flex' }} onClick={e => e.stopPropagation()}>
            <button className={more.some(m => m.id === curMod.id) ? 'on' : ''} onClick={() => setMenu(menu === 'more' ? '' : 'more')}><MoreHorizontal size={21} />Más</button>
            {menu === 'more' && <div className="pop" style={{ top: 'auto', bottom: 'calc(100% + 8px)' }}>{more.map(m => <button key={m.id} className="item" onClick={() => go(m.pages[0].id)}><m.icon size={17} />{m.label}</button>)}</div>}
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
