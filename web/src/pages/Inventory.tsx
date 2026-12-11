import { useEffect, useState } from 'react';
import { PackagePlus, ClipboardCheck, PackageMinus, History, ChefHat, Plus, Trash2, Pencil } from 'lucide-react';
import { STOCK_REASON_LABEL, UNIT_LABEL, money, recipeCapacity, type Product, type StockMove, type Ingredient, type Unit, type RecipeLine } from '@pos/shared';
import { useStore } from '../store';
import { Modal, Toggle, ProductArt, MoneyInput, fmtDateTime } from '../ui';
import { api } from '../api';

/** Inventario por unidad de producto. Las ventas descuentan una sola vez al enviar el pedido (o al cobrar en venta rápida). */
export default function InventoryPage() {
  const { s, act, emp } = useStore();
  const [only, setOnly] = useState(true);
  const [mv, setMv] = useState<{ p: Product; kind: 'entry' | 'adjust' | 'waste' } | null>(null);
  const [hist, setHist] = useState<Product | null>(null);
  const [tab, setTab] = useState<'productos' | 'insumos'>('productos');
  const [recipe, setRecipe] = useState<Product | null>(null);
  const list = s.products.filter(p => !only || p.trackStock).sort((a, b) => Number(b.trackStock) - Number(a.trackStock) || a.name.localeCompare(b.name));
  const low = s.products.filter(p => p.trackStock && p.stock <= p.lowStock);
  return (
    <div className="col gap16">
      <div className="seg" style={{ alignSelf: 'flex-start' }}><button className={tab === 'productos' ? 'on' : ''} onClick={() => setTab('productos')}>Productos</button><button className={tab === 'insumos' ? 'on' : ''} onClick={() => setTab('insumos')}>Insumos y recetas · {s.ingredients.length}</button></div>
      {tab === 'insumos' ? <Ingredients onRecipe={setRecipe} /> : <>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <Toggle on={only} onChange={setOnly} label={<span className="small">Solo productos con control de inventario</span>} />
        <div className="grow" />
        {low.length > 0 && <span className="chip warn">{low.length} con pocas existencias</span>}
      </div>
      <div className="card scroll-x" style={{ padding: 0 }}>
        <table className="table">
          <thead><tr><th style={{ width: 56 }} /><th>Producto</th><th>Controlar</th><th className="right">Existencias</th><th className="right">Alerta en</th><th /></tr></thead>
          <tbody>{list.map(p => (
            <tr key={p.id}>
              <td><span className="avatar" style={{ width: 44, height: 36, borderRadius: 8 }}><ProductArt photo={p.photo} illustration={p.illustration} name={p.name} /></span></td>
              <td><b>{p.name}</b>{!p.available && <span className="chip bad" style={{ marginLeft: 6 }}>No disponible</span>}</td>
              <td><Toggle on={p.trackStock} onChange={v => act('POST', `/inventory/${p.id}`, { trackStock: v }, v ? 'Control de inventario activado' : 'Control desactivado')} /></td>
              <td className="right">{p.trackStock ? <span className={'chip ' + (p.stock <= 0 ? 'bad' : p.stock <= p.lowStock ? 'warn' : 'ok')} style={{ fontFamily: 'var(--mono)' }}>{p.stock}</span> : <span className="faint">—</span>}</td>
              <td className="right">{p.trackStock ? <input className="input mono" style={{ width: 70, height: 32, textAlign: 'right' }} inputMode="numeric" defaultValue={p.lowStock} onBlur={e => { const v = Number(e.target.value) || 0; if (v !== p.lowStock) act('POST', `/inventory/${p.id}`, { lowStock: v }) }} /> : null}</td>
              <td className="right nowrap">{p.trackStock && <>
                <button className="btn sm" onClick={() => setMv({ p, kind: 'entry' })}><PackagePlus size={14} />Entrada</button>
                <button className="btn sm ghost" onClick={() => setMv({ p, kind: 'adjust' })}><ClipboardCheck size={14} />Conteo</button>
                <button className="btn sm ghost" onClick={() => setMv({ p, kind: 'waste' })}><PackageMinus size={14} />Pérdida</button>
                <button className="btn sm ghost icon" onClick={() => setHist(p)} aria-label="Movimientos"><History size={14} /></button></>}
                <button className="btn sm ghost" onClick={() => setRecipe(p)} title="Insumos que consume cada unidad vendida"><ChefHat size={14} />Receta{p.recipe?.length ? ` · ${p.recipe.length}` : ''}</button></td>
            </tr>
          ))}</tbody>
        </table>
        {list.length === 0 && <div className="empty">Ningún producto tiene control de existencias propio (los que usan receta se controlan por sus insumos, en la pestaña «Insumos y recetas»). Desactiva el filtro y activa «Controlar» en los que quieras seguir (por ejemplo bebidas embotelladas).</div>}
      </div>
      <div className="card">
        <h3 style={{ marginBottom: 8 }}>Últimos movimientos</h3>
        <table className="table small"><tbody>{s.stockMoves.slice().reverse().slice(0, 40).map(m => (
          <tr key={m.id}><td className="nowrap">{fmtDateTime(m.at)}</td><td>{m.name}</td><td><span className="chip">{STOCK_REASON_LABEL[m.reason]}</span></td><td className="right mono" style={{ color: m.qty < 0 ? 'var(--bad)' : m.qty > 0 ? 'var(--ok)' : undefined }}>{m.qty > 0 ? '+' : ''}{m.qty || '—'}</td><td className="right mono">{m.after}</td><td className="faint">{emp(m.by)}{m.note ? ` · ${m.note}` : ''}</td></tr>
        ))}</tbody></table>
        {s.stockMoves.length === 0 && <div className="faint small">Sin movimientos.</div>}
      </div>
      </>}
      {recipe && <RecipeModal p={recipe} onClose={() => setRecipe(null)} />}
      {mv && <MoveModal {...mv} onClose={() => setMv(null)} />}
      {hist && <HistModal p={hist} onClose={() => setHist(null)} />}
    </div>
  );
}

