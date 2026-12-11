import { useEffect, useState } from 'react';
import { Plus, Search, Pencil, History } from 'lucide-react';
import { money, ORDER_TYPE_LABEL, type Customer } from '@pos/shared';
import { useStore } from '../store';
import { Modal, fmtDateTime } from '../ui';
import { api } from '../api';
import { CustomerForm } from './CustomerPicker';

export default function CustomersPage() {
  const { s } = useStore();
  const [q, setQ] = useState(''); const [edit, setEdit] = useState<Partial<Customer> | null>(null); const [hist, setHist] = useState<Customer | null>(null);
  const [list, setList] = useState<Customer[]>([]); const [loaded, setLoaded] = useState(false);
  // La base de clientes no viaja completa: se consulta al servidor según la búsqueda.
  useEffect(() => {
    const t = setTimeout(() => api<Customer[]>('GET', `/customers?limit=200&q=${encodeURIComponent(q)}`).then(r => { setList(r); setLoaded(true) }).catch(() => setList([])), 250);
    return () => clearTimeout(t);
  }, [q, s.rev]);
  return (
    <div className="col gap16">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div className="rel grow" style={{ maxWidth: 420 }}><Search size={16} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--faint)' }} /><input className="input" style={{ paddingLeft: 34 }} placeholder="Buscar por nombre, celular o identificación" value={q} onChange={e => setQ(e.target.value)} /></div>
        <div className="grow" />
        <button className="btn primary" onClick={() => setEdit({})}><Plus size={16} />Nuevo cliente</button>
      </div>
      <div className="card scroll-x" style={{ padding: 0 }}>
        <table className="table">
          <thead><tr><th>Cliente</th><th>Identificación</th><th>Celular</th><th>Dirección</th><th /></tr></thead>
          <tbody>{list.map(c => (
            <tr key={c.id}>
              <td><b>{c.name}</b>{c.notes && <div className="faint tiny">{c.notes}</div>}</td>
              <td className="mono small">{c.docNumber ? `${c.docType} ${c.docNumber}` : '—'}</td>
              <td className="mono small">{c.phone || '—'}</td>
              <td className="small">{c.address || '—'}{c.reference && <div className="faint tiny">{c.reference}</div>}</td>
              <td className="right nowrap"><button className="btn sm ghost" onClick={() => setHist(c)}><History size={14} />Historial</button><button className="btn sm" onClick={() => setEdit(c)}><Pencil size={14} /></button></td>
            </tr>
          ))}</tbody>
        </table>
        {loaded && list.length === 0 && <div className="empty">{q ? 'Sin resultados' : 'Aún no hay clientes. Se crean aquí, en la venta rápida o al tomar un domicilio.'}</div>}
      </div>
      {edit && <Modal title={edit.id ? 'Editar cliente' : 'Nuevo cliente'} onClose={() => setEdit(null)}><CustomerForm initial={edit} onSaved={() => setEdit(null)} onCancel={() => setEdit(null)} /></Modal>}
      {hist && <HistoryModal c={hist} onClose={() => setHist(null)} />}
    </div>
  );
}

function HistoryModal({ c, onClose }: { c: Customer; onClose: () => void }) {
  const [d, setD] = useState<any>(null);
  useEffect(() => { api('GET', `/customers/${c.id}/history`).then(setD).catch(() => setD({ orders: [], spent: 0 })) }, [c.id]);
  return (
    <Modal title={`Historial de ${c.name}`} onClose={onClose}>
      {!d ? 'Cargando…' : <div className="col gap12">
        <div className="row"><span className="chip">{d.orders.length} pedidos</span><span className="chip ok">Total pagado {money(d.spent)}</span></div>
        {d.orders.map((o: any) => <div key={o.id} className="card tight small"><div className="row between"><b>#{o.number} · {ORDER_TYPE_LABEL[o.type as keyof typeof ORDER_TYPE_LABEL]}</b><span className="mono">{money(o.total)}</span></div><div className="faint">{fmtDateTime(o.createdAt)} · {o.status === 'paid' ? 'Pagado' : o.status === 'open' ? 'Abierto' : 'Anulado'}</div><div>{o.items.join(', ')}</div></div>)}
        {d.orders.length === 0 && <div className="faint">Sin pedidos todavía.</div>}
      </div>}
    </Modal>
  );
}
