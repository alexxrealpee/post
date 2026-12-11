import { useEffect, useRef, useState } from 'react';
import { Search, UserPlus, Check, ChevronDown, ChevronRight, UserRound, X, Loader2 } from 'lucide-react';
import { DOC_TYPE_LABEL, normDoc, type Customer, type DocType } from '@pos/shared';
import { useStore } from '../store';
import { api } from '../api';

const DOCS = Object.keys(DOC_TYPE_LABEL) as DocType[];
const maskPhone = (p: string) => (p.length > 4 ? '••• ' + p.slice(-4) : p);
export const customerLine = (c: Customer) => [c.docNumber && `${c.docType} ${c.docNumber}`, c.phone, c.address].filter(Boolean).join(' · ');

/** Búsqueda en el servidor (la base completa nunca viaja al navegador). */
function useCustomerSearch(q: string, doc: string) {
  const [res, setRes] = useState<Customer[] | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => {
    const d = normDoc(doc); const t = q.trim();
    if (d.length < 5 && t.length < 3) { setRes(null); return }
    setBusy(true);
    const h = setTimeout(() => {
      api<Customer[]>('GET', `/customers?${d.length >= 5 ? 'doc=' + encodeURIComponent(d) : 'q=' + encodeURIComponent(t)}`).then(setRes).catch(() => setRes([])).finally(() => setBusy(false));
    }, 300);
    return () => clearTimeout(h);
  }, [q, doc]);
  return { res, busy };
}

export function DocInput({ type, num, onType, onNum, autoFocus }: { type: DocType | ''; num: string; onType: (t: DocType) => void; onNum: (n: string) => void; autoFocus?: boolean }) {
  return (
    <div className="row" style={{ gap: 6 }}>
      <select className="input" style={{ width: 88 }} value={type || 'CC'} onChange={e => onType(e.target.value as DocType)} aria-label="Tipo de identificación" title={DOC_TYPE_LABEL[(type || 'CC') as DocType]}>{DOCS.map(d => <option key={d} value={d}>{d}</option>)}</select>
      <input className="input mono grow" inputMode="numeric" autoFocus={autoFocus} placeholder="Número de identificación" value={num} onChange={e => onNum(e.target.value)} />
    </div>
  );
}

export function CustomerForm({ initial, needAddress, needDoc, onSaved, onCancel }: { initial?: Partial<Customer>; needAddress?: boolean; needDoc?: boolean; onSaved: (c: Customer) => void; onCancel?: () => void }) {
  const { act } = useStore();
  const [f, setF] = useState({ name: initial?.name || '', phone: initial?.phone || '', address: initial?.address || '', reference: initial?.reference || '', notes: initial?.notes || '', docType: (initial?.docType || 'CC') as DocType, docNumber: initial?.docNumber || '' });
  const ok = f.name.trim() && (!needAddress || (f.phone.trim().length >= 7 && f.address.trim())) && (!needDoc || normDoc(f.docNumber).length >= 5);
  const save = async () => {
    const body = { ...f, docType: f.docNumber ? f.docType : '' };
    const r = initial?.id ? await act<Customer>('PUT', `/customers/${initial.id}`, body, 'Cliente actualizado') : await act<Customer>('POST', '/customers', body, 'Cliente guardado');
    if (r) onSaved(r);
  };
  return (
    <div className="col gap12">
      <div className="grid2">
        <label className="field"><span>Nombre</span><input className="input" autoFocus value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <label className="field"><span>Celular{needAddress ? '' : ' (opcional)'}</span><input className="input mono" inputMode="tel" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} /></label>
      </div>
      <div className="field"><span>Identificación{needDoc ? '' : ' (opcional)'}</span><DocInput type={f.docType} num={f.docNumber} onType={t => setF({ ...f, docType: t })} onNum={n => setF({ ...f, docNumber: n })} /></div>
      <label className="field"><span>Dirección{needAddress ? '' : ' (opcional)'}</span><input className="input" value={f.address} onChange={e => setF({ ...f, address: e.target.value })} /></label>
      <div className="grid2">
        <label className="field"><span>Referencia</span><input className="input" placeholder="Ej.: casa esquinera, portón azul" value={f.reference} onChange={e => setF({ ...f, reference: e.target.value })} /></label>
        <label className="field"><span>Observaciones</span><input className="input" value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></label>
      </div>
      {needAddress && !ok && <div className="faint small">Para domicilio se necesitan nombre, celular y dirección.</div>}
      <div className="row end">{onCancel && <button className="btn" onClick={onCancel}>Cancelar</button>}<button className="btn primary" disabled={!ok} onClick={save}>Guardar cliente</button></div>
    </div>
  );
}