function MoveModal({ p, kind, onClose }: { p: Product; kind: 'entry' | 'adjust' | 'waste'; onClose: () => void }) {
  const { act } = useStore();
  const [qty, setQty] = useState(kind === 'adjust' ? p.stock : 0); const [note, setNote] = useState('');
  const title = { entry: 'Entrada de mercancía', adjust: 'Conteo físico', waste: 'Registrar pérdida' }[kind];
  const ok = kind === 'entry' ? qty > 0 : kind === 'waste' ? qty > 0 && note.trim().length >= 3 : qty >= 0 && note.trim().length >= 3;
  return (
    <Modal title={`${title}: ${p.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!ok} onClick={async () => { if (await act('POST', `/inventory/${p.id}`, { kind, qty, to: qty, note }, 'Inventario actualizado')) onClose() }}>Guardar</button></>}>
      <div className="col gap12">
        <div className="muted">Existencias actuales: <b className="mono">{p.stock}</b></div>
        <label className="field"><span>{kind === 'entry' ? 'Unidades que entran' : kind === 'waste' ? 'Unidades perdidas' : 'Unidades contadas'}</span><input className="input mono" inputMode="numeric" autoFocus value={qty || (kind === 'adjust' ? '0' : '')} onChange={e => setQty(Number(e.target.value.replace(/\D/g, '')) || 0)} /></label>
        {kind === 'adjust' && <div className="faint small">Diferencia: {qty - p.stock > 0 ? '+' : ''}{qty - p.stock}</div>}
        <label className="field"><span>{kind === 'entry' ? 'Nota (proveedor, factura)' : 'Motivo (obligatorio)'}</span><input className="input" value={note} onChange={e => setNote(e.target.value)} /></label>
      </div>
    </Modal>
  );
}

function HistModal({ p, onClose }: { p: Product; onClose: () => void }) {
  const { emp } = useStore(); const [list, setList] = useState<StockMove[] | null>(null);
  useEffect(() => { api<StockMove[]>('GET', `/inventory/moves?product=${p.id}`).then(setList).catch(() => setList([])) }, [p.id]);
  return (
    <Modal size="wide" title={`Movimientos de ${p.name}`} onClose={onClose}>
      {!list ? 'Cargando…' : list.length === 0 ? <div className="faint">Sin movimientos.</div> : (
        <table className="table small"><tbody>{list.map(m => <tr key={m.id}><td className="nowrap">{fmtDateTime(m.at)}</td><td><span className="chip">{STOCK_REASON_LABEL[m.reason]}</span></td><td className="right mono">{m.qty > 0 ? '+' : ''}{m.qty}</td><td className="right mono">{m.after}</td><td className="faint">{emp(m.by)}{m.note ? ` · ${m.note}` : ''}</td></tr>)}</tbody></table>
      )}
    </Modal>
  );
}

const fmtQty = (n: number, u: Unit) => `${Math.round(n * 100) / 100} ${u}`;

/** Insumos: existencias por unidad de medida, entradas, conteos y pérdidas. Las ventas los descuentan según las recetas. */
function Ingredients({ onRecipe }: { onRecipe: (p: Product) => void }) {
  const { s } = useStore();
  const [edit, setEdit] = useState<Partial<Ingredient> | null>(null);
  const [mv, setMv] = useState<{ i: Ingredient; kind: 'entry' | 'adjust' | 'waste' } | null>(null);
  const uses = (id: string) => s.products.filter(p => p.recipe?.some(l => l.ingredientId === id)).map(p => p.name);
  const withRecipe = s.products.filter(p => p.recipe?.length);
  return (
    <div className="col gap16">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <span className="muted small grow">Cada venta descuenta los insumos de la receta del producto, una sola vez, al enviar el pedido o al cobrar en venta rápida.</span>
        <button className="btn primary" onClick={() => setEdit({ unit: 'u', lowStock: 0, cost: 0 })}><Plus size={16} />Nuevo insumo</button>
      </div>
      <div className="card scroll-x" style={{ padding: 0 }}>
        <table className="table">
          <thead><tr><th>Insumo</th><th className="right">Existencias</th><th className="right">Alerta en</th><th className="right">Costo</th><th>Lo usan</th><th /></tr></thead>
          <tbody>{s.ingredients.map(i => (
            <tr key={i.id}>
              <td><b>{i.name}</b><div className="faint tiny">{UNIT_LABEL[i.unit]}</div></td>
              <td className="right"><span className={'chip ' + (i.stock <= 0 ? 'bad' : i.stock <= i.lowStock ? 'warn' : 'ok')} style={{ fontFamily: 'var(--mono)' }}>{fmtQty(i.stock, i.unit)}</span></td>
              <td className="right mono small">{fmtQty(i.lowStock, i.unit)}</td>
              <td className="right mono small">{i.cost ? money(i.cost) + ' / ' + i.unit : '—'}</td>
              <td className="small faint" style={{ maxWidth: 260 }}>{uses(i.id).join(', ') || '—'}</td>
              <td className="right nowrap">
                <button className="btn sm" onClick={() => setMv({ i, kind: 'entry' })}><PackagePlus size={14} />Entrada</button>
                <button className="btn sm ghost" onClick={() => setMv({ i, kind: 'adjust' })}><ClipboardCheck size={14} />Conteo</button>
                <button className="btn sm ghost" onClick={() => setMv({ i, kind: 'waste' })}><PackageMinus size={14} />Pérdida</button>
                <button className="btn sm ghost icon" onClick={() => setEdit(i)} aria-label="Editar"><Pencil size={14} /></button>
              </td>
            </tr>
          ))}</tbody>
        </table>
        {s.ingredients.length === 0 && <div className="empty">Aún no hay insumos. Crea los que quieras controlar (por ejemplo presas de pollo, papa, aceite) y luego asígnalos en la receta de cada producto.</div>}
      </div>
      <div className="card">
        <h3 style={{ marginBottom: 8 }}>Recetas</h3>
        <table className="table small"><tbody>{s.products.map(p => {
          const cap = recipeCapacity(p, s.ingredients);
          const cost = (p.recipe || []).reduce((a, l) => a + (s.ingredients.find(x => x.id === l.ingredientId)?.cost || 0) * l.qty, 0);
          return (
            <tr key={p.id}>
              <td><b>{p.name}</b></td>
              <td className="faint">{p.recipe?.length ? p.recipe.map(l => { const i = s.ingredients.find(x => x.id === l.ingredientId); return i ? `${fmtQty(l.qty, i.unit)} ${i.name}` : '' }).join(' · ') : 'Sin receta'}</td>
              <td className="right">{p.recipe?.length ? <span className={'chip ' + (cap <= 0 ? 'bad' : cap <= 5 ? 'warn' : '')}>{cap <= 0 ? 'Sin insumos' : `Alcanza para ${cap}`}</span> : null}</td>
              <td className="right mono">{cost ? `Costo ${money(Math.round(cost))} · ${Math.round((cost / Math.max(1, p.price)) * 100)} %` : ''}</td>
              <td className="right"><button className="btn sm ghost" onClick={() => onRecipe(p)}><ChefHat size={14} />{p.recipe?.length ? 'Editar' : 'Crear'}</button></td>
            </tr>
          );
        })}</tbody></table>
        {withRecipe.length === 0 && <div className="faint small">Ningún producto tiene receta todavía.</div>}
      </div>
      {edit && <IngredientForm i={edit} onClose={() => setEdit(null)} />}
      {mv && <IngMoveModal {...mv} onClose={() => setMv(null)} />}
    </div>
  );
}

function IngredientForm({ i, onClose }: { i: Partial<Ingredient>; onClose: () => void }) {
  const { act } = useStore();
  const [f, setF] = useState({ name: i.name || '', unit: (i.unit || 'u') as Unit, lowStock: i.lowStock || 0, cost: i.cost || 0, stock: 0, active: i.active !== false });
  return (
    <Modal title={i.id ? `Editar ${i.name}` : 'Nuevo insumo'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!f.name.trim()} onClick={async () => { if (await act(i.id ? 'PUT' : 'POST', i.id ? `/ingredients/${i.id}` : '/ingredients', f, 'Insumo guardado')) onClose() }}>Guardar</button></>}>
      <div className="col gap12">
        <label className="field"><span>Nombre</span><input className="input" autoFocus value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <div className="grid3">
          <label className="field"><span>Unidad</span><select className="input" value={f.unit} onChange={e => setF({ ...f, unit: e.target.value as Unit })}>{Object.entries(UNIT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="field"><span>Alerta cuando queden</span><input className="input mono" inputMode="decimal" value={f.lowStock || ''} onChange={e => setF({ ...f, lowStock: Number(e.target.value.replace(',', '.')) || 0 })} /></label>
          <label className="field"><span>Costo por {f.unit}</span><MoneyInput value={f.cost} onChange={v => setF({ ...f, cost: v })} /></label>
        </div>
        {!i.id && <label className="field"><span>Existencia inicial ({f.unit})</span><input className="input mono" inputMode="decimal" value={f.stock || ''} onChange={e => setF({ ...f, stock: Number(e.target.value.replace(',', '.')) || 0 })} /></label>}
      </div>
    </Modal>
  );
}

function IngMoveModal({ i, kind, onClose }: { i: Ingredient; kind: 'entry' | 'adjust' | 'waste'; onClose: () => void }) {
  const { act } = useStore();
  const [qty, setQty] = useState(kind === 'adjust' ? i.stock : 0); const [note, setNote] = useState('');
  const ok = kind === 'entry' ? qty > 0 : kind === 'waste' ? qty > 0 && note.trim().length >= 3 : qty >= 0 && note.trim().length >= 3;
  return (
    <Modal title={`${{ entry: 'Entrada', adjust: 'Conteo físico', waste: 'Pérdida' }[kind]}: ${i.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!ok} onClick={async () => { if (await act('POST', `/ingredients/${i.id}/move`, { kind, qty, note }, 'Inventario actualizado')) onClose() }}>Guardar</button></>}>
      <div className="col gap12">
        <div className="muted">Existencias actuales: <b className="mono">{fmtQty(i.stock, i.unit)}</b></div>
        <label className="field"><span>{kind === 'entry' ? 'Cantidad que entra' : kind === 'waste' ? 'Cantidad perdida' : 'Cantidad contada'} ({i.unit})</span><input className="input mono" inputMode="decimal" autoFocus value={qty || (kind === 'adjust' ? '0' : '')} onChange={e => setQty(Number(e.target.value.replace(',', '.')) || 0)} /></label>
        <label className="field"><span>{kind === 'entry' ? 'Nota (proveedor, factura)' : 'Motivo (obligatorio)'}</span><input className="input" value={note} onChange={e => setNote(e.target.value)} /></label>
      </div>
    </Modal>
  );
}

