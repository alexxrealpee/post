import { useEffect, useState } from 'react';
import { Plus, Pencil, Activity, KeyRound } from 'lucide-react';
import { ROLE_LABEL, ROLE_PERMISSIONS, ALL_PERMISSIONS, PERMISSION_LABEL, permissionsOf, money, type Employee, type Role, type Permission } from '@pos/shared';
import { useStore } from '../store';
import { Modal, Avatar, PhotoPicker, Toggle, fmtDateTime } from '../ui';
import { api } from '../api';

const DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

export default function EmployeesPage() {
  const { s } = useStore();
  const [edit, setEdit] = useState<Partial<Employee> | null>(null);
  const [act, setAct] = useState<Employee | null>(null);
  const [pin, setPin] = useState<Employee | null>(null);
  const [showOff, setShowOff] = useState(false);
  const list = s.employees.filter(e => showOff || e.active).sort((a, b) => Object.keys(ROLE_LABEL).indexOf(a.role) - Object.keys(ROLE_LABEL).indexOf(b.role) || a.name.localeCompare(b.name));
  return (
    <div className="col gap16">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <Toggle on={showOff} onChange={setShowOff} label={<span className="small">Mostrar inactivos</span>} />
        <div className="grow" />
        <button className="btn primary" onClick={() => setEdit({ role: 'waiter', active: true, grants: [], revokes: [], schedule: [] })}><Plus size={16} />Nuevo empleado</button>
      </div>
      <div className="board" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
        {list.map(e => (
          <div key={e.id} className="card col" style={{ opacity: e.active ? 1 : .55 }}>
            <div className="row"><Avatar e={e} size="lg" /><div className="grow"><b style={{ fontSize: 15 }}>{e.name}</b><div className="row gap4 wrap"><span className="chip">{ROLE_LABEL[e.role]}</span>{!e.active && <span className="chip bad">Inactivo</span>}{s.openShifts.some(o => o.cashierId === e.id) && <span className="chip ok">Caja abierta</span>}</div></div></div>
            {e.schedule.length > 0 && <div className="faint tiny">{e.schedule.map(x => `${DAYS[x.day]} ${x.from}–${x.to}`).join(' · ')}</div>}
            {(e.grants.length > 0 || e.revokes.length > 0) && <div className="faint tiny">Permisos ajustados: {[...e.grants.map(g => '+' + PERMISSION_LABEL[g]), ...e.revokes.map(r => '−' + PERMISSION_LABEL[r])].join(', ')}</div>}
            <div className="row wrap">
              <button className="btn sm" onClick={() => setEdit(e)}><Pencil size={14} />Editar</button>
              <button className="btn sm" onClick={() => setPin(e)}><KeyRound size={14} />PIN</button>
              <button className="btn sm ghost" onClick={() => setAct(e)}><Activity size={14} />Actividad</button>
            </div>
          </div>
        ))}
      </div>
      {edit && <EmployeeForm e={edit} onClose={() => setEdit(null)} />}
      {act && <ActivityModal e={act} onClose={() => setAct(null)} />}
      {pin && <PinModal e={pin} onClose={() => setPin(null)} />}
    </div>
  );
}