/** Buscar (por cédula, nombre o celular) o crear un cliente. */
export function CustomerPicker({ value, onChange, needAddress, needDoc }: { value: Customer | null; onChange: (c: Customer | null) => void; needAddress?: boolean; needDoc?: boolean }) {
  const [q, setQ] = useState(''); const [doc, setDoc] = useState(''); const [dt, setDt] = useState<DocType>('CC'); const [creating, setCreating] = useState(false);
  const { res, busy } = useCustomerSearch(q, doc);
  if (creating) return <CustomerForm needAddress={needAddress} needDoc={needDoc} initial={{ docType: dt, docNumber: doc, name: /\d/.test(q) ? '' : q, phone: /\d/.test(q) ? q : '' }} onSaved={c => { onChange(c); setCreating(false) }} onCancel={() => setCreating(false)} />;
  if (value) return (
    <div className="card tight row">
      <UserRound size={18} className="faint" />
      <div className="grow"><b>{value.name}</b><div className="muted small">{customerLine(value) || 'Sin datos de contacto'}</div>
        {needAddress && (!value.phone || !value.address) && <div className="small" style={{ color: 'var(--bad)' }}>Falta celular o dirección para el domicilio.</div>}
        {needDoc && !value.docNumber && <div className="small" style={{ color: 'var(--bad)' }}>Falta la identificación.</div>}</div>
      <button className="btn sm" onClick={() => onChange(null)}>Cambiar</button>
    </div>
  );
  return (
    <div className="col">
      <DocInput type={dt} num={doc} onType={setDt} onNum={setDoc} />
      <div className="row"><div className="rel grow"><Search size={16} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--faint)' }} /><input className="input" style={{ paddingLeft: 34 }} placeholder="O busca por nombre o celular" value={q} onChange={e => setQ(e.target.value)} /></div>
        <button className="btn" onClick={() => setCreating(true)}><UserPlus size={16} />Nuevo</button></div>
      <div className="col gap4">
        {busy && <Loader2 size={16} className="spin faint" />}
        {res?.map(c => <button key={c.id} className="btn ghost" style={{ justifyContent: 'flex-start', height: 'auto', padding: '8px 10px', textAlign: 'left' }} onClick={() => onChange(c)}><Check size={14} className="faint" /><span className="grow"><b>{c.name}</b> <span className="muted small">{c.docNumber ? `${c.docType} ${c.docNumber}` : maskPhone(c.phone)}</span><br /><span className="faint tiny">{c.address}</span></span></button>)}
        {res && res.length === 0 && <div className="faint small">No está registrado. Créalo con «Nuevo».</div>}
      </div>
    </div>
  );
}

export interface SaleCustomer { customerId?: string; customer?: { docType: DocType; docNumber: string; name: string; phone: string }; label: string; hasDoc: boolean }

/**
 * Sección compacta «Cliente» de la venta rápida. Al escribir la cédula busca sola;
 * si el cliente existe lo toma, si no deja crearlo con la misma venta. Nada es obligatorio salvo la identificación del comprobante con datos.
 */
