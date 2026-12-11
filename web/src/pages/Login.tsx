import { useEffect, useState } from 'react';
import { ArrowLeft, Delete, Loader2, Moon, Sun } from 'lucide-react';
import { ROLE_LABEL, type Role } from '@pos/shared';
import { api, ApiError } from '../api';
import { Avatar } from '../ui';

type Staff = { id: string; name: string; role: Role; photo: string | null };

export function Login({ onLogged, theme, toggleTheme }: { onLogged: () => void; theme: string; toggleTheme: () => void }) {
  const [boot, setBoot] = useState<{ needsSetup: boolean; restaurants: { id: string; name: string }[] } | null>(null);
  const [err, setErr] = useState('');
  const [rid, setRid] = useState<string>(() => { try { return localStorage.getItem('ryyco-pos-rid') || '' } catch { return '' } });
  const [staff, setStaff] = useState<{ name: string; staff: Staff[] } | null>(null);
  const [who, setWho] = useState<Staff | null>(null);

  useEffect(() => { api('GET', '/public/bootstrap').then(setBoot).catch(e => setErr(e.message)) }, []);
  useEffect(() => {
    if (!boot || boot.needsSetup) return;
    const id = boot.restaurants.some(r => r.id === rid) ? rid : boot.restaurants.length === 1 ? boot.restaurants[0].id : '';
    if (id !== rid) setRid(id);
    if (id) api('GET', '/public/staff/' + id).then(setStaff).catch(e => setErr(e.message));
  }, [boot, rid]);

  const head = (
    <div className="row between" style={{ marginBottom: 20 }}>
      <div className="row"><img src={theme === 'dark' ? '/ryyco-logo.svg' : '/ryyco-logo-light.svg'} alt="RYYCO" style={{ height: 44 }} /><div><h2>POS</h2><div className="muted small">{staff?.name || 'Punto de venta'}</div></div></div>
      <button className="btn ghost icon" onClick={toggleTheme} aria-label="Cambiar tema">{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
    </div>
  );
  if (err) return <div className="login"><div className="box card">{head}<div className="banner bad">{err}</div><button className="btn" style={{ marginTop: 12 }} onClick={() => location.reload()}>Reintentar</button></div></div>;
  if (!boot) return <div className="login"><Loader2 className="spin" /></div>;
  if (boot.needsSetup) return <div className="login"><div className="box card">{head}<Setup onDone={id => { try { localStorage.setItem('ryyco-pos-rid', id) } catch { /* */ } location.reload() }} /></div></div>;
  if (!rid) return (
    <div className="login"><div className="box card">{head}<h3 style={{ marginBottom: 10 }}>Elige el restaurante</h3>
      <div className="col">{boot.restaurants.map((r: any) => <button key={r.id} className="btn lg block" onClick={() => setRid(r.id)}>{r.name}{r.branch ? <span className="faint">· Sucursal {r.branch}</span> : null}</button>)}</div>
    </div></div>
  );
  return (
    <div className="login"><div className="box card">
      {head}
      {!who ? (
        <>
          <h3 style={{ marginBottom: 4 }}>¿Quién eres?</h3>
          <p className="muted small" style={{ margin: '0 0 14px' }}>Cada persona entra con su propio PIN. Todo lo que hagas queda a tu nombre.</p>
          {boot.restaurants.length > 1 && <button className="btn sm ghost" style={{ marginBottom: 10 }} onClick={() => { setStaff(null); setRid('') }}>Cambiar de restaurante o sucursal</button>}
          {!staff ? <Loader2 className="spin" /> : (
            <div className="staff">
              {staff.staff.map(p => (
                <button key={p.id} onClick={() => setWho(p)}><Avatar e={p} size="lg" /><b>{p.name}</b><span className="chip">{ROLE_LABEL[p.role]}</span></button>
              ))}
            </div>
          )}
        </>
      ) : <PinPad who={who} rid={rid} onBack={() => setWho(null)} onOk={() => { try { localStorage.setItem('ryyco-pos-rid', rid) } catch { /* */ } onLogged() }} />}
    </div></div>
  );
}

function PinPad({ who, rid, onBack, onOk }: { who: Staff; rid: string; onBack: () => void; onOk: () => void }) {
  const [pin, setPin] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [shake, setShake] = useState(false);
  const submit = async (p = pin) => {
    if (p.length < 4 || busy) return;
    setBusy(true); setMsg('');
    try { await api('POST', '/public/login', { rid, employeeId: who.id, pin: p }); onOk() }
    catch (e) { setMsg((e as ApiError).message); setPin(''); setShake(true); setTimeout(() => setShake(false), 400) }
    finally { setBusy(false) }
  };
  const press = (d: string) => { if (busy) return; setMsg(''); const p = (pin + d).slice(0, 6); setPin(p) };
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') setPin(p => p.slice(0, -1)); else if (e.key === 'Enter') submit(); else if (e.key === 'Escape') onBack() };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  });
  return (
    <div className="col" style={{ alignItems: 'center' }}>
      <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={onBack}><ArrowLeft size={16} />Cambiar persona</button>
      <Avatar e={who} size="lg" /><h3>{who.name}</h3><span className="chip">{ROLE_LABEL[who.role]}</span>
      <div className={'pindots ' + (shake ? 'shake' : '')} aria-label={`${pin.length} dígitos`}>{[0, 1, 2, 3, 4, 5].map(i => <i key={i} className={i < pin.length ? 'on' : ''} style={{ opacity: i >= 4 && pin.length < 5 && i >= pin.length ? .35 : 1 }} />)}</div>
      {msg && <div className="banner bad small" style={{ marginBottom: 10 }}>{msg}</div>}
      <div className="pinpad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <button key={d} onClick={() => press(d)}>{d}</button>)}
        <button onClick={() => setPin(p => p.slice(0, -1))} aria-label="Borrar"><Delete size={20} /></button>
        <button onClick={() => press('0')}>0</button>
        <button onClick={() => submit()} disabled={pin.length < 4 || busy} style={{ background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)', fontSize: 16 }}>{busy ? <Loader2 className="spin" /> : 'Entrar'}</button>
      </div>
      <p className="faint tiny center">PIN de 4 a 6 números. Tras 5 intentos fallidos se bloquea unos minutos.</p>
    </div>
  );
}

function Setup({ onDone }: { onDone: (id: string) => void }) {
  const [f, setF] = useState({ restaurantName: '', ownerName: '', pin: '', pin2: '', demoMenu: true }); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const ok = f.restaurantName.trim() && f.ownerName.trim() && /^\d{4,6}$/.test(f.pin) && f.pin === f.pin2;
  return (
    <form className="col gap12" onSubmit={async e => {
      e.preventDefault(); if (!ok) return; setBusy(true); setMsg('');
      try { const r = await api('POST', '/public/setup', f); onDone(r.restaurantId) } catch (er: any) { setMsg(er.message) } finally { setBusy(false) }
    }}>
      <h3>Configura tu restaurante</h3>
      <p className="muted small" style={{ margin: 0 }}>Es la primera vez que se abre este sistema. Crea el restaurante y la cuenta del propietario; después podrás crear cajeros, meseros y cocina.</p>
      <label className="field"><span>Nombre del restaurante</span><input className="input" value={f.restaurantName} onChange={e => setF({ ...f, restaurantName: e.target.value })} /></label>
      <label className="field"><span>Nombre del propietario</span><input className="input" value={f.ownerName} onChange={e => setF({ ...f, ownerName: e.target.value })} /></label>
      <div className="grid2">
        <label className="field"><span>PIN (4 a 6 números)</span><input className="input mono" type="password" inputMode="numeric" value={f.pin} onChange={e => setF({ ...f, pin: e.target.value.replace(/\D/g, '').slice(0, 6) })} /></label>
        <label className="field"><span>Repite el PIN</span><input className="input mono" type="password" inputMode="numeric" value={f.pin2} onChange={e => setF({ ...f, pin2: e.target.value.replace(/\D/g, '').slice(0, 6) })} /></label>
      </div>
      <label className="check small"><input type="checkbox" checked={f.demoMenu} onChange={e => setF({ ...f, demoMenu: e.target.checked })} />Cargar carta de ejemplo de asadero de pollo (productos, combos, bebidas, insumos y recetas para simular la operación)</label>
      {f.pin2 && f.pin !== f.pin2 && <div className="small" style={{ color: 'var(--bad)' }}>Los PIN no coinciden</div>}
      {msg && <div className="banner bad">{msg}</div>}
      <button className="btn primary lg" disabled={!ok || busy}>{busy && <Loader2 className="spin" size={16} />}Crear restaurante</button>
    </form>
  );
}
