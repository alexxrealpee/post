import { useEffect, useRef, useState } from 'react';
import { Play, Check, CheckCheck, Volume2, VolumeX, Ban } from 'lucide-react';
import { lightFor, LIGHT_LABEL, type Station, type Ticket } from '@pos/shared';
import { useStore } from '../store';
import { fmtMin, fmtTime, beep } from '../ui';
import { itemMinutes } from '../util';

/** Pantalla de cocina (KDS): comandas por orden de llegada con semáforo de tiempo. */
export function KitchenPage() {
  const { s, act, now, emp, tableName } = useStore();
  const [station, setStation] = useState<'all' | Station>('all');
  const [sound, setSound] = useState(() => { try { return localStorage.getItem('ryyco-pos-kds-sound') !== '0' } catch { return true } });
  const [view, setView] = useState<'live' | 'done'>('live');
  const known = useRef<Set<string> | null>(null);
  const [flash, setFlash] = useState<Set<string>>(new Set());

  const live = s.tickets.filter(t => {
    if (t.kind === 'cancel') return !t.ackAt;
    const o = s.orders.find(x => x.id === t.orderId);
    return o?.items.some(i => t.itemIds.includes(i.id) && (i.status === 'sent' || i.status === 'preparing') && (station === 'all' || i.station === station));
  }).sort((a, b) => a.seq - b.seq);
  const done = s.tickets.filter(t => t.kind !== 'cancel' && !live.includes(t)).sort((a, b) => b.seq - a.seq).slice(0, 24);

  useEffect(() => {
    const ids = new Set(live.map(t => t.id));
    if (known.current) {
      const fresh = live.filter(t => !known.current!.has(t.id)).map(t => t.id);
      if (fresh.length) { if (sound) beep(live.some(t => fresh.includes(t.id) && t.kind === 'cancel') ? 4 : 2); setFlash(new Set(fresh)); setTimeout(() => setFlash(new Set()), 4000) }
    }
    known.current = ids;
  }, [live.map(t => t.id).join()]); // eslint-disable-line

  const card = (t: Ticket, isLive: boolean) => {
    const o = s.orders.find(x => x.id === t.orderId); if (!o) return null;
    if (t.kind === 'cancel') return (
      <div key={t.id} className={'ticket ' + (flash.has(t.id) ? 'flash' : '')}>
        <div className="th cancel"><Ban size={18} /><b className="grow">CANCELACIÓN · {tableName(o)}</b><span className="mono">#{t.seq}</span></div>
        {(t.cancelled || []).map((c, j) => <div key={j} className="ti"><b className="mono" style={{ color: 'var(--bad)' }}>−{c.qty}</b><span className="grow" style={{ fontWeight: 600 }}>{c.name}</span></div>)}
        <div className="ti small muted">Motivo: {t.reason} · {emp(t.createdBy)} · {fmtTime(t.createdAt)}</div>
        <div className="tf"><button className="btn primary block" onClick={() => act('POST', `/kitchen/tickets/${t.id}`, { status: 'ack' })}>Enterado</button></div>
      </div>
    );
    const items = o.items.filter(i => t.itemIds.includes(i.id) && (station === 'all' || i.station === station));
    const active = items.filter(i => i.status === 'sent' || i.status === 'preparing');
    const worst = Math.max(0, ...active.map(i => itemMinutes(i, now)));
    const th = active[0]?.thresholds || s.settings.thresholds;
    const light = isLive ? lightFor(worst, th) : 'green';
    return (
      <div key={t.id} className={'ticket ' + (flash.has(t.id) ? 'flash' : '')}>
        <div className={'th ' + light}>
          <b className="grow">{tableName(o)}{t.kind === 'additional' && ' · ADICIONAL'}</b>
          {isLive ? <span className="mono" title={LIGHT_LABEL[light]}>{fmtMin(worst)}</span> : <span className="small">Listo</span>}
          <span className="mono small">#{t.seq}</span>
        </div>
        <div className="ti small muted" style={{ paddingTop: 6, paddingBottom: 6 }}>{o.waiterId ? `Mesero: ${emp(o.waiterId)}` : `Tomó: ${emp(t.createdBy)}`} · {fmtTime(t.createdAt)}{o.note ? ` · ${o.note}` : ''}</div>
        {items.map(i => (
          <div key={i.id} className={'ti ' + (['ready', 'delivered', 'cancelled'].includes(i.status) ? 'done' : '')}>
            <b className="mono" style={{ fontSize: 18, minWidth: 30 }}>{i.qty}</b>
            <div className="grow">
              <div className="nm" style={{ fontWeight: 600, fontSize: 15 }}>{i.name}</div>
              {i.addons.length > 0 && <div className="tiny muted">+ {i.addons.map(a => a.name).join(', ')}</div>}
              {i.note && <div className="small" style={{ color: 'var(--orange)', fontWeight: 600 }}>⚠ {i.note}</div>}
              {i.status === 'cancelled' && <div className="tiny" style={{ color: 'var(--bad)' }}>Cancelado</div>}
              {i.status === 'preparing' && <div className="tiny" style={{ color: 'var(--accent)' }}>En preparación{i.preparedBy ? ` · ${emp(i.preparedBy)}` : ''}</div>}
            </div>
            {i.status === 'sent' && <button className="btn sm" onClick={() => act('POST', `/kitchen/items/${o.id}/${i.id}`, { status: 'preparing' })}><Play size={14} />Empezar</button>}
            {i.status === 'preparing' && <button className="btn sm ok" onClick={() => act('POST', `/kitchen/items/${o.id}/${i.id}`, { status: 'ready' })}><Check size={14} />Listo</button>}
          </div>
        ))}
        {isLive && <div className="tf">
          {active.some(i => i.status === 'sent') && <button className="btn grow" onClick={() => act('POST', `/kitchen/tickets/${t.id}`, { status: 'preparing' })}><Play size={16} />Empezar todo</button>}
          <button className="btn ok grow" onClick={() => act('POST', `/kitchen/tickets/${t.id}`, { status: 'ready' })}><CheckCheck size={16} />Todo listo</button>
        </div>}
      </div>
    );
  };

  return (
    <div>
      <div className="page-head">
        <div className="seg">{([['all', 'Todo'], ['kitchen', 'Cocina'], ['bar', 'Bar']] as const).map(([k, v]) => <button key={k} className={station === k ? 'on' : ''} onClick={() => setStation(k)}>{v}</button>)}</div>
        <div className="seg"><button className={view === 'live' ? 'on' : ''} onClick={() => setView('live')}>En curso · {live.length}</button><button className={view === 'done' ? 'on' : ''} onClick={() => setView('done')}>Despachadas</button></div>
        <div className="grow" />
        <div className="legend hide-m">{(['green', 'yellow', 'orange', 'red'] as const).map(l => <span key={l}><span className={'dot ' + l} />{LIGHT_LABEL[l]}</span>)}</div>
        <button className="btn icon" aria-label="Sonido" onClick={() => { const v = !sound; setSound(v); try { localStorage.setItem('ryyco-pos-kds-sound', v ? '1' : '0') } catch { /* */ } if (v) beep(1) }}>{sound ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>
      </div>
      {view === 'live' ? (live.length ? <div className="kds">{live.map(t => card(t, true))}</div> : <div className="card empty">Sin comandas pendientes. Las nuevas aparecen aquí al instante.</div>)
        : (done.length ? <div className="kds">{done.map(t => card(t, false))}</div> : <div className="card empty">Aún no hay comandas despachadas.</div>)}
    </div>
  );
}
