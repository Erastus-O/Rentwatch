// The tenant's Marketplace (Founder, 30 Dec 2026): homes to rent advertised by the tenant's own landlord.
//   List: the homes, newest first, with the tenant's own upcoming viewings above them. Sorting appears from four homes and a
//     bedrooms filter from six (marketControls), so a landlord with two homes shows two cards and nothing else.
//   Detail: photos, the price, and one action panel: book one of the landlord's real viewing times (pick a time, check
//     the details from the tenant's account, book), or, with a viewing already booked, that viewing instead of another.
//     Asking a question uses the existing enquiry flow. Applying is not here (Lettings has its own page where it runs).
//   States: loading (the page's own skeleton), error with Try again, no homes, no homes matching, a home no longer
//     advertised, and a time taken by someone else while the tenant was choosing.
// Data: GET /api/tenant/market, /api/tenant/market/:id/slots, POST /api/tenant/market/:id/viewings (src/server/market.js),
// scoped on the server to the landlord of the tenant's tenancy.
import { useCallback, useEffect, useRef, useState } from 'react';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Tab } from '@nokgridcore/ui/tab';
import { Icon } from '@nokgridcore/ui/icon';
import { gbp, fT, typeLabel } from '../src/shared/domain.js';
import { marketControls, sortListings, filterBeds, BED_FILTERS, MARKET_SORTS, slotDays, longDay, slotLine, movingNote } from '../src/shared/tenant-platform.js';
import { api } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Gate, Banner, Tag, Field, KeyVals, Loading, Failed, Pending, Bone, Text, Lines, SkTop, SkCards, SkPanel } from './ui.jsx';
import { ListingCard, Gallery, ListingFacts, Features, Amenities, where, bedsText } from './listing.jsx';
import './tenant-market.css';

const PRIVACY_HELP = "The landlord can read this. Please don't include health, criminal record or other sensitive details unless you want the landlord to know and it is relevant."; // CLO privacy changes, Part D
const DAYS_SHOWN = 4;
// The home just booked, so its booked viewing settles in once (and not every time the page opens).
let justBooked = null;
const kindText = l => [bedsText(l), l.type && l.type !== 'studio' ? typeLabel(l.type) : ''].filter(Boolean).join(' · ');

// Opens the Dashboard's Moving out section (web/tenant.jsx, id "moving-out").
function openMovingOut(go) {
  go('dashboard', { home: null, from: null });
  setTimeout(() => {
    const el = document.getElementById('moving-out');
    const d = el?.querySelector('details');
    if (d && !d.open) d.open = true;
    el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }, 60);
}
function MovingNote({ t, l }) {
  const { go } = useApp();
  const m = movingNote(t, l);
  if (!m) return null;
  return (
    <p className="tm-moving">
      <Icon name="CalendarClock" size="sm" aria-hidden="true" />
      <span>{m.text} <a className="inline-link" href="#dashboard" onClick={e => { e.preventDefault(); openMovingOut(go); }}>{m.scheduled ? 'Moving out' : 'About giving notice'}</a></span>
    </p>
  );
}

export function TenantMarket() {
  const { ui } = useApp();
  const [data, setData] = useState(null), [err, setErr] = useState('');
  const load = useCallback(async () => {
    try { setData(await api('GET', '/api/tenant/market')); setErr(''); } catch (e) { setErr(e.message); }
  }, []);
  // Fresh on opening and on moving between the list and a home (the page already shown stays while it loads).
  useEffect(() => { load(); }, [load, ui.home]);
  if (!data) {
    if (err) return <><Head /><Failed onRetry={load}><Banner>Your landlord’s homes couldn’t be loaded. Check your connection, then try again.</Banner></Failed></>;
    return <Loading label="your landlord’s homes">{ui.home ? <DetailSkeleton /> : <ListSkeleton />}</Loading>;
  }
  if (ui.home) {
    const l = data.listings.find(x => x.id === ui.home);
    return l ? <Detail key={l.id} l={l} data={data} reload={load} /> : <Gone data={data} id={ui.home} />;
  }
  return <List data={data} reload={load} />;
}

