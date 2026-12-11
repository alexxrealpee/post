import { useEffect, useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { Download, Star, TrendingUp, TrendingDown, Minus, RefreshCw } from 'lucide-react';
import { money, ORDER_TYPE_LABEL } from '@pos/shared';
import { useStore } from '../store';
import { api } from '../api';
import { fmtMin, fmtDateTime } from '../ui';

type Range = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'custom';
const day0 = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime() };
function rangeOf(r: Range, from: string, to: string): [number, number] {
  const t = day0(), D = 86400000;
  switch (r) {
    case 'today': return [t, Date.now()];
    case 'yesterday': return [t - D, t];
    case '7d': return [t - 6 * D, Date.now()];
    case '30d': return [t - 29 * D, Date.now()];
    case 'month': { const m = new Date(); m.setDate(1); return [day0(m), Date.now()] }
    default: return [from ? new Date(from + 'T00:00').getTime() : t, to ? new Date(to + 'T23:59:59').getTime() : Date.now()];
  }
}
const short = (v: number) => v >= 1e6 ? `$${(v / 1e6).toFixed(1)} M` : v >= 1e3 ? `$${Math.round(v / 1e3)} mil` : `$${v}`;

export default function DashboardPage() {
  const { s } = useStore();
  const [r, setR] = useState<Range>('today');
  const [cf, setCf] = useState(''); const [ct, setCt] = useState('');
  const [data, setData] = useState<any>(null); const [err, setErr] = useState('');
  const [from, to] = useMemo(() => rangeOf(r, cf, ct), [r, cf, ct, s.rev]); // eslint-disable-line
  const load = () => api('GET', `/reports?from=${from}&to=${to}`).then(d => { setData(d); setErr('') }).catch(e => setErr(e.message));
  useEffect(() => { load() }, [from, to]); // eslint-disable-line

  const k = data?.kpi;
  const empty = data && k.orders === 0;
  return (
    <div className="col gap16">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div className="seg">{([['today', 'Hoy'], ['yesterday', 'Ayer'], ['7d', '7 días'], ['30d', '30 días'], ['month', 'Este mes'], ['custom', 'Fechas']] as const).map(([id, l]) => <button key={id} className={r === id ? 'on' : ''} onClick={() => setR(id)}>{l}</button>)}</div>
        {r === 'custom' && <><input className="input" style={{ width: 150 }} type="date" value={cf} onChange={e => setCf(e.target.value)} /><input className="input" style={{ width: 150 }} type="date" value={ct} onChange={e => setCt(e.target.value)} /></>}
        <div className="grow" />
        <button className="btn icon" onClick={load} aria-label="Actualizar"><RefreshCw size={16} /></button>
        <div className="row gap4 wrap">{[['ventas', 'Ventas'], ['productos', 'Productos'], ['pagos', 'Pagos'], ['caja', 'Caja']].map(([kind, l]) => <a key={kind} className="btn sm" href={`/api/reports/export?kind=${kind}&from=${from}&to=${to}`} download><Download size={14} />{l}</a>)}</div>
      </div>
      <div className="faint small">Del {fmtDateTime(from)} al {fmtDateTime(to)} · Se compara con el periodo anterior de la misma duración. Todo sale de los pedidos y pagos registrados.</div>
      {err && <div className="banner bad">{err}</div>}
      {!data ? <div className="card empty">Cargando…</div> : <>
        <div className="kpis">
          <Kpi label="Ventas" v={money(k.sales)} cur={k.sales} prev={k.prevSales} />
          <Kpi label="Pedidos cobrados" v={String(k.orders)} cur={k.orders} prev={k.prevOrders} />
          <Kpi label="Ticket promedio" v={money(k.avgTicket)} cur={k.avgTicket} prev={k.prevAvgTicket} />
          <Kpi label="Mesas atendidas" v={String(k.tablesServed)} />
          <Kpi label="Preparación promedio" v={k.avgPrepMin ? fmtMin(k.avgPrepMin) : '—'} sub="desde que cocina empieza" />
          <Kpi label="Espera en cocina" v={k.avgKitchenWaitMin ? fmtMin(k.avgKitchenWaitMin) : '—'} sub="desde el envío hasta listo" />
          <Kpi label="Ocupación de mesa" v={k.avgOccupancyMin ? fmtMin(k.avgOccupancyMin) : '—'} sub="de abrir a pagar" />
          <Kpi label="Calificación de caja" v={k.ratingCount ? `${k.ratingAvg.toFixed(1)} ★` : '—'} sub={`${k.ratingCount} calificaciones`} />
          <Kpi label="Descuentos" v={money(k.discounts)} sub="autorizados en el periodo" />
          {k.taxes > 0 && <Kpi label="Impuestos" v={money(k.taxes)} sub="incluidos o adicionales" />}
          <Kpi label="Dinero recibido" v={money(k.received)} sub="pagos del periodo, todos los métodos" />
          <Kpi label="Cuentas por cobrar" v={money(k.receivablesOpen)} sub={`${k.receivablesOpenCount} pendientes · ${money(k.creditInPeriod)} autorizadas en el periodo`} tone={k.receivablesOpen > 0 ? 'warn' : undefined} />
          <Kpi label="Faltantes de caja" v={money(k.cashShort)} tone={k.cashShort < 0 ? 'bad' : undefined} />
          <Kpi label="Sobrantes de caja" v={money(k.cashOver)} tone={k.cashOver > 0 ? 'warn' : undefined} />
        </div>
        {empty && <div className="banner">No hay ventas registradas en este periodo.</div>}
        <div className="cards2">
          {data.byDay.length > 1 && <ChartCard title="Ventas por día" rows={data.byDay.map((d: any) => ({ x: d.day.slice(5).split('-').reverse().join('/'), v: d.sales, n: d.orders }))} />}
          <ChartCard title="Ventas por hora" rows={data.byHour.filter((h: any) => h.orders || (h.hour >= 9 && h.hour <= 22)).map((h: any) => ({ x: `${h.hour}h`, v: h.sales, n: h.orders }))} />
          <ChartCard title="Por tipo de pedido" rows={data.byType.map((t: any) => ({ x: ORDER_TYPE_LABEL[t.name as keyof typeof ORDER_TYPE_LABEL] || t.name, v: t.sales, n: t.orders }))} />
          <ChartCard title="Por método de pago" rows={data.byMethod.map((m: any) => ({ x: m.name, v: m.amount }))} />
        </div>
        <div className="cards2">
          <TableCard title="Más vendidos" head={['Producto', 'Cant.', 'Ventas']} rows={data.topProducts.filter((p: any) => p.qty).map((p: any) => [p.name, p.qty, money(p.sales)])} />
          <TableCard title="Menos vendidos" head={['Producto', 'Cant.', 'Ventas']} rows={data.bottomProducts.map((p: any) => [p.name, p.qty, money(p.sales)])} />
          <TableCard title="Por mesero" head={['Mesero', 'Pedidos', 'Ventas']} rows={data.byWaiter.map((w: any) => [w.name, w.orders, money(w.sales)])} />
          <TableCard title="Por cajero" head={['Cajero', 'Cobros', 'Ventas', 'Calificación']} rows={data.byCashier.map((c: any) => [c.name, c.payments, money(c.sales), c.rating ? `${c.rating.avg.toFixed(1)} ★ (${c.rating.n})` : '—'])} />
          <TableCard title="Pagos por método" head={['Método', 'Valor', 'Verificado']} rows={data.byMethod.map((m: any) => [m.name, money(m.amount), m.kind === 'cash' ? 'Efectivo' : money(m.verified)])} />
          <TableCard title="Diferencias de caja por turno" head={['Cajero', 'Cierre', 'Esperado', 'Contado', 'Diferencia']} rows={data.shifts.map((x: any) => [x.cashier, fmtDateTime(x.closedAt), money(x.expected), money(x.counted), <Diff key="d" v={x.diff} />])} />
          <TableCard title="Entregas entre cajeros" head={['De → a', 'Entregó', 'Recibió', 'Diferencia']} rows={data.handovers.map((h: any) => [`${h.from} → ${h.to}`, money(h.outgoing), h.incoming == null ? 'Pendiente' : money(h.incoming), h.diff == null ? '—' : <Diff key="d" v={h.diff} />])} />
          <TableCard title="Productos cancelados" head={['Pedido', 'Producto', 'Motivo', 'Quién']} rows={data.cancelled.map((c: any) => [`#${c.order}`, `${c.qty}× ${c.item}`, c.reason, c.by])} />
          <div className="card">
            <h3 style={{ marginBottom: 10 }}>Calificaciones</h3>
            {data.ratings.count === 0 ? <div className="faint small">Sin calificaciones en el periodo.</div> : <>
              {[5, 4, 3, 2, 1].map(st => <div key={st} className="row small" style={{ marginBottom: 4 }}><span style={{ width: 34 }}>{st} <Star size={11} /></span><div className="grow" style={{ background: 'var(--panel-2)', borderRadius: 4, height: 10 }}><div style={{ width: `${(data.ratings.dist[st - 1] / data.ratings.count) * 100}%`, background: 'var(--accent)', height: '100%', borderRadius: 4 }} /></div><span className="mono" style={{ width: 28, textAlign: 'right' }}>{data.ratings.dist[st - 1]}</span></div>)}
              <div className="divider" />
              {data.ratings.recent.map((x: any) => <div key={x.id} className="small" style={{ marginBottom: 6 }}><b>{'★'.repeat(x.stars)}</b> {x.cashier}{x.tags.length ? ` · ${x.tags.join(', ')}` : ''}{x.comment && <div className="muted">“{x.comment}”</div>}</div>)}
            </>}
          </div>
        </div>
      </>}
    </div>
  );
}

