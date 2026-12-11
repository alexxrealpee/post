import { useEffect, useState } from 'react';
import { PackagePlus, ClipboardCheck, PackageMinus, History } from 'lucide-react';
import { STOCK_REASON_LABEL, type Product, type StockMove } from '@pos/shared';
import { useStore } from '../store';
import { Modal, Toggle, ProductArt, fmtDateTime } from '../ui';
import { api } from '../api';

/** Inventario por unidad de producto. Las ventas descuentan una sola vez al enviar el pedido (o al cobrar en venta rápida). */
export default function InventoryPage() {
  const { s, act, emp } = useStore();
  const [only, setOnly] = useState(true);
  const [mv, setMv] = useState<{ p: Product; kind: 'entry' | 'adjust' | 'waste' } | null>(null);
  const [hist, setHist] = useState<Product | null>(null);
  const list = s.products.filter(p => !only || p.trackStock).sort((a, b) => Number(b.trackStock) - Number(a.trackStock) || a.name.localeCompare(b.name));
  const low = s.products.filter(p => p.trackStock && p.stock <= p.lowStock);
  return (
    <div className="col gap16">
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
                <button className="btn sm ghost icon" onClick={() => setHist(p)} aria-label="Movimientos"><History size={14} /></button></>}</td>
            </tr>
          ))}</tbody>
        </table>
        {list.length === 0 && <div className="empty">Ningún producto tiene control de inventario. Desactiva el filtro y activa «Controlar» en los que quieras seguir (por ejemplo bebidas embotelladas).</div>}
      </div>
      <div className="card">
        <h3 style={{ marginBottom: 8 }}>Últimos movimientos</h3>
        <table className="table small"><tbody>{s.stockMoves.slice().reverse().slice(0, 40).map(m => (
          <tr key={m.id}><td className="nowrap">{fmtDateTime(m.at)}</td><td>{m.name}</td><td><span className="chip">{STOCK_REASON_LABEL[m.reason]}</span></td><td className="right mono" style={{ color: m.qty < 0 ? 'var(--bad)' : m.qty > 0 ? 'var(--ok)' : undefined }}>{m.qty > 0 ? '+' : ''}{m.qty || '—'}</td><td className="right mono">{m.after}</td><td className="faint">{emp(m.by)}{m.note ? ` · ${m.note}` : ''}</td></tr>
        ))}</tbody></table>
        {s.stockMoves.length === 0 && <div className="faint small">Sin movimientos.</div>}
      </div>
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
