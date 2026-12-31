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
import { Tab } from '@nokgridcore/ui/tab';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Checkbox } from '@nokgridcore/ui/checkbox';
import { TextArea } from '@nokgridcore/ui/textarea';
import { Loading, Failed, Pending, Text, Bone, boneCells } from '../loading.jsx';
export { Loading, Failed, Pending, Text, Bone };

export async function api(method, path, body) {
  const r = await fetch(path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || 'Something went wrong.'); e.status = r.status; e.data = data; throw e; }
  return data;
}
// One date format across the console (admin plan, critique item 7): "31 Dec 2026" and "31 Dec 2026, 08:58", London time.
export const when = ms => (ms ? new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }) : '—');
export const date = d => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' }) : '—');
export const gbp = p => (p < 0 ? '−' : '') + '£' + (Math.abs(p || 0) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const PRI = { P0: 'error', P1: 'warning', P2: 'info', P3: 'neutral' };
// One label map for stored values (admin plan, critique item 6): staff read words, never keys like past_due or rent_collection.
export const LABELS = {
  plan: { trial: 'Trial', basic: 'Basic', premium: 'Premium', none: 'None' },
  state: { trialing: 'Trialing', active: 'Active', past_due: 'Past due', cancelling: 'Cancelling', lapsed: 'Lapsed', pending: 'Payment pending', none: 'No subscription', trial: 'Trialing', cancelled: 'Lapsed', grace_over: 'Lapsed' },
  tenancy: { draft: 'Draft', awaiting_payment: 'Awaiting payment', active: 'Active', referred: 'Referred', returned: 'Returned', ended: 'Ended', archived: 'Ended', deleted: 'Deleted' },
  account: { joined: 'Joined', invited: 'Invited', invite_expired: 'Invitation expired', not_invited: 'Not invited', closed: 'Closed' },
  collection: { not_set_up: 'Not set up', pending: 'Pending', action_required: 'Action required', ready: 'Ready', restricted: 'Restricted' },
  step: { details: 'Details given', verified: 'Code verified', tenancies: 'Tenancies added', payment_pending: 'Payment pending', paid: 'Paid' },
  buy: { awaiting: 'Awaiting the bank', paid: 'Paid', failed: 'Failed', charging: 'Charging', expired: 'Expired' },
  invite: { open: 'Open', used: 'Used', cancelled: 'Cancelled', expired: 'Expired' },
  role: { support: 'Support', rent: 'Rent', verification: 'Verification', finance: 'Finance', reviewer: 'Reviewer', engineering: 'Engineering', manager: 'Manager', compliance: 'Compliance', owner: 'Owner', readonly: 'Read-only' },
  team: { support: 'Support', rent: 'Rent', payments: 'Payments', finance: 'Finance', developers: 'Developers', investors: 'Investors', controls: 'Controls', lettings: 'Lettings' },
  status: { paid: 'Paid', open: 'Open', void: 'Void', draft: 'Draft', uncollectible: 'Uncollectible', pending: 'Pending', confirmed: 'Confirmed', unsubscribed: 'Unsubscribed', approved: 'Approved', declined: 'Declined', corrections: 'Changes requested', new: 'New', reviewing: 'Reviewing', requested: 'Requested', submitted: 'Submitted', failed: 'Failed', quarantined: 'Quarantined', received: 'Received', done: 'Done', rejected: 'Rejected', queued: 'Queued', sent: 'Sent', delivered: 'Delivered', cancelled: 'Cancelled', suspended: 'Suspended', active: 'Active' },
  contact: { normal: 'Normal', paused: 'Paused' },
};
// The word for a stored value; unknown values are made readable ("rent_review" -> "Rent review").
export const label = (kind, v) => (v == null || v === '' ? '—' : LABELS[kind]?.[v] || String(v).replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()));
const TONE = { active: 'success', ready: 'success', joined: 'success', paid: 'success', trialing: 'info', invited: 'info', awaiting_payment: 'warning', awaiting: 'warning', past_due: 'error', failed: 'error',
  restricted: 'error', lapsed: 'neutral', invite_expired: 'warning', action_required: 'warning', paused: 'warning', ended: 'neutral' };
