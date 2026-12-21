// Landlord Marketplace: advertise homes to rent and answer enquiries from tenants.
import { useMemo, useState } from 'react';
import { Chip } from '@nokgridcore/ui/chip';
import { isPremium, gbp, fD, fT, pence, listingProblems, depositCap, holdingCap, PROPERTY_TYPES, FURNISHING, EPC_BANDS, TAX_BANDS, LISTING_STATUS, AMENITIES, AMENITY_EXTRAS, amenitiesOf } from '../src/shared/domain.js';
import { api } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Tag, Gate, Figs, Panel, Note, DataTable, Fields, useValues, PremiumGate } from './ui.jsx';
import { ListingCard, ListingPhoto, ListingFacts, Features, StatusTag, PhotoManager, where } from './listing.jsx';

const FILTERS = [['all', 'All'], ['live', 'Live'], ['draft', 'Drafts'], ['let', 'Let agreed'], ['withdrawn', 'Withdrawn']];
const KIND = { enquiry: ['Question', 't-info'], viewing: ['Viewing', 't-warn'] };
const ESTATUS = { new: ['New', 't-red'], replied: ['Replied', 't-ok'], closed: ['Closed', 't-mute'] };

function replyDialog(openDialog, run, e, l) {
  openDialog({
    title: `Reply to ${e.name}`, ok: 'Send reply',
    intro: <>
      <p className="quote">“{e.message}”</p>
      {e.preferred && <Note>Preferred viewing times: {e.preferred}</Note>}
      <Note>Your reply appears in {e.name.split(' ')[0]}'s RentWatch account. You cannot ask for more than the advertised rent of {gbp(l.rent)}: rental bidding is banned.</Note>
    </>,
    fields: [{ name: 'reply', label: 'Your reply', type: 'textarea', required: true, value: e.reply || '', height: 120 }],
    submit: v => run(() => api('PUT', `/api/enquiries/${e.id}`, { reply: v.reply }), 'Reply sent'),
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
      <div className="top">
        <div><h1>Marketplace</h1><Note>Advertise homes to rent. Live adverts appear on the RentWatch website and in the tenant app, where tenants can ask a question or request a viewing.</Note></div>
        <Btn kind="primary" size="md" icon="Plus" iconPosition="left" onClick={create} disabled={!premium}>New listing</Btn>
      </div>
      {!premium && <PremiumGate what="Listing homes" go={go} />}
      <Figs items={[
        [L.filter(l => l.status === 'live').length, 'Live adverts'],
        [L.filter(l => l.status === 'draft').length, 'Drafts'],
        [all.filter(x => x.e.status === 'new').length, 'New enquiries', all.some(x => x.e.status === 'new')],
        [all.filter(x => x.e.kind === 'viewing' && x.e.status !== 'closed').length, 'Viewing requests'],
      ]} />
      <div className="chips" role="group" aria-label="Filter listings">
        {FILTERS.map(([k, l]) => <Chip key={k} label={`${l} (${k === 'all' ? L.length : L.filter(x => x.status === k).length})`} appearance={f === k ? 'selected' : 'outline'} aria-pressed={f === k} onClick={() => setUI({ mf: k })} />)}
      </div>
      {shown.length ? (
        <div className="lgrid">
          {shown.map(l => {
            const fresh = l.enquiries.filter(e => e.status === 'new').length;
            return <ListingCard key={l.id} l={l} cta="Manage" onOpen={() => setUI({ lid: l.id })} status={<StatusTag s={l.status} map={LISTING_STATUS} />}
              footer={<p className="lcard-enq">{l.enquiries.length ? `${l.enquiries.length} enquir${l.enquiries.length > 1 ? 'ies' : 'y'}` : 'No enquiries yet'}{fresh ? <Tag c="t-red">{fresh} new</Tag> : null}</p>} />;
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
  const { S, setUI, run, act, toast, blocked } = useApp();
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

      <Panel title={`Enquiries (${l.enquiries.length})`}>
        <Enquiries compact list={l.enquiries.map(e => ({ e, l }))} />
      </Panel>
    </>
  );
}

export { ListingFacts, Features, where };