const Head = ({ landlord }) => (
  <div className="top"><div><h1>Marketplace</h1><p className="note">{landlord ? `Homes to rent from your landlord, ${landlord}.` : 'Homes to rent from your landlord.'}</p></div></div>
);
// The skeletons are the real page's parts, so nothing moves when the homes arrive (web/loading.jsx).
export const ListSkeleton = () => <><SkTop title="Marketplace" /><SkCards n={3} /></>;
export function DetailSkeleton() {
  return (
    <>
      <SkTop back="96px" />
      <div className="tm-detail" aria-hidden="true">
        <div className="tm-media"><div className="lphoto lphoto-hero sk-well"><Bone w="100%" h="100%" r={0} /></div></div>
        <div className="tm-act"><SkPanel><Lines n={2} w="90%" last="60%" /><Bone className="sk-btn md" w="100%" style={{ marginTop: 16 }} /></SkPanel></div>
        <div className="tm-about"><SkPanel title="About this home"><Lines n={4} w="95%" last="50%" /></SkPanel></div>
      </div>
    </>
  );
}

/* ---------- the list ---------- */
function List({ data, reload }) {
  const { S, ui, setUI } = useApp();
  const t = S.tenancy, all = data.listings;
  const show = marketControls(all);
  const sort = show.sort && ui.msort ? ui.msort : 'newest', beds = show.beds ? ui.mbeds || '' : '';
  const shown = sortListings(filterBeds(all, beds), sort);
  const enq = id => data.enquiries.find(e => e.listingId === id && e.status !== 'closed');
  const open = id => { setUI({ home: id }); scrollTo(0, 0); };
  return (
    <div className="tm">
      <Head landlord={data.landlord} />
      {all.length > 0 && <MovingNote t={t} />}
      {data.viewings.length > 0 && <Viewings list={data.viewings} open={open} />}
      {all.length === 0 ? <Empty landlord={data.landlord} reload={reload} /> : <>
        {(show.sort || show.beds) && (
          <div className="tm-controls">
            {show.beds && (
              <TabGroup appearance="elevated" width="intrinsic" activeIndex={Math.max(0, BED_FILTERS.findIndex(([k]) => k === beds))}
                onActiveIndexChange={i => setUI({ mbeds: BED_FILTERS[i][0] })} role="tablist" aria-label="Bedrooms">
                {BED_FILTERS.map(([k, l]) => <Tab key={k} label={l} role="tab" aria-selected={beds === k} />)}
              </TabGroup>
            )}
            {show.sort && <div className="tm-sort"><Field f={{ type: 'select', label: 'Sort by', options: MARKET_SORTS }} value={sort} onChange={v => setUI({ msort: v })} /></div>}
          </div>
        )}
        <p className="note tm-count" aria-live="polite">{shown.length === all.length ? `${all.length} home${all.length === 1 ? '' : 's'}` : `${shown.length} of ${all.length} homes`}</p>
        {shown.length ? (
          <div className="lgrid tm-grid">
            {shown.map(l => <ListingCard key={l.id} l={l} cta="View home" onOpen={() => open(l.id)}
              status={l.viewing ? <Tag c="t-ok">Viewing booked</Tag> : enq(l.id) ? <Tag c="t-info">{enq(l.id).reply ? 'Landlord replied' : 'Question sent'}</Tag> : null}
              footer={l.description ? <p className="tm-desc">{l.description}</p> : null} />)}
          </div>
        ) : (
          <Panel title="No homes match">
            <p>Your landlord has no {BED_FILTERS.find(([k]) => k === beds)?.[1].toLowerCase()} homes advertised right now.</p>
            <Row><Btn kind="secondary" size="md" onClick={() => setUI({ mbeds: '' })}>Show all {all.length} homes</Btn></Row>
          </Panel>
        )}
      </>}
    </div>
  );
}