function Kpi({ label, v, cur, prev, sub, tone }: { label: string; v: string; cur?: number; prev?: number; sub?: string; tone?: 'bad' | 'warn' }) {
  const d = cur != null && prev != null && prev > 0 ? ((cur - prev) / prev) * 100 : null;
  return (
    <div className="card kpi">
      <span className="muted small">{label}</span>
      <b style={tone ? { color: tone === 'bad' ? 'var(--bad)' : 'var(--orange)' } : undefined}>{v}</b>
      {d != null ? <span className="small row gap4" style={{ color: 'var(--muted)' }}>{d > 0.5 ? <TrendingUp size={14} color="var(--ok)" /> : d < -0.5 ? <TrendingDown size={14} color="var(--bad)" /> : <Minus size={14} />}{d > 0 ? '+' : ''}{d.toFixed(0)} % vs. periodo anterior</span>
        : cur != null && prev === 0 ? <span className="faint small">Sin datos del periodo anterior</span> : sub ? <span className="faint small">{sub}</span> : null}
    </div>
  );
}
const Diff = ({ v }: { v: number }) => <span className={'chip ' + (v === 0 ? 'ok' : v < 0 ? 'bad' : 'warn')}>{v === 0 ? 'Cuadra' : (v < 0 ? 'Falta ' : 'Sobra ') + money(Math.abs(v))}</span>;

