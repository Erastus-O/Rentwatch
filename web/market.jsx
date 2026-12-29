// Landlord Marketplace: advertise homes to rent and answer enquiries from tenants.
import { useMemo, useState } from 'react';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Tab } from '@nokgridcore/ui/tab';
import { Chip } from '@nokgridcore/ui/chip';
import { isPremium, londonStamp, slotText, blockSlots, VIEW_SLOT_MINS, VIEW_STATUS, T0, gbp, fD, fT, pence, listingProblems, depositCap, holdingCap, PROPERTY_TYPES, FURNISHING, EPC_BANDS, TAX_BANDS, LISTING_STATUS, AMENITIES, AMENITY_EXTRAS, amenitiesOf } from '../src/shared/domain.js';
import { api } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Tag, Gate, Figs, Panel, Note, DataTable, Fields, useValues, PremiumGate } from './ui.jsx';
import { availabilityText } from '../src/shared/availability.js';
import { ListingCard, ListingPhoto, ListingFacts, Features, StatusTag, PhotoManager, where } from './listing.jsx';

// Viewings still to come for a listing.
const upcoming = l => (l.bookings || []).filter(b => b.status === 'booked' && b.start > londonStamp());
const FILTERS = [['all', 'All'], ['live', 'Live'], ['draft', 'Drafts'], ['let', 'Let agreed'], ['withdrawn', 'Withdrawn']];
const KIND = { enquiry: ['Question', 't-info'], viewing: ['Viewing', 't-warn'] };
const ESTATUS = { new: ['New', 't-red'], replied: ['Replied', 't-ok'], closed: ['Closed', 't-mute'] };

function replyDialog(openDialog, run, e, l) {
  openDialog({
    title: `Reply to ${e.name}`, ok: 'Send reply',
    intro: <>
      <p className="quote">“{e.message}”</p>
      {e.preferred && <Note>Preferred viewing times: {e.preferred}</Note>}
      <Note>Your reply is emailed to {e.email || e.name}, and shows in their RentWatch account if they have one. You cannot ask for more than the advertised rent of {gbp(l.rent)}: rental bidding is banned.</Note>
    </>,
    fields: [{ name: 'reply', label: 'Your reply', type: 'textarea', required: true, value: e.reply || '', height: 120 }],
    submit: v => run(() => api('PUT', `/api/enquiries/${e.id}`, { reply: v.reply }), `Reply emailed to ${e.email || e.name}`),
  });
}

function Enquiries({ list, l, compact }) {
  const { openDialog, run, act } = useApp();
  return (
    <DataTable label="Enquiries" empty="No enquiries yet. They appear here as soon as a tenant gets in touch."
      cols={[...(compact ? [] : [{ label: 'Home', grow: 1.4 }]), { label: 'From', grow: 1.2 }, { label: 'Type' }, { label: 'Message', grow: 2.6 }, { label: 'Received' }, { label: 'Status' }, { label: '', grow: 1.3 }]}
      rows={list.map(({ e, l: home }) => ({
        key: e.id,
        cells: [
          ...(compact ? [] : [home.title]),
          <span className="cell2">{e.name}<small>{e.email}{e.phone ? ' · ' + e.phone : ''}</small></span>,
          <Tag c={KIND[e.kind][1]}>{KIND[e.kind][0]}</Tag>,
          <span className="cell2">{e.message}{e.preferred && <small>Times: {e.preferred}</small>}{e.reply && <small>You replied: {e.reply}</small>}</span>,
          fT(e.t),
          <Tag c={ESTATUS[e.status][1]}>{ESTATUS[e.status][0]}</Tag>,
          e.status === 'closed' ? '' : <Row>
            <Btn kind="secondary" size="xs" onClick={() => replyDialog(openDialog, run, e, home)}>{e.reply ? 'Reply again' : 'Reply'}</Btn>
            <Btn kind="tertiary" size="xs" onClick={() => act(() => api('PUT', `/api/enquiries/${e.id}`, { status: 'closed' }), 'Enquiry closed')}>Close</Btn>
          </Row>,
        ],
      }))} />
  );
}