// The tenant's upcoming viewings, soonest first. A home taken off the market still shows its viewing (the landlord
// emails if it changes).
function Viewings({ list, open }) {
  return (
    <Panel title={list.length === 1 ? 'Your viewing' : 'Your viewings'}>
      <ul className="tm-views">
        {list.map(v => (
          <li key={v.id}>
            <span className="tm-when"><b>{longDay(v.start.slice(0, 10))}</b><span>{v.start.slice(11)}</span></span>
            <span className="tm-what"><span className="tm-title">{v.title}</span><small>{v.listed ? v.area : 'No longer advertised. The landlord will email you if your viewing changes.'}</small></span>
            {v.listed && <Btn kind="tertiary" size="sm" onClick={() => open(v.listingId)} aria-label={`View home: ${v.title}`}>View home</Btn>}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Empty({ landlord, reload }) {
  const [busy, setBusy] = useState(false);
  return (
    <section className="panel tm-empty">
      <span className="tm-empty-icon" aria-hidden="true"><Icon name="Store" size="md" /></span>
      <h2>Your landlord has no homes advertised right now</h2>
      <p>When {landlord || 'your landlord'} advertises a home to rent, it appears here and you can book a viewing straight away.</p>
      <Btn kind="tertiary" size="md" icon="RotateCw" iconPosition="left" aria-busy={busy || undefined} onClick={async () => { setBusy(true); try { await reload(); } finally { setBusy(false); } }}>
        <Pending busy={busy} pending="Checking…">Check again</Pending>
      </Btn>
    </section>
  );
}

/* ---------- one home ---------- */
const BackLink = () => {
  const { setUI } = useApp();
  return <p className="back-link"><Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={() => setUI({ home: null })}>All homes</Btn></p>;
};

function Detail({ l, data, reload }) {
  const { S } = useApp();
  const enq = data.enquiries.find(e => e.listingId === l.id && e.status !== 'closed') || null;
  return (
    <div className="tm">
      <BackLink />
      <div className="top">
        <div className="tm-head">
          <h1>{l.title}</h1>
          <p className="note">{[where(l), kindText(l)].filter(Boolean).join(' · ')}</p>
          <p className="note">From your landlord, {data.landlord}</p>
        </div>
        <div className="hprice"><b>{gbp(l.rent)}</b><span>a month</span></div>
      </div>
      <div className="tm-detail">
        <div className="tm-media"><Gallery l={l} className="lphoto-hero" /></div>
        <aside className="tm-act" aria-label="Viewing">
          <Act l={l} enq={enq} data={data} reload={reload} />
          <MovingNote t={S.tenancy} l={l} />
        </aside>
        <div className="tm-about">
          <Panel title="About this home">
            {l.description ? <p className="hdesc">{l.description}</p> : <p className="note">Your landlord hasn’t added a description. Ask them about anything you need to know.</p>}
            <Amenities l={l} />
            <Features l={l} />
          </Panel>
          <Panel title="Key facts"><ListingFacts l={l} /></Panel>
          <Note>Holding deposits are capped at one week’s rent and deposits at five weeks’. You can’t be asked to pay more than the advertised rent.</Note>
        </div>
      </div>
    </div>
  );
}

// The one action panel: the tenant's booked viewing, booking one, or (with no viewing times open) asking for one.
function Act({ l, enq, data, reload }) {
  const ctx = useApp();
  const { S, go } = ctx;
  const ask = kind => ctx.openDialog({
    title: kind === 'viewing' ? 'Ask for a viewing' : 'Ask the landlord a question', ok: 'Send',
    intro: <><p><b>{l.title}</b><br />{where(l)} · {gbp(l.rent)} a month</p><Note>{data.landlord} sees your name and email from your RentWatch account. Their reply appears here and in your email.</Note></>,
    fields: [
      { name: 'message', label: kind === 'viewing' ? 'Message to the landlord' : 'Your question', type: 'textarea', required: true, height: 110, value: kind === 'viewing' ? 'Hello, I’d like to view this home. ' : '' },
      ...(kind === 'viewing' ? [{ name: 'preferred', label: 'When could you view it?', required: true, help: 'For example “Weekday evenings after 6pm or Saturday morning”.' }] : []),
      { name: 'phone', label: 'Phone number (optional)', type: 'tel', value: S.tenancy?.tenant?.phone || '' },
    ],
    submit: async v => { const e = await ctx.run(() => api('POST', `/api/listings/${l.id}/enquiries`, { ...v, kind }), kind === 'viewing' ? 'Viewing request sent' : 'Question sent'); if (!e) reload(); return e; },
  });
  // The tenant cancels their own viewing (Founder, 31 Dec 2026): confirm first; the reason is optional.
  const cancel = () => ctx.openDialog({
    title: 'Cancel this viewing?', ok: 'Cancel viewing', cancel: 'No, keep it', danger: true,
    intro: <p><b>{l.title}</b><br />{slotLine(l.viewing.start, l.viewing.mins)}. {data.landlord} will be told and the time is freed for others.</p>,
    fields: [{ name: 'reason', label: 'Reason (optional)', type: 'textarea', height: 80, help: 'Your landlord sees this.' }],
    submit: async v => { const e = await ctx.run(() => api('POST', `/api/tenant/viewings/${l.viewing.id}/cancel`, { reason: v.reason || '' }), 'Viewing cancelled'); if (!e) reload(); return e; },
  });
  const enter = justBooked === l.id;
  useEffect(() => { if (enter) justBooked = null; }, [enter]);
  const question = !enq && <Btn kind="secondary" size="md" onClick={() => ask('enquiry')}>Ask a question</Btn>;
  const contact = enq && (
    <div className="tm-enq">
      <Gate tone={enq.reply ? 'ok' : 'info'} title={enq.reply ? 'Your landlord replied' : enq.kind === 'viewing' ? 'Viewing request sent' : 'Question sent'}>{enq.reply || `Sent ${fT(enq.t)}. Their reply appears here and in your email.`}</Gate>
      <p className="note tm-quote">You wrote: “{enq.message}”{enq.preferred ? ` · Times: ${enq.preferred}` : ''}</p>
    </div>
  );
  return (
    <section className="panel tm-panel">
      {l.viewing ? <>
        <h2>Your viewing</h2>
        <Gate tone="ok" title="Viewing booked" className={enter ? 'tm-enter' : ''}>{slotLine(l.viewing.start, l.viewing.mins)}</Gate>
        <p className="note">{data.landlord} will email you the address.</p>
        <Row>{question}<Btn kind="tertiary" size="md" onClick={cancel}>Cancel viewing</Btn></Row>
        {contact}
      </> : l.openViewings ? <Booker l={l} data={data} reload={reload} question={question} contact={contact} />
        : <>
          <h2>Viewing</h2>
          <p>Your landlord hasn’t opened viewing times for this home yet. Ask for a viewing and they’ll reply with times.</p>
          {contact || <Row><Btn kind="primary" size="md" onClick={() => ask('viewing')}>Ask for a viewing</Btn>{question}</Row>}
        </>}
      {S.lettings && <p className="note tm-apply"><a className="inline-link" href="#applications" onClick={e => { e.preventDefault(); go('applications'); }}>Apply for this home</a> on the Applications page.</p>}
    </section>
  );
}

// Booking a viewing: choose one of the landlord's free times, then check the details from the tenant's account and book.
function Booker({ l, data, reload, question, contact }) {
  const { S, toast } = useApp();
  const [slots, setSlots] = useState(null), [slotErr, setSlotErr] = useState('');
  const [step, setStep] = useState('pick');
  const [pick, setPick] = useState(null), [phone, setPhone] = useState(S.tenancy?.tenant?.phone || ''), [note, setNote] = useState('');
  const [more, setMore] = useState(false), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const panel = useRef(null);
  const loadSlots = useCallback(async () => {
    try { setSlots((await api('GET', `/api/tenant/market/${l.id}/slots`)).slots || []); setSlotErr(''); }
    catch (e) { if (e.status === 404) reload(); else setSlotErr('The viewing times couldn’t be loaded. Check your connection, then try again.'); }
  }, [l.id, reload]);
  useEffect(() => { loadSlots(); }, [loadSlots]);
  // Each step starts at its heading, for keyboards and screen readers.
  useEffect(() => { if (step !== 'pick') panel.current?.querySelector('h2')?.focus(); }, [step]);

  const book = async () => {
    if (busy) return;
    setBusy(true); setMsg('');
    try {
      await api('POST', `/api/tenant/market/${l.id}/viewings`, { start: pick.start, phone: phone.trim(), note: note.trim() });
      justBooked = l.id;
      toast('Viewing booked. Check your email.');
      await reload();
    } catch (e) {
      // Taken while the tenant was choosing, or no longer advertised: back to the times, or to the "no longer
      // advertised" page.
      if (e.status === 404) { await reload(); return; }
      setMsg(e.message); setStep('pick'); setPick(null); loadSlots();
    } finally { setBusy(false); }
  };

  if (step === 'confirm' && pick) return (
    <div ref={panel}>
      <h2 tabIndex={-1}>Check and book</h2>
      <KeyVals label="Your viewing" items={[
        ['Home', `${l.title}, ${where(l)}`],
        ['When', slotLine(pick.start, pick.mins)],
        ['Your name', S.user?.name || ''],
        ['Email', S.user?.email || ''],
        ['Phone', phone.trim() || 'Not given'],
        ...(note.trim() ? [['Note', note.trim()]] : []),
      ]} />
      <Note>{data.landlord} sees these details and emails you the address. You’ll get an email to confirm.</Note>
      <Row className="tm-confirm">
        <Btn kind="primary" size="md" onClick={book} aria-busy={busy || undefined}><Pending busy={busy} pending="Booking…">Book this viewing</Pending></Btn>
        <Btn kind="tertiary" size="md" onClick={() => setStep('pick')} disabled={busy}>Change</Btn>
      </Row>
    </div>
  );

  const days = slots ? slotDays(slots) : [];
  const shownDays = more ? days : days.slice(0, DAYS_SHOWN);
  return (
    <div ref={panel}>
      <h2 tabIndex={-1}>Book a viewing</h2>
      {msg && <Gate tone="wait">{msg}</Gate>}
      {slotErr ? <Failed onRetry={loadSlots}><p className="note">{slotErr}</p></Failed>
        : !slots ? <Loading label="viewing times"><SlotsSkeleton /></Loading>
        : !days.length ? <p>All the viewing times have just been taken. Ask the landlord for another time.</p>
        : <>
          <p className="note">Choose a time. Your landlord set these.</p>
          <div className="tm-days">
            {shownDays.map(d => (
              <div key={d.date} className="tm-day" role="group" aria-label={longDay(d.date)}>
                <h3>{longDay(d.date)}</h3>
                <div className="tm-times">
                  {d.slots.map(s => {
                    const on = pick?.start === s.start;
                    return <button key={s.start} type="button" className={'tm-time' + (on ? ' on' : '')} aria-pressed={on} onClick={() => { setPick(s); setMsg(''); }}>
                      {s.start.slice(11)}<span className="tm-vh">, {s.mins} minutes</span>
                    </button>;
                  })}
                </div>
              </div>
            ))}
          </div>
          {days.length > DAYS_SHOWN && <Btn kind="link" onClick={() => setMore(m => !m)}>{more ? 'Fewer dates' : `More dates (${days.length - DAYS_SHOWN})`}</Btn>}
          <div className="tm-fields">
            <Field f={{ name: 'phone', label: 'Phone number (optional)', type: 'tel', attrs: { autoComplete: 'tel' } }} value={phone} onChange={setPhone} />
            <Field f={{ name: 'note', label: 'Note to the landlord (optional)', type: 'textarea', height: 80, help: PRIVACY_HELP }} value={note} onChange={setNote} />
          </div>
          <Row>
            <Btn kind="primary" size="md" onClick={() => (pick ? setStep('confirm') : setMsg('Choose a viewing time first.'))}>Continue</Btn>
            {question}
          </Row>
        </>}
      {contact}
    </div>
  );
}
const SlotsSkeleton = () => (
  <div className="tm-days" aria-hidden="true">
    {[0, 1].map(i => <div key={i} className="tm-day"><h3><Text w="9em" /></h3><div className="tm-times">{[0, 1, 2].map(j => <Bone key={j} className="tm-time-sk" />)}</div></div>)}
  </div>
);

// A home that isn't advertised any more (let, withdrawn, back to a draft) or was never this landlord's.
function Gone({ data, id }) {
  const { setUI } = useApp();
  const v = data.viewings.find(x => x.listingId === id);
  return (
    <div className="tm">
      <BackLink />
      <Head landlord={data.landlord} />
      <Panel title="This home is no longer advertised">
        <p>Your landlord may have let it or taken the advert down.{v ? ` You still have a viewing booked for ${slotLine(v.start, v.mins)}; the landlord will email you if it changes.` : ''}</p>
        <Row><Btn kind="secondary" size="md" onClick={() => setUI({ home: null })}>{data.listings.length ? `See your landlord’s ${data.listings.length} other home${data.listings.length === 1 ? '' : 's'}` : 'Back to the Marketplace'}</Btn></Row>
      </Panel>
    </div>
  );
}
