// Landlord Bookings (Founder, 29 Dec 2026): every viewing renters booked on any of the landlord's adverts, from the
// website, the tenant app or Lettings, in a table or a calendar. The landlord can reschedule (to a free time from that
// advert's own times or their Settings availability), cancel with a reason (the renter is emailed), open the advert's
// bookings or email the renter. Built on the marketplace viewings (API /api/bookings), so it is on wherever the app is.
// Where the Lettings module runs (staging, demo), its applications are a second tab here; elsewhere there is no trace of it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Tab } from '@nokgridcore/ui/tab';
import { Chip } from '@nokgridcore/ui/chip';
import { Popover } from '@nokgridcore/ui/popover';
import { SearchInput } from '@nokgridcore/ui/search-input';
import { addDays, parse, iso, fD, slotText, slotEnd, monthLabel, VIEW_STATUS } from '../src/shared/domain.js';
import { api } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Tag, Note, Panel, Figs, DataTable, Field, RowMenu, Banner } from './ui.jsx';
import { LandlordLettings, TestMode } from './lettings.jsx';
import { APPLICATIONS_NOTICE } from '../src/shared/lettings.js';

const SOURCE = { website: 'RentWatch website', app: 'Tenant app', lettings: 'Lettings' };
const STATUSES = [['upcoming', 'Upcoming'], ['past', 'Past'], ['cancelled', 'Cancelled']];
const EMPTY = { adverts: [], status: [], from: '', to: '' };
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const toggle = (list, k) => (list.includes(k) ? list.filter(x => x !== k) : [...list, k]);
const dash = <span className="note-i">—</span>;

// upcoming: booked and still to come; past: it has happened (attended, didn't come, or not yet recorded); cancelled.
const groupOf = (b, now) => (b.status === 'cancelled' ? 'cancelled' : b.status === 'booked' && b.start > now ? 'upcoming' : 'past');
const statusTag = (b, now) => (b.status === 'booked' && b.start <= now ? ['To record', 't-warn'] : VIEW_STATUS[b.status] || [b.status, 't-mute']);
const weekday = d => WEEK[(parse(d).getUTCDay() + 6) % 7];
const mondayOf = d => addDays(d, -((parse(d).getUTCDay() + 6) % 7));
const when = b => `${weekday(b.start.slice(0, 10))} ${fD(b.start.slice(0, 10))}, ${b.start.slice(11)} to ${slotEnd(b.start, b.mins)}`;

function FilterPanel({ f, set, adverts, onClose, id }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector('input,button')?.focus();
    const onKey = e => { if (e.key === 'Escape') onClose(true); };
    const onDown = e => { if (!ref.current?.contains(e.target) && !e.target.closest?.('.tf-trigger') && !e.target.closest?.('[role=listbox]')) onClose(false); };
    document.addEventListener('keydown', onKey); document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, []);
  const group = (title, key, items) => (
    <fieldset className="tf-group">
      <legend>{title}</legend>
      {items.map(([k, l]) => <Field key={k} f={{ name: key + k, label: l, type: 'checkbox' }} value={f[key].includes(k)} onChange={() => set({ ...f, [key]: toggle(f[key], k) })} />)}
    </fieldset>
  );
  return (
    <div className="tf-pop" ref={ref} id={id} role="dialog" aria-label="Filter bookings">
      <Popover trigger="click" width="large" content={
        <div className="tf-body">
          <div className="tf-cols">
            {group('Home', 'adverts', adverts.map(a => [a.id, a.title]))}
            {group('Status', 'status', STATUSES)}
            <fieldset className="tf-group">
              <legend>Date</legend>
              <Field f={{ name: 'from', label: 'From', type: 'date' }} value={f.from} onChange={v => set({ ...f, from: v })} />
              <Field f={{ name: 'to', label: 'To', type: 'date' }} value={f.to} onChange={v => set({ ...f, to: v })} />
            </fieldset>
          </div>
          <div className="tf-foot">
            <span />
            <Row>
              <Btn kind="tertiary" size="sm" onClick={() => set(EMPTY)}>Clear filters</Btn>
              <Btn kind="primary" size="sm" onClick={() => onClose(true)}>Done</Btn>
            </Row>
          </div>
        </div>
      } />
    </div>
  );
}

