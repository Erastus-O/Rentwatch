// Pieces shared by the landlord's Marketplace and the tenant's home search.
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@nokgridcore/ui/icon';
import { gbp, fD, typeLabel, furnLabel, depositCap, holdingCap, AMENITIES, AMENITY_EXTRAS, amenitiesOf, amenityText, amenityList } from '../src/shared/domain.js';
import { api } from './core.js';
import { Tag, Btn, Note, Row } from './ui.jsx';

export const MAX_PHOTOS = 12;

// Photos are fetched through the API (not a plain <img src>), so they also work in the in-browser demo.
const cache = new Map();
export function usePhoto(l, pid, enabled = true) {
  const key = pid ? l.id + ':' + pid : null;
  const [src, setSrc] = useState(() => (key && cache.get(key)) || null);
  useEffect(() => {
    if (!key || !enabled) { if (!key) setSrc(null); return; }
    if (cache.has(key)) { setSrc(cache.get(key)); return; }
    let live = true;
    api('GET', `/api/listings/${l.id}/photos/${pid}`).then(r => { if (r.photo) cache.set(key, r.photo); if (live) setSrc(r.photo); }).catch(() => {});
    return () => { live = false; };
  }, [key, enabled]);
  return src;
}
const photoIds = l => l.photos || [];

function Placeholder({ l }) {
  return <><Icon name={l.type === 'house' ? 'Home' : l.type === 'room' ? 'Users' : 'Building2'} size="lg" /><span>{typeLabel(l.type) || 'Home'}</span></>;
}

// The cover photo (the first), as on cards. Shows how many photos there are when there is more than one.
export function ListingPhoto({ l, className = '' }) {
  const ids = photoIds(l), src = usePhoto(l, ids[0]);
  return (
    <div className={'lphoto ' + className + (src || ids.length ? '' : ' lphoto-empty t-' + (l.type || 'flat'))} aria-hidden={src ? undefined : 'true'}>
      {/* A photo on its way: a grey block in its place (web/loading.jsx), not the no-photo picture. */}
      {src ? <img src={src} alt={`Photo of ${l.title || 'the home'}`} /> : ids.length ? <span className="sk sk-fill" /> : <Placeholder l={l} />}
      {ids.length > 1 && <span className="lphoto-count"><Icon name="Image" size="xs" aria-hidden="true" />{ids.length}</span>}
    </div>
  );
}

function Slide({ l, pid, i, n, near }) {
  const src = usePhoto(l, pid, near);
  return (
    <div className="gal-slide" role="group" aria-roledescription="slide" aria-label={`Photo ${i + 1} of ${n}`}>
      {src ? <img src={src} alt={`Photo ${i + 1} of ${l.title || 'the home'}`} draggable="false" /> : <div className="gal-wait sk sk-fill" />}
    </div>
  );
}
function Thumb({ l, pid, i, on, onPick }) {
  const src = usePhoto(l, pid);
  return <button type="button" className={'gal-thumb' + (on ? ' on' : '')} onClick={() => onPick(i)} aria-label={`Show photo ${i + 1}`} aria-current={on || undefined}>{src && <img src={src} alt="" />}</button>;
}

// Every photo of a home: swipe or scroll sideways, use the arrows or the arrow keys, or pick a thumbnail.
export function Gallery({ l, className = '', thumbs = true }) {
  const ids = photoIds(l), n = ids.length;
  const track = useRef(null);
  const [i, setI] = useState(0);
  useEffect(() => { setI(0); if (track.current) track.current.scrollLeft = 0; }, [l.id, n]);
  if (n < 2) return <ListingPhoto l={l} className={className} />;
  const go = k => { const t = track.current; if (!t) return; const to = Math.max(0, Math.min(n - 1, k)); t.scrollTo({ left: to * t.clientWidth, behavior: 'smooth' }); setI(to); };
  const onScroll = e => { const t = e.currentTarget; const k = Math.round(t.scrollLeft / t.clientWidth); if (k !== i) setI(k); };
  const onKey = e => { if (e.key === 'ArrowRight') { e.preventDefault(); go(i + 1); } if (e.key === 'ArrowLeft') { e.preventDefault(); go(i - 1); } };
  return (
    <div className={'gallery ' + className} role="region" aria-roledescription="carousel" aria-label={`Photos of ${l.title || 'the home'}`}>
      <div className="gal-stage">
        <div className="gal-track" ref={track} onScroll={onScroll} tabIndex={0} onKeyDown={onKey} aria-label="Photos. Use the arrow keys to move between them.">
          {ids.map((pid, k) => <Slide key={pid} l={l} pid={pid} i={k} n={n} near={Math.abs(k - i) <= 1} />)}
        </div>
        <button type="button" className="gal-nav prev" onClick={() => go(i - 1)} disabled={i === 0} aria-label="Previous photo"><Icon name="ChevronLeft" size="md" /></button>
        <button type="button" className="gal-nav next" onClick={() => go(i + 1)} disabled={i === n - 1} aria-label="Next photo"><Icon name="ChevronRight" size="md" /></button>
        <span className="gal-count" aria-live="polite">{i + 1} / {n}</span>
      </div>
      {thumbs && <div className="gal-thumbs">{ids.map((pid, k) => <Thumb key={pid} l={l} pid={pid} i={k} on={k === i} onPick={go} />)}</div>}
    </div>
  );
}

