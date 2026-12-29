// Viewing availability (Founder, 29 Dec 2026): the days and times a landlord can show homes, set once in Settings.
// When a renter books a viewing of an advert that has no viewing times of its own, the free slots come from here:
// each available day's window split into viewings of the chosen length, minus dates the landlord is away, minus
// anything already booked across the landlord's adverts (one person can't be in two places), and never sooner than
// the minimum notice. Times are London time, as "YYYY-MM-DDTHH:MM" starts, like the per-advert slots.
// Shared by the server (authoritative: it validates and books) and the browser (display only).
import { parse, addDays, isISODate, londonStamp, now, fD } from './domain.js';

// [key, label]; the key's index + 1 is the ISO weekday (Monday 1 ... Sunday 7).
export const WEEKDAYS = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
export const VIEW_LENGTHS = [15, 30, 45, 60];
export const NOTICE_HOURS = [[0, 'No minimum'], [2, '2 hours'], [12, '12 hours'], [24, '24 hours'], [48, '2 days'], [72, '3 days']];
export const HORIZON_DAYS = 28;       // generated slots are offered up to four weeks ahead
export const AWAY_MAX = 20;           // date ranges the landlord can mark as away
export const EARLIEST = '07:00', LATEST = '21:00'; // the same limits as times opened on one advert

export const DEFAULT_AVAILABILITY = {
  days: Object.fromEntries(WEEKDAYS.map(([k]) => [k, { on: false, from: k === 'sat' || k === 'sun' ? '10:00' : '17:00', to: k === 'sat' || k === 'sun' ? '14:00' : '19:00' }])),
  length: 30, notice: 24, away: [],
};

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = hm => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const toHM = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
// Minutes since 1970 for a London wall-clock stamp, only for comparing stamps with each other.
const stampMin = s => parse(s.slice(0, 10)) / 6e4 + toMin(s.slice(11, 16));
// The key of a date's weekday.
export const weekdayOf = date => WEEKDAYS[(parse(date).getUTCDay() + 6) % 7][0];

// Fills in anything missing from a stored document (older accounts have none).
export function normaliseAvailability(a) {
  const D = DEFAULT_AVAILABILITY, src = a && typeof a === 'object' ? a : {};
  return {
    days: Object.fromEntries(WEEKDAYS.map(([k]) => [k, { ...D.days[k], ...(src.days?.[k] || {}) }])),
    length: VIEW_LENGTHS.includes(src.length) ? src.length : D.length,
    notice: NOTICE_HOURS.some(([h]) => h === src.notice) ? src.notice : D.notice,
    away: Array.isArray(src.away) ? src.away : [],
    ...(src.updatedAt ? { updatedAt: src.updatedAt } : {}),
  };
}
// Availability is in use once at least one day is switched on. With none, bookings work as before (only the times
// opened on each advert).
export const hasAvailability = a => !!a && WEEKDAYS.some(([k]) => a.days?.[k]?.on);