// A stored state as a tinted badge with its word.
export const State = ({ kind, v }) => <Badge variant={TONE[v] || 'neutral'} appearance="tinted" size="small" label={label(kind, v)} />;
export const num = n => (n == null ? '—' : Number(n).toLocaleString('en-GB'));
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

/* ---------- loading (Founder, 30 Dec 2026): skeletons of the staff screens, web/loading.jsx ---------- */
// While a useLoad call waits: its skeleton (children). When it failed: Try again (the page's <Err> above says what
// went wrong). Once the data is there: nothing.
export function Wait({ q, label, children }) {
  if (q.data) return null;
  if (q.err) return <Failed onRetry={q.load} />;
  return <Loading label={label}>{children}</Loading>;
}
// Figure tiles with bones for the figure and its label.
export const AdSkTiles = ({ n = 4, sub = false }) => (
  <div className="ad-kpis" aria-hidden="true">
    {Array.from({ length: n }, (_, i) => <div key={i}><b><Text w="1.4em" /></b><span><Text w={['70%', '55%', '62%', '75%'][i % 4]} /></span>{sub && <small><Text w="80%" /></small>}</div>)}
  </div>
);
// A staff table with its real column headers and bone rows. widths: per column, a bar width or [line 1, line 2].
export function AdSkTable({ cols, rows = 3, widths }) {
  const w = widths || cols.map((c, j) => (j === cols.length - 1 && !(c?.label ?? c) ? '' : '70%'));
  return <div aria-hidden="true" className="sk-inert"><StaffTable cols={cols} rows={Array.from({ length: rows }, (_, i) => <tr key={i}>{boneCells(w).map((c, j) => <td key={j}>{c}</td>)}</tr>)} /></div>;
}
// A workspace section: a real title (or a bone), an intro line, and its body.
export const AdSkSection = ({ title, intro = false, children }) => (
  <section className="ad-section">
    <div className="ad-section-head"><div style={{ flex: 1 }}>{title ? <h2>{title}</h2> : <h2 aria-hidden="true"><Text w="200px" /></h2>}{intro && <p className="ad-muted" aria-hidden="true"><Text w="min(420px, 80%)" /></p>}</div></div>
    {children}
  </section>
);
// Starting up the staff console, the developer workspace or the investor area: the signed-in shell (sidebar and the
// page) for whoever signed in last on this device, otherwise the sign-in card. The device keeps "1" under `key` (the
// admin keeps the names of the workspaces in its menu instead, so the menu skeleton has the same items); nothing personal.
export const seenBefore = key => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
export const rememberSeen = (key, on) => { try { if (on) localStorage.setItem(key, on === true ? '1' : String(on)); else localStorage.removeItem(key); } catch { /* storage unavailable */ } };
export function ShellSkeleton({ signedIn, brand, nav, page, title, label, account, children }) {
  if (!signedIn) return (
    <main className="ad-auth">
      <Loading label={label} className="ad-auth-card">
        {brand}
        <p className="ad-muted" aria-hidden="true"><Text w="85%" /></p>
        {[0, 1].map(i => <span key={i} aria-hidden="true"><span className="sk-label"><Text w="35%" /></span><Bone className="sk-input" w="100%" /></span>)}
        <Bone className="sk-btn" w="100%" />
      </Loading>
    </main>
  );
  return (
    <div className="ad-shell">
      <nav className="ad-side" aria-hidden="true">
        {brand}
        {/* Each item as wide as its label, so the menu wraps the same way on phones. */}
        {nav.map(([k, l]) => <a key={k} className={page === k ? 'on' : ''}><Bone w={16} h={16} r={4} /><Text w={`${(l || '').length * 0.55}em`} /></a>)}
        <div className="ad-me"><b><Text w="7em" /></b><span className="ad-muted"><Text w="10em" /></span>{account && <a><Bone w={16} h={16} r={4} /><Text w={`${account.length * 0.55}em`} /></a>}<Bone className="sk-btn sm" w="9em" /></div>
      </nav>
      <main className="ad-main">
        <Loading label={label}>
          {title ? <h1>{title}</h1> : <h1 aria-hidden="true"><Text w="160px" /></h1>}
          {children || <AdSkTable cols={['', '', '', '']} rows={4} widths={['70%', '60%', '50%', '40%']} />}
        </Loading>
      </main>
    </div>
  );
}
// Form fields (label over input) while a form's details load, e.g. a reset or invitation link being checked.
export const AdSkFields = ({ n = 2, label }) => (
  <Loading label={label} className="sk-fields">
    {Array.from({ length: n }, (_, i) => <span key={i} className="sk-field" aria-hidden="true"><span className="sk-label"><Text w={['40%', '30%', '45%'][i % 3]} /></span><Bone className="sk-input" w="100%" /></span>)}
  </Loading>
);
export const CASE_COLS = [{ label: 'Priority', grow: 0.5 }, { label: 'Case', grow: 3 }, 'Team', 'Status', 'Owner', 'Due'];
export const CASE_WIDTHS = ['2.4em', ['70%', '90%'], '60%', '60%', '60%', '70%'];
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
// A figure that has no source data is null: it shows a grey dash with "No data" underneath, never 0 (critique item 9).
const noData = ([v, l, bad, sub]) => (v == null ? ['—', l, 'none', sub || 'No data'] : [v, l, bad, sub]);
export const Tiles = ({ items }) => <div className="ad-kpis">{items.map(noData).map(([v, l, bad, sub]) => <div key={l} className={bad === 'none' ? 'ad-nodata' : undefined}><b className={bad && bad !== 'none' ? 'ad-late' : ''}>{v}</b><span>{l}</span>{sub && <small>{sub}</small>}</div>)}</div>;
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
      <div className="ad-actions"><Button size="sm" type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy}>{submitLabel}</Pending></Button>{onCancel && <Button size="sm" variant="tertiary" type="button" onClick={onCancel}>Cancel</Button>}</div>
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
      {data?.summary && <p className="ad-muted">Workload: {data.summary.map(s => `${label('team', s.team)} ${s.priority}: ${s.n}`).join(' · ') || 'nothing open'}</p>}
      <Wait q={{ data, err, load }} label="cases"><p className="ad-muted" aria-hidden="true"><Text w="min(320px, 70%)" /></p><AdSkTable cols={CASE_COLS} rows={3} widths={CASE_WIDTHS} /></Wait>
      {data && <StaffTable cols={CASE_COLS} rows={<>
          {data.cases.map(c => (
            <tr key={c.id} onClick={() => pick(c.id)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && pick(c.id)}>
              <td><Pri p={c.priority} /></td>
              <td><b>{c.title}</b><div className="ad-muted ad-clip">{c.reason}</div></td>
              <td>{label('team', c.team)}</td><td>{STATUS[c.status]}</td>
              <td>{c.owner ? (c.owner === me.id ? 'You' : 'Assigned') : <span className="ad-muted">Unassigned</span>}</td>
              <td className={c.breached ? 'ad-late' : ''}>{when(c.dueAt)}{c.breached ? ' · late' : ''}</td>
            </tr>
          ))}
          {!data.cases.length && <tr><td colSpan={6} className="ad-muted">{empty}</td></tr>}
        </>} />}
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
  // While the case loads: the drawer at its size, with its header and facts as bones; a failure says why, with Try again.
  if (!c) return layer(
    <aside className="ad-drawer" role="dialog" aria-modal="true" aria-label="Case">
      <header className="ad-drawer-head">
        <div style={{ flex: 1 }} aria-hidden="true"><Bone className="sk-chip" w={34} h={20} /> <Text w="9em" /><h2><Text w="80%" /></h2></div>
        <Button variant="tertiary" size="sm" onClick={onClose} aria-label="Close"><Icon name="X" size="sm" /></Button>
      </header>
      {err ? <><Err>{err}</Err><Failed onRetry={load} /></> : (
        <Loading label="the case">
          <dl className="ad-facts" aria-hidden="true">{[0, 1, 2, 3, 4].map(i => <div key={i}><dt><Text w="70%" /></dt><dd><Text w={['60%', '45%', '70%', '50%', '65%'][i]} /></dd></div>)}</dl>
          <div className="ad-actions" aria-hidden="true"><Bone className="sk-btn sm" w={110} /><Bone className="sk-btn sm" w={90} /></div>
          <h3 className="ad-h2" aria-hidden="true"><Text w="8em" /></h3>
          <ul className="ad-timeline" aria-hidden="true">{[0, 1, 2].map(i => <li key={i}><Text w="40%" /><p><Text w="85%" /></p></li>)}</ul>
        </Loading>
      )}
    </aside>
  );
  const mine = c.owner === me.id, done = ['resolved', 'closed'].includes(c.status);
  const notOwner = !c.owner ? 'Claim the case first.' : !mine ? 'Only the case owner can do this.' : null;
  const next = !c.owner ? 'Claim this case to work on it.' : c.pendingOwner === me.id ? 'Accept the handoff to take it over.' : !mine ? `${c.ownerName || 'A colleague'} owns this case.`
    : c.status === 'assigned' ? 'Start the review: compare the evidence.' : c.status === 'in_review' ? (c.providerPending ? 'Waiting for the provider before resolving.' : 'Record the decision, or wait for a named dependency.')
    : c.status === 'waiting' ? `Follow up with ${c.dependency} by ${when(c.followUp)}.` : c.status === 'resolved' ? 'Check the result is confirmed, then close.' : 'Closed. A reply or reversal reopens it.';
  const internal = c.events.filter(e => e.vis !== 'customer' && e.kind !== 'decision'), replies = c.events.filter(e => e.vis === 'customer'), decisions = c.events.filter(e => e.kind === 'decision');
  return layer(
    <aside className="ad-drawer" role="dialog" aria-modal="true" aria-label="Case">
      <header className="ad-drawer-head">
        <div><Pri p={c.priority} /> <span className="ad-muted">{label('team', c.team)} · {STATUS[c.status]}</span><h2>{c.title}</h2></div>
        <Button variant="tertiary" size="sm" onClick={onClose} aria-label="Close"><Icon name="X" size="sm" /></Button>
      </header>
      <dl className="ad-facts">
        <div><dt>Why</dt><dd>{c.reason}</dd></div>
        <div><dt>Owner</dt><dd>{c.owner ? (mine ? 'You' : c.ownerName || 'A colleague') : 'Unassigned'}{c.pendingOwner ? ' (handoff pending)' : ''}</dd></div>
        <div><dt>Due</dt><dd className={c.breached ? 'ad-late' : ''}>{when(c.dueAt)}{c.breached ? ' · target missed' : ''}</dd></div>
        <div><dt>Holds</dt><dd>{c.holds?.length ? c.holds.map(h => <div key={h.id}><Tag tone="warning">{label('status', h.type)}</Tag> {h.reason}</div>) : <span className="ad-muted">No active hold</span>}</dd></div>
        {c.related && <div><dt>Record</dt><dd><a href={`#tenants/${encodeURIComponent(c.related.id)}/overview`} onClick={onClose}>{c.related.title}</a><div className="ad-muted">{c.related.detail}</div></dd></div>}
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

/* ---------- admin platform (Session A, 31 Dec 2026): routes, lists, purpose windows, notes, tabs ---------- */
export function useMedia(q) {
  const [on, setOn] = useState(() => typeof matchMedia === 'function' && matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q), f = () => setOn(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, [q]);
  return on;
}
// The hash route: #section/id/tab?filters. Filters live in the hash so a view can be shared with a colleague.
export function route() {
  const [path, qs = ''] = location.hash.slice(1).split('?');
  const [page = '', id = null, tab = null] = path.split('/').map(x => (x ? decodeURIComponent(x) : null));
  return { page: page || 'dashboard', id, tab, query: new URLSearchParams(qs) };
}
export const href = (page, id, tab, query) => '#' + [page, id, tab].filter(Boolean).map(encodeURIComponent).join('/') + (query && String(query) ? '?' + query : '');
const setQuery = q => { const r = route(); history.replaceState(null, '', href(r.page, r.id, r.tab, q)); };

// A list from the list contract: search, filters and sort in the hash; "Load more" follows the cursor.
export function useList(path, query) {
  const key = path + '?' + query;
  const [st, setSt] = useState({ key: null, items: [], next: null, total: 0, err: '', more: false });
  const load = useCallback(async (cursor) => {
    const q = new URLSearchParams(query);
    if (cursor) q.set('cursor', cursor);
    setSt(s => ({ ...s, err: '', more: !!cursor, ...(cursor ? {} : { key: null }) }));
    try {
      const d = await api('GET', `${path}?${q}`);
      setSt(s => ({ key, items: cursor ? [...s.items, ...d.items] : d.items, next: d.nextCursor, total: d.total, err: '', more: false, applied: d.applied }));
    } catch (x) { setSt(s => ({ ...s, err: x.message, more: false })); }
  }, [key]);
  useEffect(() => { load(null); }, [load]);
  return { ...st, ready: st.key === key, load };
}

// The list page: a search row, filter selects, the table with sortable headers, "1–25 of 132" and Load more.
// filters: [{ name, label, options: [[value, label]] }]; cols as StaffTable (with `sort`); row(item) → <tr>.
export function ListView({ path, label: what, filters = [], cols, widths, row, searchLabel, empty, emptyFiltered, defaultSort, extra = null }) {
  const r = route(), [, rerender] = useState(0);
  const query = new URLSearchParams([...r.query].filter(([k]) => k === 'q' || k === 'sort' || k.startsWith('f.')));
  const L = useList(path, query.toString());
  const [q, setQ] = useState(query.get('q') || '');
  const set = (k, v) => { const n = new URLSearchParams(query); if (v) n.set(k, v); else n.delete(k); n.delete('cursor'); setQuery(n); rerender(x => x + 1); };
  const filtered = [...query.keys()].some(k => k.startsWith('f.') || k === 'q');
  // Phones: the filters fold behind one button so the list starts on the first screen.
  const phone = useMedia('(max-width: 820px)'), [showFilters, setShowFilters] = useState(false);
  const setCount = [...query.keys()].filter(k => k.startsWith('f.')).length;
  const sort = query.get('sort') || L.applied?.sort || defaultSort;
  return (
    <section className="ad-list">
      <form className="ad-search" role="search" onSubmit={e => { e.preventDefault(); set('q', q.trim()); }}>
        <Input label={searchLabel} value={q} onChange={e => setQ(e.target.value)} />
        <Button type="submit" variant="tertiary"><Icon name="Search" size="sm" aria-hidden="true" /> Search</Button>
      </form>
      {filters.length > 0 && phone && <Button variant="tertiary" size="sm" className="ad-filter-toggle" aria-expanded={showFilters} onClick={() => setShowFilters(x => !x)}>
        <Icon name="SlidersHorizontal" size="sm" aria-hidden="true" /> Filters{setCount ? ` (${setCount} set)` : ''}</Button>}
      {filters.length > 0 && (!phone || showFilters) && <div className="ad-filters">
        {filters.map(f => {
          const v = query.get('f.' + f.name) ?? L.applied?.filters?.[f.name] ?? '';
          return <Select key={f.name} label={f.label} value={v} onValueChange={x => set('f.' + f.name, x)}>{[...(f.noAny ? [] : [['', f.any || 'Any']]), ...f.options].map(([k, l]) => <Option key={k || 'any'} value={k} label={l}>{l}</Option>)}</Select>;
        })}
      </div>}
      {extra}
      <Err>{L.err}</Err>
      {!L.ready && !L.err && <Loading label={what}><p className="ad-muted ad-count" aria-hidden="true"><Text w="7em" /></p><AdSkTable cols={cols} rows={6} widths={widths} /></Loading>}
      {!L.ready && L.err && <Failed onRetry={() => L.load(null)} />}
      {L.ready && <>
        <p className="ad-muted ad-count" aria-live="polite">{L.total === 0 ? 'No results' : `1–${L.items.length.toLocaleString('en-GB')} of ${typeof L.total === 'number' ? L.total.toLocaleString('en-GB') : L.total}`}</p>
        <StaffTable label={what} cols={cols} sort={sort} onSort={v => set('sort', v)} empty={filtered ? (emptyFiltered || 'Nothing matches these filters.') : empty} rows={L.items.map(row)} />
        {L.next && <div className="ad-gap"><Button variant="tertiary" onClick={() => L.load(L.next)} disabled={L.more} aria-busy={L.more || undefined}><Pending busy={L.more} pending="Loading…">Load more</Pending></Button></div>}
      </>}
    </section>
  );
}

// Tabs of a record, kept in the hash (#landlords/<id>/<tab>).
export function RecordTabs({ tabs, tab, page, id, label: what }) {
  const i = Math.max(0, tabs.findIndex(([k]) => k === tab));
  return <div className="ad-tabs"><TabGroup activeIndex={i} onActiveIndexChange={n => { location.hash = href(page, id, tabs[n][0]); }} role="tablist" aria-label={what}>{tabs.map(([k, l]) => <Tab key={k} label={l} role="tab" aria-selected={tabs[i][0] === k} />)}</TabGroup></div>;
}

// Loads a purpose-bound record. The server answers 428 without a live purpose window; the tab then shows the purpose
// prompt in place (not a modal), and loads once a purpose is chosen.
export function usePurposeLoad(path) {
  const [st, setSt] = useState({ data: null, err: '', purpose: null });
  const load = useCallback(() => { setSt(s => ({ ...s, err: '' })); return api('GET', path).then(d => setSt({ data: d, err: '', purpose: null })).catch(x => setSt({ data: null, err: x.status === 428 ? '' : x.message, purpose: x.status === 428 ? x.data : null })); }, [path]);
  useEffect(() => { load(); }, [load]);
  return { ...st, load };
}
const PURPOSE_HELP = { service_fulfilment: 'Arranging or carrying out this booking', customer_request: 'The customer asked us for help', payment_investigation: 'A payment, refund or dispute needs checking', safeguarding: 'Someone may be at risk', legal_request: 'A court, police or subject access request', fraud_check: 'Signs of fraud or account takeover', quality_check: 'Checking our own work' };
// `suggested` (from the server's 428): a prefilled purpose and reference, so the usual case is one click (Inventory &
// repairs: "inventory or repair booking" with the booking's reference). Staff can still choose another purpose.
export function PurposePrompt({ subjectKind, subjectId, what, purposes, suggested = null, onDone, onCancel }) {
  const [v, setV] = useState({ purpose: suggested?.purpose || '', ref: suggested?.ref || '', note: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const submit = async e => {
    e.preventDefault(); setErr('');
    if (!v.purpose) return setErr('Choose why you need it.');
    if (v.purpose === 'customer_request' && !v.ref.trim()) return setErr('Give the case or conversation reference for this support request.');
    if (v.purpose === 'service_fulfilment' && !v.ref.trim()) return setErr('Give the booking reference (INV-… or REP-…).');
    setBusy(true);
    try { await api('POST', '/api/v1/ops/access', { subjectKind, subjectId, ...v }); onDone(); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <form className="ad-form ad-purpose" onSubmit={submit} noValidate>
      <h3 className="ad-h3"><Icon name="ShieldCheck" size="sm" aria-hidden="true" /> Why do you need {what}?</h3>
      <p className="ad-muted">You'll have access for 30 minutes. Your reason is recorded, and the {subjectKind === 'tenant' ? 'tenant sees that RentWatch staff opened their details and why (not who)' : 'opening is recorded in the staff audit'}.</p>
      <Select label="Reason" placeholder="Choose a reason" value={v.purpose} onValueChange={x => setV(s => ({ ...s, purpose: x }))}>
        {Object.entries(purposes || {}).map(([k, l]) => <Option key={k} value={k} label={l.charAt(0).toUpperCase() + l.slice(1)}>{l.charAt(0).toUpperCase() + l.slice(1)}{PURPOSE_HELP[k] ? ` · ${PURPOSE_HELP[k]}` : ''}</Option>)}
      </Select>
      <Input label={v.purpose === 'service_fulfilment' ? 'Booking reference (required)' : v.purpose === 'customer_request' ? 'Case or conversation reference (required)' : 'Case or conversation reference (optional)'} value={v.ref} onChange={e => setV(s => ({ ...s, ref: e.target.value }))} />
      <Input label="Note (optional, staff only)" value={v.note} onChange={e => setV(s => ({ ...s, note: e.target.value }))} />
      <Err>{err}</Err>
      <div className="ad-actions"><Button type="submit" size="sm" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Opening…">Open for 30 minutes</Pending></Button>{onCancel && <Button size="sm" variant="tertiary" type="button" onClick={onCancel}>Cancel</Button>}</div>
    </form>
  );
}

// Internal staff notes on a record: pinned first; never shown to the customer.
export function Notes({ subject }) {
  const q = useLoad(`/api/v1/ops/notes?subject=${encodeURIComponent(subject)}`), { data, err, load } = q;
  const [text, setText] = useState(''), [pinned, setPinned] = useState(false), [e2, setE2] = useState(''), [busy, setBusy] = useState(false), [del, setDel] = useState(null);
  const add = async e => {
    e.preventDefault(); setE2('');
    if (!text.trim()) return setE2('Write the note first.');
    setBusy(true);
    try { await api('POST', '/api/v1/ops/notes', { subject, text, pinned }); setText(''); setPinned(false); await load(); } catch (x) { setE2(x.message); }
    setBusy(false);
  };
  return (<>
    <p className="ad-muted">Notes are for colleagues only. The customer never sees them. Each one is recorded in the staff audit.</p>
    <Err>{err}</Err>
    {data?.canWrite && <form className="ad-form" onSubmit={add} noValidate>
      <TextArea leadingLabel="New note" value={text} onChange={e => setText(e.target.value)} maxLength={2000} rows={3} />
      <Checkbox label="Pin it to the top" checked={pinned} onChange={() => setPinned(x => !x)} />
      <Err>{e2}</Err>
      <div className="ad-actions"><Button size="sm" type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Adding…">Add note</Pending></Button></div>
    </form>}
    <Wait q={q} label="notes"><ul className="ad-notes" aria-hidden="true">{[0, 1].map(i => <li key={i}><Text w="30%" /><p><Text w="85%" /></p></li>)}</ul></Wait>
    {data && (data.notes.length ? <ul className="ad-notes">{data.notes.map(n => (
      <li key={n.id} className={n.pinned ? 'pinned' : ''}>
        <div className="ad-note-head"><span className="ad-muted">{n.pinned && <><Icon name="Pin" size="xs" aria-hidden="true" /> Pinned · </>}{n.by}{n.mine ? ' (you)' : ''} · {when(n.at)}</span>
          {n.canDelete && (del === n.id ? null : <Button size="sm" variant="tertiary" onClick={() => setDel(n.id)}>Delete</Button>)}</div>
        <p>{n.text}</p>
        {del === n.id && <ReasonForm label={n.mine ? '' : 'Why delete a colleague’s note?'} submitLabel="Delete note" onCancel={() => setDel(null)}
          onSubmit={async v => { await api('POST', `/api/v1/ops/notes/${n.id}/delete`, { reason: v.reason }); setDel(null); load(); }} />}
      </li>))}</ul> : <p className="ad-muted ad-empty">No notes yet.{data.canWrite ? ' Add what a colleague should know before they reply.' : ''}</p>)}
  </>);
}

// A record's header: name, a state badge, and the actions menu row.
export const RecordHead = ({ back, title, badges, sub, actions }) => (
  <header className="ad-rec-head">
    <a className="ad-back" href={back[0]}><Icon name="ArrowLeft" size="sm" aria-hidden="true" /> {back[1]}</a>
    <div className="ad-rec-title"><h2>{title}</h2>{badges}</div>
    {sub && <p className="ad-muted">{sub}</p>}
    {actions && <div className="ad-actions">{actions}</div>}
  </header>
);
