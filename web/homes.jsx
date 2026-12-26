import { useEffect, useRef, useState } from 'react';
import { Chip } from '@nokgridcore/ui/chip';
import { Popover } from '@nokgridcore/ui/popover';
// Tenant: browse homes to rent from landlords on RentWatch, ask a question or request a viewing.
import { gbp, fD, fT, slotText, PROPERTY_TYPES } from '../src/shared/domain.js';
import { api } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Tag, Gate, Panel, Note, Fields, useValues } from './ui.jsx';
import { ListingCard, ListingPhoto, Gallery, ListingFacts, Features, where, bedsText } from './listing.jsx';

const ESTATUS = { new: ['Sent', 't-info'], replied: ['Landlord replied', 't-ok'], closed: ['Closed', 't-mute'] };
const FILTER_FIELDS = [
  { name: 'q', label: 'Area or postcode', value: '', attrs: { placeholder: 'For example Headingley or LS6' } },
  { name: 'max', label: 'Maximum rent a month (£)', value: '' },
  { name: 'beds', label: 'Bedrooms', type: 'select', value: '', options: [['', 'Any'], ['0', 'Studio or more'], ['1', '1 or more'], ['2', '2 or more'], ['3', '3 or more'], ['4', '4 or more']] },
  { name: 'type', label: 'Type', type: 'select', value: '', options: [['', 'Any'], ...PROPERTY_TYPES] },
];

function enquire(ctx, l, kind) {
  ctx.openDialog({
    title: kind === 'viewing' ? 'Request a viewing' : 'Ask the landlord a question', ok: 'Send',
    intro: <><p><b>{l.title}</b><br />{where(l)} · {gbp(l.rent)} a month</p><Note>{l.landlord} will see your name and email from your RentWatch account. Their reply appears on this page.</Note></>,
    fields: [
      { name: 'message', label: kind === 'viewing' ? 'Message to the landlord' : 'Your question', type: 'textarea', required: true, height: 110,
        value: kind === 'viewing' ? "Hello, I'd like to view this home. " : '' },
      ...(kind === 'viewing' ? [{ name: 'preferred', label: 'When could you view it?', required: true, help: 'For example "Weekday evenings after 6pm or Saturday morning".' }] : []),
      { name: 'phone', label: 'Phone number (optional)', type: 'tel' },
    ],
    submit: v => ctx.run(() => api('POST', `/api/listings/${l.id}/enquiries`, { ...v, kind }), kind === 'viewing' ? 'Viewing request sent' : 'Question sent'),
  });
}