// The actions for one booking, shared by the table's ⋯ menu and the calendar.
function useBookingActions(reload) {
  const { openDialog, go, toast } = useApp();
  const done = async (fn, msg) => { try { await fn(); await reload(); toast(msg); return undefined; } catch (e) { await reload(); return e.message; } };
  const reschedule = async b => {
    let r;
    try { r = await api('GET', `/api/bookings/${b.id}/slots`); } catch (e) { toast(e.message); return; }
    const byDay = new Map();
    for (const s of r.slots) { const d = s.start.slice(0, 10); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(s); }
    const days = [...byDay.keys()];
    const from = r.source === 'listing' ? "this advert's own viewing times" : 'your viewing availability in Settings (minus your unavailable days, your minimum notice and other bookings)';
    openDialog({
      title: `Reschedule ${b.name}'s viewing`, ok: 'Move viewing', k: b.id,
      intro: <>
        <p>Now: <b>{slotText(b.start, b.mins)}</b>, {b.title}.</p>
        <Note>{days.length ? `Choose a free time from ${from}. ${b.name} is emailed the new time.` : `There are no free times in ${from}. Open more times on the advert or change your availability, then try again.`}</Note>
      </>,
      fields: days.length ? [
        { name: 'date', label: 'Day', type: 'select', required: true, value: days[0], options: days.map(d => [d, `${weekday(d)} ${fD(d)} (${byDay.get(d).length} free)`]) },
        ...days.map(d => ({ name: 't' + d, label: 'Time', type: 'select', required: true, value: byDay.get(d)[0].start, when: v => v.date === d,
          options: byDay.get(d).map(s => [s.start, `${s.start.slice(11)} to ${slotEnd(s.start, s.mins)}`]) })),
      ] : [],
      okDisabled: v => !days.length || !v['t' + v.date],
      submit: v => done(() => api('POST', `/api/bookings/${b.id}/reschedule`, { start: v['t' + v.date] }), `Viewing moved. ${b.name} has been emailed.`),
    });
  };
  const cancel = b => openDialog({
    title: `Cancel ${b.name}'s viewing?`, ok: 'Cancel booking', danger: true, k: b.id,
    intro: <p>{slotText(b.start, b.mins)}, {b.title}. {b.name} is emailed at {b.email} with your reason and can book another time.</p>,
    fields: [{ name: 'reason', label: 'Reason (sent to them)', type: 'textarea', required: true, height: 90 }],
    okDisabled: v => String(v.reason || '').trim().length < 3,
    submit: v => done(() => api('POST', `/api/bookings/${b.id}/cancel`, { reason: v.reason }), `Booking cancelled. ${b.name} has been emailed.`),
  });
  const mark = (b, status) => done(() => api('PUT', `/api/viewings/${b.id}`, { status }), status === 'attended' ? 'Marked as attended' : "Marked as didn't come").then(e => e && toast(e));
  return (b, now) => {
    const up = groupOf(b, now) === 'upcoming', open = b.status === 'booked' && !up;
    const why = b.status === 'cancelled' ? 'This booking is cancelled.' : up ? '' : 'This viewing has already happened.';
    return [
      { label: 'Reschedule', icon: 'CalendarClock', onSelect: () => reschedule(b), disabled: !up, hint: why },
      ...(open ? [{ label: 'Mark as attended', icon: 'Check', onSelect: () => mark(b, 'attended') }, { label: "Mark as didn't come", icon: 'UserX', onSelect: () => mark(b, 'no_show') }] : []),
      { label: 'View advert bookings', icon: 'Store', onSelect: () => go('marketplace', { lid: b.listingId, ltab: 'bookings' }) },
      { label: 'Email renter', icon: 'Mail', onSelect: () => { location.href = `mailto:${encodeURIComponent(b.email)}?subject=${encodeURIComponent('Your viewing of ' + b.title)}`; }, disabled: !b.email, hint: 'No email given.' },
      { label: 'Cancel booking', icon: 'X', danger: true, onSelect: () => cancel(b), disabled: !up, hint: why },
    ];
  };
}

