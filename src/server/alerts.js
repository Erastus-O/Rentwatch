// Email alerts for new homes on the website's Rent a space search. No account is needed: the alert is confirmed by
// a link in an email (double opt-in), every email carries a link to stop it, and each home is only ever sent once.
// Only the hash of the confirmation token is stored; stop links are signed with the server's secret, so the link in
// every email keeps working.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { uid, sha256, bad, HttpError } from './repo.js';
import { randomToken } from './auth.js';
import { now } from '../shared/domain.js';
import { searchHomes, encodeSearch, decodeSearch, describeSearch } from '../shared/homesearch.js';

export const ALERT_FREQ = { instant: 'as soon as they are listed', daily: 'once a day', weekly: 'once a week' };
const GAP = { instant: 0, daily: 864e5 - 36e5, weekly: 7 * 864e5 - 36e5 }; // an hour's slack for the hourly run
const MAX_PER_EMAIL = 10, MAX_IN_EMAIL = 10;
const gbp = p => '£' + (p / 100).toLocaleString('en-GB', { maximumFractionDigits: 0 });

export function makeAlerts(db, { outbox, market, publicUrl = '', secret }) {
  const link = hash => `${publicUrl}/#${hash}`;
  const sign = id => createHmac('sha256', secret).update('alert-stop:' + id).digest('base64url');
  const stopLink = id => link(`alerts?stop=${id}.${sign(id)}`);
  const matches = q => searchHomes(market.publicHomes(), decodeSearch(q)).homes;

  function create(body) {
    const email = String(body.email || '').trim().toLowerCase().slice(0, 200);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter a valid email.');
    const frequency = ALERT_FREQ[body.frequency] ? body.frequency : null;
    if (!frequency) throw bad('Choose how often to hear about new homes.');
    if (!body.consent) throw bad('Agree to RentWatch emailing you about new homes.');
    const query = encodeSearch(decodeSearch(String(body.query || '').replace(/^#?rent\??/, '')));
    const label = describeSearch(decodeSearch(query));
    const same = db.get(`SELECT id, status FROM search_alerts WHERE email = ? AND query = ? AND status IN ('pending','active')`, email, query);
    // The same answer whatever happens next, so whether an email already has alerts is not revealed.
    if (same?.status === 'active') return { ok: true };
    if (!same && db.get(`SELECT COUNT(*) n FROM search_alerts WHERE email = ? AND status IN ('pending','active')`, email).n >= MAX_PER_EMAIL) return { ok: true };
    const token = randomToken(), id = same?.id || uid();
    db.tx(() => {
      if (same) db.run('UPDATE search_alerts SET token_hash = ?, frequency = ? WHERE id = ?', sha256(token), frequency, id);
      else db.run(`INSERT INTO search_alerts (id, email, query, label, frequency, token_hash, status, sent_ids, created_at) VALUES (?,?,?,?,?,?, 'pending', '[]', ?)`,
        id, email, query, label, frequency, sha256(token), now());
      outbox.enqueue({ kind: 'alert', channel: 'email', recipient: email, dedupe: `alert-confirm:${id}:${sha256(token).slice(0, 12)}`,
        subject: 'Confirm your RentWatch home alert',
        body: `Confirm this alert to hear about new homes ${ALERT_FREQ[frequency]}:\n${label}\n\nConfirm: ${link('alerts?confirm=' + token)}\n\nIf you didn't ask for this, ignore this email and nothing will be sent. To stop it later: ${stopLink(id)}` });
    });
    return { ok: true };
  }

  const byToken = token => db.get('SELECT * FROM search_alerts WHERE token_hash = ?', sha256(String(token || '')));

  // Homes already listed when the alert is confirmed are not sent: only new ones.
  function confirm(token) {
    const a = byToken(token);
    if (!a || a.status === 'stopped') throw new HttpError(404, 'This link has expired or the alert was stopped.');
    if (a.status === 'pending') db.run(`UPDATE search_alerts SET status = 'active', confirmed_at = ?, sent_ids = ? WHERE id = ?`, now(), JSON.stringify(matches(a.query).map(h => h.id)), a.id);
    return { label: a.label, frequency: a.frequency, query: a.query };
  }
  function stop(token) {
    const [id, mac = ''] = String(token || '').split('.');
    const want = Buffer.from(sign(id)), got = Buffer.from(mac);
    const a = want.length === got.length && timingSafeEqual(want, got) ? db.get('SELECT * FROM search_alerts WHERE id = ?', id) : null;
    if (!a) throw new HttpError(404, 'This link is not valid.');
    db.run(`UPDATE search_alerts SET status = 'stopped', stopped_at = ? WHERE id = ?`, now(), a.id);
    return { label: a.label, query: a.query };
  }

  // Send what is due. Instant alerts run whenever a home goes live; the hourly run sends the daily and weekly ones.
  function run({ only } = {}) {
    let sent = 0;
    const list = db.all(`SELECT * FROM search_alerts WHERE status = 'active'${only ? ' AND frequency = ?' : ''}`, ...(only ? [only] : []));
    for (const a of list) {
      if (a.last_sent_at && now() - a.last_sent_at < GAP[a.frequency]) continue;
      const done = new Set(JSON.parse(a.sent_ids || '[]'));
      const fresh = matches(a.query).filter(h => !done.has(h.id));
      if (!fresh.length) continue;
      const show = fresh.slice(0, MAX_IN_EMAIL);
      const lines = show.map(h => `- ${h.title}, ${h.area}: ${gbp(h.rent)} a month${h.bedrooms != null ? `, ${h.type === 'studio' ? 'studio' : h.bedrooms + ' bed'}` : ''}`);
      const n = fresh.length;
      db.tx(() => {
        outbox.enqueue({ kind: 'alert', channel: 'email', recipient: a.email, dedupe: `alert:${a.id}:${now()}`,
          subject: `${n} new home${n === 1 ? '' : 's'} for your search: ${a.label}`,
          body: `${lines.join('\n')}${n > show.length ? `\n…and ${n - show.length} more.` : ''}\n\nSee them all: ${link('rent?' + a.query)}\n\nYou get these ${ALERT_FREQ[a.frequency]}. Stop this alert: ${stopLink(a.id)}` });
        db.run('UPDATE search_alerts SET sent_ids = ?, last_sent_at = ? WHERE id = ?', JSON.stringify([...done, ...fresh.map(h => h.id)]), now(), a.id);
      });
      sent++;
    }
    return sent;
  }

  return { create, confirm, stop, run, stopLink };
}
