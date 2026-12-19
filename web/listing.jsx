// Pieces shared by the landlord's Marketplace and the tenant's home search.
import { useEffect, useState } from 'react';
import { Icon } from '@nokgridcore/ui/icon';
import { gbp, fD, typeLabel, furnLabel, depositCap, holdingCap } from '../src/shared/domain.js';
import { api } from './core.js';
import { Tag } from './ui.jsx';

// Photos are fetched through the API (not a plain <img src>), so they also work in the in-browser demo.
const cache = new Map();
export function ListingPhoto({ l, className = '' }) {
  const key = l.id + ':' + l.photoV;
  const [src, setSrc] = useState(() => cache.get(key) || null);
  useEffect(() => {
    let live = true;
    if (!l.photo) { setSrc(null); return; }
    if (cache.has(key)) { setSrc(cache.get(key)); return; }
    api('GET', `/api/listings/${l.id}/photo`).then(r => { if (r.photo) cache.set(key, r.photo); if (live) setSrc(r.photo); }).catch(() => {});
    return () => { live = false; };
  }, [key, l.photo]);
  return (
    <div className={'lphoto ' + className + (src ? '' : ' lphoto-empty t-' + (l.type || 'flat'))} aria-hidden={src ? undefined : 'true'}>
      {src ? <img src={src} alt={`Photo of ${l.title || 'the home'}`} /> : <><Icon name={l.type === 'house' ? 'Home' : l.type === 'room' ? 'Users' : 'Building2'} size="lg" /><span>{typeLabel(l.type) || 'Home'}</span></>}
    </div>
  );
}

export const bedsText = l => l.bedrooms === 0 ? 'Studio' : l.bedrooms ? `${l.bedrooms} bed${l.bedrooms > 1 ? 's' : ''}` : '';
export const where = l => [l.area, l.district].filter(Boolean).join(' · ');

export function ListingCard({ l, onOpen, status, footer, cta = 'View' }) {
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
        {l.available && <p className="lcard-avail">Available from {fD(l.available)}</p>}
        {footer}
        {onOpen && <button type="button" className="lcard-open" onClick={() => onOpen(l)} aria-label={`${cta}: ${l.title}`}>{cta}<Icon name="ArrowRight" size="xs" aria-hidden="true" /></button>}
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
    ['EPC rating', l.epc || 'Not set'],
    ['Council tax band', l.councilTax || 'Not set'],
    ['Tenancy', 'Periodic (rolling), as the law requires'],
    ['Pets', 'Requests considered; cannot be refused unreasonably'],
  ];
  return <dl className="kv lfacts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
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
