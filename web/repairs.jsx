// Repairs, under Inventories: booked with a tradesperson from RentWatch's panel and paid for in RentWatch.
// A fixed call-out fee covers the visit and the first hour; if more is needed, the tradesperson quotes and the
// landlord approves (and pays) or declines before anything more is done. The tenant is told about every visit.
import { useEffect, useRef, useState } from 'react';
import { SearchInput } from '@nokgridcore/ui/search-input';
import { Chip } from '@nokgridcore/ui/chip';
import {
  T0, fD, fT, gbp, addDays, INV_PAY, REPAIR_CATS, REPAIR_URGENCY, REPAIR_PRICES, REPAIR_WINDOWS, REPAIR_ACCESS, REPAIR_STATUS,
  repairLabel, windowLabel, repairVisit, repairRaised,
} from '../src/shared/domain.js';
import { api } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Tag, Gate, Figs, Panel, Note, DataTable, KeyVals, Field, StepProgress, Details } from './ui.jsx';
import { DocumentBlock, FilePick, readFile, MAX_DOC, viewDocument } from './documents.jsx';

const short = a => (a || '').split(',').slice(0, 2).join(',').replace(/, Leeds$/, '');
const urgencyLabel = k => (REPAIR_URGENCY.find(x => x[0] === k) || [k, k])[1].split(':')[0];
const payLabel = m => (INV_PAY.find(x => x[0] === m) || [, m])[1];
const ATT = { confirmed: ['Tenant confirmed access', 't-ok'], change: ['Tenant asked to move it', 't-warn'] };
const OPEN = ['booked', 'approved'];
// A booked visit whose date has passed, with nothing recorded, is overdue.
const repState = r => (OPEN.includes(r.status) && repairVisit(r).date < T0() ? 'overdue' : r.status);
const TAG = { ...REPAIR_STATUS, overdue: ['Visit overdue', 't-red'] };
const totalPaid = r => [r.order, r.quote?.order].filter(o => o && ['paid', 'kept'].includes(o.status)).reduce((n, o) => n + o.amount, 0);
const attTag = r => (OPEN.includes(r.status) && r.attendance && r.attendance.visit === repairVisit(r).date ? <Tag c={ATT[r.attendance.answer][1]}>{ATT[r.attendance.answer][0]}</Tag> : null);
const FILTERS = [['open', 'Open'], ['reported', 'Reported by tenants'], ['quoted', 'Quotes to approve'], ['completed', 'Fixed'], ['closed', 'Closed or cancelled'], ['all', 'All']];
const inFilter = (k, r) => k === 'all' || (k === 'open' ? OPEN.includes(r.status) || r.status === 'quoted' || r.status === 'reported' : k === 'closed' ? ['closed', 'cancelled'].includes(r.status) : r.status === k);

/* ---------- photos from the tenant ---------- */
export const MAX_PHOTOS = 6;
const PHOTO_TYPES = 'image/jpeg,image/png,image/webp';
export const repairPhotos = (t, id) => (t.documents || []).filter(d => d.kind === 'repairphoto-' + id && d.status === 'current').sort((a, b) => a.t - b.t);
// Pick up to `max` photos; the caller uploads them. Shown inside a dialog or on its own.
export function PhotoPick({ onPick, max = MAX_PHOTOS, label = 'Photos (optional)' }) {
  const [files, setFiles] = useState([]);
  const pick = list => { const f = [...list].slice(0, max); setFiles(f); onPick(f); };
  return (
    <div className="filepick">
      <span className="filepick-l">{label}</span>
      <label className="file-btn">
        <input type="file" accept={PHOTO_TYPES} multiple aria-label={label} onChange={e => pick(e.target.files)} />
        <span>{files.length ? 'Choose different photos' : 'Choose photos'}</span>
      </label>
      <small>{files.length ? files.map(f => f.name).join(', ') : `Up to ${max} photos, JPEG, PNG or WebP, 5 MB each. A clear photo helps the tradesperson bring the right parts.`}</small>
    </div>
  );
}
// Upload picked photos one by one to a repair the tenant reported. Returns how many went up.
export async function uploadRepairPhotos(t, repId, files) {
  let n = 0;
  for (const f of files) {
    if (f.size > MAX_DOC) throw new Error(`${f.name} is larger than 5 MB.`);
    await api('POST', `/api/tenancies/${t.id}/tenant/repairs/${repId}/photos`, { name: f.name, data: await readFile(f) });
    n++;
  }
  return n;
}
// Thumbnails of a repair's photos; each opens larger. Loaded on demand through the API.
export function RepairPhotos({ t, repId, landlord = true }) {
  const ctx = useApp();
  const photos = repairPhotos(t, repId);
  const [src, setSrc] = useState({});
  useEffect(() => {
    let live = true;
    photos.filter(d => !src[d.id]).forEach(d => api('GET', `/api/tenancies/${t.id}/documents/${d.id}`)
      .then(r => live && setSrc(o => ({ ...o, [d.id]: `data:${r.mime};base64,${r.data}` }))).catch(() => {}));
    return () => { live = false; };
  }, [photos.map(d => d.id).join()]);
  if (!photos.length) return null;
  return (
    <ul className="rp-photos" aria-label="Photos">
      {photos.map((d, i) => (
        <li key={d.id}><button type="button" onClick={() => viewDocument(ctx, t, d, { landlord }).catch(e => ctx.toast(e.message))} aria-label={`Open photo ${i + 1}: ${d.name}`}>
          {src[d.id] ? <img src={src[d.id]} alt="" /> : <span className="rp-ph-wait sk" aria-hidden="true" />}
        </button></li>
      ))}
    </ul>
  );
}

