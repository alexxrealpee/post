import { useMemo, useRef, useState } from 'react';
import { Pencil, Plus, Trash2, Save, X, Image as ImageIcon, Circle, Square, RectangleHorizontal } from 'lucide-react';
import type { Floor, FloorItem, Employee } from '@pos/shared';
import { useStore } from '../store';
import { useNav } from '../App';
import { Modal, Avatar, useToast, fmtMin } from '../ui';
import { kitchenLight, orderFlags } from '../util';
import { uploadImage, newKey } from '../api';

const ZONES: Record<string, string> = { caja: 'Caja', cocina: 'Cocina', bano: 'Baño', entrada: 'Entrada', escalera: 'Escalera' };

export function FloorPage() {
  const { s, can, act, now } = useStore();
  const { openOrder } = useNav();
  const [fi, setFi] = useState(0);
  const [edit, setEdit] = useState<Floor[] | null>(null);
  const [pick, setPick] = useState<FloorItem | null>(null);
  const floors = edit || s.floors;
  const floor = floors[Math.min(fi, floors.length - 1)];
  const orderAt = useMemo(() => Object.fromEntries(s.orders.filter(o => o.status === 'open' && o.tableId).map(o => [o.tableId!, o])), [s.orders]);

  const tap = async (it: FloorItem) => {
    if (it.type !== 'mesa') return;
    const o = orderAt[it.id];
    if (o) return openOrder(o.id);
    if (!can('orders.take')) return;
    if (s.me.role === 'waiter') { const r = await act('POST', '/orders', { type: 'table', tableId: it.id }); if (r) openOrder(r.id); return }
    setPick(it); // otros cargos eligen explícitamente al mesero: nunca se asigna uno por defecto
  };

  if (edit) return <FloorEditor floors={edit} setFloors={setEdit} fi={fi} setFi={setFi} onCancel={() => setEdit(null)} onSave={async () => { if (await act('PUT', '/floors', { floors: edit }, 'Plano guardado')) setEdit(null) }} />;
  return (
    <div className="col gap12">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div className="seg">{floors.map((f, i) => <button key={f.id} className={i === fi ? 'on' : ''} onClick={() => setFi(i)}>{f.name}</button>)}</div>
        <div className="grow" />
        {can('floor.manage') && <button className="btn" onClick={() => setEdit(structuredClone(s.floors))}><Pencil size={16} />Editar plano</button>}
      </div>
      <div className="legend">
        <span><i style={{ background: 'var(--panel)' }} />Libre</span><span><i style={{ background: 'var(--accent)' }} />Ocupada</span>
        <span><i style={{ background: 'var(--warn-soft)', borderColor: 'var(--warn)' }} />Falta enviar a cocina</span><span><i style={{ background: 'var(--ok)' }} />Listo para entregar</span>
        <span><i style={{ background: 'var(--text)' }} />Pago parcial</span>
      </div>
      {floor && (
        <div className={'floor ' + (floor.bg ? '' : 'grid')} style={floor.bg ? { backgroundImage: `url(${floor.bg})` } : undefined}>
          {floor.items.map(it => {
            if (it.type !== 'mesa') return <div key={it.id} className="fitem zone" style={{ left: it.x + '%', top: it.y + '%' }}>{it.label || ZONES[it.type]}</div>;
            const o = orderAt[it.id]; const f = o && orderFlags(o, s.payments); const kl = o && kitchenLight(o, now);
            const cls = !o ? '' : f!.ready.length ? 'ready' : f!.pending.length ? 'pending' : f!.paid > 0 ? 'paying' : 'busy';
            return (
              <button key={it.id} className={`fitem ${it.shape || 'round'} ${cls}`} style={{ left: it.x + '%', top: it.y + '%' }} onClick={() => tap(it)} aria-label={`Mesa ${it.label}${o ? ', ocupada' : ', libre'}`}>
                <span className="col" style={{ gap: 2, alignItems: 'center' }}>
                  <span className="lab">{it.label}</span>
                  {o ? <span className="sub">{fmtMin((now - o.createdAt) / 60000)}</span> : <span className="sub faint">{it.seats} pers.</span>}
                </span>
                {kl && <span className="lightdot" style={{ background: `var(--${kl.light === 'green' ? 'ok' : kl.light === 'yellow' ? 'warn' : kl.light === 'orange' ? 'orange' : 'bad'})` }} />}
              </button>
            );
          })}
          {floor.items.length === 0 && <div className="empty" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>Este piso no tiene mesas. {can('floor.manage') ? 'Toca «Editar plano» para agregarlas.' : ''}</div>}
        </div>
      )}
      {pick && <WaiterPicker title={`Mesa ${pick.label}: ¿quién atiende?`} onClose={() => setPick(null)} onPick={async w => { const r = await act('POST', '/orders', { type: 'table', tableId: pick.id, waiterId: w.id }); setPick(null); if (r) openOrder(r.id) }} />}
    </div>
  );
}

