// Rent a space: every live advert from landlords on RentWatch, with a location and radius search, bedrooms, rent,
// type and more filters, sorting, saved searches and saved homes (kept in this browser), and an enquiry form that
// goes straight to the landlord. The search lives in the address, so it can be bookmarked or shared.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@nokgridcore/ui/button';
import { Select } from '@nokgridcore/ui/select';
import { Option } from '@nokgridcore/ui/option';
import { Input } from '@nokgridcore/ui/input';
import { Checkbox } from '@nokgridcore/ui/checkbox';
import { TextArea as Textarea } from '@nokgridcore/ui/textarea';
import { Popover } from '@nokgridcore/ui/popover';
import { Icon } from '@nokgridcore/ui/icon';
import { Radio } from '@nokgridcore/ui/radio';
import { ADVICE, FURNISHING, amenityList } from '../../src/shared/domain.js';
import {
  RADII, BEDS, PRICES, HOME_TYPES, SORTS, MUST, EMPTY_SEARCH, GEO_ATTRIBUTION,
  searchHomes, suggest, encodeSearch, decodeSearch, describeSearch, moreCount, weekly,
} from '../../src/shared/homesearch.js';
import { gbp, fDate, PrivacyLink } from './bits.jsx';
import { slotText } from '../../src/shared/domain.js';
import { Pending, Loading, Bone, Text } from '../loading.jsx';

const ANY = '';
const typeLabel = t => (HOME_TYPES.find(x => x[0] === t) || [, t])[1];
const bedsText = h => (h.type === 'studio' || h.bedrooms === 0 ? 'Studio' : `${h.bedrooms} bed${h.bedrooms === 1 ? '' : 's'}`);
const DAY = 864e5;

// Saved searches and saved homes stay in this browser only: no account is needed to look around.
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: just not kept */ } },
};

function useHomes() {
  const [homes, setHomes] = useState(typeof window !== 'undefined' && window.__RW_HOMES__ ? window.__RW_HOMES__ : null);
  useEffect(() => {
    if (homes) return;
    fetch('/api/public/homes', { headers: { 'X-RentWatch': '1' } }).then(r => (r.ok ? r.json() : { homes: [] })).then(d => setHomes(d.homes || [])).catch(() => setHomes([]));
  }, []);
  return homes;
}

// A small drop-down panel under a filter button. Closes on Escape or a click elsewhere.
function Drop({ label, value, active, children, wide }) {
  const [open, setOpen] = useState(false), ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const click = e => { if (!ref.current?.contains(e.target) && !e.target.closest?.('[role=listbox]')) setOpen(false); };
    const key = e => { if (e.key === 'Escape' && !document.querySelector('[role=listbox][aria-hidden=false]')) setOpen(false); };
    addEventListener('mousedown', click); addEventListener('keydown', key);
    return () => { removeEventListener('mousedown', click); removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div className="rs-drop" ref={ref}>
      <span className="rs-lbl">{label}</span>
      <button type="button" className={'rs-btn' + (active ? ' set' : '')} aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span>{value}</span><Icon name={open ? 'ChevronUp' : 'ChevronDown'} size="sm" aria-hidden="true" />
      </button>
      {open && <Popover className={'rs-pop' + (wide ? ' wide' : '')} trigger="click" width={wide ? 'large' : 'medium'} role="group" aria-label={label}>
        {typeof children === 'function' ? children(() => setOpen(false)) : children}
      </Popover>}
    </div>
  );
}

const Pick = ({ label, value, onChange, options, any = 'No preference' }) => (
  <Select label={label} size="md" value={String(value)} onValueChange={onChange}>
    <Option value={ANY} label={any} size="md" />
    {options.map(([v, l]) => <Option key={v} value={String(v)} label={l} size="md" />)}
  </Select>
);