function Calendar({ list, now, actionsFor, ui, setUI }) {
  const today = now.slice(0, 10);
  const mode = ui.bcm === 'week' ? 'week' : 'month';
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(ui.bca || '') ? ui.bca : today;
  const first = mode === 'week' ? mondayOf(anchor) : mondayOf(anchor.slice(0, 8) + '01');
  const monthEnd = iso(new Date(Date.UTC(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)), 0)));
  const last = mode === 'week' ? addDays(first, 6) : addDays(mondayOf(monthEnd), 6);
  const days = []; for (let d = first; d <= last; d = addDays(d, 1)) days.push(d);
  const on = new Map(); for (const b of list) { const d = b.start.slice(0, 10); if (d >= first && d <= last) { if (!on.has(d)) on.set(d, []); on.get(d).push(b); } }
  for (const v of on.values()) v.sort((a, b) => (a.start < b.start ? -1 : 1));
  const move = n => setUI({ bca: mode === 'week' ? addDays(anchor, 7 * n) : iso(new Date(Date.UTC(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)) - 1 + n, 1))) });
  const title = mode === 'week' ? `${fD(first)} to ${fD(last)}` : monthLabel(anchor.slice(0, 8) + '01');
  const inMonth = d => mode === 'week' || d.slice(0, 7) === anchor.slice(0, 7);
  const item = b => {
    const [l, c] = statusTag(b, now);
    return (
      <RowMenu key={b.id} className={'bk-item bk-' + c} label={`${b.name}, ${when(b)}, ${b.title}, ${l}. Actions`} items={actionsFor(b, now)}>
        <span className="bk-time">{b.start.slice(11)}</span><span className="bk-who">{b.name}</span>
      </RowMenu>
    );
  };
  const agendaDays = days.filter(d => inMonth(d) && on.has(d));
  return (
    <section className="bk-cal" aria-label={`Bookings calendar, ${title}`}>
      <div className="bk-cal-head">
        <Row className="tight">
          <Btn kind="tertiary" size="sm" icon="ChevronLeft" iconPosition="only" aria-label={mode === 'week' ? 'Previous week' : 'Previous month'} onClick={() => move(-1)} />
          <Btn kind="tertiary" size="sm" icon="ChevronRight" iconPosition="only" aria-label={mode === 'week' ? 'Next week' : 'Next month'} onClick={() => move(1)} />
          <Btn kind="tertiary" size="sm" onClick={() => setUI({ bca: today })}>Today</Btn>
        </Row>
        <h2 aria-live="polite">{title}</h2>
        <TabGroup appearance="elevated" width="intrinsic" activeIndex={mode === 'week' ? 1 : 0} onActiveIndexChange={i => setUI({ bcm: i ? 'week' : 'month' })} role="tablist" aria-label="Calendar range">
          <Tab label="Month" role="tab" aria-selected={mode === 'month'} /><Tab label="Week" role="tab" aria-selected={mode === 'week'} />
        </TabGroup>
      </div>
      <div className={'bk-grid' + (mode === 'week' ? ' bk-week' : '')} role="grid" aria-label={title}>
        <div className="bk-dow" role="row">{WEEK.map(w => <div key={w} role="columnheader">{w}</div>)}</div>
        {Array.from({ length: days.length / 7 }, (_, r) => (
          <div className="bk-row" role="row" key={r}>
            {days.slice(r * 7, r * 7 + 7).map(d => (
              <div key={d} role="gridcell" className={'bk-day' + (inMonth(d) ? '' : ' bk-out') + (d === today ? ' bk-today' : '')} aria-label={`${weekday(d)} ${fD(d)}${d === today ? ', today' : ''}, ${(on.get(d) || []).length} booking${(on.get(d) || []).length === 1 ? '' : 's'}`}>
                <span className="bk-date" aria-hidden="true">{Number(d.slice(8))}</span>
                <div className="bk-items">{(on.get(d) || []).map(item)}</div>
              </div>
            ))}
          </div>
        ))}
      </div>
      {/* Phones: the same bookings as a list by day. */}
      <div className="bk-agenda">
        {agendaDays.length ? agendaDays.map(d => (
          <div key={d} className={'bk-aday' + (d === today ? ' bk-today' : '')}>
            <h3>{weekday(d)} {fD(d)}{d === today ? ' (today)' : ''}</h3>
            {on.get(d).map(b => { const [l, c] = statusTag(b, now); return (
              <div key={b.id} className="bk-arow">
                <div className="cell2"><b>{b.start.slice(11)} to {slotEnd(b.start, b.mins)} · {b.name}</b><small>{b.title}</small></div>
                <Tag c={c}>{l}</Tag>
                <RowMenu label={`Actions for ${b.name}'s viewing`} items={actionsFor(b, now)} />
              </div>
            ); })}
          </div>
        )) : <p className="note-i">No bookings {mode === 'week' ? 'this week' : 'in ' + title}.</p>}
      </div>
    </section>
  );
}

