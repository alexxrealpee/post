import { useState } from 'react';
import { Search, UserPlus, Check } from 'lucide-react';
import type { Customer } from '@pos/shared';
import { useStore } from '../store';

export function CustomerForm({ initial, needAddress, onSaved, onCancel }: { initial?: Partial<Customer>; needAddress?: boolean; onSaved: (c: Customer) => void; onCancel?: () => void }) {
  const { act } = useStore();
  const [f, setF] = useState({ name: initial?.name || '', phone: initial?.phone || '', address: initial?.address || '', reference: initial?.reference || '', notes: initial?.notes || '' });
  const ok = f.name.trim() && (!needAddress || (f.phone.trim().length >= 7 && f.address.trim()));
  const save = async () => {
    const r = initial?.id ? await act<Customer>('PUT', `/customers/${initial.id}`, f, 'Cliente actualizado') : await act<Customer>('POST', '/customers', f, 'Cliente guardado');
    if (r) onSaved(r);
  };
  return (
    <div className="col gap12">
      <div className="grid2">
        <label className="field"><span>Nombre</span><input className="input" autoFocus value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <label className="field"><span>Teléfono{needAddress ? '' : ' (opcional)'}</span><input className="input mono" inputMode="tel" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} /></label>
      </div>
      <label className="field"><span>Dirección{needAddress ? '' : ' (opcional)'}</span><input className="input" value={f.address} onChange={e => setF({ ...f, address: e.target.value })} /></label>
      <div className="grid2">
        <label className="field"><span>Referencia</span><input className="input" placeholder="Ej.: casa esquinera, portón azul" value={f.reference} onChange={e => setF({ ...f, reference: e.target.value })} /></label>
        <label className="field"><span>Observaciones</span><input className="input" value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></label>
      </div>
      {needAddress && !ok && <div className="faint small">Para domicilio se necesitan nombre, teléfono y dirección.</div>}
      <div className="row end">{onCancel && <button className="btn" onClick={onCancel}>Cancelar</button>}<button className="btn primary" disabled={!ok} onClick={save}>Guardar cliente</button></div>
    </div>
  );
}

/** Buscar o crear cliente. needAddress = domicilio (exige teléfono y dirección). */
export function CustomerPicker({ value, onChange, needAddress }: { value: string | null; onChange: (id: string | null) => void; needAddress?: boolean }) {
  const { s } = useStore();
  const [q, setQ] = useState(''); const [creating, setCreating] = useState(false);
  const cur = s.customers.find(c => c.id === value);
  if (creating) return <CustomerForm needAddress={needAddress} initial={{ name: /\d/.test(q) ? '' : q, phone: /\d/.test(q) ? q : '' }} onSaved={c => { onChange(c.id); setCreating(false) }} onCancel={() => setCreating(false)} />;
  if (cur) return (
    <div className="card tight row">
      <div className="grow"><b>{cur.name}</b><div className="muted small">{[cur.phone, cur.address, cur.reference].filter(Boolean).join(' · ') || 'Sin datos de contacto'}</div>
        {needAddress && (!cur.phone || !cur.address) && <div className="small" style={{ color: 'var(--bad)' }}>Falta teléfono o dirección para el domicilio. Edítalo en Clientes.</div>}</div>
      <button className="btn sm" onClick={() => onChange(null)}>Cambiar</button>
    </div>
  );
  const ql = q.trim().toLowerCase();
  const list = s.customers.filter(c => !ql || c.name.toLowerCase().includes(ql) || c.phone.includes(ql)).slice(0, 8);
  return (
    <div className="col">
      <div className="row"><div className="rel grow"><Search size={16} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--faint)' }} /><input className="input" style={{ paddingLeft: 34 }} placeholder="Buscar por nombre o teléfono" value={q} onChange={e => setQ(e.target.value)} /></div>
        <button className="btn" onClick={() => setCreating(true)}><UserPlus size={16} />Nuevo</button></div>
      <div className="col gap4">
        {list.map(c => <button key={c.id} className="btn ghost" style={{ justifyContent: 'flex-start', height: 'auto', padding: '8px 10px', textAlign: 'left' }} onClick={() => onChange(c.id)}><Check size={14} className="faint" /><span className="grow"><b>{c.name}</b> <span className="muted small">{c.phone}</span><br /><span className="faint tiny">{c.address}</span></span></button>)}
        {list.length === 0 && <div className="faint small">Sin resultados. Crea el cliente con «Nuevo».</div>}
      </div>
    </div>
  );
}