export function WaiterPicker({ title, onClose, onPick }: { title: string; onClose: () => void; onPick: (e: Employee) => void }) {
  const { s } = useStore();
  const list = s.employees.filter(e => e.active && (e.role === 'waiter' || e.id === s.me.id));
  return (
    <Modal title={title} onClose={onClose}>
      <p className="muted small" style={{ marginTop: 0 }}>Elige a la persona responsable de la mesa. El sistema no asigna un mesero automáticamente.</p>
      <div className="staff">
        {list.map(e => <button key={e.id} onClick={() => onPick(e)}><Avatar e={e} size="lg" /><b>{e.id === s.me.id ? `Yo (${e.name})` : e.name}</b></button>)}
      </div>
      {list.length <= 1 && <p className="faint small">No hay meseros activos. El propietario puede crearlos en Empleados.</p>}
    </Modal>
  );
}

function FloorEditor({ floors, setFloors, fi, setFi, onCancel, onSave }: { floors: Floor[]; setFloors: (f: Floor[]) => void; fi: number; setFi: (i: number) => void; onCancel: () => void; onSave: () => void }) {
  const { s } = useStore(); const toast = useToast();
  const [sel, setSel] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; moved: boolean } | null>(null);
  const bgInput = useRef<HTMLInputElement>(null);
  const idx = Math.min(fi, floors.length - 1); const floor = floors[idx];
  const upd = (fn: (f: Floor) => void) => { const c = structuredClone(floors); fn(c[idx]); setFloors(c) };
  const item = floor.items.find(i => i.id === sel);
  const busy = new Set(s.orders.filter(o => o.status === 'open' && o.tableId).map(o => o.tableId));
  const nextLabel = () => String(Math.max(0, ...floors.flatMap(f => f.items.filter(i => i.type === 'mesa').map(i => Number(i.label) || 0))) + 1);
  const add = (type: FloorItem['type'], shape?: FloorItem['shape']) => {
    const it: FloorItem = { id: 'i_' + newKey().slice(0, 10), type, x: 50, y: 50, label: type === 'mesa' ? nextLabel() : ZONES[type], ...(type === 'mesa' ? { shape, seats: shape === 'long' ? 6 : 4 } : {}) };
    upd(f => f.items.push(it)); setSel(it.id);
  };
  const move = (e: React.PointerEvent) => {
    if (!drag.current || !box.current) return;
    const r = box.current.getBoundingClientRect();
    const x = Math.round(Math.max(3, Math.min(97, ((e.clientX - r.left) / r.width) * 100)) * 2) / 2;
    const y = Math.round(Math.max(4, Math.min(96, ((e.clientY - r.top) / r.height) * 100)) * 2) / 2;
    drag.current.moved = true;
    upd(f => { const it = f.items.find(i => i.id === drag.current!.id); if (it) { it.x = x; it.y = y } });
  };
  return (
    <div className="col gap12">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div className="seg">{floors.map((f, i) => <button key={f.id} className={i === idx ? 'on' : ''} onClick={() => { setFi(i); setSel(null) }}>{f.name}</button>)}</div>
        <button className="btn sm" onClick={() => { setFloors([...floors, { id: 'f_' + newKey().slice(0, 10), name: `Piso ${floors.length + 1}`, bg: null, items: [], order: floors.length }]); setFi(floors.length) }}><Plus size={14} />Piso</button>
        <div className="grow" />
        <button className="btn" onClick={onCancel}><X size={16} />Descartar</button>
        <button className="btn primary" onClick={onSave}><Save size={16} />Guardar plano</button>
      </div>
      <div className="card tight row wrap">
        <label className="field" style={{ width: 180 }}><span>Nombre del piso</span><input className="input" value={floor.name} maxLength={30} onChange={e => upd(f => { f.name = e.target.value })} /></label>
        <button className="btn sm" onClick={() => bgInput.current?.click()}><ImageIcon size={14} />{floor.bg ? 'Cambiar foto de fondo' : 'Foto del lugar de fondo'}</button>
        {floor.bg && <button className="btn sm ghost" onClick={() => upd(f => { f.bg = null })}>Quitar foto</button>}
        <button className="btn sm danger" disabled={floors.length < 2} onClick={() => {
          if (floor.items.some(i => busy.has(i.id))) return toast('Este piso tiene mesas con pedidos abiertos', 'bad');
          if (!confirm(`¿Quitar «${floor.name}» y sus ${floor.items.length} elementos?`)) return;
          setFloors(floors.filter((_, i) => i !== idx)); setFi(0); setSel(null);
        }}><Trash2 size={14} />Quitar este piso</button>
        <input ref={bgInput} type="file" accept="image/*" hidden onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { const url = await uploadImage(f); upd(x => { x.bg = url }) } catch (er: any) { toast(er.message, 'bad') } }} />
      </div>
      <div className="row wrap">
        <span className="muted small">Agregar:</span>
        <button className="btn sm" onClick={() => add('mesa', 'round')}><Circle size={14} />Mesa redonda</button>
        <button className="btn sm" onClick={() => add('mesa', 'square')}><Square size={14} />Mesa cuadrada</button>
        <button className="btn sm" onClick={() => add('mesa', 'long')}><RectangleHorizontal size={14} />Mesa larga</button>
        {Object.entries(ZONES).map(([k, v]) => <button key={k} className="btn sm ghost" onClick={() => add(k as FloorItem['type'])}>{v}</button>)}
      </div>
      <p className="faint small" style={{ margin: 0 }}>Arrastra cada elemento a su lugar. Toca uno para cambiar su número, forma o puestos.</p>
      <div ref={box} className={'floor ' + (floor.bg ? '' : 'grid')} style={floor.bg ? { backgroundImage: `url(${floor.bg})` } : undefined}
        onPointerMove={move} onPointerUp={() => { drag.current = null }} onPointerLeave={() => { drag.current = null }} onClick={e => { if (e.target === e.currentTarget) setSel(null) }}>
        {floor.items.map(it => (
          <div key={it.id} className={`fitem ${it.type === 'mesa' ? it.shape || 'round' : 'zone'} ${sel === it.id ? 'sel' : ''}`} style={{ left: it.x + '%', top: it.y + '%', cursor: 'grab' }}
            onPointerDown={e => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); drag.current = { id: it.id, moved: false }; setSel(it.id) }}>
            {it.type === 'mesa' ? <span className="lab">{it.label}</span> : it.label}
          </div>
        ))}
      </div>
      {item && (
        <div className="card row wrap gap12">
          <b>{item.type === 'mesa' ? 'Mesa' : ZONES[item.type]}</b>
          <label className="field" style={{ width: 110 }}><span>{item.type === 'mesa' ? 'Número' : 'Texto'}</span><input className="input" maxLength={14} value={item.label} onChange={e => upd(f => { f.items.find(i => i.id === item.id)!.label = e.target.value })} /></label>
          {item.type === 'mesa' && <>
            <label className="field" style={{ width: 110 }}><span>Puestos</span><input className="input" inputMode="numeric" value={item.seats || ''} onChange={e => upd(f => { f.items.find(i => i.id === item.id)!.seats = Math.max(1, Math.min(30, Number(e.target.value) || 1)) })} /></label>
            <div className="seg">{(['round', 'square', 'long'] as const).map(sh => <button key={sh} className={item.shape === sh ? 'on' : ''} onClick={() => upd(f => { f.items.find(i => i.id === item.id)!.shape = sh })}>{{ round: 'Redonda', square: 'Cuadrada', long: 'Larga' }[sh]}</button>)}</div>
          </>}
          <div className="grow" />
          <button className="btn danger sm" disabled={busy.has(item.id)} title={busy.has(item.id) ? 'Tiene un pedido abierto' : ''} onClick={() => { upd(f => { f.items = f.items.filter(i => i.id !== item.id) }); setSel(null) }}><Trash2 size={14} />Quitar</button>
        </div>
      )}
    </div>
  );
}