function EmployeeForm({ e, onClose }: { e: Partial<Employee>; onClose: () => void }) {
  const { s, act } = useStore();
  const [f, setF] = useState<Partial<Employee> & { pin?: string }>(structuredClone(e));
  const set = (p: Partial<Employee> & { pin?: string }) => setF(x => ({ ...x, ...p }));
  const roles = (Object.keys(ROLE_LABEL) as Role[]).filter(r => r !== 'owner' || s.me.role === 'owner');
  const base = ROLE_PERMISSIONS[f.role as Role] || [];
  const effective = permissionsOf({ role: f.role as Role, grants: f.grants || [], revokes: f.revokes || [] });
  const toggle = (p: Permission, on: boolean) => {
    const g = new Set(f.grants || []), r = new Set(f.revokes || []);
    if (on) { r.delete(p); if (!base.includes(p)) g.add(p) } else { g.delete(p); if (base.includes(p)) r.add(p) }
    set({ grants: [...g], revokes: [...r] });
  };
  const ok = f.name?.trim() && (e.id || /^\d{4,6}$/.test(f.pin || ''));
  return (
    <Modal size="wide" title={e.id ? `Editar ${e.name}` : 'Nuevo empleado'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!ok} onClick={async () => {
      const body = { name: f.name, role: f.role, active: f.active, photo: f.photo || null, grants: f.grants, revokes: f.revokes, schedule: f.schedule, ...(e.id ? {} : { pin: f.pin }) };
      if (await act(e.id ? 'PUT' : 'POST', e.id ? `/employees/${e.id}` : '/employees', body, 'Empleado guardado')) onClose();
    }}>Guardar</button></>}>
      <div className="col gap16">
        <PhotoPicker url={f.photo || null} round onChange={u => set({ photo: u })} />
        <div className="grid2">
          <label className="field"><span>Nombre</span><input className="input" value={f.name || ''} onChange={x => set({ name: x.target.value })} /></label>
          <label className="field"><span>Cargo</span><select className="input" value={f.role} onChange={x => set({ role: x.target.value as Role, grants: [], revokes: [] })}>{roles.map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></label>
        </div>
        {!e.id && <label className="field" style={{ maxWidth: 240 }}><span>PIN inicial (4 a 6 números)</span><input className="input mono" type="password" inputMode="numeric" value={f.pin || ''} onChange={x => set({ pin: x.target.value.replace(/\D/g, '').slice(0, 6) })} /><span className="faint tiny">Se guarda cifrado. Entrégalo en persona; la persona puede cambiarlo después.</span></label>}
        {e.id && <Toggle on={f.active !== false} onChange={v => set({ active: v })} label="Activo (puede iniciar sesión)" />}
        <div className="field"><span>Permisos</span>
          <div className="grid2" style={{ gap: 6 }}>{ALL_PERMISSIONS.map(p => (
            <label key={p} className="check small"><input type="checkbox" checked={effective.includes(p)} disabled={f.role === 'owner'} onChange={x => toggle(p, x.target.checked)} />{PERMISSION_LABEL[p]}{base.includes(p) ? '' : effective.includes(p) ? <span className="chip accent">extra</span> : ''}{base.includes(p) && !effective.includes(p) && <span className="chip warn">quitado</span>}</label>
          ))}</div>
          <span className="faint tiny">Las casillas vienen del cargo. Marca o desmarca para ajustar solo a esta persona. El servidor valida cada permiso.</span>
        </div>
        <div className="field"><span>Horario</span>
          {(f.schedule || []).map((x, i) => (
            <div key={i} className="row">
              <select className="input" style={{ width: 90 }} value={x.day} onChange={v => set({ schedule: f.schedule!.map((y, j) => j === i ? { ...y, day: Number(v.target.value) } : y) })}>{DAYS.map((d, k) => <option key={k} value={k}>{d}</option>)}</select>
              <input className="input mono" type="time" style={{ width: 120 }} value={x.from} onChange={v => set({ schedule: f.schedule!.map((y, j) => j === i ? { ...y, from: v.target.value } : y) })} />
              <span className="muted">a</span>
              <input className="input mono" type="time" style={{ width: 120 }} value={x.to} onChange={v => set({ schedule: f.schedule!.map((y, j) => j === i ? { ...y, to: v.target.value } : y) })} />
              <button className="btn sm ghost" onClick={() => set({ schedule: f.schedule!.filter((_, j) => j !== i) })}>Quitar</button>
            </div>
          ))}
          <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => set({ schedule: [...(f.schedule || []), { day: 1, from: '11:00', to: '20:00' }] })}><Plus size={14} />Agregar día</button>
        </div>
      </div>
    </Modal>
  );
}

function PinModal({ e, onClose }: { e: Employee; onClose: () => void }) {
  const { act } = useStore(); const [p, setP] = useState('');
  return (
    <Modal title={`Nuevo PIN para ${e.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!/^\d{4,6}$/.test(p)} onClick={async () => { if (await act('POST', `/employees/${e.id}/pin`, { pin: p }, 'PIN actualizado')) onClose() }}>Guardar</button></>}>
      <label className="field"><span>PIN (4 a 6 números)</span><input className="input mono" autoFocus type="password" inputMode="numeric" value={p} onChange={x => setP(x.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
      <p className="faint small">También desbloquea la cuenta si estaba bloqueada por intentos fallidos.</p>
    </Modal>
  );
}

const ACT: Record<string, string> = { 'session.login': 'Inició sesión', 'session.logout': 'Cerró sesión', 'order.create': 'Abrió pedido', 'order.send': 'Envió a cocina', 'item.add': 'Agregó producto', 'item.cancel': 'Canceló producto', 'payment.create': 'Cobró', 'cash.open': 'Abrió caja', 'cash.close': 'Cerró caja', 'kitchen.item': 'Cocina', 'incident.login_failed': 'PIN incorrecto', 'incident.forbidden': 'Intento sin permiso' };
function ActivityModal({ e, onClose }: { e: Employee; onClose: () => void }) {
  const [d, setD] = useState<any>(null);
  useEffect(() => { api('GET', `/employees/${e.id}/activity`).then(setD).catch(() => setD({ log: [], stats: null })) }, [e.id]);
  return (
    <Modal size="wide" title={`Actividad de ${e.name} (30 días)`} onClose={onClose}>
      {!d ? 'Cargando…' : <div className="col gap12">
        {d.stats && <div className="kpis">
          {[['Pedidos tomados', d.stats.ordersTaken], ['Productos agregados', d.stats.itemsAdded], ['Productos preparados', d.stats.itemsPrepared], ['Cobros', d.stats.payments], ['Valor cobrado', money(d.stats.charged)], ['Turnos de caja', d.stats.shifts], ['Ingresos al sistema', d.stats.logins]].map(([l, v]) => <div key={l as string} className="card tight kpi"><span className="muted small">{l}</span><b style={{ fontSize: 20 }}>{v}</b></div>)}
        </div>}
        <table className="table small"><tbody>{d.log.map((a: any) => <tr key={a.id}><td className="nowrap">{fmtDateTime(a.at)}</td><td><span className={'chip ' + (a.action.startsWith('incident') ? 'bad' : '')}>{ACT[a.action] || a.action}</span></td><td className="faint tiny mono">{a.data ? JSON.stringify(a.data).slice(0, 120) : ''}</td></tr>)}</tbody></table>
        {d.log.length === 0 && <div className="faint">Sin actividad registrada.</div>}
      </div>}
    </Modal>
  );
}