function RecipeModal({ p, onClose }: { p: Product; onClose: () => void }) {
  const { s, act } = useStore();
  const [lines, setLines] = useState<RecipeLine[]>(p.recipe?.length ? p.recipe.map(l => ({ ...l })) : []);
  const ing = (id: string) => s.ingredients.find(x => x.id === id);
  const cost = lines.reduce((a, l) => a + (ing(l.ingredientId)?.cost || 0) * l.qty, 0);
  const ok = lines.every(l => l.ingredientId && l.qty > 0) && new Set(lines.map(l => l.ingredientId)).size === lines.length;
  return (
    <Modal title={`Receta: ${p.name}`} icon={<ChefHat size={20} />} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!ok} onClick={async () => { if (await act('PUT', `/products/${p.id}/recipe`, { recipe: lines }, 'Receta guardada')) onClose() }}>Guardar receta</button></>}>
      <div className="col gap12">
        <p className="muted small" style={{ margin: 0 }}>Cantidad de cada insumo que consume <b>una unidad</b> vendida de este producto.</p>
        {s.ingredients.length === 0 && <div className="banner warn small">Primero crea los insumos en «Insumos y recetas».</div>}
        {lines.map((l, i) => (
          <div key={i} className="row">
            <select className="input grow" value={l.ingredientId} onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, ingredientId: e.target.value } : x))}>
              <option value="">Elige un insumo</option>{s.ingredients.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
            <input className="input mono" style={{ width: 100 }} inputMode="decimal" value={l.qty || ''} placeholder="0" onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, qty: Number(e.target.value.replace(',', '.')) || 0 } : x))} />
            <span className="faint small" style={{ width: 28 }}>{ing(l.ingredientId)?.unit || ''}</span>
            <button className="btn icon ghost" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))} aria-label="Quitar"><Trash2 size={15} /></button>
          </div>
        ))}
        <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} disabled={!s.ingredients.length} onClick={() => setLines(ls => [...ls, { ingredientId: '', qty: 0 }])}><Plus size={14} />Agregar insumo</button>
        {cost > 0 && <div className="row between card tight small"><span className="muted">Costo de insumos por unidad</span><b className="mono">{money(Math.round(cost))} · {Math.round((cost / Math.max(1, p.price)) * 100)} % del precio</b></div>}
      </div>
    </Modal>
  );
}