// The landlord's photo manager: add several at once, choose the cover, reorder and remove.
export function PhotoManager({ l, editable, act, toast }) {
  const ids = photoIds(l), [busy, setBusy] = useState('');
  const add = async files => {
    const list = [...files].slice(0, Math.max(0, MAX_PHOTOS - ids.length));
    if (files.length > list.length) toast(`A listing can have up to ${MAX_PHOTOS} photos. Only the first ${list.length} will be added.`);
    let done = 0;
    for (const f of list) {
      setBusy(`Adding photo ${done + 1} of ${list.length}…`);
      try { await api('POST', `/api/listings/${l.id}/photos`, { photo: await shrinkPhoto(f) }); done++; } catch (e) { toast(`${f.name}: ${e.message}`); }
    }
    setBusy('');
    if (done) await act(async () => {}, `${done} photo${done === 1 ? '' : 's'} added`);
  };
  const move = (pid, to) => act(() => api('POST', `/api/listings/${l.id}/photos/${pid}/move`, { to }), to === 'cover' ? 'Cover photo changed' : undefined);
  const remove = pid => act(() => api('POST', `/api/listings/${l.id}/photos/${pid}/remove`), 'Photo removed');
  return (
    <div className="pmgr">
      <Gallery l={l} className="lphoto-lg" thumbs={false} />
      {ids.length > 0 && <ul className="pmgr-grid" aria-label="Photos in order">
        {ids.map((pid, k) => <PhotoTile key={pid} l={l} pid={pid} k={k} n={ids.length} editable={editable} move={move} remove={remove} />)}
      </ul>}
      {editable && ids.length < MAX_PHOTOS && <label className={'file-btn' + (busy ? ' busy' : '')}>
        <input type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={!!busy} onChange={e => { const f = e.target.files; if (f?.length) add(f); e.target.value = ''; }} />
        <span>{busy || (ids.length ? 'Add more photos' : 'Add photos')}</span>
      </label>}
      <Note>Up to {MAX_PHOTOS} photos ({ids.length} added). The first is the cover. JPEG, PNG or WebP; large photos are shrunk before upload.</Note>
    </div>
  );
}
function PhotoTile({ l, pid, k, n, editable, move, remove }) {
  const src = usePhoto(l, pid);
  return (
    <li className="pmgr-tile">
      <div className="pmgr-img">{src ? <img src={src} alt={`Photo ${k + 1}`} /> : <span className="sk sk-fill" aria-hidden="true" />}{k === 0 && <span className="pmgr-cover">Cover</span>}</div>
      {editable && <div className="pmgr-acts">
        <button type="button" onClick={() => move(pid, 'left')} disabled={k === 0} aria-label={`Move photo ${k + 1} earlier`}><Icon name="ChevronLeft" size="xs" /></button>
        <button type="button" onClick={() => move(pid, 'right')} disabled={k === n - 1} aria-label={`Move photo ${k + 1} later`}><Icon name="ChevronRight" size="xs" /></button>
        {k > 0 && <button type="button" onClick={() => move(pid, 'cover')} aria-label={`Make photo ${k + 1} the cover`}><Icon name="Star" size="xs" /></button>}
        <button type="button" onClick={() => remove(pid)} aria-label={`Remove photo ${k + 1}`}><Icon name="Trash2" size="xs" /></button>
      </div>}
    </li>
  );
}

export const bedsText = l => l.bedrooms === 0 ? 'Studio' : l.bedrooms ? `${l.bedrooms} bed${l.bedrooms > 1 ? 's' : ''}` : '';
export const where = l => [l.area, l.district].filter(Boolean).join(' · ');