const priceText = (a, b) => (a && b ? `${gbp(a)} – ${gbp(b)}` : a ? `From ${gbp(a)}` : b ? `Up to ${gbp(b)}` : 'Any rent');
const bedsValue = (a, b) => {
  const n = v => (Number(v) === 0 ? 'Studio' : v);
  return a !== '' && b !== '' ? (a === b ? `${n(a)}${Number(a) ? ' beds' : ''}` : `${n(a)} – ${b} beds`) : a !== '' ? `${n(a)}${Number(a) ? '+ beds' : ' or more'}` : b !== '' ? `Up to ${b} beds` : 'Any';
};

export default function RentSpace({ hash }) {
  const homes = useHomes();
  const s = useMemo(() => decodeSearch((hash.split('?')[1]) || ''), [hash]);
  const [loc, setLoc] = useState(s.loc);
  const [more, setMore] = useState(false);
  const [saved, setSaved] = useState(() => store.get('rw_saved_homes', []));
  const [searches, setSearches] = useState(() => store.get('rw_saved_searches', []));
  const [onlySaved, setOnlySaved] = useState(false);
  const [asking, setAsking] = useState(null); // [home, 'enquiry' | 'viewing']
  const [flash, setFlash] = useState('');
  const [alerting, setAlerting] = useState(false);
  useEffect(() => setLoc(s.loc), [s.loc]);
  useEffect(() => { if (flash) { const t = setTimeout(() => setFlash(''), 3500); return () => clearTimeout(t); } }, [flash]);

  const go = next => {
    const q = encodeSearch({ ...s, ...next });
    history.replaceState(null, '', '#rent' + (q ? '?' + q : ''));
    dispatchEvent(new HashChangeEvent('hashchange'));
  };
  const toggleSaved = id => { const v = saved.includes(id) ? saved.filter(x => x !== id) : [...saved, id]; setSaved(v); store.set('rw_saved_homes', v); };
  const saveSearch = () => {
    const q = encodeSearch(s);
    if (searches.some(x => x.q === q)) return setFlash('This search is already saved.');
    const v = [{ q, label: describeSearch(s), at: Date.now() }, ...searches].slice(0, 10);
    setSearches(v); store.set('rw_saved_searches', v); setFlash('Search saved in this browser.');
  };
  const dropSearch = q => { const v = searches.filter(x => x.q !== q); setSearches(v); store.set('rw_saved_searches', v); };

  const res = useMemo(() => (homes ? searchHomes(homes, s) : { homes: [], where: null }), [homes, s]);
  const list = onlySaved ? res.homes.filter(h => saved.includes(h.id)) : res.homes;
  const sugg = useMemo(() => suggest(loc), [loc]);
  const nMore = moreCount(s);
  const sorts = SORTS.filter(([k]) => k !== 'nearest' || res.where?.centre);
  const heading = res.where ? `Homes to rent in and around ${res.where.name}` : 'Homes to rent in England';
  const submit = e => { e.preventDefault(); go({ loc: loc.trim() }); };
  const clearAll = () => { setLoc(''); go({ ...EMPTY_SEARCH, sort: s.sort }); };

  return (
    <div className="rs">
      <section className="rs-bar-wrap" aria-label="Search homes to rent">
        <form className="wrap rs-bar" role="search" onSubmit={submit}>
          <div className="rs-loc">
            <Input label="Location" size="md" value={loc} placeholder="Town, city or postcode" list="rs-places" autoComplete="off"
              onChange={e => setLoc(e.target.value)} onBlur={() => loc.trim() !== s.loc && go({ loc: loc.trim() })} />
            <datalist id="rs-places">{sugg.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}</datalist>
          </div>
          <div className="rs-field"><Select label="Radius" size="md" value={String(s.r)} onValueChange={v => go({ r: Number(v) })}>
            {RADII.map(([v, l]) => <Option key={v} value={String(v)} label={l} size="md" />)}
          </Select></div>
          <Drop label="Bedrooms" value={bedsValue(s.bmin, s.bmax)} active={s.bmin !== '' || s.bmax !== ''}>
            <div className="rs-pair">
              <Pick label="Minimum" value={s.bmin} onChange={v => go({ bmin: v })} options={BEDS} any="No minimum" />
              <Pick label="Maximum" value={s.bmax} onChange={v => go({ bmax: v })} options={BEDS} any="No maximum" />
            </div>
          </Drop>
          <Drop label="Rent a month" value={priceText(s.pmin, s.pmax)} active={!!(s.pmin || s.pmax)}>
            <div className="rs-pair">
              <Pick label="Minimum" value={s.pmin} onChange={v => go({ pmin: v })} options={PRICES.map(p => [p, gbp(p)])} any="No minimum" />
              <Pick label="Maximum" value={s.pmax} onChange={v => go({ pmax: v })} options={PRICES.map(p => [p, gbp(p)])} any="No maximum" />
            </div>
          </Drop>
          <div className="rs-field"><Pick label="Property type" value={s.type} onChange={v => go({ type: v })} options={HOME_TYPES} any="All types" /></div>
          <div className="rs-actions">
            <button type="button" className={'rs-more' + (nMore ? ' set' : '')} aria-expanded={more} aria-controls="rs-more" onClick={() => setMore(m => !m)}>
              <Icon name="SlidersHorizontal" size="sm" aria-hidden="true" />More filters{nMore ? <span className="rs-count" aria-label={`${nMore} set`}>{nMore}</span> : null}
            </button>
            <Button type="submit" variant="primary" size="md" icon="Search" iconPosition="left">Search</Button>
          </div>
        </form>
        {more && (
          <div className="wrap rs-more-panel" id="rs-more">
            <div className="rs-more-grid">
              <Pick label="Bathrooms" value={s.bath} onChange={v => go({ bath: v })} options={[[1, '1 or more'], [2, '2 or more'], [3, '3 or more']]} any="Any" />
              <Pick label="Furnishing" value={s.furn} onChange={v => go({ furn: v })} options={FURNISHING} any="Any" />
              <Input label="Move in by" size="md" type="date" value={s.avail} onChange={e => go({ avail: e.target.value })} />
              <fieldset className="rs-must">
                <legend>Must have</legend>
                {MUST.map(([k, l]) => (
                  <Checkbox key={k} label={l} checked={s.must.includes(k)} onChange={e => go({ must: e.target.checked ? [...s.must, k] : s.must.filter(x => x !== k) })} />
                ))}
              </fieldset>
            </div>
            <div className="rs-more-foot">
              <Button variant="tertiary" size="sm" onClick={() => go({ bmax: '', bath: '', furn: '', avail: '', must: [] })}>Clear these</Button>
              <Button variant="secondary" size="sm" onClick={() => setMore(false)}>Show {list.length} home{list.length === 1 ? '' : 's'}</Button>
            </div>
          </div>
        )}
      </section>

      <div className="wrap rs-main">
        <div className="rs-results">
          <div className="rs-head">
            {/* The page heading and result count stay for screen readers only. */}
            <div className="sr-only">
              <h1>{heading}</h1>
              <p aria-live="polite">{homes ? `${list.length} home${list.length === 1 ? '' : 's'}${onlySaved ? ' you saved' : ''}` : ''}</p>
            </div>
            {(encodeSearch({ ...s, sort: 'recent' }) || onlySaved) && (
              <div className="rs-chips">
                {onlySaved && <button type="button" className="rs-chip" onClick={() => setOnlySaved(false)}>Saved homes only<Icon name="X" size="xs" aria-label="Remove" /></button>}
                <button type="button" className="rs-clear" onClick={clearAll}>Clear search</button>
              </div>
            )}
            <div className="rs-sort">
              <Select label="Sort by" size="sm" value={sorts.some(x => x[0] === s.sort) ? s.sort : 'recent'} onValueChange={v => go({ sort: v })}>
                {sorts.map(([v, l]) => <Option key={v} value={v} label={l} size="sm" />)}
              </Select>
            </div>
          </div>
          {homes && !list.length && (
            <div className="rs-empty">
              <Icon name="Search" size="lg" aria-hidden="true" />
              <h2>No homes match your search</h2>
              <p>{res.where && !Number(s.r) ? 'Try widening the radius, or ' : 'Try '}removing a filter. New homes are added by landlords every week: we can email you when one matches.</p>
              <div className="rs-empty-btns">
                {res.where && Number(s.r) < 20 && <Button variant="tertiary" size="sm" onClick={() => go({ r: RADII.find(x => x[0] > Number(s.r))[0] })}>Widen the radius</Button>}
                <Button variant="secondary" size="sm" icon="Bell" iconPosition="left" onClick={() => setAlerting(true)}>Email me new homes</Button>
                <Button variant="tertiary" size="sm" onClick={clearAll}>Clear search</Button>
              </div>
            </div>
          )}
          {/* While the homes load: cards at their size (Founder, 30 Dec 2026: loading states). */}
          {!homes && <Loading label="homes to rent"><ol className="rs-list" aria-hidden="true">{[0, 1, 2].map(i => (
            <li key={i}><div className="rs-home sk-inert"><div className="rs-photo sk-well"><Bone className="sk-fill" /></div>
              <div className="rs-body"><div className="rs-top"><span className="rs-price"><b><Text w="5em" /></b></span><Bone w={36} h={36} r={999} /></div>
                <h2><Text w="70%" /></h2><p><Text w="45%" /></p><p><Text w="60%" /></p><p><Text w="35%" /></p></div></div></li>))}</ol></Loading>}
          <ol className="rs-list">
            {list.map(h => <li key={h.id}><HomeCard h={h} saved={saved.includes(h.id)} onSave={() => toggleSaved(h.id)} onAsk={k => setAsking([h, k])} near={res.where?.name} /></li>)}
          </ol>
          <p className="rs-attr">Distances are approximate, measured to the centre of each home's postcode district: the full address is shared by the landlord. {GEO_ATTRIBUTION}</p>
        </div>

        <aside className="rs-side" aria-label="Your searches and saved homes">
          <div className="rs-card">
            <Button variant="primary" size="md" icon="Bell" iconPosition="left" onClick={() => setAlerting(true)} className="rs-full">Email me new homes</Button>
            <Button variant="secondary" size="md" icon="Bookmark" iconPosition="left" onClick={saveSearch} className="rs-full">Save this search</Button>
            <Button variant={onlySaved ? 'primary' : 'tertiary'} size="md" icon="BookmarkCheck" iconPosition="left" onClick={() => setOnlySaved(v => !v)} className="rs-full" aria-pressed={onlySaved}>
              {onlySaved ? 'Show all homes' : `Saved homes (${saved.length})`}
            </Button>
            {flash && <p className="rs-flash" role="status">{flash}</p>}
            <h2>Saved searches</h2>
            {searches.length ? (
              <ul className="rs-saved">
                {searches.map(x => (
                  <li key={x.q}>
                    <a href={'#rent' + (x.q ? '?' + x.q : '')}>{x.label}</a>
                    <button type="button" aria-label={`Remove saved search: ${x.label}`} onClick={() => dropSearch(x.q)}><Icon name="X" size="xs" aria-hidden="true" /></button>
                  </li>
                ))}
              </ul>
            ) : <p className="rs-muted">Save a search to come back to it. Saved searches and homes stay in this browser.</p>}
          </div>
          <div className="rs-card">
            <h2>Renting in England</h2>
            <ul className="rs-facts">
              <li><Icon name="ShieldCheck" size="sm" aria-hidden="true" />Landlords can't ask for more than the advertised rent, or accept offers above it.</li>
              <li><Icon name="ShieldCheck" size="sm" aria-hidden="true" />A holding deposit is at most one week's rent; the tenancy deposit at most five weeks'.</li>
              <li><Icon name="ShieldCheck" size="sm" aria-hidden="true" />Landlords can't refuse you because you have children or receive benefits.</li>
            </ul>
            <h3>Free, independent help</h3>
            <ul className="rs-links">{ADVICE.slice(0, 3).map(([n, u]) => <li key={u}><a href={u} target="_blank" rel="noopener noreferrer">{n}<Icon name="ExternalLink" size="xs" aria-hidden="true" /></a></li>)}</ul>
          </div>
        </aside>
      </div>
      {asking && <AskDialog h={asking[0]} kind={asking[1]} onClose={() => setAsking(null)} />}
      {alerting && <AlertDialog s={s} onClose={() => setAlerting(false)} />}
    </div>
  );
}