/* ---------- dialogs ---------- */
function visitDialog(ctx, t, r) {
  let file = null;
  const final = r.status === 'approved';
  ctx.openDialog({
    title: final ? 'Record the further work' : 'Record the visit', ok: 'Save',
    intro: <><p><b>{t.address}</b> · {repairLabel(r.cat)} · {fD(repairVisit(r).date)}</p><Note>Record what {r.trade.name} reported. Attach their report or photos if you have them; only you can see those.</Note></>,
    fields: [
      { name: 'visited', label: 'Date of the visit', type: 'date', required: true, value: repairVisit(r).date <= T0() ? repairVisit(r).date : T0() },
      ...(final ? [] : [{ name: 'outcome', label: 'What happened', type: 'select', required: true, value: 'fixed', options: [['fixed', 'Fixed during the visit'], ['quote', 'More work is needed: the tradesperson quoted']] }]),
      { name: 'work', label: 'Work done, or work needed', type: 'textarea', required: true, height: 100 },
      ...(final ? [] : [{ name: 'amount', label: 'Quote for the further work (£, only if more work is needed)', type: 'number', attrs: { min: 1, step: '0.01' } }]),
      { name: 'reportRef', label: 'Job sheet or report reference (optional)' },
      { node: <FilePick label="Report or photos (optional)" onPick={f => { file = f; }} /> },
    ],
    submit: async v => {
      const outcome = final ? 'fixed' : v.outcome;
      if (outcome === 'quote' && !v.amount) return 'Enter the quote for the further work.';
      if (file && file.size > MAX_DOC) return 'The file is larger than 5 MB. Save it as a smaller PDF, or upload the key photos.';
      const data = file ? await readFile(file).catch(() => null) : null;
      if (file && !data) return 'That file could not be read.';
      return ctx.run(async () => {
        await api('POST', `/api/tenancies/${t.id}/repairs/${r.id}/visit`, { ...v, outcome });
        if (data) await api('POST', `/api/tenancies/${t.id}/documents`, { kind: 'repair-' + r.id, name: file.name, data });
      }, outcome === 'fixed' ? 'Saved. The tenant has been told the repair is done.' : 'Quote saved. Approve or decline it to carry on.');
    },
  });
}