export function ListingCard({ l, onOpen, status, footer, cta = 'View', actions }) {
  return (
    <article className="lcard">
      <ListingPhoto l={l} />
      <div className="lcard-body">
        <div className="lcard-top">
          <span className="lcard-rent">{l.rent ? gbp(l.rent) : '£–'}<small> a month</small></span>
          {status}
        </div>
        <h3>{l.title || 'Untitled listing'}</h3>
        <p className="lcard-where"><Icon name="MapPin" size="xs" aria-hidden="true" />{where(l) || 'Area not set'}</p>
        <p className="lcard-facts">{[bedsText(l), l.type && l.type !== 'studio' ? typeLabel(l.type) : '', l.furnished ? furnLabel(l.furnished) : '', l.bills ? 'Bills included' : ''].filter(Boolean).join(' · ')}</p>
        <Amenities l={l} max={6} />
        {l.available && <p className="lcard-avail">Available from {fD(l.available)}</p>}
        {footer}
        {onOpen && (actions
          ? <Row className="lcard-cta tight"><Btn kind="secondary" size="sm" onClick={() => onOpen(l)} aria-label={`${cta}: ${l.title}`}>{cta}</Btn>{actions}</Row>
          : <Btn kind="secondary" size="sm" className="lcard-cta" onClick={() => onOpen(l)} aria-label={`${cta}: ${l.title}`}>{cta}</Btn>)}
      </div>
    </article>
  );
}

export function ListingFacts({ l }) {
  const rows = [
    ['Rent', l.rent ? `${gbp(l.rent)} a month` : 'Not set'],
    ['Deposit', l.deposit ? `${gbp(l.deposit)}${l.rent ? ` (cap ${gbp(depositCap(l.rent))})` : ''}` : 'None'],
    ['Holding deposit', l.holding ? `${gbp(l.holding)}${l.rent ? ` (cap ${gbp(holdingCap(l.rent))})` : ''}` : 'None'],
    ['Available from', l.available ? fD(l.available) : 'Not set'],
    ['Bedrooms', l.bedrooms === 0 ? 'Studio' : l.bedrooms ?? 'Not set'],
    ['Bathrooms', l.bathrooms ?? 'Not set'],
    ['Furnishing', furnLabel(l.furnished || 'unfurnished')],
    ['Bills', l.bills ? 'Included in the rent' : 'Paid by the tenant'],
    ...(() => { const a = amenitiesOf(l); return [
      ...Object.entries(AMENITIES).map(([k, d]) => [d.label, amenityText(k, a[k]) || 'Not said']),
      ...((a.extras || []).length ? [['Also', (a.extras || []).map(x => AMENITY_EXTRAS.find(e => e[0] === x)?.[1]).filter(Boolean).join(', ')]] : []),
    ]; })(),
    ['EPC rating', l.epc || 'Not set'],
    ['Council tax band', l.councilTax || 'Not set'],
    ['Tenancy', 'Periodic (rolling), as the law requires'],
    ['Pets', 'Requests considered; cannot be refused unreasonably'],
  ];
  return <dl className="kv lfacts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

// Parking, Wi-Fi and the other amenities as small labelled pills.
export function Amenities({ l, max = 12 }) {
  const list = amenityList(l).slice(0, max);
  return list.length ? <ul className="lamen" aria-label="What the home offers">{list.map(([ic, text, k]) => <li key={k}><Icon name={ic} size="xs" aria-hidden="true" />{text}</li>)}</ul> : null;
}
export const Features = ({ l }) => l.features?.length ? <ul className="lfeat">{l.features.map(f => <li key={f}><Icon name="Check" size="xs" aria-hidden="true" />{f}</li>)}</ul> : null;

// Shrinks a chosen photo in the browser to at most 1280px wide as a JPEG, so uploads stay small.
export async function shrinkPhoto(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Choose a JPEG, PNG or WebP photo.');
  // Read as a data: URL rather than blob:, which the app's content security policy allows for images.
  const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('That photo could not be read.')); r.readAsDataURL(file); });
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('That photo could not be read.')); i.src = url; });
  const scale = Math.min(1, 1280 / img.naturalWidth);
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  for (const q of [0.82, 0.7, 0.55, 0.4]) { const d = c.toDataURL('image/jpeg', q); if (d.length < 950000) return d; }
  throw new Error('That photo is too large even after shrinking.');
}

export const StatusTag = ({ s, map }) => <Tag c={map[s][1]}>{map[s][0]}</Tag>;