function HomeCard({ h, saved, onSave, onAsk }) {
  const amen = amenityList(h).slice(0, 5);
  const isNew = h.published && Date.now() - h.published < 7 * DAY;
  const facts = [bedsText(h), h.bathrooms ? `${h.bathrooms} bath${h.bathrooms === 1 ? '' : 's'}` : '', typeLabel(h.type), (FURNISHING.find(f => f[0] === h.furnished) || [])[1]].filter(Boolean);
  return (
    <article className="rs-home" aria-labelledby={'h-' + h.id}>
      <div className="rs-photo">
        {h.cover ? <img src={h.cover} alt="" loading="lazy" /> : <div className="rs-nophoto"><Icon name="Home" size="lg" aria-hidden="true" /><span>No photos yet</span></div>}
        {isNew && <span className="rs-tag">New</span>}
        {h.photos > 0 && <span className="rs-count-ph"><Icon name="Camera" size="xs" aria-hidden="true" />{h.photos}</span>}
      </div>
      <div className="rs-body">
        <div className="rs-top">
          <p className="rs-price"><b>{gbp(h.rent)}</b> a month <span>({gbp(weekly(h.rent))} a week)</span></p>
          <button type="button" className={'rs-save' + (saved ? ' on' : '')} aria-pressed={saved} aria-label={saved ? `Remove ${h.title} from saved homes` : `Save ${h.title}`} onClick={onSave}>
            <Icon name={saved ? 'BookmarkCheck' : 'Bookmark'} size="sm" aria-hidden="true" />
          </button>
        </div>
        <p className="rs-facts-line">{facts.join(' · ')}</p>
        <h3 id={'h-' + h.id}>{h.title}</h3>
        <p className="rs-where"><Icon name="MapPin" size="xs" aria-hidden="true" />{[h.area, h.district].filter(Boolean).join(', ')}{h.miles != null ? <span> · about {h.miles < 0.5 ? 'half a mile' : `${h.miles} mile${h.miles === 1 ? '' : 's'}`} away</span> : null}</p>
        {amen.length > 0 && <ul className="rs-amen" aria-label="What the home offers">{amen.map(([ic, t, k]) => <li key={k}><Icon name={ic} size="xs" aria-hidden="true" />{t}</li>)}</ul>}
        {h.description && <p className="rs-desc">{h.description}</p>}
        <div className="rs-foot">
          <p className="rs-meta">{h.published ? `Listed ${fDate(h.published)}` : ''}{h.available ? ` · Available ${h.available <= new Date().toISOString().slice(0, 10) ? 'now' : 'from ' + fDate(h.available)}` : ''}{h.deposit ? ` · Deposit ${gbp(h.deposit)}` : ''}{h.openViewings ? ' · Viewing times open' : ''}{h.epc ? ` · EPC ${h.epc}` : ''}{h.landlord ? ` · ${h.landlord}` : ''}</p>
          <div className="rs-ask">
            <Button variant="tertiary" size="sm" icon="MessageCircle" iconPosition="left" onClick={() => onAsk('enquiry')}>Enquire</Button>
            <Button variant="secondary" size="sm" icon="CalendarCheck" iconPosition="left" onClick={() => onAsk('viewing')}>Book a viewing</Button>
          </div>
        </div>
      </div>
    </article>
  );
}