function quoteDialog(ctx, t, r) {
  const min = r.urgency === 'urgent' ? T0() : addDays(T0(), 1);
  ctx.openDialog({
    title: `Approve the quote: ${gbp(r.quote.amount)}`, ok: `Pay ${gbp(r.quote.amount)} and book`,
    intro: <><p><b>{t.address}</b> · {repairLabel(r.cat)}</p><KeyVals label="Quote" items={[['Further work', r.quote.work], ['Quote', `${gbp(r.quote.amount)} including VAT, parts and labour`], ['Tradesperson', `${r.trade.name}, ${r.trade.company}`]]} /></>,
    fields: [
      { name: 'date', label: 'Date for the work', type: 'date', required: true, value: min, attrs: { min } },
      { name: 'window', label: 'Time of day', type: 'select', required: true, value: 'am', options: REPAIR_WINDOWS },
      { name: 'method', label: 'How you want to pay', type: 'select', value: 'card', options: INV_PAY },
    ],
    submit: v => ctx.run(async () => {
      const res = (await api('POST', `/api/tenancies/${t.id}/repairs/${r.id}/quote`, { ...v, decision: 'approve' })).result;
      if (res?.checkout?.url) location.href = res.checkout.url;
    }, 'Quote approved and paid. The tenant has been told about the visit.'),
  });
}
function declineDialog(ctx, t, r) {
  ctx.openDialog({
    title: 'Decline the quote?', ok: 'Decline quote',
    intro: <p>{gbp(r.quote.amount)} for: {r.quote.work} The repair is closed in RentWatch, and the tenant is told you're arranging the rest another way.</p>,
    fields: [{ name: 'reason', label: 'Reason (optional, private)' }],
    submit: v => ctx.run(() => api('POST', `/api/tenancies/${t.id}/repairs/${r.id}/quote`, { ...v, decision: 'decline' }), 'Quote declined'),
  });
}
function cancelDialog(ctx, t, r) {
  const v = repairVisit(r);
  ctx.openDialog({
    title: 'Cancel the repair visit?', ok: 'Cancel visit',
    intro: <p>{t.address}, {fD(v.date)}, {windowLabel(v.window).toLowerCase()}. {v.date > T0() ? 'It is before the day, so what you paid for this visit is refunded in full.' : 'It is the day of the visit, so the fee is kept.'} The tenant is told.</p>,
    fields: [{ name: 'reason', label: 'Reason (optional)' }],
    submit: x => ctx.run(() => api('POST', `/api/tenancies/${t.id}/repairs/${r.id}/cancel`, x), 'Visit cancelled'),
  });
}
// Reply to a tenant's report without booking through RentWatch, for example if it's being fixed another way.
function closeDialog(ctx, t, r) {
  ctx.openDialog({
    title: 'Reply and close the report', ok: 'Send and close',
    intro: <><p><b>{t.address}</b> · {repairLabel(r.cat)}</p><Note>{t.tenant?.name || 'The tenant'} reported: “{r.problem}” Your reply is sent to them and kept with the report.</Note></>,
    fields: [{ name: 'reply', label: 'Your reply to the tenant', type: 'textarea', required: true, height: 100, help: 'Say how and when it will be dealt with, for example "My plumber is coming on Saturday morning".' }],
    submit: v => ctx.run(() => api('POST', `/api/tenancies/${t.id}/repairs/${r.id}/close`, v), 'Reply sent and report closed'),
  });
}
const bookReport = (ctx, r) => { ctx.setUI({ repBook: true, repPre: r.id, repOpen: null }); scrollTo(0, 0); };
const actionFor = (ctx, t, r, size = 'xs') => (
  r.status === 'reported' ? <Btn kind="primary" size={size} onClick={() => bookReport(ctx, r)}>Book repair</Btn>
    : r.status === 'quoted' ? <Btn kind="primary" size={size} onClick={() => quoteDialog(ctx, t, r)}>Approve quote</Btn>
    : OPEN.includes(r.status) ? <Btn kind="primary" size={size} onClick={() => visitDialog(ctx, t, r)}>Record visit</Btn> : null
);