export function CustomerQuick({ value, onChange, needDoc, resetKey }: { value: SaleCustomer | null; onChange: (v: SaleCustomer | null) => void; needDoc: boolean; resetKey: number }) {
  const [open, setOpen] = useState(!!value?.customer);
  // Conserva lo escrito si la sección se vuelve a montar (por ejemplo al reabrir el panel en el celular).
  const [dt, setDt] = useState<DocType>(value?.customer?.docType || 'CC'); const [doc, setDoc] = useState(value?.customer?.docNumber || ''); const [name, setName] = useState(value?.customer?.name || ''); const [phone, setPhone] = useState(value?.customer?.phone || ''); const [q, setQ] = useState('');
  const [found, setFound] = useState<Customer | null>(null);
  const { res, busy } = useCustomerSearch('', doc);
  const byName = useCustomerSearch(q, '');
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return } setOpen(false); setDoc(''); setName(''); setPhone(''); setQ(''); setFound(null) }, [resetKey]);
  useEffect(() => { if (needDoc) setOpen(true) }, [needDoc]);
  // Cliente encontrado por cédula: se selecciona solo.
  useEffect(() => { if (res && res[0]) { setFound(res[0]); onChange({ customerId: res[0].id, label: res[0].name, hasDoc: !!res[0].docNumber }) } else if (res) setFound(null) }, [res]); // eslint-disable-line
  // Cliente nuevo: se crea junto con la venta (el servidor evita duplicados).
  useEffect(() => {
    if (found) return;
    const d = normDoc(doc);
    if (d || name.trim() || phone.trim()) onChange({ customer: { docType: dt, docNumber: d, name: name.trim(), phone: phone.trim() }, label: name.trim() || (d ? `${dt} ${d}` : phone), hasDoc: d.length >= 5 });
    else if (!value?.customerId) onChange(null);
  }, [dt, doc, name, phone, found]); // eslint-disable-line
  const pick = (c: Customer) => { setFound(c); setDoc(c.docNumber); setDt((c.docType || 'CC') as DocType); setQ(''); onChange({ customerId: c.id, label: c.name, hasDoc: !!c.docNumber }) };
  return (
    <div className="collapse">
      <button onClick={() => setOpen(o => !o)} aria-expanded={open}>{open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}<span className="grow">Cliente</span><span className={'chip ' + (value ? 'accent' : '')}>{value ? value.label : 'Consumidor final'}</span></button>
      {open && <div>
        <DocInput type={dt} num={doc} onType={setDt} onNum={v => { setDoc(v); setFound(null) }} />
        {busy && <span className="faint tiny">Buscando…</span>}
        {found ? (
          <div className="card tight row"><Check size={16} color="var(--ok)" /><div className="grow"><b>{found.name}</b><div className="faint tiny">{customerLine(found)}</div></div><span className="chip ok">Registrado</span></div>
        ) : <>
          {normDoc(doc).length >= 5 && res && <span className="faint tiny">No está registrado: se guardará con esta venta.</span>}
          <div className="row" style={{ gap: 6 }}>
            <input className="input grow" placeholder="Nombre (opcional)" value={name} onChange={e => setName(e.target.value)} />
            <input className="input mono" style={{ width: 130 }} inputMode="tel" placeholder="Celular" value={phone} onChange={e => setPhone(e.target.value)} />
          </div>
          <div className="rel"><Search size={14} style={{ position: 'absolute', left: 10, top: 13, color: 'var(--faint)' }} /><input className="input" style={{ paddingLeft: 30 }} placeholder="Buscar por nombre o celular" value={q} onChange={e => setQ(e.target.value)} /></div>
          {byName.res?.map(c => <button key={c.id} className="btn ghost sm" style={{ justifyContent: 'flex-start' }} onClick={() => pick(c)}>{c.name} <span className="faint">{c.docNumber || maskPhone(c.phone)}</span></button>)}
        </>}
        {needDoc && !(value?.hasDoc) && <span className="small" style={{ color: 'var(--bad)' }}>El comprobante con datos necesita el número de identificación.</span>}
        <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => { setDoc(''); setName(''); setPhone(''); setFound(null); onChange(null); setOpen(false) }}><X size={14} />Continuar sin datos del cliente</button>
      </div>}
    </div>
  );
}