function Viewings({ data, reload }) {
  const { ui, setUI, go } = useApp();
  const now = data.now, all = data.bookings;
  const actionsFor = useBookingActions(reload);
  const f = { ...EMPTY, ...(ui.bkf || {}) };
  f.adverts = f.adverts.filter(id => data.adverts.some(a => a.id === id));
  const set = next => setUI({ bkf: next });
  const q = (ui.bkq || '').trim().toLowerCase();
  const [open, setOpen] = useState(false);
  const btn = useRef(null);
  const close = refocus => { setOpen(false); if (refocus) btn.current?.querySelector('button')?.focus(); };
  const view = ui.bkv === 'calendar' ? 'calendar' : 'table';

  const shown = all.filter(b =>
    (!f.adverts.length || f.adverts.includes(b.listingId)) &&
    (!f.status.length || f.status.includes(groupOf(b, now))) &&
    (!f.from || b.start.slice(0, 10) >= f.from) && (!f.to || b.start.slice(0, 10) <= f.to) &&
    (!q || [b.name, b.email, b.phone, b.title, b.area].join(' ').toLowerCase().includes(q)));
  const chips = [
    ...f.adverts.map(id => [`Home: ${data.adverts.find(a => a.id === id)?.title}`, () => set({ ...f, adverts: f.adverts.filter(x => x !== id) })]),
    ...f.status.map(k => [STATUSES.find(x => x[0] === k)[1], () => set({ ...f, status: f.status.filter(x => x !== k) })]),
    ...(f.from ? [[`From ${fD(f.from)}`, () => set({ ...f, from: '' })]] : []),
    ...(f.to ? [[`To ${fD(f.to)}`, () => set({ ...f, to: '' })]] : []),
  ];

  const today = now.slice(0, 10), weekEnd = addDays(mondayOf(today), 6);
  const up = all.filter(b => groupOf(b, now) === 'upcoming'), past = all.filter(b => groupOf(b, now) === 'past'), cancelled = all.filter(b => b.status === 'cancelled');
  const todayN = up.filter(b => b.start.slice(0, 10) === today).length, weekN = up.filter(b => b.start.slice(0, 10) <= weekEnd).length;
  const toRecord = past.filter(b => b.status === 'booked').length;

  if (!all.length) return (
    <Panel title="No viewings booked yet">
      <p>When renters book a viewing of one of your live adverts, from the RentWatch website or the tenant app, it appears here with their name, email and phone.</p>
      <Row>
        <Btn kind="primary" size="md" onClick={() => go('marketplace', { lid: null })}>Go to Marketplace</Btn>
        <Btn kind="secondary" size="md" onClick={() => go('settings', { stab: 'viewings' })}>Set viewing availability</Btn>
      </Row>
      <Note>Viewing availability in Settings sets the days and times renters can book on every advert without times of its own.</Note>
    </Panel>
  );

  return (
    <>
      <Figs items={[
        [up.length, 'Upcoming', false, up[0] ? `Next: ${weekday(up[0].start.slice(0, 10))} ${fD(up[0].start.slice(0, 10))}, ${up[0].start.slice(11)}` : 'None booked'],
        [weekN, 'This week', false, `${todayN} today`],
        [past.length, 'Past', toRecord > 0, toRecord ? `${toRecord} to record` : `${past.filter(b => b.status === 'attended').length} attended`],
        [cancelled.length, 'Cancelled', false, 'By you, or when an advert closed'],
      ]} />

      {/* Search, Filter and the Table | Calendar switch on one row (design system: page actions sit on the filter row). */}
      <div className="tf-bar bk-bar">
        <div className="tf-search">
          <SearchInput size="md" value={ui.bkq || ''} placeholder="Search by name, email, phone or home" aria-label="Search bookings"
            onChange={e => setUI({ bkq: e.target.value })} showClear={!!ui.bkq} onClear={() => setUI({ bkq: '' })} />
        </div>
        <div className="tf-wrap" ref={btn}>
          <span className="tf-trigger">
            <Btn kind={chips.length ? 'secondary' : 'tertiary'} size="md" icon="SlidersHorizontal" iconPosition="left" aria-expanded={open} aria-controls="booking-filter"
              onClick={() => setOpen(o => !o)}>{chips.length ? `Filter (${chips.length})` : 'Filter'}</Btn>
          </span>
          {open && <FilterPanel id="booking-filter" f={f} set={set} adverts={data.adverts} onClose={close} />}
        </div>
        <div className="bk-switch">
          <TabGroup appearance="elevated" width="intrinsic" activeIndex={view === 'calendar' ? 1 : 0} onActiveIndexChange={i => setUI({ bkv: i ? 'calendar' : 'table' })} role="tablist" aria-label="Show bookings as">
            <Tab label="Table" role="tab" aria-selected={view === 'table'} /><Tab label="Calendar" role="tab" aria-selected={view === 'calendar'} />
          </TabGroup>
        </div>
      </div>

      {chips.length > 0 && (
        <div className="chips" role="group" aria-label="Active filters">
          {chips.map(([label, remove]) => <Chip key={label} label={label} appearance="selected" removable onRemove={remove} onClick={remove} aria-label={`Remove filter: ${label}`} />)}
          <Btn kind="link" onClick={() => set(EMPTY)}>Clear all</Btn>
        </div>
      )}

      {view === 'calendar' ? <Panel><Calendar list={shown} now={now} actionsFor={actionsFor} ui={ui} setUI={setUI} /></Panel> : (
        <Panel>
          <DataTable label="Bookings" empty="No bookings match. Clear a filter or change the search."
            cols={[{ label: 'Renter', grow: 1.2, min: 140 }, { label: 'Email', grow: 1.5, min: 190 }, { label: 'Phone', grow: 1, min: 130 }, { label: 'Home', grow: 1.5, min: 170 },
              { label: 'Date and time', grow: 1.4, min: 190 }, { label: 'Status', grow: 0.9, min: 110 }, { label: 'Action', grow: 0.4, min: 72, sticky: true }]}
            rows={shown.map(b => {
              const [l, c] = statusTag(b, now);
              return { key: b.id, cells: [
                <span className="cell2"><b>{b.name}</b><small>{SOURCE[b.source] || b.source}</small></span>,
                b.email ? <a className="bk-nowrap" href={`mailto:${b.email}`}>{b.email}</a> : dash,
                b.phone ? <a className="bk-nowrap" href={`tel:${b.phone.replace(/\s/g, '')}`}>{b.phone}</a> : dash,
                <span className="cell2">{b.title}<small>{b.area}</small></span>,
                <span className="cell2"><span className="bk-nowrap">{weekday(b.start.slice(0, 10))} {fD(b.start.slice(0, 10))}</span><small>{b.start.slice(11)} to {slotEnd(b.start, b.mins)}</small></span>,
                <span className="an-stack"><Tag c={c}>{l}</Tag>{b.cancelReason && <span className="note-i">{b.cancelReason}</span>}</span>,
                <RowMenu label={`Actions for ${b.name}'s viewing on ${fD(b.start.slice(0, 10))}`} items={actionsFor(b, now)} />,
              ] };
            })} />
          <Note>Contact details are what each renter gave when booking. Renters are emailed when they book, and when you move or cancel their viewing.</Note>
        </Panel>
      )}
    </>
  );
}