// Book one of the viewing times the landlord opened. Booked with the details on the tenant's account.
async function bookViewing(ctx, l) {
  let slots = [];
  try { slots = (await api('GET', `/api/public/homes/${l.id}/slots`)).slots || []; } catch (e) { ctx.toast(e.message); return; }
  if (!slots.length) return enquire(ctx, l, 'viewing');
  const day = s => new Date(s.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  ctx.openDialog({
    title: 'Book a viewing', ok: 'Book this viewing',
    intro: <><p><b>{l.title}</b><br />{where(l)} · {gbp(l.rent)} a month</p><Note>{l.landlord} sees your name and email from your RentWatch account, and you're emailed to confirm. They'll send you the address.</Note></>,
    fields: [
      { name: 'start', label: 'Viewing time', type: 'select', required: true, value: slots[0].start, options: slots.map(s => [s.start, `${day(s.start)}, ${s.start.slice(11)} (${s.mins} min)`]) },
      { name: 'note', label: 'Note to the landlord (optional)', type: 'textarea', height: 80, help: "The landlord can read this. Please don't include health, criminal record or other sensitive details unless you want the landlord to know and it is relevant." }, // CLO privacy changes, Part D
      { name: 'phone', label: 'Phone number (optional)', type: 'tel' },
    ],
    submit: v => ctx.run(async () => { await api('POST', `/api/public/homes/${l.id}/bookings`, v); }, `Viewing booked for ${slotText(v.start, (slots.find(s => s.start === v.start) || {}).mins || 30)}. Check your email.`),
  });
}

export function TenantHomes() {
  const ctx = useApp();
  const { S, ui, setUI } = ctx;
  const market = S.market || [], mine = S.enquiries || [];
  const [v, set, setAll] = useValues(FILTER_FIELDS);
  const [open, setOpen] = useState(false);
  const btn = useRef(null), pop = useRef(null);
  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector('input,button')?.focus();
    const key = e => { if (e.key === 'Escape') { setOpen(false); btn.current?.querySelector('button')?.focus(); } };
    const down = e => { if (!pop.current?.contains(e.target) && !btn.current?.contains(e.target) && !e.target.closest?.('[role=listbox]')) setOpen(false); };
    document.addEventListener('keydown', key); document.addEventListener('mousedown', down);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('mousedown', down); };
  }, [open]);
  const sel = ui.home && market.find(l => l.id === ui.home);
  if (ui.home && sel) return <Detail l={sel} enq={mine.find(e => e.listingId === sel.id && e.status !== 'closed') || mine.find(e => e.listingId === sel.id)} />;

  const q = v.q.trim().toLowerCase(), max = Number(v.max) * 100 || Infinity;
  const shown = market.filter(l => (!q || [l.area, l.district, l.title].join(' ').toLowerCase().includes(q))
    && l.rent <= max && (v.beds === '' || (l.bedrooms ?? 0) >= Number(v.beds)) && (!v.type || l.type === v.type));
  const byId = Object.fromEntries(market.map(l => [l.id, l]));
  const opt = (name, val) => (FILTER_FIELDS.find(f => f.name === name).options.find(o => o[0] === val) || [, val])[1];
  const chips = [
    ...(v.q.trim() ? [[`Area: ${v.q.trim()}`, 'q']] : []),
    ...(v.max ? [[`Up to £${v.max} a month`, 'max']] : []),
    ...(v.beds !== '' ? [[`Bedrooms: ${opt('beds', v.beds)}`, 'beds']] : []),
    ...(v.type ? [[`Type: ${opt('type', v.type)}`, 'type']] : []),
  ];

  return (
    <>
      <div className="top"><div><h1>Homes to rent</h1><Note>Homes advertised by your landlord{S.tenancy?.orgName ? `, ${S.tenancy.orgName}` : ''}. Every advert shows one fixed rent, the deposit and the EPC rating.</Note></div></div>
      {mine.length > 0 && (
        <Panel title="Your enquiries">
          <ul className="myenq">
            {mine.map(e => {
              const l = byId[e.listingId];
              return (
                <li key={e.id}>
                  <div><b>{l ? l.title : 'A home that is no longer advertised'}</b> <Tag c={ESTATUS[e.status][1]}>{ESTATUS[e.status][0]}</Tag></div>
                  <span className="note-i">{e.kind === 'viewing' ? 'Viewing request' : 'Question'} sent {fT(e.t)}</span>
                  {e.reply && <p className="reply"><b>Reply:</b> {e.reply}</p>}
                  {l && <Btn kind="link" onClick={() => setUI({ home: l.id })}>View home</Btn>}
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
      <div className="tf-bar">
        <div className="tf-wrap" ref={btn}>
          <span className="tf-trigger">
            <Btn kind={chips.length ? 'secondary' : 'tertiary'} size="md" icon="SlidersHorizontal" iconPosition="left" aria-expanded={open} aria-controls="homes-filter"
              onClick={() => setOpen(o => !o)}>{chips.length ? `Filter (${chips.length})` : 'Filter'}</Btn>
          </span>
          {open && (
            <div className="tf-pop" ref={pop} id="homes-filter" role="dialog" aria-label="Filter homes">
              <Popover trigger="click" width="large" content={<div className="tf-body">
                <Fields fields={FILTER_FIELDS} values={v} set={set} cols={2} />
                <div className="tf-foot"><span />
                  <Row>
                    <Btn kind="tertiary" size="sm" onClick={() => setAll(Object.fromEntries(FILTER_FIELDS.map(f => [f.name, ''])))}>Clear filters</Btn>
                    <Btn kind="primary" size="sm" onClick={() => setOpen(false)}>Show {shown.length} home{shown.length === 1 ? '' : 's'}</Btn>
                  </Row>
                </div>
              </div>} />
            </div>
          )}
        </div>
      </div>
      {chips.length > 0 && (
        <div className="chips" role="group" aria-label="Active filters">
          {chips.map(([l, k]) => <Chip key={k} label={l} appearance="selected" removable onRemove={() => set(k)('')} onClick={() => set(k)('')} aria-label={`Remove filter: ${l}`} />)}
          <Btn kind="link" onClick={() => setAll(Object.fromEntries(FILTER_FIELDS.map(f => [f.name, ''])))}>Clear all</Btn>
        </div>
      )}
      <p className="note" aria-live="polite">{shown.length} of {market.length} home{market.length === 1 ? '' : 's'}</p>
      {shown.length ? (
        <div className="lgrid">
          {shown.map(l => <ListingCard key={l.id} l={l} cta="View home" onOpen={() => setUI({ home: l.id })}
            status={mine.some(e => e.listingId === l.id && e.status !== 'closed') ? <Tag c="t-ok">Contacted</Tag> : null}
            footer={<p className="lcard-by">Listed by {l.landlord}</p>} />)}
        </div>
      ) : market.length ? <Panel title="No homes match"><p>Try a wider area, a higher rent or fewer bedrooms.</p></Panel>
        : <Panel title="No homes advertised right now"><p>Your landlord has no homes to rent at the moment. New ones appear here as soon as they're advertised.</p></Panel>}
    </>
  );
}

function Detail({ l, enq }) {
  const ctx = useApp();
  const { setUI } = ctx;
  const open = enq && enq.status !== 'closed';
  return (
    <>
      <div className="top">
        <div>
          <Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={() => setUI({ home: null })}>Homes to rent</Btn>
          <h1>{l.title}</h1>
          <Note>{where(l)} · {bedsText(l)} · listed by {l.landlord}</Note>
        </div>
        <div className="hprice"><b>{gbp(l.rent)}</b><span>a month</span></div>
      </div>
      <div className="hdetail">
        <div>
          <Gallery l={l} className="lphoto-hero" />
          <Panel title="About this home">
            <p className="hdesc">{l.description}</p>
            <Features l={l} />
          </Panel>
        </div>
        <div className="lside">
          <Panel title={open ? 'You have been in touch' : 'Interested?'}>
            {open ? (
              <>
                <Gate tone={enq.reply ? 'ok' : 'info'} title={enq.reply ? 'The landlord replied' : 'Waiting for the landlord'}>{enq.reply || `Sent ${fT(enq.t)}. You'll see the reply here.`}</Gate>
                <p className="quote">You wrote: “{enq.message}”{enq.preferred ? ` · Times: ${enq.preferred}` : ''}</p>
              </>
            ) : (
              <>
                <p>{l.openViewings ? `${l.openViewings} viewing time${l.openViewings === 1 ? '' : 's'} open: book one, or ask a question.` : 'Ask a question or arrange a viewing.'} You can't be asked to pay more than the advertised rent.</p>
                <Row>{l.openViewings ? <Btn kind="primary" size="md" onClick={() => bookViewing(ctx, l)}>Book a viewing</Btn> : <Btn kind="primary" size="md" onClick={() => enquire(ctx, l, 'viewing')}>Request a viewing</Btn>}<Btn kind="secondary" size="md" onClick={() => enquire(ctx, l, 'enquiry')}>Ask a question</Btn></Row>
                {enq?.status === 'closed' && <Note>Your earlier enquiry was closed{enq.reply ? `: “${enq.reply}”` : '.'}</Note>}
              </>
            )}
          </Panel>
          <Panel title="Key facts"><ListingFacts l={l} /></Panel>
          <Note>Holding deposits are capped at one week's rent and deposits at five weeks'. Landlords cannot refuse you because you receive benefits or have children.</Note>
        </div>
      </div>
    </>
  );
}