// Shared frame for the page's dialogs: focus goes in, Escape or the scrim closes, focus comes back.
function Dialog({ title, sub, onClose, children }) {
  const ref = useRef(null), back = useRef(document.activeElement);
  useEffect(() => {
    setTimeout(() => ref.current?.querySelector('input')?.focus(), 20);
    const key = e => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', key);
    return () => { removeEventListener('keydown', key); back.current?.focus?.(); };
  }, []);
  return createPortal(
    <div className="rs-scrim" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="rs-dlg" role="dialog" aria-modal="true" aria-labelledby="dlg-title" ref={ref}>
        <div className="rs-dlg-head">
          <div><h2 id="dlg-title">{title}</h2>{sub && <p>{sub}</p>}</div>
          <Button variant="tertiary" size="sm" icon="X" iconPosition="only" aria-label="Close" onClick={onClose} />
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}

const FREQS = [['instant', 'As soon as they are listed'], ['daily', 'Once a day'], ['weekly', 'Once a week']];
// An email alert for this search. Confirmed by a link in an email before anything is sent.
function AlertDialog({ s, onClose }) {
  const [v, setV] = useState({ email: '', frequency: 'daily', consent: false });
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState(false);
  const send = async e => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      if (window.__RW_HOMES__) throw new Error('This is a preview of the website, so no email is sent. On RentWatch you would get an email to confirm the alert.');
      const r = await fetch('/api/public/alerts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify({ ...v, query: encodeSearch(s) }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Something went wrong. Try again.');
      setDone(true);
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <Dialog title="Email me new homes" sub={describeSearch(s)} onClose={onClose}>
      {done ? (
        <div className="rs-done" role="status">
          <Icon name="MailOpen" size="lg" aria-hidden="true" />
          <p><b>Check your inbox.</b> We've sent a link to {v.email}. Nothing is sent until you confirm the alert, and every email has a link to stop it.</p>
          <Button variant="secondary" size="md" onClick={onClose}>Done</Button>
        </div>
      ) : (
        <form onSubmit={send} className="rs-form">
          <Input label="Email" size="md" type="email" required value={v.email} onChange={e => setV(o => ({ ...o, email: e.target.value }))} autoComplete="email" />
          <fieldset className="rs-must rs-col">
            <legend>How often</legend>
            {FREQS.map(([k, l]) => <Radio key={k} name="freq" label={l} checked={v.frequency === k} onChange={() => setV(o => ({ ...o, frequency: k }))} />)}
          </fieldset>
          <Checkbox label="RentWatch can email me about new homes for this search" checked={v.consent} onChange={e => setV(o => ({ ...o, consent: e.target.checked }))} />
          <p className="rs-muted">You can stop alerts from any email. See our <PrivacyLink />.</p>
          {err && <p className="rs-err" role="alert">{err}</p>}
          <div className="rs-dlg-foot">
            <Button type="button" variant="tertiary" size="md" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" size="md" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Sending…">Create alert</Pending></Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

// The links in alert emails land here (#alerts?confirm=… or #alerts?stop=…).
export function AlertLanding({ hash }) {
  const p = new URLSearchParams(hash.split('?')[1] || '');
  const action = p.has('stop') ? 'stop' : 'confirm', token = p.get(action) || '';
  const [state, setState] = useState({ busy: true });
  useEffect(() => {
    if (window.__RW_HOMES__) return setState({ error: 'This is a preview of the website, so alerts are not stored here.' });
    fetch(`/api/public/alerts/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify({ token }) })
      .then(async r => { const d = await r.json().catch(() => ({})); setState(r.ok ? { ok: d } : { error: d.error || 'This link has expired.' }); })
      .catch(() => setState({ error: 'Something went wrong. Try the link again.' }));
  }, [token]);
  const ok = state.ok;
  return (
    <section className="wrap section rs-landing" aria-live="polite">
      <div className="rs-card">
        {state.busy ? <Loading label="your alert"><h1 aria-hidden="true"><Text w="60%" /></h1><p className="rs-muted" aria-hidden="true"><Text w="90%" /><br /><Text w="55%" /></p></Loading> : state.error ? (
          <><h1>That link didn't work</h1><p className="rs-muted">{state.error}</p><a className="rs-link" href="#rent">Search homes to rent</a></>
        ) : action === 'stop' ? (
          <><Icon name="BellOff" size="lg" aria-hidden="true" /><h1>Alert stopped</h1><p className="rs-muted">We won't email you about “{ok.label}” again.</p><a className="rs-link" href={'#rent' + (ok.query ? '?' + ok.query : '')}>See that search</a></>
        ) : (
          <><Icon name="BellRing" size="lg" aria-hidden="true" /><h1>Alert confirmed</h1><p className="rs-muted">We'll email you about new homes for “{ok.label}” {({ instant: 'as soon as they are listed', daily: 'once a day', weekly: 'once a week' })[ok.frequency]}. Every email has a link to stop it.</p><a className="rs-link" href={'#rent' + (ok.query ? '?' + ok.query : '')}>See the homes now</a></>
        )}
      </div>
    </section>
  );
}

// Enquiry or viewing request, sent to the landlord's RentWatch inbox; they reply by email.
// Pick one free viewing slot: a day, then a time on it.
export function SlotPicker({ slots, value, onChange }) {
  const days = [...new Set(slots.map(s => s.start.slice(0, 10)))];
  const [day, setDay] = useState(value ? value.slice(0, 10) : days[0]);
  const dayLabel = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return (
    <fieldset className="slots">
      <legend>Choose a viewing time</legend>
      <div className="slot-days" role="group" aria-label="Day">
        {days.map(d => <button key={d} type="button" aria-pressed={d === day} onClick={() => { setDay(d); onChange(''); }}>{dayLabel(d)}</button>)}
      </div>
      <div className="slot-times" role="group" aria-label={`Times on ${dayLabel(day)}`}>
        {slots.filter(x => x.start.startsWith(day)).map(x => <button key={x.start} type="button" aria-pressed={value === x.start} onClick={() => onChange(x.start)}>{x.start.slice(11)}</button>)}
      </div>
    </fieldset>
  );
}

function AskDialog({ h, kind, onClose }) {
  const [v, setV] = useState({ name: '', email: '', phone: '', message: '', preferred: '', consent: false, start: '' });
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState(false);
  // Viewings: if the landlord has opened times, the renter books one; otherwise they ask for a viewing.
  const [slots, setSlots] = useState(null);
  useEffect(() => {
    if (kind !== 'viewing' || !h.openViewings) return setSlots([]);
    if (window.__RW_SLOTS__) return setSlots(window.__RW_SLOTS__[h.id] || []);
    fetch(`/api/public/homes/${h.id}/slots`, { headers: { 'X-RentWatch': '1' } }).then(r => r.json()).then(d => setSlots(d.slots || [])).catch(() => setSlots([]));
  }, []);
  const booking = kind === 'viewing' && slots?.length > 0;
  const ref = useRef(null), back = useRef(document.activeElement);
  useEffect(() => {
    setTimeout(() => ref.current?.querySelector('input')?.focus(), 20);
    const key = e => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', key);
    return () => { removeEventListener('keydown', key); back.current?.focus?.(); };
  }, []);
  const set = k => e => setV(o => ({ ...o, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const send = async e => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      if (booking && !v.start) throw new Error('Choose a viewing time.');
      if (window.__RW_HOMES__) throw new Error(booking ? 'This is a preview of the website, so nothing is booked. On RentWatch the time is yours and you get an email.' : 'This is a preview of the website, so nothing is sent. On RentWatch your message goes straight to the landlord.');
      const r = booking
        ? await fetch(`/api/public/homes/${h.id}/bookings`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify({ name: v.name, email: v.email, phone: v.phone, note: v.message, start: v.start, consent: v.consent }) })
        : await fetch(`/api/public/homes/${h.id}/enquiries`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify({ ...v, kind }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Something went wrong. Try again.');
      setDone(true);
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const title = booking ? 'Book a viewing' : kind === 'viewing' ? 'Ask for a viewing' : 'Ask the landlord a question';
  return createPortal(
    <div className="rs-scrim" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="rs-dlg" role="dialog" aria-modal="true" aria-labelledby="ask-title" ref={ref}>
        <div className="rs-dlg-head">
          <div><h2 id="ask-title">{title}</h2><p>{h.title} · {gbp(h.rent)} a month</p></div>
          <Button variant="tertiary" size="sm" icon="X" iconPosition="only" aria-label="Close" onClick={onClose} />
        </div>
        {done ? (
          <div className="rs-done" role="status">
            <Icon name="CircleCheck" size="lg" aria-hidden="true" />
            <p>{booking ? <><b>Viewing booked for {slotText(v.start, slots.find(x => x.start === v.start)?.mins || 30)}.</b> We've emailed {v.email}; {h.landlord || 'the landlord'} will send the address.</> : <><b>Sent to {h.landlord || 'the landlord'}.</b> They'll reply to {v.email}.</>} Landlords can't ask you to pay more than the advertised rent, or charge a fee for a viewing.</p>
            <Button variant="secondary" size="md" onClick={onClose}>Done</Button>
          </div>
        ) : (
          <form onSubmit={send} className="rs-form">
            <Input label="Your name" size="md" required value={v.name} onChange={set('name')} autoComplete="name" />
            <div className="rs-pair">
              <Input label="Email" size="md" type="email" required value={v.email} onChange={set('email')} autoComplete="email" />
              <Input label="Phone (optional)" size="md" type="tel" value={v.phone} onChange={set('phone')} autoComplete="tel" />
            </div>
            {kind === 'viewing' && slots === null && <Loading label="viewing times"><span className="sk-label" aria-hidden="true"><Text w="40%" /></span><span className="sk-slots" aria-hidden="true">{[0, 1, 2, 3, 4].map(i => <Bone key={i} className="sk-btn" w={64} />)}</span></Loading>}
            {booking && <SlotPicker slots={slots} value={v.start} onChange={x => setV(o => ({ ...o, start: x }))} />}
            {kind === 'viewing' && slots && !booking && <Input label="When could you view it?" size="md" required value={v.preferred} onChange={set('preferred')} placeholder="For example, weekday evenings or Saturday morning" />}
            <Textarea leadingLabel={booking ? 'Note to the landlord (optional)' : 'Message'} required={!booking} value={v.message} onChange={set('message')} rows={4} placeholder={kind === 'viewing' ? 'Say a little about yourself and who would live there.' : 'What would you like to know?'} helperText="The landlord can read this. Please don't include health, criminal record or other sensitive details unless you want the landlord to know and it is relevant." />
            <Checkbox label={`Pass my details to ${h.landlord || 'the landlord'} so they can reply`} checked={v.consent} onChange={set('consent')} />
            <p className="rs-muted">Our <PrivacyLink /> explains how we pass your details to the landlord.</p>
            {err && <p className="rs-err" role="alert">{err}</p>}
            <div className="rs-dlg-foot">
              <Button type="button" variant="tertiary" size="md" onClick={onClose}>Cancel</Button>
              <Button type="submit" variant="primary" size="md" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Sending…">{booking ? 'Book this viewing' : 'Send to the landlord'}</Pending></Button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