export function Bookings() {
  const { ui, setUI, S, lettingsMode } = useApp();
  const [data, setData] = useState(null), [err, setErr] = useState('');
  const load = useCallback(async () => { try { setData(await api('GET', '/api/bookings')); setErr(''); } catch (e) { setErr(e.message); } }, []);
  // Reload when the main state changes (a new booking arrives on the 15-second refresh).
  const sig = (S.listings || []).map(l => l.id + ':' + (l.bookings || []).map(b => b.id + b.status + b.start).join(',')).join('|');
  useEffect(() => { load(); }, [load, sig]);
  const lettings = !!S.lettings;
  const tab = lettings && (ui.btab === 'applications' || ui.view === 'lettings') ? 'applications' : 'viewings';
  const TABS = [['viewings', 'Viewings'], ['applications', 'Applications']];
  // One application open: its own page (title, Back to all applications).
  if (tab === 'applications' && ui.lapp) return <LandlordLettings />;
  return (
    <>
      {/* Lettings' mode notice sits above the title (design system), only on its own tab. */}
      {tab === 'applications' && <TestMode who="landlord" L={lettingsMode === 'applications' ? { mode: 'applications', notice: APPLICATIONS_NOTICE } : null} />}
      <div className="top">
        <div><h1>Bookings</h1><Note>{tab === 'applications' ? 'Applications for your live adverts, from renters who viewed the home. You review each one and decide with written reasons; nothing is decided automatically.' : 'Every viewing renters have booked on your adverts, from the RentWatch website or the tenant app. Reschedule or cancel a viewing and the renter is emailed.'}</Note></div>
      </div>
      {lettings && (
        <div className="tabs">
          <TabGroup activeIndex={tab === 'applications' ? 1 : 0} onActiveIndexChange={n => setUI({ view: 'bookings', btab: TABS[n][0], lapp: null })} role="tablist" aria-label="Bookings sections">
            {TABS.map(([k, l]) => <Tab key={k} label={l} role="tab" aria-selected={tab === k} />)}
          </TabGroup>
        </div>
      )}
      <div role={lettings ? 'tabpanel' : undefined} aria-label={lettings ? (tab === 'applications' ? 'Applications' : 'Viewings') : undefined}>
        {tab === 'applications' ? <LandlordLettings embedded />
          : err ? <Banner>{err}</Banner> : !data ? <p className="loading">Loading bookings…</p> : <Viewings data={data} reload={load} />}
      </div>
    </>
  );
}

