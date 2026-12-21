// Map view for Rent a space, drawn here with no map service: England appears as the centres of its postcode
// districts, with city names, and each home is pinned at the centre of its own postcode district (the full address
// is only shared by the landlord). Homes in the same district share one pin. Drag to move, scroll or use the
// buttons to zoom; pins can be reached with Tab and opened with Enter.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@nokgridcore/ui/button';
import { Icon } from '@nokgridcore/ui/icon';
import { DISTRICTS, PLACES_LL, homeCentre } from '../../src/shared/homesearch.js';
import { gbp } from './bits.jsx';

const LAT0 = 52.8, KX = Math.cos((LAT0 * Math.PI) / 180);
const P = ([lat, lng]) => [lng * KX, -lat];
const MILE = 1 / 69.05; // degrees of latitude in a mile
const ENGLAND = { x0: -5.8 * KX, x1: 1.8 * KX, y0: -55.85, y1: -49.9 };
const CITIES = ['London', 'Birmingham', 'Manchester', 'Leeds', 'Liverpool', 'Sheffield', 'Bristol', 'Newcastle upon Tyne', 'Nottingham', 'Leicester', 'York',
  'Peterborough', 'Norwich', 'Cambridge', 'Oxford', 'Southampton', 'Plymouth', 'Brighton', 'Kingston upon Hull', 'Exeter', 'Carlisle', 'Middlesbrough', 'Ipswich',
  'Lincoln', 'Bradford', 'Coventry', 'Stoke-on-Trent', 'Derby', 'Reading', 'Gloucester', 'Bournemouth', 'Canterbury', 'Preston', 'Harrogate', 'Wakefield',
  'Huddersfield', 'Milton Keynes', 'Northampton', 'Sunderland', 'Durham', 'Bath', 'Truro', 'Shrewsbury', 'Worcester', 'Hereford', 'Lancaster', 'Doncaster']
  .filter(n => PLACES_LL[n]).map(n => [n.replace('Kingston upon Hull', 'Hull'), P(PLACES_LL[n])]);
const DOTS = Object.entries(DISTRICTS).map(([d, c]) => [d, P(c)]);

function fit(groups, centre, radius) {
  const pts = groups.map(g => g.p);
  if (centre) {
    const c = P(centre), r = (radius || 0) * MILE;
    pts.push(c, [c[0] - r, c[1] - r], [c[0] + r, c[1] + r]);
  }
  if (!pts.length) return ENGLAND;
  let x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0])), y0 = Math.min(...pts.map(p => p[1])), y1 = Math.max(...pts.map(p => p[1]));
  const min = 6 * MILE; // never closer than about six miles across
  if (x1 - x0 < min) { const m = (x0 + x1) / 2; x0 = m - min / 2; x1 = m + min / 2; }
  if (y1 - y0 < min) { const m = (y0 + y1) / 2; y0 = m - min / 2; y1 = m + min / 2; }
  const px = (x1 - x0) * 0.18, py = (y1 - y0) * 0.18;
  return { x0: x0 - px, x1: x1 + px, y0: y0 - py, y1: y1 + py };
}

