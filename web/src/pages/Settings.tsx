import { useEffect, useState } from 'react';
import { Plus, Save } from 'lucide-react';
import type { PaymentKind, PaymentMethod, Settings, Thresholds } from '@pos/shared';
import { useStore } from '../store';
import { MoneyInput, Toggle } from '../ui';
import { api, terminal, setTerminal } from '../api';

const KIND: Record<PaymentKind, string> = { cash: 'Efectivo', debit: 'Tarjeta débito', credit: 'Tarjeta crédito', wallet: 'Billetera (Nequi, Daviplata…)', transfer: 'Transferencia', other: 'Otro' };

export default function SettingsPage() {
  const { s, act } = useStore();
  const [f, setF] = useState<Settings>(structuredClone(s.settings));
  const [term, setTerm] = useState(terminal);
  const set = (p: Partial<Settings>) => setF(x => ({ ...x, ...p }));
  const setM = (i: number, p: Partial<PaymentMethod>) => set({ paymentMethods: f.paymentMethods.map((m, j) => j === i ? { ...m, ...p } : m) });
  const t = f.thresholds;
  const setT = (k: keyof Thresholds, v: number) => set({ thresholds: { ...t, [k]: v } });
  return (
    <div className="col gap16" style={{ maxWidth: 860 }}>
      <div className="card col gap12">
        <h3>Restaurante</h3>
        <div className="grid3">
          <label className="field"><span>Nombre</span><input className="input" value={f.name} onChange={e => set({ name: e.target.value })} /></label>
          <label className="field"><span>Base asignada por turno</span><MoneyInput value={f.assignedBase} onChange={v => set({ assignedBase: v })} /></label>
          <label className="field"><span>Valor del domicilio</span><MoneyInput value={f.deliveryFee} onChange={v => set({ deliveryFee: v })} /></label>
        </div>
        <span className="faint tiny">La base asignada es la referencia para el administrador; el cajero cuenta sin verla.</span>
      </div>
      <div className="card col gap12">
        <h3>Sucursal y comprobante</h3>
        <div className="grid3">
          <label className="field"><span>Sucursal</span><input className="input" value={f.branch} onChange={e => set({ branch: e.target.value })} /></label>
          <label className="field"><span>NIT</span><input className="input mono" value={f.nit} onChange={e => set({ nit: e.target.value })} /></label>
          <label className="field"><span>Teléfono</span><input className="input mono" value={f.phone} onChange={e => set({ phone: e.target.value })} /></label>
        </div>
        <label className="field"><span>Dirección</span><input className="input" value={f.address} onChange={e => set({ address: e.target.value })} /></label>
        <label className="field"><span>Mensaje al final del comprobante</span><input className="input" value={f.receiptFooter} onChange={e => set({ receiptFooter: e.target.value })} /></label>
        <span className="faint tiny">El comprobante es interno (no es factura electrónica). Cada sucursal funciona como un restaurante con sus propios datos, empleados, caja e inventario.</span>
      </div>
      {s.me.role === 'owner' && <Branches />}
      <div className="card col gap12">
        <h3>Impuesto</h3>
        <Toggle on={f.tax.enabled} onChange={v => set({ tax: { ...f.tax, enabled: v } })} label="Aplicar impuesto en las ventas" />
        {f.tax.enabled && <div className="row wrap gap12">
          <label className="field" style={{ width: 180 }}><span>Nombre</span><input className="input" value={f.tax.name} onChange={e => set({ tax: { ...f.tax, name: e.target.value } })} /></label>
          <label className="field" style={{ width: 110 }}><span>Tarifa %</span><input className="input mono" inputMode="decimal" value={f.tax.rate} onChange={e => set({ tax: { ...f.tax, rate: Number(e.target.value.replace(',', '.')) || 0 } })} /></label>
          <Toggle on={f.tax.included} onChange={v => set({ tax: { ...f.tax, included: v } })} label="Incluido en el precio de la carta" />
        </div>}
        <span className="faint tiny">Aplica a los pedidos nuevos. Confirma con tu contador el régimen del restaurante (por ejemplo, impuesto al consumo del 8 %).</span>
      </div>
      <div className="card col gap12">
        <h3>Semáforo de tiempos (minutos desde el envío a cocina)</h3>
        <div className="row wrap gap16">{(['green', 'yellow', 'orange'] as const).map(k => <label key={k} className="row gap4"><span className={'dot ' + k} />{{ green: 'Verde hasta', yellow: 'Amarillo hasta', orange: 'Naranja hasta' }[k]}<input className="input mono" style={{ width: 70 }} inputMode="numeric" value={t[k]} onChange={e => setT(k, Number(e.target.value.replace(/\D/g, '')) || 0)} />min</label>)}<span className="row gap4"><span className="dot red" />Rojo: más de {t.orange} min</span></div>
        <span className="faint tiny">Cada categoría o producto puede tener sus propios tiempos en «Carta».</span>
      </div>
      <div className="card col gap12">
        <h3>Métodos de pago</h3>
        {f.paymentMethods.map((m, i) => (
          <div key={m.id || i} className="row wrap">
            <input className="input" style={{ width: 200 }} value={m.name} onChange={e => setM(i, { name: e.target.value })} />
            <select className="input" style={{ width: 230 }} value={m.kind} onChange={e => setM(i, { kind: e.target.value as PaymentKind })}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <Toggle on={m.active} onChange={v => setM(i, { active: v })} label={<span className="small">Activo</span>} />
            {m.kind !== 'cash' && <Toggle on={m.requiresReference} onChange={v => setM(i, { requiresReference: v })} label={<span className="small">Pide referencia</span>} />}
          </div>
        ))}
        <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => set({ paymentMethods: [...f.paymentMethods, { id: '', name: 'Nuevo método', kind: 'other', active: true, requiresReference: true }] })}><Plus size={14} />Agregar método</button>
      </div>
      <div className="card col gap12">
        <h3>Calificación de la atención</h3>
        <label className="field"><span>Etiquetas que el cliente puede elegir (separadas por coma)</span><input className="input" value={f.ratingTags.join(', ')} onChange={e => set({ ratingTags: e.target.value.split(',').map(x => x.trimStart()) })} /></label>
      </div>
      <div className="row end"><button className="btn primary lg" onClick={() => act('PUT', '/settings', { ...f, ratingTags: f.ratingTags.map(x => x.trim()).filter(Boolean) }, 'Configuración guardada')}><Save size={16} />Guardar configuración</button></div>
      <div className="card col gap12">
        <h3>Este dispositivo</h3>
        <div className="row wrap"><label className="field" style={{ width: 260 }}><span>Nombre del equipo (aparece en turnos y pagos)</span><input className="input" value={term} onChange={e => setTerm(e.target.value)} /></label>
          <button className="btn" style={{ alignSelf: 'flex-end' }} onClick={() => { setTerminal(term); act('GET', '/state', undefined, 'Nombre del equipo guardado en este navegador') }}>Guardar</button></div>
      </div>
      <div className="card col gap4 small">
        <h3>Integración con RYYCO</h3>
        <span className="muted">Los productos y clientes ya tienen un campo de vínculo con RYYCO para sincronizar sin duplicar. La conexión todavía no está configurada: no se envía ni se recibe nada. Los pasos pendientes están en el README del repositorio.</span>
      </div>
    </div>
  );
}