export function Marketplace() {
  const { S, ui, setUI, act, org, go } = useApp();
  const L = S.listings || [], premium = isPremium(org.billing);
  const sel = ui.lid && L.find(l => l.id === ui.lid);
  if (sel) return <Editor l={sel} />;
  const f = ui.mf || 'all';
  const shown = L.filter(l => f === 'all' || l.status === f);
  const all = L.flatMap(l => l.enquiries.map(e => ({ e, l }))).sort((a, b) => b.e.t - a.e.t);
  const create = () => act(async () => { const r = await api('POST', '/api/listings', {}); setUI({ lid: r.id }); });

  return (
    <>
      {/* The Premium notice sits above the title (Founder, 29 Dec 2026). */}
      {!premium && <PremiumGate what="Listing homes" go={go} />}
      <div className="top">
        <div><h1>Marketplace</h1><Note>Advertise homes to rent. Live adverts appear on the RentWatch website and in the tenant app, where renters can ask a question or book a viewing in the times you open.</Note></div>
      </div>
      <Figs items={[
        [L.filter(l => l.status === 'live').length, 'Live adverts'],
        [L.filter(l => l.status === 'draft').length, 'Drafts'],
        [all.filter(x => x.e.status === 'new').length, 'New enquiries', all.some(x => x.e.status === 'new')],
        [L.reduce((n, l) => n + upcoming(l).length, 0), 'Viewings booked'],
      ]} />
      {/* New listing sits on the filter row (Founder, 29 Dec 2026). */}
      <div className="mk-bar">
        <div className="chips" role="group" aria-label="Filter listings">
          {FILTERS.map(([k, l]) => <Chip key={k} label={`${l} (${k === 'all' ? L.length : L.filter(x => x.status === k).length})`} appearance={f === k ? 'selected' : 'outline'} aria-pressed={f === k} onClick={() => setUI({ mf: k })} />)}
        </div>
        <Btn kind="primary" size="md" icon="Plus" iconPosition="left" onClick={create} disabled={!premium}>New listing</Btn>
      </div>
      {shown.length ? (
        <div className="lgrid">
          {shown.map(l => {
            const fresh = l.enquiries.filter(e => e.status === 'new').length, booked = upcoming(l).length;
            return <ListingCard key={l.id} l={l} cta="Manage" onOpen={() => setUI({ lid: l.id, ltab: 'listing' })} status={<StatusTag s={l.status} map={LISTING_STATUS} />}
              actions={<Btn kind="tertiary" size="sm" onClick={() => setUI({ lid: l.id, ltab: 'bookings' })} aria-label={`View bookings: ${l.title}`}>View bookings{booked ? ` (${booked})` : ''}</Btn>}
              footer={<p className="lcard-enq">{l.enquiries.length ? `${l.enquiries.length} enquir${l.enquiries.length > 1 ? 'ies' : 'y'}` : 'No enquiries yet'}{fresh ? <Tag c="t-red">{fresh} new</Tag> : null}<span className="lcard-sep">·</span>{booked ? `${booked} viewing${booked === 1 ? '' : 's'} booked` : 'No viewings booked'}</p>} />;
          })}
        </div>
      ) : (
        <Panel title={L.length ? 'Nothing matches this filter' : 'Advertise your first home'}>
          <p>{L.length ? 'Choose another filter above.' : 'Add the rent, deposit, EPC rating and a description. RentWatch checks the advert against the rules for letting in England before it goes live.'}</p>
          {!L.length && premium && <Btn kind="primary" onClick={create}>New listing</Btn>}
        </Panel>
      )}
    </>
  );
}