/* ---------- the list ---------- */
export function RepairList({ ctx, homes, onBook, onOpen, add }) {
  const { ui, setUI, go } = ctx;
  const all = homes.flatMap(t => (t.repairs || []).map(r => ({ t, r })));
  const f = FILTERS.some(x => x[0] === ui.repF) ? ui.repF : 'open';
  const q = (ui.repQ || '').trim().toLowerCase();
  const rows = all.filter(({ t, r }) => inFilter(f, r) && (!q || [t.address, t.tenant?.name, repairLabel(r.cat), r.problem, r.ref, r.trade?.name].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => {
      // Open: tenants' reports first (urgent ones on top), then visits soonest first. Otherwise newest first.
      if (f === 'open' || f === 'reported') {
        const k = x => (x.r.status === 'reported' ? `0${x.r.urgency === 'urgent' ? 0 : 1}${String(1e13 - repairRaised(x.r))}` : `1${repairVisit(x.r).date || ''}`);
        return k(a) < k(b) ? -1 : 1;
      }
      return repairRaised(b.r) - repairRaised(a.r);
    });
  const open = all.filter(x => OPEN.includes(x.r.status)).length, quotes = all.filter(x => x.r.status === 'quoted').length, reported = all.filter(x => x.r.status === 'reported').length;
  const spent = all.filter(x => (x.r.order?.paidAt || 0) > Date.now() - 365 * 864e5).reduce((n, x) => n + totalPaid(x.r), 0);
  return (
    <>
      {!all.length ? <Note>Repair figures appear once a tenant reports a repair or you book one.</Note> : <Figs items={[[reported, 'Reported by tenants', reported > 0], [open, 'Visits booked'], [quotes, 'Quotes to approve', quotes > 0], [gbp(spent), 'Spent on repairs this year']]} />}
      <div className="tf-bar tf-bar-add">
        <div className="tf-search">
          <SearchInput size="md" value={ui.repQ || ''} placeholder="Search by home, tenant, problem or reference" aria-label="Search repairs"
            onChange={e => setUI({ repQ: e.target.value })} showClear={!!ui.repQ} onClear={() => setUI({ repQ: '' })} />
        </div>
        {add}
        <div className="tf-break" />
        <div className="chips" role="group" aria-label="Show repairs">
          {FILTERS.map(([k, l]) => <Chip key={k} label={`${l} (${all.filter(x => inFilter(k, x.r)).length})`} appearance={f === k ? 'selected' : 'outline'} aria-pressed={f === k} onClick={() => setUI({ repF: k })} />)}
        </div>
      </div>
      <Panel>
        <DataTable label="Repairs" empty={all.length ? 'No repairs match.' : 'No repairs yet. Use "Book a repair" when something needs fixing.'}
          cols={[{ label: 'Visit', grow: 1 }, { label: 'Home', grow: 1.4 }, { label: 'Problem', grow: 1.8 }, { label: 'Status', grow: 1.3 }, { label: 'Tradesperson', grow: 1.3 }, { label: 'Paid', grow: 0.8 }, { label: '', grow: 1.6 }]}
          rows={rows.map(({ t, r }) => {
            const v = repairVisit(r), st = repState(r);
            return {
              key: r.id, onOpen: () => onOpen(r), label: `${repairLabel(r.cat)}, ${short(t.address)}. Open details.`,
              cells: [
                r.status === 'reported' || !v.date ? <span className="cell2">{fD(new Date(repairRaised(r)).toISOString().slice(0, 10))}<small>{r.status === 'reported' ? 'Reported' : 'Raised'}</small></span>
                  : <span className="cell2">{fD(r.status === 'completed' ? r.completed : v.date)}<small>{OPEN.includes(r.status) ? (v.window === 'am' ? 'Morning' : 'Afternoon') : r.status === 'completed' ? 'Fixed' : ''}</small></span>,
                <span className="cell2"><button type="button" className="an-link" onClick={() => go('tenancy', { tid: t.id, tab: 'details', preview: false, step: null })}>{short(t.address)}</button><small>{t.tenant?.name || ''}</small></span>,
                <span className="cell2">{repairLabel(r.cat)}<small>{urgencyLabel(r.urgency)} · {r.problem.length > 60 ? r.problem.slice(0, 58) + '…' : r.problem}{repairPhotos(t, r.id).length ? ` · ${repairPhotos(t, r.id).length} photo${repairPhotos(t, r.id).length === 1 ? '' : 's'}` : ''}</small></span>,
                <span className="an-stack"><Tag c={TAG[st][1]}>{TAG[st][0]}</Tag>{attTag(r)}</span>,
                r.trade ? <span className="cell2">{r.trade.name}<small>{r.trade.note}</small></span> : <span className="note-i">Not booked yet</span>,
                totalPaid(r) ? gbp(totalPaid(r)) : <span className="note-i">—</span>,
                <Row className="tight">{actionFor(ctx, t, r)}<Btn kind="secondary" size="xs" icon="ChevronRight" iconPosition="right" onClick={() => onOpen(r)} aria-label={`View details: ${repairLabel(r.cat)}, ${short(t.address)}`}>View</Btn></Row>,
              ],
            };
          })} />
        <p className="note tbl-count">Showing {rows.length} of {all.length} repair{all.length === 1 ? '' : 's'}</p>
      </Panel>
      {/* Wording unchanged, one click away (Founder, 30 Dec 2026). */}
      <Details summary="Repairs and your duties"><Note>Repairs are carried out by insured tradespeople from the RentWatch panel; gas work by a Gas Safe registered engineer. You approve any extra cost before it's done. Landlords must keep the structure, heating, hot water, water, gas and electrics in repair: check current GOV.UK guidance on repairs in rented homes.</Note></Details>
    </>
  );
}

/* ---------- booking, step by step ---------- */
const STEPS = ['Problem', 'Visit', 'Payment', 'Booked'];
export function RepairFlow({ homes, done, pre }) {
  const ctx = useApp();
  const active = homes.filter(h => h.status === 'active');
  // Booking what a tenant reported: the home, type, urgency and description start from their report.
  const rh = pre && active.find(h => (h.repairs || []).some(r => r.id === pre && r.status === 'reported'));
  const rep = rh && rh.repairs.find(r => r.id === pre);
  const [b, setB] = useState({ step: 0, tid: rh?.id || active[0]?.id || '', cat: rep?.cat || '', urgency: rep?.urgency || 'standard', problem: rep?.problem || '', reportId: rep?.id || '',
    date: addDays(T0(), 1), window: 'am', access: 'tenant', accessNote: '', notes: '', method: 'card', outcome: 'succeeded' });
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [res, setRes] = useState(null);
  const up = p => { setErr(''); setB(o => ({ ...o, ...p })); };
  const t = active.find(h => h.id === b.tid), price = REPAIR_PRICES[b.urgency];
  const top = useRef(null);
  useEffect(() => { top.current?.scrollIntoView?.({ block: 'start' }); }, [b.step]);
  const minDate = b.urgency === 'urgent' ? T0() : addDays(T0(), 1), maxDate = b.urgency === 'urgent' ? addDays(T0(), 1) : addDays(T0(), 30);

  const next0 = () => {
    if (!t) return setErr('Choose the home.');
    if (!b.cat) return setErr('Choose what needs fixing.');
    if (b.problem.trim().length < 15) return setErr('Describe the problem in a sentence or two, so the tradesperson brings the right parts.');
    up({ step: 1, date: b.date < minDate || b.date > maxDate ? minDate : b.date });
  };
  const next1 = () => {
    if (!b.date || b.date < minDate || b.date > maxDate) return setErr(b.urgency === 'urgent' ? 'An urgent visit is today or tomorrow.' : "Choose a date from tomorrow (the tenant's 24 hours' notice) up to 30 days ahead.");
    up({ step: 2 });
  };
  const book = async () => {
    setBusy(true); setErr('');
    try {
      if (b.outcome === 'failed') throw new Error('The payment was declined (simulated). Nothing was taken and nothing was booked. Try another way to pay.');
      const { step, outcome, tid, ...body } = b;
      const r = (await api('POST', `/api/tenancies/${t.id}/repairs`, body)).result;
      if (r.checkout?.url) { location.href = r.checkout.url; return; }
      await ctx.refresh(); setRes(r); up({ step: 3 });
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <div ref={top}>
      <div className="top"><div>
        <Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={done}>Back</Btn>
        <h1>{rep ? 'Book the reported repair' : 'Book a repair'}</h1>
      </div></div>
      <StepProgress steps={STEPS} at={b.step} label="Booking progress" />

      {b.step === 0 && (
        <Panel title="What needs fixing?">
          {rep ? <Gate tone="info">
            <b>Reported by {rh.tenant?.name || 'the tenant'} on {fD(new Date(rep.reported.t).toISOString().slice(0, 10))}{rep.urgency === 'urgent' ? ', marked urgent' : ''}.</b> {short(rh.address)}. “{rep.reported.problem || rep.problem}”{rep.reported.times ? ` Times that suit them: ${rep.reported.times}.` : ''} You can adjust the details below; the tenant follows this booking from their report.
          </Gate> : (
          <div className="grid2">
            <Field f={{ name: 'tid', label: 'Home', type: 'select', required: true, options: active.map(h => [h.id, `${short(h.address)}${h.tenant?.name ? ' · ' + h.tenant.name : ''}`]) }} value={b.tid} onChange={v => up({ tid: v })} />
            <div />
          </div>)}
          <h3 className="rp-h" id="rp-cat">Type of repair</h3>
          <div className="ib-types rp-cats" role="group" aria-labelledby="rp-cat">
            {REPAIR_CATS.map(([k, l]) => <button key={k} type="button" className={'ib-type' + (b.cat === k ? ' on' : '')} aria-pressed={b.cat === k} onClick={() => up({ cat: k })}><b>{l}</b></button>)}
          </div>
          <h3 className="rp-h" id="rp-urg">How urgent is it?</h3>
          <div className="ib-types rp-urg" role="group" aria-labelledby="rp-urg">
            {REPAIR_URGENCY.map(([k, l]) => (
              <button key={k} type="button" className={'ib-type' + (b.urgency === k ? ' on' : '')} aria-pressed={b.urgency === k} onClick={() => up({ urgency: k })}>
                <b>{l.split(':')[0]}</b><span>{k === 'urgent' ? 'A visit today or tomorrow. For no heating or hot water, a serious leak, unsafe electrics or a home that can\'t be locked.' : 'A visit from tomorrow, within about five working days.'}</span><em>{gbp(REPAIR_PRICES[k])} call-out</em>
              </button>
            ))}
          </div>
          {b.cat === 'heating' && <Note>Gas work is done by a Gas Safe registered engineer. If anyone smells gas, they should call the National Gas Emergency Service on 0800 111 999 straight away.</Note>}
          {b.cat === 'damp' && <Note>Damp and mould can affect health: the visit finds the cause, not just the patch.</Note>}
          <Field f={{ name: 'problem', label: 'Describe the problem', type: 'textarea', required: true, height: 100, help: 'Where it is, what happens and since when. The tenant may have told you more.' }} value={b.problem} onChange={v => up({ problem: v })} />
          <p className="err" role="alert">{err}</p>
          <Row><Btn kind="primary" size="md" onClick={next0} disabled={!active.length}>Continue</Btn></Row>
        </Panel>
      )}

      {b.step === 1 && t && (
        <Panel title="When, and how they get in">
          <div className="grid2">
            <Field f={{ name: 'date', label: 'Date', type: 'date', required: true, attrs: { min: minDate, max: maxDate } }} value={b.date} onChange={v => up({ date: v })} />
            <Field f={{ name: 'window', label: 'Time of day', type: 'select', required: true, options: REPAIR_WINDOWS }} value={b.window} onChange={v => up({ window: v })} />
            <Field f={{ name: 'access', label: 'Getting in', type: 'select', required: true, options: REPAIR_ACCESS }} value={b.access} onChange={v => up({ access: v })} />
            <Field f={{ name: 'accessNote', label: 'Access details (optional)', help: 'For example parking, a gate code or where keys are collected.' }} value={b.accessNote} onChange={v => up({ accessNote: v })} />
          </div>
          <Note>{b.urgency === 'urgent' ? 'For an urgent repair the tenant is told straight away and asked to confirm access.' : "The tenant is told straight away. That's their 24 hours' written notice, and they can confirm access or ask for another time."}</Note>
          <Field f={{ name: 'notes', label: 'Private notes (optional)', type: 'textarea', height: 72, help: 'Not shown to the tenant.' }} value={b.notes} onChange={v => up({ notes: v })} />
          <p className="err" role="alert">{err}</p>
          <Row><Btn kind="tertiary" size="md" onClick={() => up({ step: 0 })}>Back</Btn><Btn kind="primary" size="md" onClick={next1}>Continue to payment</Btn></Row>
        </Panel>
      )}

      {b.step === 2 && t && (
        <div className="ib-pay"><Panel title="Payment">
          <KeyVals label="Your booking" items={[
            ['Repair', `${repairLabel(b.cat)} (${urgencyLabel(b.urgency).toLowerCase()})`],
            ['Home', `${t.address}${t.tenant?.name ? ' · ' + t.tenant.name : ''}`],
            ['Visit', `${fD(b.date)}, ${windowLabel(b.window).toLowerCase()}`],
            ['Tradesperson', b.cat === 'heating' ? 'A Gas Safe registered engineer from the RentWatch panel' : 'An insured tradesperson from the RentWatch panel'],
          ]} />
          <div className="checkout"><span>Call-out fee</span><b>{gbp(price)}</b><span>including VAT, the visit and the first hour</span></div>
          <Note>If more time or parts are needed, the tradesperson quotes first. You approve or decline it in RentWatch: nothing more is charged without your say.</Note>
          <Field f={{ name: 'method', label: 'How you want to pay', type: 'select', options: INV_PAY }} value={b.method} onChange={v => up({ method: v })} />
          {ctx.demo && <Field f={{ name: 'outcome', label: 'Demo: what should happen', type: 'select', options: [['succeeded', 'The payment goes through'], ['failed', 'The bank declines it']] }} value={b.outcome} onChange={v => up({ outcome: v })} />}
          <Note>Cancel before the day for a full refund. On the day, the call-out fee is kept.</Note>
          <p className="err" role="alert">{err}</p>
          <Row><Btn kind="tertiary" size="md" onClick={() => up({ step: 1 })} disabled={busy}>Back</Btn><Btn kind="primary" size="md" icon="Lock" iconPosition="left" onClick={book} disabled={busy}>{busy ? 'Paying…' : `Pay ${gbp(price)} and book`}</Btn></Row>
        </Panel></div>
      )}

      {b.step === 3 && t && (
        <Panel title="Booked">
          <Gate tone="ok" title={`Repair visit booked for ${fD(b.date)}, ${windowLabel(b.window).toLowerCase()}`}>
            {short(t.address)}. Paid {gbp(res?.amount || price)}, reference {res?.ref}. Your tradesperson is {res?.trade}. The tenant has been told.
          </Gate>
          <Row><Btn kind="primary" size="md" onClick={done}>Back to repairs</Btn><Btn kind="secondary" size="md" onClick={() => { setRes(null); setB(o => ({ ...o, step: 0, cat: '', problem: '', notes: '', accessNote: '' })); }}>Book another</Btn></Row>
        </Panel>
      )}
    </div>
  );
}

/* ---------- one repair ---------- */
const PAY_TEXT = { paid: 'Paid', refunded: 'Refunded in full', kept: 'Fee kept (cancelled on the day)', awaiting_payment: 'Waiting for payment', unpaid: 'Not paid', refund_requested: 'RentWatch cancelled it: a full refund is on its way', refund_correcting: 'RentWatch cancelled it: a full refund is on its way', refund_approved: 'RentWatch cancelled it: the full refund is approved and will be sent; we’ll email you when it is', refund_refused: 'RentWatch cancelled it: a full refund is on its way' };
// A tenant's report that hasn't been booked: what they said, and the two ways forward.
function ReportDetail({ ctx, t, r, back }) {
  const raised = fT(r.reported.t);
  return (
    <>
      <div className="top">
        <div>
          <Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={back}>Back</Btn>
          <h1>Reported repair: {repairLabel(r.cat).toLowerCase()}</h1>
          <p className="sub">{t.address} · {r.ref}</p>
          <Row className="tight inv-tags"><Tag c={TAG[r.status][1]}>{TAG[r.status][0]}</Tag>{r.urgency === 'urgent' && <Tag c="t-red">Tenant says urgent</Tag>}</Row>
        </div>
        {r.status === 'reported' && <Row>
          <Btn kind="primary" size="md" onClick={() => bookReport(ctx, r)}>Book repair</Btn>
          <Btn kind="secondary" size="md" onClick={() => closeDialog(ctx, t, r)}>Reply and close</Btn>
        </Row>}
      </div>
      {r.status === 'reported' && <Gate tone={r.urgency === 'urgent' ? 'wait' : 'info'}>
        <b>{r.urgency === 'urgent' ? 'Marked urgent by the tenant.' : 'Waiting for you.'}</b> Book a RentWatch tradesperson, or reply to {t.tenant?.name || 'the tenant'} if you're dealing with it another way. Landlords must fix problems with the structure, heating, hot water, water, gas and electrics within a reasonable time.
      </Gate>}
      <Panel title="What the tenant reported">
        <KeyVals label="Report" items={[
          ['Problem', r.problem],
          ['Type', repairLabel(r.cat)],
          ['Reported', `${raised} by ${r.reported.by || t.tenant?.name || 'the tenant'}`],
          ['Times that suit them', r.reported.times || 'Not given'],
          ['Home', <button type="button" className="an-link" onClick={() => ctx.go('tenancy', { tid: t.id, tab: 'details', preview: false, step: null })}>{t.address}, {t.postcode}</button>],
          ...(r.reply ? [['Your reply', `${fT(r.reply.t)}: ${r.reply.text}`]] : []),
        ]} />
        {repairPhotos(t, r.id).length > 0 ? <><h3 className="rp-h">Photos from the tenant</h3><RepairPhotos t={t} repId={r.id} /></> : <Note>No photos added.</Note>}
      </Panel>
    </>
  );
}

export function RepairDetail({ ctx, t, r, back }) {
  if (!r.trade) return <ReportDetail ctx={ctx} t={t} r={r} back={back} />;
  const v = repairVisit(r), st = repState(r);
  const att = !r.attendance || r.attendance.visit !== v.date ? (r.access === 'tenant' ? 'Asked to confirm access, no answer yet' : 'Told; keys are collected') : r.attendance.answer === 'confirmed' ? `Confirmed access ${fT(r.attendance.t)}` : `Asked for another time ${fT(r.attendance.t)}: “${r.attendance.note}”`;
  const pay = (label, o) => o ? [[label, `${gbp(o.amount)} · ${payLabel(o.method)} · ${PAY_TEXT[o.status] || o.status}${o.paidAt ? ', ' + fT(o.paidAt) : ''}${o.simulated ? ' (demo: no money taken)' : ''}`]] : [];
  return (
    <>
      <div className="top">
        <div>
          <Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={back}>Back</Btn>
          <h1>Repair: {repairLabel(r.cat).toLowerCase()}</h1>
          <p className="sub">{t.address} · {r.ref}</p>
          <Row className="tight inv-tags"><Tag c={TAG[st][1]}>{TAG[st][0]}</Tag><Tag c={r.urgency === 'urgent' ? 't-red' : 't-mute'}>{urgencyLabel(r.urgency)}</Tag>{attTag(r)}</Row>
        </div>
        <Row>
          {actionFor(ctx, t, r, 'md')}
          {r.status === 'quoted' && <Btn kind="secondary" size="md" onClick={() => declineDialog(ctx, t, r)}>Decline quote</Btn>}
          {OPEN.includes(r.status) && <Btn kind="tertiary" size="md" onClick={() => cancelDialog(ctx, t, r)}>Cancel visit</Btn>}
        </Row>
      </div>
      {st === 'overdue' && <Gate tone="wait" title="The visit date has passed">Record what happened, or cancel the visit if it didn't go ahead.</Gate>}
      {r.status === 'quoted' && <Gate tone="info" title={`${r.trade.name} quoted ${gbp(r.quote.amount)} for further work`}>{r.quote.work} Approve it to book and pay for the work, or decline it if you'll arrange it another way.</Gate>}
      {OPEN.includes(r.status) && r.attendance?.answer === 'change' && r.attendance.visit === v.date && <Gate tone="info" title="The tenant asked for another time">“{r.attendance.note}” Cancel this visit and book a new one if you agree.</Gate>}
      <div className="grid2 details-grid">
        <Panel title="The repair">
          <KeyVals label="Repair" items={[
            ['Problem', r.problem],
            ...(r.reported ? [['Reported by the tenant', `${fT(r.reported.t)}${r.reported.times ? `; times that suit them: ${r.reported.times}` : ''}`]] : []),
            ['Home', <button type="button" className="an-link" onClick={() => ctx.go('tenancy', { tid: t.id, tab: 'details', preview: false, step: null })}>{t.address}, {t.postcode}</button>],
            ['Tenant', t.tenant?.name || '—'],
            ['Tradesperson', `${r.trade.name}, ${r.trade.company} (${r.trade.note})`],
            [OPEN.includes(r.status) ? 'Visit' : 'Last visit booked', `${fD(v.date)}, ${windowLabel(v.window).toLowerCase()}`],
            ['Getting in', (REPAIR_ACCESS.find(a => a[0] === r.access) || [, r.access])[1] + (r.accessNote ? `. ${r.accessNote}` : '')],
            ...(OPEN.includes(r.status) ? [['Tenant', att]] : []),
            ['Booked', `${fT(r.booked)}${r.by ? ' by ' + r.by : ''}`],
            ...(r.notes ? [['Private notes', r.notes]] : []),
            ...(r.cancelled ? [['Cancelled', `${fT(r.cancelled.t)}${r.cancelled.reason ? ': ' + r.cancelled.reason : ''}`]] : []),
          ]} />
        </Panel>
        <Panel title="Costs">
          <KeyVals label="Costs" items={[
            ...pay('Call-out', r.order),
            ...(r.quote ? [['Quote', `${gbp(r.quote.amount)} for: ${r.quote.work}`], ['Decision', r.quote.status === 'pending' ? 'Waiting for you' : r.quote.status === 'approved' ? `Approved ${fT(r.quote.approvedAt)}` : r.quote.status === 'declined' ? `Declined${r.quote.reason ? ': ' + r.quote.reason : ''}` : 'Cancelled'], ...pay('Further work', r.quote.order)] : []),
            ['Total paid', gbp(totalPaid(r))],
          ]} />
        </Panel>
      </div>
      {repairPhotos(t, r.id).length > 0 && <Panel title="Photos from the tenant"><RepairPhotos t={t} repId={r.id} /></Panel>}
      <Panel title="Visits">
        {r.visits.length ? (
          <KeyVals label="Visits" items={r.visits.map(x => [fD(x.date), `${x.outcome === 'fixed' ? 'Fixed' : 'More work needed'}: ${x.work}${x.reportRef ? ` (ref. ${x.reportRef})` : ''}`])} />
        ) : <Note>No visit recorded yet. Once {r.trade.name} has been, record what they did here.</Note>}
        <DocumentBlock t={t} kind={'repair-' + r.id} canEdit={t.status === 'active'} intro={<Note>The tradesperson's report or photos, for your records. Only you can see them.</Note>} />
      </Panel>
    </>
  );
}
