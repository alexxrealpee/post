import { useState } from 'react';
import { Plus, Pencil, Trash2, ArrowUp, ArrowDown, Sparkles } from 'lucide-react';
import { money, type Category, type Product, type Station, type Thresholds } from '@pos/shared';
import { useStore } from '../store';
import { Modal, PhotoPicker, ProductArt, MoneyInput, Toggle, useToast } from '../ui';

const STATION: Record<Station, string> = { kitchen: 'Cocina', bar: 'Bar', direct: 'Entrega directa (no va a cocina)' };

export default function MenuPage() {
  const { s, act } = useStore();
  const toast = useToast();
  const [cat, setCat] = useState<string>('all');
  const [ep, setEp] = useState<Partial<Product> | null>(null);
  const [ec, setEc] = useState<Partial<Category> | null>(null);
  const list = s.products.filter(p => cat === 'all' || p.categoryId === cat);
  return (
    <div className="col gap16">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div className="cats" style={{ padding: 0, flex: 1 }}>
          <button className={cat === 'all' ? 'on' : ''} onClick={() => setCat('all')}>Todo · {s.products.length}</button>
          {s.categories.map(c => <button key={c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>{c.name} · {s.products.filter(p => p.categoryId === c.id).length}</button>)}
        </div>
        <button className="btn ghost" title="Agrega productos, combos, bebidas, insumos y recetas de un asadero de pollo. No borra ni duplica lo que ya tienes." onClick={async () => { const r = await act('POST', '/demo/menu'); if (r) toast(r.products ? `Se agregaron ${r.products} productos de ejemplo` : 'La carta de ejemplo ya estaba cargada', 'ok') }}><Sparkles size={16} />Carta de ejemplo</button>
        <button className="btn" onClick={() => setEc({ name: '', station: 'kitchen', thresholds: null })}><Plus size={16} />Categoría</button>
        <button className="btn primary" disabled={!s.categories.length} onClick={() => setEp({ categoryId: cat !== 'all' ? cat : s.categories[0]?.id, available: true, variants: [], addons: [], price: 0 })}><Plus size={16} />Producto</button>
      </div>
      {cat !== 'all' && (() => { const c = s.categories.find(x => x.id === cat)!; const i = s.categories.indexOf(c); return c && (
        <div className="card tight row wrap"><b className="grow">{c.name}</b><span className="chip">{STATION[c.station].split(' (')[0]}</span>{c.thresholds && <span className="chip">Semáforo {c.thresholds.green}/{c.thresholds.yellow}/{c.thresholds.orange} min</span>}
          <button className="btn sm icon" disabled={i === 0} onClick={() => act('PUT', `/categories/${c.id}`, { order: i - 1 })} aria-label="Subir"><ArrowUp size={14} /></button>
          <button className="btn sm icon" disabled={i === s.categories.length - 1} onClick={() => act('PUT', `/categories/${c.id}`, { order: i + 1 })} aria-label="Bajar"><ArrowDown size={14} /></button>
          <button className="btn sm" onClick={() => setEc(c)}><Pencil size={14} />Editar</button>
          <button className="btn sm danger" onClick={() => confirm(`¿Eliminar la categoría ${c.name}?`) && act('DELETE', `/categories/${c.id}`, undefined, 'Categoría eliminada').then(r => r && setCat('all'))}><Trash2 size={14} /></button></div>
      ) })()}
      {s.categories.length === 0 && <div className="card empty">Crea primero una categoría (por ejemplo «Platos fuertes» o «Bebidas»), o toca «Carta de ejemplo» para simular un asadero de pollo.</div>}
      <div className="card scroll-x" style={{ padding: 0 }}>
        <table className="table">
          <thead><tr><th style={{ width: 64 }} /><th>Producto</th><th>Categoría</th><th className="right">Precio</th><th>Disponible</th><th /></tr></thead>
          <tbody>{list.map(p => (
            <tr key={p.id}>
              <td><span className="avatar" style={{ width: 48, height: 40, borderRadius: 8 }}><ProductArt photo={p.photo} illustration={p.illustration} name={p.name} /></span></td>
              <td><b>{p.name}</b>{p.isCombo && <span className="chip accent" style={{ marginLeft: 6 }}>Combo</span>}<div className="faint tiny">{[p.desc, p.variants.length && `${p.variants.length} opciones`, p.addons.length && `${p.addons.length} adiciones`, p.prepMinutes && `${p.prepMinutes} min`].filter(Boolean).join(' · ')}</div></td>
              <td className="small">{s.categories.find(c => c.id === p.categoryId)?.name}</td>
              <td className="right mono">{money(p.price)}</td>
              <td><Toggle on={p.available} onChange={v => act('PUT', `/products/${p.id}`, { available: v }, v ? 'Disponible' : 'Marcado como agotado')} label={<span className="small">{p.available ? 'Sí' : 'Agotado'}</span>} /></td>
              <td className="right nowrap"><button className="btn sm" onClick={() => setEp(p)}><Pencil size={14} /></button></td>
            </tr>
          ))}</tbody>
        </table>
        {list.length === 0 && s.categories.length > 0 && <div className="empty">Sin productos en esta categoría.</div>}
      </div>
      {ep && <ProductForm p={ep} onClose={() => setEp(null)} />}
      {ec && <CategoryForm c={ec} onClose={() => setEc(null)} />}
    </div>
  );
}

function ThresholdFields({ t, onChange, inherit }: { t: Thresholds | null | undefined; onChange: (t: Thresholds | null) => void; inherit: string }) {
  const { s } = useStore(); const v = t || s.settings.thresholds;
  return (
    <div className="field"><span>Semáforo de tiempo</span>
      <Toggle on={!!t} onChange={on => onChange(on ? { ...s.settings.thresholds } : null)} label={<span className="small">{t ? 'Tiempos propios' : `Usar los de ${inherit}`}</span>} />
      {t && <div className="row wrap small">{(['green', 'yellow', 'orange'] as const).map(k => <label key={k} className="row gap4"><span className={'dot ' + k} />hasta<input className="input mono" style={{ width: 64, height: 32 }} inputMode="numeric" value={v[k]} onChange={e => onChange({ ...v, [k]: Number(e.target.value.replace(/\D/g, '')) || 0 })} />min</label>)}<span className="faint">después: <span className="dot red" /> crítico</span></div>}
    </div>
  );
}

function CategoryForm({ c, onClose }: { c: Partial<Category>; onClose: () => void }) {
  const { act } = useStore(); const [f, setF] = useState(c);
  return (
    <Modal title={c.id ? 'Editar categoría' : 'Nueva categoría'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!f.name?.trim()} onClick={async () => { if (await act(c.id ? 'PUT' : 'POST', c.id ? `/categories/${c.id}` : '/categories', f, 'Guardado')) onClose() }}>Guardar</button></>}>
      <div className="col gap12">
        <label className="field"><span>Nombre</span><input className="input" autoFocus value={f.name || ''} onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <label className="field"><span>¿A dónde van sus productos?</span><select className="input" value={f.station} onChange={e => setF({ ...f, station: e.target.value as Station })}>{Object.entries(STATION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <ThresholdFields t={f.thresholds} onChange={t => setF({ ...f, thresholds: t })} inherit="todo el restaurante" />
      </div>
    </Modal>
  );
}

function ProductForm({ p, onClose }: { p: Partial<Product>; onClose: () => void }) {
  const { s, act } = useStore(); const [f, setF] = useState<Partial<Product>>(structuredClone(p));
  const set = (patch: Partial<Product>) => setF(x => ({ ...x, ...patch }));
  const ok = f.name?.trim() && f.categoryId;
  return (
    <Modal size="wide" title={p.id ? 'Editar producto' : 'Nuevo producto'} onClose={onClose} footer={<>
      {p.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={async () => { if (confirm('¿Eliminar este producto de la carta?') && await act('DELETE', `/products/${p.id}`, undefined, 'Producto eliminado')) onClose() }}><Trash2 size={14} />Eliminar</button>}
      <button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn primary" disabled={!ok} onClick={async () => { if (await act(p.id ? 'PUT' : 'POST', p.id ? `/products/${p.id}` : '/products', f, 'Producto guardado')) onClose() }}>Guardar</button>
    </>}>
      <div className="col gap16">
        <PhotoPicker url={f.photo || null} onChange={u => set({ photo: u })} />
        <div className="grid2">
          <label className="field"><span>Nombre</span><input className="input" value={f.name || ''} onChange={e => set({ name: e.target.value })} /></label>
          <label className="field"><span>Precio (COP)</span><MoneyInput value={f.price || 0} onChange={v => set({ price: v })} /></label>
        </div>
        <label className="field"><span>Descripción</span><input className="input" value={f.desc || ''} onChange={e => set({ desc: e.target.value })} /></label>
        <div className="grid3">
          <label className="field"><span>Categoría</span><select className="input" value={f.categoryId} onChange={e => set({ categoryId: e.target.value })}>{s.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="field"><span>Se prepara en</span><select className="input" value={f.station || ''} onChange={e => set({ station: (e.target.value || null) as Station | null })}><option value="">Igual que la categoría</option>{Object.entries(STATION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="field"><span>Tiempo de preparación (min)</span><input className="input" inputMode="numeric" value={f.prepMinutes || ''} onChange={e => set({ prepMinutes: Number(e.target.value.replace(/\D/g, '')) || null })} /></label>
        </div>
        <div className="row wrap gap16"><Toggle on={f.available !== false} onChange={v => set({ available: v })} label="Disponible" /><Toggle on={!!f.isCombo} onChange={v => set({ isCombo: v })} label="Es un combo" /></div>
        {f.isCombo && <label className="field"><span>¿Qué incluye el combo?</span><input className="input" value={f.comboItems || ''} onChange={e => set({ comboItems: e.target.value })} /></label>}
        <ListEditor title="Opciones (elige una: tamaño, sabor…)" items={(f.variants || []).map(v => ({ id: v.id, name: v.name, price: v.priceDelta }))} priceLabel="Diferencia de precio" onChange={l => set({ variants: l.map(x => ({ id: x.id, name: x.name, priceDelta: x.price })) })} />
        <ListEditor title="Adiciones (se pueden sumar varias)" items={f.addons || []} priceLabel="Precio" onChange={l => set({ addons: l })} />
        <ThresholdFields t={f.thresholds} onChange={t => set({ thresholds: t })} inherit="la categoría" />
        {f.ryycoId && <div className="faint small mono">Vinculado a RYYCO: {f.ryycoId}</div>}
      </div>
    </Modal>
  );
}

function ListEditor({ title, items, priceLabel, onChange }: { title: string; items: { id: string; name: string; price: number }[]; priceLabel: string; onChange: (l: { id: string; name: string; price: number }[]) => void }) {
  return (
    <div className="field"><span>{title}</span>
      {items.map((it, i) => (
        <div key={it.id || i} className="row">
          <input className="input grow" placeholder="Nombre" value={it.name} onChange={e => onChange(items.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
          <div style={{ width: 150 }}><MoneyInput value={it.price} placeholder={priceLabel} onChange={v => onChange(items.map((x, j) => j === i ? { ...x, price: v } : x))} /></div>
          <button className="btn icon ghost" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Quitar"><Trash2 size={15} /></button>
        </div>
      ))}
      <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => onChange([...items, { id: '', name: '', price: 0 }])}><Plus size={14} />Agregar</button>
    </div>
  );
}