/* ---------- one listing ---------- */
const toPounds = p => (p ? String(p / 100).replace(/\.0+$/, '') : '');
function fieldsFor(l, tenancies) {
  return [
    ...(tenancies.length ? [{ name: 'tenancyId', label: 'Home this advert is for (optional)', type: 'select', value: l.tenancyId || '', options: [['', 'Not linked'], ...tenancies.map(t => [t.id, t.address])], help: 'Choosing a home copies its area, rent and deposit.' }] : []),
    { name: 'title', label: 'Advert title', required: true, value: l.title, full: true, attrs: { maxLength: 90 } },
    { name: 'type', label: 'Type of home', type: 'select', required: true, value: l.type, options: PROPERTY_TYPES },
    { name: 'furnished', label: 'Furnishing', type: 'select', value: l.furnished || 'unfurnished', options: FURNISHING },
    { name: 'area', label: 'Area', required: true, value: l.area, help: 'For example "Headingley, Leeds". The street address is not shown.' },
    { name: 'district', label: 'Postcode district', required: true, value: l.district, help: 'The first half of the postcode, such as LS6.' },
    { name: 'bedrooms', label: 'Bedrooms', type: 'number', required: true, value: l.bedrooms ?? '', help: '0 for a studio.' },
    { name: 'bathrooms', label: 'Bathrooms', type: 'number', value: l.bathrooms ?? '' },
    { name: 'rent', label: 'Rent a month (£)', required: true, value: toPounds(l.rent), help: 'One fixed price. You cannot accept offers above it.' },
    { name: 'available', label: 'Available from', type: 'date', required: true, value: l.available },
    { name: 'deposit', label: 'Deposit (£)', value: toPounds(l.deposit) },
    { name: 'holding', label: 'Holding deposit (£)', value: toPounds(l.holding) },
    { name: 'epc', label: 'EPC rating', type: 'select', required: true, value: l.epc, options: EPC_BANDS.map(b => [b, b]) },
    { name: 'councilTax', label: 'Council tax band', type: 'select', value: l.councilTax, options: TAX_BANDS.map(b => [b, b]) },
    ...(() => { const a = amenitiesOf(l); return [
      ...Object.entries(AMENITIES).map(([k, d]) => ({ name: 'am_' + k, label: d.label, type: 'select', value: a[k] || '', options: [['', 'Not said'], ...d.options] })),
      ...AMENITY_EXTRAS.map(([k, label]) => ({ name: 'ex_' + k, label, type: 'checkbox', value: (a.extras || []).includes(k) })),
    ]; })(),
    { name: 'features', label: 'Other features, separated by commas', value: (l.features || []).join(', '), full: true, help: 'For example: Near the station, South-facing, Recently refurbished.' },
    { name: 'description', label: 'Description', type: 'textarea', required: true, value: l.description, height: 150, help: 'Describe the home. Do not exclude people on benefits or with children.' },
    { name: 'bills', label: 'Bills are included in the rent', type: 'checkbox', value: !!l.bills },
  ];
}
// The form's text values as the listing they would produce, for the live rule check and preview.
const amenitiesFrom = v => ({ ...Object.fromEntries(Object.keys(AMENITIES).map(k => [k, v['am_' + k] || ''])), extras: AMENITY_EXTRAS.filter(([k]) => v['ex_' + k]).map(([k]) => k) });
function asListing(v, base) {
  const p = x => { const n = pence(x); return Number.isFinite(n) ? n : 0; };
  return { ...base, ...v, rent: v.rent ? p(v.rent) : 0, deposit: v.deposit ? p(v.deposit) : 0, holding: v.holding ? p(v.holding) : 0,
    bedrooms: v.bedrooms === '' ? null : Number(v.bedrooms), bathrooms: v.bathrooms === '' ? null : Number(v.bathrooms),
    district: String(v.district || '').toUpperCase().replace(/\s/g, ''), features: String(v.features || '').split(',').map(x => x.trim()).filter(Boolean), amenities: amenitiesFrom(v) };
}

