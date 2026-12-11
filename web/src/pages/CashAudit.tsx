import { useEffect, useState } from 'react';
import { Pencil, BadgeCheck, Undo2, Ban, List as ListIcon } from 'lucide-react';
import { money, countTotal, DENOMINATIONS, type Counts, type CashCount, type Payment, type AuditEntry } from '@pos/shared';
import { useStore } from '../store';
import { Modal, DenomCounter, MoneyInput, ReasonModal, fmtDateTime, fmtTime } from '../ui';
import { api } from '../api';

const ACTION: Record<string, string> = {
  'cash.open': 'Abrió caja', 'cash.close': 'Cerró caja', 'cash.edit_count': 'Corrigió un arqueo', 'cash.handover': 'Entregó caja', 'payment.create': 'Registró pago', 'payment.void': 'Anuló pago', 'payment.refund': 'Reembolso', 'payment.verify': 'Verificó pago',
  'session.login': 'Inició sesión', 'session.logout': 'Cerró sesión', 'incident.login_failed': 'PIN incorrecto', 'incident.forbidden': 'Intento sin permiso', 'order.cancel': 'Anuló pedido', 'item.cancel': 'Canceló producto',
};

/** Solo para quien tiene «cash.audit»: turnos, esperado, contado, diferencias y correcciones auditadas. */
export default function CashAuditPage() {
  const { s, emp, act } = useStore();
  const [tab, setTab] = useState<'shifts' | 'payments' | 'log'>('shifts');
  const [edit, setEdit] = useState<{ title: string; body: any; count: CashCount } | null>(null);
  const [vp, setVp] = useState<Payment | null>(null);
  const [rf, setRf] = useState<Payment | null>(null);
  const [log, setLog] = useState<AuditEntry[]>([]);
  const [moves, setMoves] = useState<string | null>(null);
  useEffect(() => { if (tab === 'log') api('GET', '/audit?limit=300').then(setLog).catch(() => setLog([])) }, [tab, s.rev]);
  const shifts = s.shifts.slice().sort((a, b) => b.openedAt - a.openedAt);
  const electronic = s.payments.filter(p => p.lines.some(l => l.kind !== 'cash')).sort((a, b) => b.createdAt - a.createdAt);

  return (
    <div className="col gap16">
      <div className="seg" style={{ alignSelf: 'flex-start' }}>
        <button className={tab === 'shifts' ? 'on' : ''} onClick={() => setTab('shifts')}>Turnos y entregas</button>
        <button className={tab === 'payments' ? 'on' : ''} onClick={() => setTab('payments')}>Pagos electrónicos</button>
        <button className={tab === 'log' ? 'on' : ''} onClick={() => setTab('log')}>Auditoría</button>
      </div>

      {tab === 'shifts' && <>
        <div className="card scroll-x">
          <h3 style={{ marginBottom: 8 }}>Turnos</h3>
          {shifts.length === 0 ? <div className="faint small">Aún no hay turnos.</div> : (
            <table className="table small">
              <thead><tr><th>Cajero</th><th>Apertura</th><th>Cierre</th><th className="right">Base contada</th><th className="right">Esperado</th><th className="right">Contado al cierre</th><th className="right">Diferencia</th><th /></tr></thead>
              <tbody>{shifts.map(x => (
                <tr key={x.id}>
                  <td><b>{emp(x.cashierId)}</b><div className="faint tiny mono">{x.terminal}</div></td>
                  <td>{fmtDateTime(x.openedAt)}</td><td>{x.closedAt ? fmtDateTime(x.closedAt) : <span className="chip ok">Abierta</span>}</td>
                  <td className="right mono">{money(x.opening.total)}{x.opening.edits.length > 0 && <span className="chip warn" title="Corregido">corregido</span>}</td>
                  <td className="right mono">{money(x.expectedCash || 0)}</td>
                  <td className="right mono">{x.closing ? money(x.closing.total) : '—'}{x.closing?.edits.length ? <span className="chip warn">corregido</span> : null}</td>
                  <td className="right">{x.closing ? <Diff v={x.diff || 0} /> : '—'}</td>
                  <td className="right nowrap">
                    <button className="btn sm ghost" onClick={() => setMoves(x.id)}><ListIcon size={13} />Movimientos</button>
                    <button className="btn sm ghost" title="Corregir base" onClick={() => setEdit({ title: `Base de ${emp(x.cashierId)}`, body: { shiftId: x.id, which: 'opening' }, count: x.opening })}><Pencil size={13} />Base</button>
                    {x.closing && <button className="btn sm ghost" onClick={() => setEdit({ title: `Cierre de ${emp(x.cashierId)}`, body: { shiftId: x.id, which: 'closing' }, count: x.closing! })}><Pencil size={13} />Cierre</button>}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          )}
          <p className="faint tiny" style={{ marginBottom: 0 }}>Esperado = base contada + cobros en efectivo del turno − reembolsos en efectivo. Los pagos electrónicos no se suman.</p>
        </div>
        <div className="card scroll-x">
          <h3 style={{ marginBottom: 8 }}>Entregas entre cajeros (conteos independientes)</h3>
          {s.handovers.length === 0 ? <div className="faint small">Sin entregas.</div> : (
            <table className="table small">
              <thead><tr><th>Hora</th><th>Entrega</th><th>Recibe</th><th className="right">Contó quien entrega</th><th className="right">Contó quien recibe</th><th className="right">Diferencia</th><th /></tr></thead>
              <tbody>{s.handovers.slice().reverse().map(h => (
                <tr key={h.id}>
                  <td>{fmtDateTime(h.at)}</td><td>{emp(h.fromId)}</td><td>{emp(h.toId)}</td>
                  <td className="right mono">{money(h.outgoing.total)}</td><td className="right mono">{h.incoming ? money(h.incoming.total) : <span className="chip warn">Sin recibir</span>}</td>
                  <td className="right">{h.incoming ? <Diff v={h.incoming.total - h.outgoing.total} /> : '—'}</td>
                  <td className="right nowrap"><DenomDiff a={h.outgoing.counts} b={h.incoming?.counts} />{h.incoming && <button className="btn sm ghost" onClick={() => setEdit({ title: `Conteo de ${emp(h.toId)} al recibir`, body: { handoverId: h.id, which: 'incoming' }, count: h.incoming! })}><Pencil size={13} /></button>}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </>}

      {tab === 'payments' && (
        <div className="card scroll-x">
          <h3 style={{ marginBottom: 4 }}>Pagos con tarjeta, billetera y transferencia</h3>
          <p className="muted small" style={{ marginTop: 0 }}>Se registran a mano en caja, así que quedan «por verificar» hasta que confirmes la aprobación en el datáfono, el banco o la app.</p>
          {electronic.length === 0 ? <div className="faint small">Sin pagos electrónicos recientes.</div> : (
            <table className="table small">
              <thead><tr><th>Hora</th><th>Pedido</th><th>Cajero</th><th>Método</th><th>Referencia</th><th className="right">Valor</th><th>Estado</th><th /></tr></thead>
              <tbody>{electronic.flatMap(p => p.lines.map((l, idx) => l.kind === 'cash' ? null : (
                <tr key={p.id + idx} style={{ opacity: p.status === 'voided' ? .5 : 1 }}>
                  <td>{fmtTime(p.createdAt)}</td><td>#{s.orders.find(o => o.id === p.orderId)?.number ?? '—'}</td><td>{emp(p.cashierId)}</td><td>{l.methodName}</td><td className="mono">{l.reference || '—'}</td><td className="right mono">{money(l.amount)}</td>
                  <td>{p.status === 'voided' ? <span className="chip bad">Anulado</span> : l.verified ? <span className="chip ok"><BadgeCheck size={12} />Verificado</span> : <span className="chip warn">Por verificar</span>}</td>
                  <td className="right nowrap">{p.status === 'ok' && !l.verified && <button className="btn sm" onClick={() => act('POST', `/payments/${p.id}/verify`, { line: idx }, 'Pago verificado')}>Verificar</button>}
                    {p.status === 'ok' && idx === p.lines.findIndex(x => x.kind !== 'cash') && <><button className="btn sm ghost" title="Anular" onClick={() => setVp(p)}><Ban size={13} /></button><button className="btn sm ghost" title="Reembolsar" onClick={() => setRf(p)}><Undo2 size={13} /></button></>}</td>
                </tr>
              )))}</tbody>
            </table>
          )}
          <h3 style={{ margin: '16px 0 8px' }}>Todos los pagos recientes</h3>
          <table className="table small"><tbody>{s.payments.slice().reverse().slice(0, 60).map(p => (
            <tr key={p.id} style={{ opacity: p.status === 'voided' ? .5 : 1 }}><td>{fmtTime(p.createdAt)}</td><td>#{s.orders.find(o => o.id === p.orderId)?.number}</td><td>{emp(p.cashierId)}</td><td>{p.lines.map(l => l.methodName).join(' + ')}</td><td className="right mono">{money(p.amount)}</td>
              <td className="right nowrap">{p.status === 'ok' ? <><button className="btn sm ghost" onClick={() => setVp(p)}>Anular</button><button className="btn sm ghost" onClick={() => setRf(p)}>Reembolsar</button></> : <span className="chip bad" title={p.voided?.reason}>Anulado</span>}</td></tr>
          ))}</tbody></table>
        </div>
      )}

      {tab === 'log' && (
        <div className="card scroll-x">
          <h3 style={{ marginBottom: 8 }}>Registro de auditoría</h3>
          <table className="table small"><tbody>{log.map(a => (
            <tr key={a.id}><td className="nowrap">{fmtDateTime(a.at)}</td><td>{a.actorId ? emp(a.actorId) : 'Sistema'}</td><td><span className={'chip ' + (a.action.startsWith('incident') ? 'bad' : '')}>{ACTION[a.action] || a.action}</span></td><td className="faint tiny mono" style={{ maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.data ? JSON.stringify(a.data) : ''}</td></tr>
          ))}</tbody></table>
        </div>
      )}

      {edit && <EditCount {...edit} onClose={() => setEdit(null)} onSave={async (counts, reason) => { if (await act('POST', '/cash/edit-count', { ...edit.body, counts, reason }, 'Arqueo corregido y registrado en auditoría')) setEdit(null) }} />}
      {vp && <ReasonModal title={`Anular pago de ${money(vp.amount)}`} danger confirm="Anular pago" hint="Solo se puede anular mientras el turno del cajero siga abierto. El pedido vuelve a quedar con saldo." onClose={() => setVp(null)} onConfirm={async r => { if (await act('POST', `/payments/${vp.id}/void`, { reason: r }, 'Pago anulado')) setVp(null) }} />}
      {rf && <RefundModal p={rf} onClose={() => setRf(null)} />}
      {moves && <MovesModal id={moves} onClose={() => setMoves(null)} />}
    </div>
  );
}

const Diff = ({ v }: { v: number }) => <span className={'chip ' + (v === 0 ? 'ok' : v < 0 ? 'bad' : 'warn')}>{v === 0 ? 'Cuadra' : (v < 0 ? 'Falta ' : 'Sobra ') + money(Math.abs(v))}</span>;
function DenomDiff({ a, b }: { a: Counts; b?: Counts }) {
  const [open, setOpen] = useState(false);
  if (!b) return null;
  return <>
    <button className="btn sm ghost" onClick={() => setOpen(true)}>Detalle</button>
    {open && <Modal title="Billete por billete" onClose={() => setOpen(false)}>
      <table className="table small"><thead><tr><th>Denominación</th><th className="right">Entregó</th><th className="right">Recibió</th></tr></thead>
        <tbody>{DENOMINATIONS.map(d => <tr key={d.key} style={{ color: (a[d.key] || 0) !== (b[d.key] || 0) ? 'var(--bad)' : undefined }}><td>{d.kind === 'moneda' ? 'Moneda' : 'Billete'} {money(d.value)}</td><td className="right mono">{a[d.key] || 0}</td><td className="right mono">{b[d.key] || 0}</td></tr>)}</tbody></table>
    </Modal>}
  </>;
}

function EditCount({ title, count, onClose, onSave }: { title: string; count: CashCount; onClose: () => void; onSave: (c: Counts, reason: string) => void }) {
  const [c, setC] = useState<Counts>({ ...count.counts }); const [r, setR] = useState('');
  return (
    <Modal size="wide" title={`Corregir: ${title}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={r.trim().length < 5} onClick={() => onSave(c, r.trim())}>Guardar corrección ({money(countTotal(c))})</button></>}>
      <div className="col gap12">
        <div className="banner warn small">Registrado originalmente: {money(count.total)} el {fmtDateTime(count.at)}. La corrección guarda el valor anterior, tu nombre y el motivo.</div>
        {count.edits.map((e, i) => <div key={i} className="faint small">Corrección previa {fmtDateTime(e.at)}: {e.reason} (antes {money(countTotal(e.before))})</div>)}
        <DenomCounter counts={c} onChange={setC} />
        <label className="field"><span>Motivo de la corrección (mínimo 5 letras)</span><input className="input" value={r} onChange={e => setR(e.target.value)} /></label>
      </div>
    </Modal>
  );
}

function RefundModal({ p, onClose }: { p: Payment; onClose: () => void }) {
  const { s, act } = useStore();
  const [amount, setAmount] = useState(p.amount); const [m, setM] = useState(p.lines[0].methodId); const [r, setR] = useState('');
  return (
    <Modal title="Reembolso" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn danger solid" disabled={r.trim().length < 3 || !amount} onClick={async () => { if (await act('POST', `/payments/${p.id}/refund`, { amount, methodId: m, reason: r }, 'Reembolso registrado')) onClose() }}>Registrar reembolso</button></>}>
      <div className="col gap12">
        <div className="muted small">Pago original: {money(p.amount)} ({p.lines.map(l => l.methodName).join(' + ')}). Un reembolso en efectivo sale de tu caja abierta.</div>
        <label className="field"><span>Valor</span><MoneyInput value={amount} onChange={v => setAmount(Math.min(p.amount, v))} /></label>
        <label className="field"><span>Se devuelve por</span><select className="input" value={m} onChange={e => setM(e.target.value)}>{s.settings.paymentMethods.filter(x => x.active).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label className="field"><span>Motivo</span><input className="input" value={r} onChange={e => setR(e.target.value)} /></label>
      </div>
    </Modal>
  );
}

function MovesModal({ id, onClose }: { id: string; onClose: () => void }) {
  const [d, setD] = useState<any>(null);
  useEffect(() => { api('GET', `/cash/shifts/${id}/moves`).then(setD).catch(() => setD({ pays: [], refunds: [], base: 0, expected: 0 })) }, [id]);
  return (
    <Modal size="wide" title="Movimientos de caja del turno" onClose={onClose}>
      {!d ? 'Cargando…' : <div className="col gap12">
        <div className="row wrap"><span className="chip">Base contada {money(d.base)}</span><span className="chip accent">Efectivo esperado {money(d.expected)}</span></div>
        <div className="scroll-x"><table className="table small">
          <thead><tr><th>Hora</th><th>Pedido</th><th>Métodos</th><th className="right">Recibido</th><th className="right">Cambio</th><th className="right">Neto en caja</th></tr></thead>
          <tbody>{d.pays.map((p: any) => <tr key={p.id} style={{ opacity: p.status === 'ok' ? 1 : .5 }}>
            <td>{fmtTime(p.at)}</td><td>#{p.order}{p.kind === 'abono' ? ' · abono' : ''}{p.label ? ` · ${p.label}` : ''}</td>
            <td>{p.lines.map((l: any) => `${l.method} ${money(l.amount)}`).join(' + ')}{p.status !== 'ok' && <span className="chip bad">Anulado</span>}</td>
            <td className="right mono">{p.received ? money(p.received) : '—'}</td><td className="right mono">{p.change ? money(p.change) : '—'}</td><td className="right mono"><b>{money(p.cashNet)}</b></td>
          </tr>)}
          {d.refunds.map((f: any) => <tr key={f.id}><td>{fmtTime(f.at)}</td><td>#{f.order} · reembolso</td><td>{f.reason}</td><td /><td /><td className="right mono" style={{ color: 'var(--bad)' }}>{f.kind === 'cash' ? '−' + money(f.amount) : '—'}</td></tr>)}</tbody>
        </table></div>
        {d.pays.length === 0 && <div className="faint">Sin cobros en este turno.</div>}
      </div>}
    </Modal>
  );
}