export default function MapView({ homes, where, radius, saved, onSave, onAsk }) {
  const box = useRef(null);
  const [size, setSize] = useState([800, 560]);
  const groups = useMemo(() => {
    const m = new Map();
    for (const h of homes) {
      const c = homeCentre(h);
      if (!c) continue;
      const k = String(h.district).toUpperCase();
      if (!m.has(k)) m.set(k, { k, p: P(c), homes: [] });
      m.get(k).homes.push(h);
    }
    return [...m.values()];
  }, [homes]);
  const unplaced = homes.length - groups.reduce((n, g) => n + g.homes.length, 0);
  const home = useMemo(() => fit(groups, where?.centre, radius), [groups, where, radius]);
  const [view, setView] = useState(home);
  const [open, setOpen] = useState(null);
  useEffect(() => { setView(home); setOpen(null); }, [home]);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize([e.contentRect.width, e.contentRect.height]));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  // Keep the shape right whatever the box: widen the view to the box's proportions around its middle.
  const [W, H] = size;
  const vw0 = view.x1 - view.x0, vh0 = view.y1 - view.y0, mx = (view.x0 + view.x1) / 2, my = (view.y0 + view.y1) / 2;
  const scale = Math.max(vw0 / W, vh0 / H); // map units per pixel
  const vw = W * scale, vh = H * scale, vx = mx - vw / 2, vy = my - vh / 2;
  const px = n => n * scale;
  const zoom = (f, at) => {
    const [ax, ay] = at || [mx, my];
    setView(v => ({ x0: ax + (v.x0 - ax) * f, x1: ax + (v.x1 - ax) * f, y0: ay + (v.y0 - ay) * f, y1: ay + (v.y1 - ay) * f }));
  };
  const toMap = e => { const r = box.current.getBoundingClientRect(); return [vx + (e.clientX - r.left) * scale, vy + (e.clientY - r.top) * scale]; };

  // Drag to move. A small movement still counts as a click on a pin.
  const drag = useRef(null);
  const down = e => { if (e.button !== 0) return; drag.current = { x: e.clientX, y: e.clientY, v: view, moved: false }; };
  const move = e => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x) * scale, dy = (e.clientY - d.y) * scale;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 4) { d.moved = true; box.current.setPointerCapture?.(e.pointerId); }
    if (d.moved) setView({ x0: d.v.x0 - dx, x1: d.v.x1 - dx, y0: d.v.y0 - dy, y1: d.v.y1 - dy });
  };
  const up = () => setTimeout(() => { drag.current = null; }, 0);
  useEffect(() => {
    const el = box.current;
    const wheel = e => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.25 : 0.8, toMap(e)); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });

  const inView = ([x, y], m = 0) => x > vx - m && x < vx + vw + m && y > vy - m && y < vy + vh + m;
  const detail = scale < 0.0009; // zoomed in to a town: show postcode districts by name
  const centre = where?.centre ? P(where.centre) : null;
  const sel = groups.find(g => g.k === open);
  const pinText = g => (g.homes.length === 1 ? gbp(g.homes[0].rent) : `${g.homes.length} homes`);
  // Pins that would overlap on screen become one pin for the area; opening it zooms in to them.
  const pins = [];
  for (const g of [...groups].sort((a, b) => b.homes.length - a.homes.length)) {
    const near = pins.find(c => Math.abs(c.p[0] - g.p[0]) / scale < 78 && Math.abs(c.p[1] - g.p[1]) / scale < 30);
    if (near) { near.groups.push(g); near.homes = near.homes.concat(g.homes); near.p = [near.groups.reduce((t, x) => t + x.p[0], 0) / near.groups.length, near.groups.reduce((t, x) => t + x.p[1], 0) / near.groups.length]; }
    else pins.push({ k: g.k, p: g.p, groups: [g], homes: g.homes });
  }

  return (
    <div className="mv">
      <div className="mv-box" ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}>
        <svg width={W} height={H} viewBox={`${vx} ${vy} ${vw} ${vh}`} role="img" aria-label={`Map of ${pins.length} pin${pins.length === 1 ? '' : 's'} for ${homes.length - unplaced} homes${where ? ' around ' + where.name : ''}`}>
          <rect x={vx} y={vy} width={vw} height={vh} className="mv-sea" />
          {DOTS.map(([d, p]) => inView(p, px(20)) && <circle key={d} cx={p[0]} cy={p[1]} r={px(detail ? 3 : 1.6)} className="mv-dot" />)}
          {detail && DOTS.map(([d, p]) => inView(p) && <text key={'t' + d} x={p[0]} y={p[1] - px(7)} fontSize={px(10)} className="mv-dlabel">{d}</text>)}
          {!detail && CITIES.map(([n, p]) => inView(p) && <text key={n} x={p[0] + px(5)} y={p[1] + px(4)} fontSize={px(11)} className="mv-city">{n}</text>)}
          {centre && radius > 0 && <circle cx={centre[0]} cy={centre[1]} r={radius * MILE} className="mv-radius" />}
          {centre && <g><circle cx={centre[0]} cy={centre[1]} r={px(6)} className="mv-centre" /><circle cx={centre[0]} cy={centre[1]} r={px(2)} fill="#fff" /></g>}
          {pins.map(g => {
            const many = g.groups.length > 1;
            const w = px(pinText(g).length * 7 + 18), h = px(24), on = !many && g.k === open;
            const act = () => (many ? (setView(fit(g.groups)), setOpen(null)) : setOpen(on ? null : g.k));
            const anySaved = g.homes.some(h2 => saved.includes(h2.id));
            return (
              <g key={g.k} className={'mv-pin' + (on ? ' on' : '')} transform={`translate(${g.p[0]} ${g.p[1]})`} tabIndex={0} role="button"
                aria-label={many ? `${g.homes.length} homes in ${g.groups.map(x => x.k).join(', ')}: zoom in` : `${g.k}: ${g.homes.length === 1 ? g.homes[0].title + ', ' + gbp(g.homes[0].rent) + ' a month' : g.homes.length + ' homes'}`} aria-pressed={on}
                onClick={() => !drag.current?.moved && act()} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), act())}>
                <path d={`M0 0 L${px(-6)} ${-px(8)} L${px(6)} ${-px(8)} Z`} />
                <rect x={-w / 2} y={-h - px(7)} width={w} height={h} rx={h / 2} />
                <text x={0} y={-px(7) - h / 2 + px(4.5)} fontSize={px(12.5)} textAnchor="middle">{pinText(g)}{anySaved ? ' ★' : ''}</text>
              </g>
            );
          })}
        </svg>
        <div className="mv-ctl" onPointerDown={e => e.stopPropagation()}>
          <Button variant="tertiary" size="sm" icon="Plus" iconPosition="only" aria-label="Zoom in" onClick={() => zoom(0.6)} />
          <Button variant="tertiary" size="sm" icon="Minus" iconPosition="only" aria-label="Zoom out" onClick={() => zoom(1.6)} />
          <Button variant="tertiary" size="sm" icon="Maximize2" iconPosition="only" aria-label="Show all results" onClick={() => { setView(home); setOpen(null); }} />
        </div>
        {sel && (
          <div className="mv-card" onPointerDown={e => e.stopPropagation()} role="dialog" aria-label={`Homes in ${sel.k}`}>
            <div className="mv-card-h"><b>{sel.homes.length === 1 ? sel.homes[0].area : `${sel.homes.length} homes in ${sel.k}`}</b>
              <Button variant="tertiary" size="xs" icon="X" iconPosition="only" aria-label="Close" onClick={() => setOpen(null)} /></div>
            <ul>
              {sel.homes.map(h => (
                <li key={h.id}>
                  {h.cover ? <img src={h.cover} alt="" /> : <span className="mv-noimg"><Icon name="Home" size="sm" aria-hidden="true" /></span>}
                  <div className="mv-info">
                    <span className="mv-price"><b>{gbp(h.rent)}</b> a month</span>
                    <span className="mv-title">{h.title}</span>
                    <span className="mv-sub">{h.type === 'studio' || h.bedrooms === 0 ? 'Studio' : `${h.bedrooms} bed`} · {h.area}{h.miles != null ? ` · about ${h.miles} mi` : ''}</span>
                    <span className="mv-btns">
                      <Button variant="tertiary" size="xs" onClick={() => onAsk(h, 'enquiry')}>Enquire</Button>
                      <Button variant="secondary" size="xs" onClick={() => onAsk(h, 'viewing')}>Book a viewing</Button>
                      <button type="button" className={'rs-save sm' + (saved.includes(h.id) ? ' on' : '')} aria-pressed={saved.includes(h.id)} aria-label={saved.includes(h.id) ? `Remove ${h.title} from saved homes` : `Save ${h.title}`} onClick={() => onSave(h.id)}>
                        <Icon name={saved.includes(h.id) ? 'BookmarkCheck' : 'Bookmark'} size="xs" aria-hidden="true" />
                      </button>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <p className="mv-note">Each pin is the centre of a postcode district, not the home's exact address.{unplaced ? ` ${unplaced} home${unplaced === 1 ? '' : 's'} could not be placed on the map; see the list.` : ''} Drag to move; scroll or use the buttons to zoom.</p>
    </div>
  );
}