function Editor({ l }) {
  const { S, ui, setUI, run, act, toast, blocked } = useApp();
  const tab = MANAGE_TABS.some(x => x[0] === ui.ltab) ? ui.ltab : 'listing', ti = MANAGE_TABS.findIndex(x => x[0] === tab);
  const homes = S.tenancies.filter(t => t.status !== 'archived' && t.address);
  const fields = useMemo(() => fieldsFor(l, homes), [l.id, l.updated]);
  const [v, set, setAll] = useValues(fields);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const editable = l.status === 'draft' || l.status === 'live';
  const draft = asListing(v, l);
  const problems = listingProblems(draft);
  const dirty = fields.some(f => String(v[f.name] ?? '') !== String(f.value ?? ''));

  const setField = name => x => {
    setErr('');
    if (name === 'tenancyId' && x) {
      const t = homes.find(h => h.id === x);
      if (t) setAll(o => ({ ...o, tenancyId: x, area: o.area || (t.address.split(',').slice(-1)[0] || '').trim(), district: o.district || (t.postcode || '').split(' ')[0],
        rent: o.rent || toPounds(t.rent), deposit: o.deposit || toPounds(t.deposit) }));
      return;
    }
    set(name)(x);
  };
  const save = async () => {
    setBusy(true); setErr('');
    const e = await run(() => api('PUT', `/api/listings/${l.id}`, { ...Object.fromEntries(Object.entries(v).filter(([k]) => !/^(am|ex)_/.test(k))), bedrooms: v.bedrooms, features: v.features, amenities: amenitiesFrom(v) }), 'Listing saved');
    setBusy(false); if (e) setErr(e);
    return e;
  };
  const status = to => act(async () => {
    if (dirty && editable) { const e = await save(); if (e) throw new Error(e); }
    await api('POST', `/api/listings/${l.id}/status`, { status: to });
  }, { live: 'Advert is live on the RentWatch website and in the tenant app.', let: 'Marked as let. Open enquiries were closed and told.', withdrawn: 'Advert withdrawn. Open enquiries were closed and told.', draft: 'Moved back to draft.' }[to]);

  return (
    <>
      <div className="top">
        <div>
          <Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={() => setUI({ lid: null })}>Marketplace</Btn>
          <h1>{l.title || 'New listing'}</h1>
          <Row><StatusTag s={l.status} map={LISTING_STATUS} />{l.published && <Note>Live since {fD(new Date(l.published).toISOString().slice(0, 10))}</Note>}</Row>
        </div>
        <Row>
          {l.status === 'draft' && <Btn kind="primary" size="md" disabled={problems.length > 0 || blocked} onClick={() => status('live')}>Publish advert</Btn>}
          {l.status === 'live' && <><Btn kind="primary" size="md" onClick={() => status('let')}>Mark as let</Btn><Btn kind="tertiary" size="md" onClick={() => status('withdrawn')}>Withdraw</Btn></>}
          {(l.status === 'let' || l.status === 'withdrawn') && <Btn kind="secondary" size="md" onClick={() => status('draft')}>Reopen as draft</Btn>}
        </Row>
      </div>
      <div className="tabs">
        <TabGroup activeIndex={ti} onActiveIndexChange={n => setUI({ ltab: MANAGE_TABS[n][0] })} role="tablist" aria-label="Manage this listing">
          {MANAGE_TABS.map(([k, label], n) => <Tab key={k} role="tab" aria-selected={n === ti}
            label={k === 'bookings' ? `${label} (${upcoming(l).length})` : k === 'enquiries' ? `${label} (${l.enquiries.length})` : label} />)}
        </TabGroup>
      </div>
      <div role="tabpanel" aria-label={MANAGE_TABS[ti][1]}>
      {tab === 'bookings' ? <Bookings l={l} /> : tab === 'enquiries' ? (
        <Panel title="Enquiries" intro="Questions and viewing requests from renters. Your replies are emailed to them.">
          <Enquiries compact list={l.enquiries.map(e => ({ e, l }))} />
        </Panel>
      ) : <>
      {blocked && l.status === 'draft' && <Gate tone="block" title="Your subscription is inactive">New adverts are paused until billing is sorted.</Gate>}

      <div className="ledit">
        <Panel title="Advert details">
          {!editable && <Note>This advert is {l.status === 'let' ? 'let' : 'withdrawn'}. Reopen it as a draft to edit.</Note>}
          <fieldset disabled={!editable} className="lform">
            <Fields fields={fields} values={v} set={setField} cols={2} />
          </fieldset>
          {draft.rent > 0 && <Note>Legal caps at this rent: deposit {gbp(depositCap(draft.rent))} (5 weeks), holding deposit {gbp(holdingCap(draft.rent))} (1 week).</Note>}
          <p className="err" role="alert">{err}</p>
          {editable && <Row><Btn kind="secondary" disabled={!dirty || busy} onClick={save}>Save changes</Btn>{dirty && <Note>Unsaved changes</Note>}</Row>}
        </Panel>

        <div className="lside">
          <Panel title="Advert check">
            {problems.length
              ? <Gate tone="wait" title={`${problems.length} to fix`}><ul>{problems.map(p => <li key={p}>{p}</li>)}</ul></Gate>
              : <Gate tone="ok" title="Meets the advert rules">Rent, deposit caps, EPC and wording all check out.</Gate>}
            <Note>RentWatch checks the advert's own figures and words. It is not legal advice.</Note>
          </Panel>
          <Panel title="Photos">
            <PhotoManager l={l} editable={editable} act={act} toast={toast} />
          </Panel>
          <Panel title="How tenants see it">
            <ListingCard l={{ ...draft, photo: l.photo, photos: l.photos, photoV: l.photoV, id: l.id }} />
          </Panel>
        </div>
      </div>

      </>}
      </div>
    </>
  );
}

