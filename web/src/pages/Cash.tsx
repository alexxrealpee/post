import { useState } from 'react';
import { CheckCircle2, LockOpen, Lock, ArrowRightLeft, ShieldCheck } from 'lucide-react';
import { countTotal, money, type Counts } from '@pos/shared';
import { useStore } from '../store';
import { useNav } from '../App';
import { DenomCounter, Modal, Avatar, fmtTime } from '../ui';

/**
 * Caja con arqueo ciego: el cajero cuenta y registra, pero nunca ve el valor esperado,
 * las diferencias ni los conteos de otras personas. El servidor tampoco se los envía.
 */
export function CashPage() {
  const { s, act, emp, can } = useStore();
  const { go } = useNav();
  const [mode, setMode] = useState<'open' | 'close' | 'handover' | null>(null);
  const [counts, setCounts] = useState<Counts>({});
  const [to, setTo] = useState<string>('');
  const [done, setDone] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const cashiers = s.employees.filter(e => e.active && e.id !== s.me.id && (e.role === 'cashier' || e.role === 'admin' || e.role === 'owner' || e.grants.includes('cash.operate')));
  const mine = s.myShift;
  const ho = s.pendingHandoverForMe;

  const submit = async () => {
    setConfirm(false);
    const r = mode === 'open' ? await act('POST', '/cash/open', { counts }) : await act('POST', '/cash/close', { counts, handoverToId: mode === 'handover' ? to : undefined });
    if (r) { setDone(r.message); setMode(null); setCounts({}); setTo('') }
  };

  if (done) return (
    <div className="card col" style={{ maxWidth: 520, margin: '40px auto', alignItems: 'center', textAlign: 'center', gap: 14 }}>
      <CheckCircle2 size={56} color="var(--ok)" />
      <h2>{done}</h2>
      <button className="btn primary" onClick={() => { setDone(null); if (s.myShift) go('pedidos') }}>Continuar</button>
    </div>
  );

  if (mode) return (
    <div className="col gap16" style={{ maxWidth: 860 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <h1>{mode === 'open' ? (ho ? 'Recibir caja' : 'Abrir caja') : mode === 'close' ? 'Cerrar caja' : 'Entregar caja'}</h1>
        <button className="btn" onClick={() => { setMode(null); setCounts({}) }}>Cancelar</button>
      </div>
      <div className="banner info small">
        {mode === 'open' ? (ho ? `${emp(ho.fromId)} te entregó la caja. Cuenta tú mismo el dinero que recibes, billete por billete. Tu conteo es independiente del suyo.` : 'Cuenta la base que recibes para empezar tu turno.')
          : 'Cuenta todo el efectivo que hay en la caja ahora, por billetes y monedas.'} El sistema registra tu conteo; las diferencias las revisa el administrador.
      </div>
      {mode === 'handover' && (
        <div className="field"><span>¿A quién le entregas la caja?</span>
          <div className="staff">{cashiers.map(e => <button key={e.id} style={to === e.id ? { borderColor: 'var(--accent)', background: 'var(--accent-soft)' } : undefined} onClick={() => setTo(e.id)}><Avatar e={e} size="lg" /><b>{e.name}</b></button>)}</div>
          {cashiers.length === 0 && <span className="faint small">No hay otros cajeros activos.</span>}
        </div>
      )}
      <DenomCounter counts={counts} onChange={setCounts} />
      <button className="btn primary lg" disabled={mode === 'handover' && !to} onClick={() => setConfirm(true)}>{mode === 'open' ? 'Registrar conteo y abrir caja' : mode === 'close' ? 'Registrar conteo y cerrar caja' : 'Registrar conteo y entregar'}</button>
      {confirm && <Modal title="Confirmar conteo" onClose={() => setConfirm(false)} footer={<><button className="btn" onClick={() => setConfirm(false)}>Revisar</button><button className="btn primary" onClick={submit}>Confirmar</button></>}>
        <p style={{ marginTop: 0 }}>Vas a registrar <b className="mono">{money(countTotal(counts))}</b>{mode === 'handover' ? ` y entregar la caja a ${emp(to)}` : ''}.</p>
        <p className="muted small">Una vez confirmado no puedes modificarlo. Solo el administrador puede corregir un arqueo, con motivo y registro.</p>
      </Modal>}
    </div>
  );

  return (
    <div className="col gap16" style={{ maxWidth: 760 }}>
      {!mine ? (
        <div className="card col gap12">
          <div className="row"><LockOpen size={22} /><h2>Tu caja está cerrada</h2></div>
          {ho ? <div className="banner warn">{emp(ho.fromId)} te entregó la caja a las {fmtTime(ho.at)}; cuenta el dinero para recibirla.</div>
            : <p className="muted" style={{ margin: 0 }}>Para cobrar, abre tu caja contando la base que recibes.</p>}
          <button className="btn primary lg" onClick={() => setMode('open')}>{ho ? 'Contar y recibir caja' : 'Abrir caja'}</button>
        </div>
      ) : (
        <div className="card col gap12">
          <div className="row"><Lock size={22} color="var(--ok)" /><h2 className="grow">Caja abierta</h2><span className="chip ok">Desde {fmtTime(mine.openedAt)}</span></div>
          <p className="muted" style={{ margin: 0 }}>Equipo: <span className="mono">{mine.terminal}</span>. Los cobros que hagas quedan a tu nombre en este turno.</p>
          <div className="row wrap">
            <button className="btn lg" onClick={() => setMode('handover')}><ArrowRightLeft size={18} />Entregar caja a otro cajero</button>
            <button className="btn dark lg" onClick={() => setMode('close')}><Lock size={18} />Cerrar caja</button>
          </div>
        </div>
      )}
      <div className="card tight row small muted"><ShieldCheck size={18} />Arqueo ciego: registras lo que cuentas y el sistema guarda tu conteo. No se muestran valores esperados ni diferencias en esta pantalla.</div>
      {can('cash.audit') && <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => go('turnos')}>Ver turnos y diferencias</button>}
      {s.openShifts.length > 0 && can('cash.audit') && <div className="card"><b>Cajas abiertas ahora</b>{s.openShifts.map(o => <div key={o.id} className="row small" style={{ marginTop: 6 }}><span className="dot green" />{emp(o.cashierId)} · desde {fmtTime(o.openedAt)}</div>)}</div>}
    </div>
  );
}