// Validates what the landlord sends from Settings. Throws an Error with a message for the person.
export function cleanAvailability(body, today) {
  const b = body && typeof body === 'object' ? body : {};
  const length = Number(b.length);
  if (!VIEW_LENGTHS.includes(length)) throw new Error('Choose how long each viewing lasts: 15, 30, 45 or 60 minutes.');
  const notice = Number(b.notice);
  if (!NOTICE_HOURS.some(([h]) => h === notice)) throw new Error('Choose the minimum notice you need before a viewing.');
  const days = {};
  for (const [k, label] of WEEKDAYS) {
    const d = b.days?.[k] || {}, on = d.on === true || d.on === '1' || d.on === 'true';
    const from = String(d.from ?? DEFAULT_AVAILABILITY.days[k].from).trim(), to = String(d.to ?? DEFAULT_AVAILABILITY.days[k].to).trim();
    if (on) {
      if (!HM.test(from) || !HM.test(to)) throw new Error(`Enter the times for ${label} as hours and minutes, for example 17:00.`);
      if (from < EARLIEST || to > LATEST) throw new Error(`Choose times for ${label} between ${EARLIEST} and ${LATEST}.`);
      if (toMin(to) - toMin(from) < length) throw new Error(`The time on ${label} is shorter than one ${length}-minute viewing. Make the window longer or the viewings shorter.`);
    }
    days[k] = { on, from: HM.test(from) ? from : DEFAULT_AVAILABILITY.days[k].from, to: HM.test(to) ? to : DEFAULT_AVAILABILITY.days[k].to };
  }
  const list = Array.isArray(b.away) ? b.away : [];
  if (list.length > AWAY_MAX) throw new Error(`Add up to ${AWAY_MAX} dates when you're away.`);
  const away = [];
  for (const x of list) {
    const from = String(x?.from || '').trim(), to = String(x?.to || from).trim(), note = String(x?.note || '').trim().slice(0, 80);
    if (!isISODate(from) || !isISODate(to)) throw new Error('Enter each date you are away as a full date.');
    if (to < from) throw new Error(`The end of the time away from ${fD(from)} is before its start.`);
    if (today && to > addDays(today, 366)) throw new Error('Unavailable days can be up to a year ahead.');
    if (today && to < today) continue; // past dates are dropped, not refused
    away.push({ from, to, ...(note ? { note } : {}) });
  }
  away.sort((a, c) => (a.from < c.from ? -1 : 1));
  return { days, length, notice, away };
}

export const isAway = (a, date) => (a.away || []).some(x => x.from <= date && date <= (x.to || x.from));

// Every slot the availability gives from `at` (a London stamp) for `horizon` days, each marked taken when it overlaps a
// booked viewing ([{ start, mins }]) or starts sooner than the minimum notice allows. Free slots: filter(!taken).
export function generatedSlots(av, busy = [], { at = londonStamp(), horizon = HORIZON_DAYS, nowMs = now() } = {}) {
  const a = normaliseAvailability(av);
  if (!hasAvailability(a)) return [];
  const earliest = londonStamp(nowMs + a.notice * 36e5);
  const taken = busy.map(b => [stampMin(b.start), stampMin(b.start) + (Number(b.mins) || 30)]);
  const out = [], first = at.slice(0, 10);
  for (let i = 0; i < horizon; i++) {
    const date = addDays(first, i), d = a.days[weekdayOf(date)];
    if (!d.on || isAway(a, date)) continue;
    for (let m = toMin(d.from); m + a.length <= toMin(d.to); m += a.length) {
      const start = `${date}T${toHM(m)}`;
      if (start <= at) continue;
      const s = stampMin(start), e = s + a.length;
      out.push({ start, mins: a.length, taken: start < earliest || taken.some(([bs, be]) => s < be && bs < e) });
    }
  }
  return out;
}
// Whether a slot [start, start + mins) overlaps any booked viewing.
export const overlapsBooked = (start, mins, busy) => { const s = stampMin(start), e = s + mins; return busy.some(b => { const bs = stampMin(b.start); return s < bs + (Number(b.mins) || 30) && bs < e; }); };

// "Mon to Fri 17:00 to 19:00; Sat 10:00 to 14:00": days with the same times are run together.
export function availabilityText(av) {
  const a = normaliseAvailability(av);
  if (!hasAvailability(a)) return 'Not set';
  const groups = [];
  WEEKDAYS.forEach(([k, label], i) => {
    const d = a.days[k];
    if (!d.on) return;
    const g = groups[groups.length - 1];
    if (g && g.last === i - 1 && g.from === d.from && g.to === d.to) { g.last = i; g.end = label; } else groups.push({ first: i, last: i, start: label, end: label, from: d.from, to: d.to });
  });
  const short = l => l.slice(0, 3);
  return groups.map(g => `${g.first === g.last ? short(g.start) : g.last === g.first + 1 ? `${short(g.start)} and ${short(g.end)}` : `${short(g.start)} to ${short(g.end)}`} ${g.from} to ${g.to}`).join('; ');
}
