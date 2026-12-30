// Shared pieces of the staff console: the API call, small display helpers, an inline reason form (instead of browser
// prompts), the case list and the case workspace.
import { useEffect, useState, useCallback } from 'react';
import { StaffTable } from './table.jsx';
import { siteOrigin } from '../hosts.js';
import { createPortal } from 'react-dom';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Select } from '@nokgridcore/ui/select';
import { Option } from '@nokgridcore/ui/option';
import { Badge } from '@nokgridcore/ui/badge';
import { Icon } from '@nokgridcore/ui/icon';

export async function api(method, path, body) {
  const r = await fetch(path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || 'Something went wrong.'); e.status = r.status; throw e; }
  return data;
}
export const when = ms => (ms ? new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const date = d => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const gbp = p => (p < 0 ? '−' : '') + '£' + (Math.abs(p || 0) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const PRI = { P0: 'error', P1: 'warning', P2: 'info', P3: 'neutral' };
export const STATUS = { new: 'New', assigned: 'Assigned', in_review: 'In review', waiting: 'Waiting', resolved: 'Resolved', closed: 'Closed' };
export const TEAMS = ['support', 'rent', 'payments', 'finance', 'developers', 'investors', 'controls'];
export const go = hash => { location.hash = hash; };

// Loads data and reloads on demand; errors are shown, not thrown.
export function useLoad(path) {
  const [data, setData] = useState(null), [err, setErr] = useState('');
  const load = useCallback(() => { if (!path) return Promise.resolve(); setErr(''); return api('GET', path).then(setData).catch(x => setErr(x.message)); }, [path]);
  useEffect(() => { load(); }, [load]);
  return { data, err, load, setData };
}
export const Err = ({ children }) => (children ? <p className="ad-err" role="alert">{children}</p> : null);
export const Ok = ({ children }) => (children ? <p className="ad-ok" role="status">{children}</p> : null);
// "By continuing you accept the Terms and the Privacy notice" under the developer and investor sign-up forms. The
// documents are pages of the website: same site on rentwatch.org.uk (and locally), the website's address from app.*.
export const legalHref = to => `${siteOrigin()}/#${to}`;
export const LegalNote = () => (
  <p className="ad-muted ad-legal">By continuing you accept the <a href={legalHref('terms')} target="_blank" rel="noopener noreferrer">Terms</a> and
    the <a href={legalHref('privacy')} target="_blank" rel="noopener noreferrer">Privacy notice</a>.</p>
);
// Detail that experienced users rarely need, folded under the line it explains (rules, how something is calculated).
// Figure tiles: [value, label, bad, subtitle]. The value is always a figure ('—' when there is none, with the reason as
// the subtitle); states and names go in a facts list, not a tile (Founder, 30 Dec 2026).
export const Tiles = ({ items }) => <div className="ad-kpis">{items.map(([v, l, bad, sub]) => <div key={l}><b className={bad ? 'ad-late' : ''}>{v}</b><span>{l}</span>{sub && <small>{sub}</small>}</div>)}</div>;
export const Facts = ({ items }) => <dl className="ad-facts ad-facts-wide">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
export const More = ({ label = 'How this works', children }) => <details className="ad-more"><summary>{label}</summary><p className="ad-muted">{children}</p></details>;
export const Pri = ({ p }) => <Badge variant={PRI[p]} appearance="tinted" size="small" label={p} />;
export const Tag = ({ tone = 'neutral', children }) => <Badge variant={tone} appearance="tinted" size="small" label={String(children)} />;

// Asks for a reason (and optional fields) inline, then runs the action.
export function ReasonForm({ label = 'Reason', fields = [], submitLabel = 'Confirm', onSubmit, onCancel }) {
  const [v, setV] = useState({}), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const submit = async e => {
    e.preventDefault(); setErr('');
    if (label && !String(v.reason || '').trim()) return setErr(`${label} is required.`);
    setBusy(true);
    try { await onSubmit(v); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <form className="ad-form" onSubmit={submit} noValidate>
      {fields.map(f => f.options
        ? <Select key={f.name} label={f.label} value={v[f.name] ?? f.value ?? ''} onValueChange={x => setV(s => ({ ...s, [f.name]: x }))}>{f.options.map(([k, l]) => <Option key={k} value={k} label={l}>{l}</Option>)}</Select>
        : <Input key={f.name} label={f.label} type={f.type || 'text'} value={v[f.name] ?? ''} onChange={e => setV(s => ({ ...s, [f.name]: e.target.value }))} />)}
      {label && <Input label={label} value={v.reason || ''} onChange={e => setV(s => ({ ...s, reason: e.target.value }))} />}
      <Err>{err}</Err>
      <div className="ad-actions"><Button size="sm" type="submit" disabled={busy}>{submitLabel}</Button>{onCancel && <Button size="sm" variant="tertiary" type="button" onClick={onCancel}>Cancel</Button>}</div>
    </form>
  );
}

// A button that, when it can't be used, says why instead of silently disappearing.
export function Act({ blocked, off, onClick, children, variant = 'tertiary' }) {
  return (
    <span className="ad-act">
      <Button size="sm" variant={variant} onClick={onClick} disabled={!!(blocked || off)} title={off || undefined}>{children}</Button>
      {blocked && <span className="ad-why">{blocked}</span>}
    </span>
  );
}

/* ---------- case list ---------- */
export function CaseList({ me, filters = {}, empty = 'Nothing here. Good.', onOpen }) {
  const q = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  const { data, err, load } = useLoad('/api/v1/ops/queue' + (q ? '?' + q : ''));
  const [open, setOpen] = useState(null);
  const pick = id => (onOpen ? onOpen(id) : setOpen(id));
  return (
    <>
      <Err>{err}</Err>
      {data?.summary && <p className="ad-muted">Workload: {data.summary.map(s => `${s.team} ${s.priority}: ${s.n}`).join(' · ') || 'nothing open'}</p>}
      <StaffTable cols={[{ label: 'Priority', grow: 0.5 }, { label: 'Case', grow: 3 }, 'Team', 'Status', 'Owner', 'Due']} rows={<>
          {(data?.cases || []).map(c => (
            <tr key={c.id} onClick={() => pick(c.id)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && pick(c.id)}>
              <td><Pri p={c.priority} /></td>
              <td><b>{c.title}</b><div className="ad-muted ad-clip">{c.reason}</div></td>
              <td>{c.team}</td><td>{STATUS[c.status]}</td>
              <td>{c.owner ? (c.owner === me.id ? 'You' : 'Assigned') : <span className="ad-muted">Unassigned</span>}</td>
              <td className={c.breached ? 'ad-late' : ''}>{when(c.dueAt)}{c.breached ? ' · late' : ''}</td>
            </tr>
          ))}
          {data && !data.cases.length && <tr><td colSpan={6} className="ad-muted">{empty}</td></tr>}
        </>} />
      {open && <CaseView id={open} me={me} onClose={() => setOpen(null)} onChanged={load} />}
    </>
  );
}

/* ---------- case workspace ---------- */
// Reason, owner, urgency, deadline and active holds sit above the evidence. Internal notes, customer replies and
// signed decisions are kept apart. A disabled action explains its blocker.
export function CaseView({ id, me, onClose, onChanged = () => {} }) {
  const [c, setC] = useState(null), [err, setErr] = useState(''), [form, setForm] = useState(null), [people, setPeople] = useState([]);
  const load = useCallback(() => api('GET', `/api/v1/cases/${id}`).then(setC).catch(x => setErr(x.message)), [id]);
  useEffect(() => { load(); api('GET', '/api/v1/ops/colleagues').then(setPeople).catch(() => {}); }, [load]);
  const act = async (path, body = {}) => {
    setErr('');
    try { await api('POST', `/api/v1/cases/${id}/${path}`, { rev: c.rev, ...body }); setForm(null); await load(); onChanged(); }
    catch (x) { setErr(x.message); if (x.status === 409) load(); throw x; }
  };
  const safe = p => p.catch(() => {});
  useEffect(() => { const k = e => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onClose]);
  // The case panel and its backdrop sit above the whole console, navigation included; the backdrop closes the panel.
  const layer = panel => createPortal(<div className="ad-overlay"><div className="ad-scrim" aria-hidden="true" onClick={onClose} />{panel}</div>, document.body);
  if (!c) return layer(<aside className="ad-drawer"><p>{err || 'Loading…'}</p></aside>);
  const mine = c.owner === me.id, done = ['resolved', 'closed'].includes(c.status);
  const notOwner = !c.owner ? 'Claim the case first.' : !mine ? 'Only the case owner can do this.' : null;
  const next = !c.owner ? 'Claim this case to work on it.' : c.pendingOwner === me.id ? 'Accept the handoff to take it over.' : !mine ? `${c.ownerName || 'A colleague'} owns this case.`
    : c.status === 'assigned' ? 'Start the review: compare the evidence.' : c.status === 'in_review' ? (c.providerPending ? 'Waiting for the provider before resolving.' : 'Record the decision, or wait for a named dependency.')
    : c.status === 'waiting' ? `Follow up with ${c.dependency} by ${when(c.followUp)}.` : c.status === 'resolved' ? 'Check the result is confirmed, then close.' : 'Closed. A reply or reversal reopens it.';
  const internal = c.events.filter(e => e.vis !== 'customer' && e.kind !== 'decision'), replies = c.events.filter(e => e.vis === 'customer'), decisions = c.events.filter(e => e.kind === 'decision');
  return layer(
    <aside className="ad-drawer" role="dialog" aria-modal="true" aria-label="Case">
      <header className="ad-drawer-head">
        <div><Pri p={c.priority} /> <span className="ad-muted">{c.team} · {STATUS[c.status]}</span><h2>{c.title}</h2></div>
        <Button variant="tertiary" size="sm" onClick={onClose} aria-label="Close"><Icon name="X" size="sm" /></Button>
      </header>
      <dl className="ad-facts">
        <div><dt>Why</dt><dd>{c.reason}</dd></div>
        <div><dt>Owner</dt><dd>{c.owner ? (mine ? 'You' : c.ownerName || 'A colleague') : 'Unassigned'}{c.pendingOwner ? ' (handoff pending)' : ''}</dd></div>
        <div><dt>Due</dt><dd className={c.breached ? 'ad-late' : ''}>{when(c.dueAt)}{c.breached ? ' · target missed' : ''}</dd></div>
        <div><dt>Holds</dt><dd>{c.holds?.length ? c.holds.map(h => <div key={h.id}><Tag tone="warning">{h.type.replace('_', ' ')}</Tag> {h.reason}</div>) : <span className="ad-muted">No active hold</span>}</dd></div>
        {c.related && <div><dt>Record</dt><dd><a href={`#rent?t=${c.related.id}`} onClick={onClose}>{c.related.title}</a><div className="ad-muted">{c.related.detail}</div></dd></div>}
        {c.dependency && <div><dt>Waiting for</dt><dd>{c.dependency} (follow up {when(c.followUp)})</dd></div>}
        {c.providerPending && <div><dt>Provider</dt><dd>Waiting for the provider's response. The case stays open until it arrives.</dd></div>}
      </dl>
      <p className="ad-next"><Icon name="ArrowRight" size="sm" aria-hidden="true" /> {next}</p>
      <div className="ad-actions">
        {!c.owner && !done && <Act variant="primary" onClick={() => safe(act('claim'))}>Claim</Act>}
        {c.pendingOwner === me.id && <Act variant="primary" onClick={() => safe(act('accept'))}>Accept handoff</Act>}
        {!done && <Act off={notOwner} blocked={!notOwner && c.status === 'in_review' ? 'Already in review.' : null} onClick={() => safe(act('review'))}>Start review</Act>}
        {!done && <Act off={notOwner} blocked={!notOwner && c.priority === 'P0' ? 'A P0 case can not wait.' : null} onClick={() => setForm('wait')}>Wait</Act>}
        {!done && <Act off={notOwner} onClick={() => setForm('handoff')}>Hand off</Act>}
        {!done && <Act off={notOwner} blocked={!notOwner && c.providerPending ? 'The provider has not answered yet.' : null} onClick={() => setForm('resolve')}>Resolve</Act>}
        {c.status === 'resolved' && <Act off={notOwner} onClick={() => safe(act('close'))}>Close</Act>}
        <Act onClick={() => setForm('note')}>Internal note</Act>
        <Act onClick={() => setForm('reply')}>Customer reply</Act>
      </div>
      {form === 'wait' && <ReasonForm label="Waiting for (customer, partner, provider or approval)" fields={[{ name: 'date', label: 'Follow up on', type: 'date' }]} submitLabel="Wait" onCancel={() => setForm(null)}
        onSubmit={v => act('wait', { dependency: v.reason, followUp: v.date ? Date.parse(v.date + 'T09:00:00Z') : null })} />}
      {form === 'handoff' && <ReasonForm label="Reason for the handoff" fields={[{ name: 'to', label: 'Hand off to', options: people.filter(p => !p.you).map(p => [p.id, `${p.name} (${p.roles.join(', ')})`]) }]} submitLabel="Propose handoff" onCancel={() => setForm(null)}
        onSubmit={v => act('handoff', { to: v.to, reason: v.reason })} />}
      {form === 'resolve' && <ReasonForm label="Reason" fields={[{ name: 'code', label: 'Decision code', options: (me.decisionCodes || []).map(k => [k, k.replace(/_/g, ' ')]) }, { name: 'result', label: 'Confirmed result' }, { name: 'evidence', label: 'Evidence reference' }]} submitLabel="Record decision" onCancel={() => setForm(null)}
        onSubmit={v => act('resolve', { code: v.code, reason: v.reason, result: v.result, evidence: v.evidence })} />}
      {form === 'note' && <ReasonForm label="Internal note (staff only)" submitLabel="Add note" onCancel={() => setForm(null)} onSubmit={v => act('notes', { text: v.reason, vis: 'internal' })} />}
      {form === 'reply' && <>
        <p className="ad-muted ad-preview"><b>To:</b> {c.related ? `the customer on ${c.related.title}` : 'the customer who raised this case'}. Recorded here; send it from the support inbox (console sending is off).</p>
        <ReasonForm label="Customer-facing reply" submitLabel="Record reply" onCancel={() => setForm(null)} onSubmit={v => act('notes', { text: v.reason, vis: 'customer' })} />
      </>}
      <Err>{err}</Err>
      {decisions.length > 0 && <><h3>Decisions</h3><ol className="ad-timeline">{decisions.map((e, i) => <li key={i} className="k-decision"><span className="ad-muted">{when(e.at)} · {e.actor}</span><p>{e.text}</p></li>)}</ol></>}
      {replies.length > 0 && <><h3>Customer replies</h3><ol className="ad-timeline">{replies.map((e, i) => <li key={i} className="k-reply"><span className="ad-muted">{when(e.at)} · {e.actor}</span><p>{e.text}</p></li>)}</ol></>}
      <h3>Activity and internal notes</h3>
      <ol className="ad-timeline">{internal.map((e, i) => <li key={i} className={'k-' + e.kind}><span className="ad-muted">{when(e.at)} · {e.actor}</span><p>{e.text}</p></li>)}</ol>
    </aside>
  );
}