/* ---------- viewings: availability and bookings for one listing ---------- */
const MANAGE_TABS = [['listing', 'Listing'], ['bookings', 'Bookings'], ['enquiries', 'Enquiries']];
const SOURCE = { website: 'RentWatch website', app: 'Tenant app' };
const BOOK_FILTERS = [['upcoming', 'Upcoming'], ['past', 'Past'], ['cancelled', 'Cancelled'], ['all', 'All']];
function Bookings({ l }) {
  const { S, ui, setUI, go, act, openDialog, run } = useApp();
  // Without times of its own, an advert offers the landlord's viewing availability from Settings ('default').
  const fromSettings = l.slotSource === 'default', avText = availabilityText(S.settings?.viewings);
  const now = londonStamp(), av = l.availability || [], bookings = l.bookings || [];
  const live = l.status === 'live', editable = l.status === 'draft' || l.status === 'live';
  const taken = new Set(bookings.filter(b => b.status === 'booked').map(b => b.start));
  const blocks = av.filter(b => b.date >= T0()).map(b => { const sl = blockSlots(b).filter(x => x > now); return { ...b, total: sl.length, booked: sl.filter(x => taken.has(x)).length }; }).filter(b => b.total > 0);
  const free = blocks.reduce((n, b) => n + b.total - b.booked, 0);
  const f = BOOK_FILTERS.some(x => x[0] === ui.bf) ? ui.bf : 'upcoming';
  const shown = bookings.filter(b => f === 'all' || (f === 'cancelled' ? b.status === 'cancelled' : f === 'upcoming' ? b.status === 'booked' && b.start > now : b.status !== 'cancelled' && b.start <= now))
    .sort((a, b) => (f === 'upcoming' ? (a.start < b.start ? -1 : 1) : (a.start < b.start ? 1 : -1)));
  const addTimes = () => openDialog({
    title: 'Open viewing times', ok: 'Open times',
    intro: <Note>Renters book one slot each from the RentWatch website or the tenant app. You're emailed for every booking.</Note>,
    fields: [
      { name: 'date', label: 'Date', type: 'date', required: true, value: T0(), attrs: { min: T0() } },
      { name: 'from', label: 'From', type: 'time', required: true, value: '17:00' },
      { name: 'to', label: 'To', type: 'time', required: true, value: '19:00' },
      { name: 'slot', label: 'Each viewing lasts', type: 'select', value: '30', options: VIEW_SLOT_MINS.map(m => [String(m), `${m} minutes`]) },
      { name: 'weeks', label: 'Repeat', type: 'select', value: '1', options: [['1', 'Just this date'], ...[2, 3, 4, 6, 8].map(n => [String(n), `The same time for ${n} weeks`])] },
    ],
    submit: v => run(async () => { const r = await api('POST', `/api/listings/${l.id}/availability`, v); return r; }, 'Viewing times opened'),
  });
  const cancel = b => openDialog({
    title: `Cancel ${b.name}'s viewing?`, ok: 'Cancel viewing',
    intro: <p>{slotText(b.start, b.mins)}. {b.name} is emailed at {b.email} and can book another time.</p>,
    fields: [{ name: 'reason', label: 'Message to them (optional)' }],
    submit: v => run(() => api('PUT', `/api/viewings/${b.id}`, { status: 'cancelled', reason: v.reason }), 'Viewing cancelled. They have been emailed.'),
  });
  const mark = (b, status) => act(() => api('PUT', `/api/viewings/${b.id}`, { status }), status === 'attended' ? 'Marked as attended' : 'Marked as not attended');
  return (
    <>
      <Figs items={[[bookings.filter(b => b.status === 'booked' && b.start > now).length, 'Viewings booked'], [fromSettings ? (l.freeSlots ?? 0) : free, 'Free slots'], [bookings.filter(b => b.status === 'attended').length, 'Viewings done']]} />
      <Panel title="Your availability" intro="The times you can show the home. Each block is split into viewing slots that renters can book.">
        {!live && <Note>{l.status === 'draft' ? 'Renters can book once the advert is live. You can open times now.' : 'This advert is not live, so no new viewings can be booked.'}</Note>}
        {fromSettings && <Gate tone="info" title="Renters book from your viewing availability">{avText}. No times are open on this advert, so renters choose from these, up to four weeks ahead. Times you open here replace them for this advert.{' '}<Btn kind="link" onClick={() => go('settings', { stab: 'viewings' })}>Change availability</Btn></Gate>}
        {l.slotSource === 'none' && !blocks.length && <Note>Or set your viewing availability once in Settings, Viewing availability: every advert without times of its own then offers it. <Btn kind="link" onClick={() => go('settings', { stab: 'viewings' })}>Set availability</Btn></Note>}
        <DataTable label="Viewing times" empty="No viewing times open. Add some so renters can book."
          cols={[{ label: 'Date', grow: 1 }, { label: 'Times', grow: 1 }, { label: 'Each viewing', grow: 0.9 }, { label: 'Slots', grow: 1.2 }, { label: '', grow: 0.8 }]}
          rows={blocks.map(b => ({ key: b.id, cells: [fD(b.date), `${b.from} to ${b.to}`, `${b.slot} minutes`,
            <span className="cell2">{b.total - b.booked} free<small>{b.booked} booked</small></span>,
            editable ? <Btn kind="tertiary" size="xs" onClick={() => act(() => api('POST', `/api/listings/${l.id}/availability/${b.id}/remove`), 'Viewing times removed')} aria-label={`Remove viewing times on ${fD(b.date)}`}>Remove</Btn> : ''] }))} />
        {editable && <Row><Btn kind="secondary" size="sm" icon="Plus" iconPosition="left" onClick={addTimes}>Add viewing times</Btn></Row>}
      </Panel>
      <Panel title="Bookings">
        <div className="chips" role="group" aria-label="Show bookings">
          {BOOK_FILTERS.map(([k, label]) => <Chip key={k} label={label} appearance={f === k ? 'selected' : 'outline'} aria-pressed={f === k} onClick={() => setUI({ bf: k })} />)}
        </div>
        <DataTable label="Bookings" empty={bookings.length ? 'No bookings match.' : 'No viewings booked yet.'}
          cols={[{ label: 'Viewing', grow: 1.3 }, { label: 'Renter', grow: 1.5 }, { label: 'Note', grow: 1.8 }, { label: 'Booked', grow: 1.1 }, { label: 'Status', grow: 0.9 }, { label: '', grow: 1.6 }]}
          rows={shown.map(b => {
            const done = b.start <= now;
            return { key: b.id, cells: [
              <span className="cell2">{fD(b.start.slice(0, 10))}<small>{b.start.slice(11)}, {b.mins} min</small></span>,
              <span className="cell2">{b.name}<small>{b.email}{b.phone ? ' · ' + b.phone : ''}</small></span>,
              b.note || <span className="note-i">—</span>,
              <span className="cell2">{fT(b.t)}<small>{SOURCE[b.source] || b.source}</small></span>,
              <span className="an-stack"><Tag c={VIEW_STATUS[b.status][1]}>{VIEW_STATUS[b.status][0]}</Tag>{b.cancelReason && <span className="note-i">{b.cancelReason}</span>}</span>,
              b.status !== 'booked' ? '' : done
                ? <Row className="tight"><Btn kind="secondary" size="xs" onClick={() => mark(b, 'attended')}>Attended</Btn><Btn kind="tertiary" size="xs" onClick={() => mark(b, 'no_show')}>Didn't come</Btn></Row>
                : <Btn kind="tertiary" size="xs" onClick={() => cancel(b)}>Cancel</Btn>,
            ] };
          })} />
        <Note>Renters are emailed when they book and if you cancel. Send them the full address before the viewing.</Note>
      </Panel>
    </>
  );
}

export { ListingFacts, Features, where };