function ChartCard({ title, rows }: { title: string; rows: { x: string; v: number; n?: number }[] }) {
  const [table, setTable] = useState(false);
  const has = rows.some(r => r.v > 0);
  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 8 }}><h3>{title}</h3>{has && <button className="btn sm ghost" onClick={() => setTable(t => !t)}>{table ? 'Ver gráfico' : 'Ver tabla'}</button>}</div>
      {!has ? <div className="faint small" style={{ padding: '24px 0' }}>Sin datos en el periodo.</div> : table ? (
        <table className="table small"><tbody>{rows.map(r => <tr key={r.x}><td>{r.x}</td><td className="right mono">{money(r.v)}</td>{r.n != null && <td className="right muted">{r.n} ped.</td>}</tr>)}</tbody></table>
      ) : (
        <div className="chart-box">
          <ResponsiveContainer>
            <BarChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: 4 }} barCategoryGap="25%">
              <CartesianGrid vertical={false} stroke="var(--line)" />
              <XAxis dataKey="x" tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={{ stroke: 'var(--line-2)' }} tickLine={false} interval="preserveStartEnd" />
              <YAxis tickFormatter={short} tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} width={58} />
              <Tooltip cursor={{ fill: 'var(--panel-2)' }} contentStyle={{ background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, color: 'var(--text)' }}
                formatter={(v: any, _n: any, p: any) => [money(v) + (p.payload.n != null ? ` · ${p.payload.n} pedidos` : ''), 'Ventas']} />
              <Bar dataKey="v" fill="var(--accent)" radius={[4, 4, 0, 0]} maxBarSize={36} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

function TableCard({ title, head, rows }: { title: string; head: string[]; rows: any[][] }) {
  return (
    <div className="card">
      <h3 style={{ marginBottom: 8 }}>{title}</h3>
      {rows.length === 0 ? <div className="faint small">Sin datos en el periodo.</div> : (
        <div className="scroll-x" style={{ maxHeight: 320, overflowY: 'auto' }}><table className="table small"><thead><tr>{head.map((h, i) => <th key={h} className={i ? 'right' : ''}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j ? 'right' : ''}>{c}</td>)}</tr>)}</tbody></table></div>
      )}
    </div>
  );
}