function Branches() {
  const { act, s } = useStore();
  const [list, setList] = useState<{ id: string; name: string; branch: string }[]>([]);
  const [name, setName] = useState('');
  const load = () => api('GET', '/public/bootstrap').then(r => setList(r.restaurants)).catch(() => {});
  useEffect(() => { load() }, []);
  return (
    <div className="card col gap12">
      <h3>Sucursales</h3>
      <div className="col gap4">{list.filter(r => r.name === s.settings.name).map(r => <div key={r.id} className="row small"><span className={'dot ' + (r.id === s.restaurantId ? 'green' : 'gray')} />{r.name} · Sucursal {r.branch || 'principal'}{r.id === s.restaurantId && <span className="chip accent">Actual</span>}</div>)}</div>
      <div className="row wrap">
        <input className="input" style={{ maxWidth: 260 }} placeholder="Nombre de la nueva sucursal" value={name} onChange={e => setName(e.target.value)} />
        <button className="btn" disabled={!name.trim()} onClick={async () => { if (await act('POST', '/branches', { branch: name }, 'Sucursal creada. Cierra sesión y elígela al entrar para configurarla.')) { setName(''); load() } }}>Crear sucursal</button>
      </div>
      <span className="faint tiny">La nueva sucursal copia la carta, las recetas y la configuración, con existencias en cero. Tiene su propia caja, inventario, pedidos y empleados; tú entras con tu mismo PIN.</span>
    </div>
  );
}
