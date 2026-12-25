// Helpers for the Lettings tests. Every person and amount is fictional.
import { client } from './helpers.js';

let n = 0;
// A prospective tenant: signs up, verifies the email by the demo token, signs in.
export async function applicant(env, { name = 'Alex Fictional', email } = {}) {
  const c = client(env.base);
  const mail = email || `applicant${++n}.${Date.now()}@example.com`;
  const s = await c.post('/api/lettings/signup', { name, email: mail, password: 'fictional-pass-2026', terms: true, privacy: true });
  if (s.status !== 200) throw new Error('signup failed ' + JSON.stringify(s.data));
  if (s.data.demo?.verifyToken) await c.post('/api/auth/verify', { token: s.data.demo.verifyToken });
  const si = await c.post('/api/auth/signin', { email: mail, password: 'fictional-pass-2026' });
  if (si.status !== 200) throw new Error('signin failed ' + JSON.stringify(si.data));
  c.email = mail; c.name = name;
  return c;
}
export async function staff(env, name, roles) {
  const email = `${name.toLowerCase()}.${++n}@staff.rentwatch.test`;
  await env.app.deps.ops.addStaff({ name, email, password: 'correct horse battery', roles });
  const c = client(env.base);
  await c.post('/api/v1/ops/signin', { email, password: 'correct horse battery' });
  await c.post('/api/v1/ops/mfa', { code: '123456' });
  return c;
}
export const liveListing = async (o, title = 'Two-bedroom terrace near Woodhouse Moor') => (await o.get('/api/state')).data.listings.find(l => l.title === title && l.status === 'live');
export const tState = async c => (await c.get('/api/lettings/state')).data;
export const myApp = async (c, id) => (await tState(c)).applications.find(a => a.id === id);
export const llApp = async (o, id) => (await o.get('/api/lettings/state')).data.applications.find(a => a.id === id);
export const WAIVER = { reason: 'virtual', acknowledged: true, note: 'Virtual tour held (fictional)' };

// Fills every section for a participant with fictional answers.
export async function fillSections(c, app) {
  const me = app.me, pid = me.participantId;
  const values = {
    personal: { legalName: c.name || 'Alex Fictional', currentAddress: '1 Fictional Street, Leeds', addressSince: '2024-01-01', phone: '07700 900000' },
    identity: { idRoute: 'share_code', shareCodeGiven: true },
    income: { sources: [{ kind: 'employment', amount: 350000, period: 'monthly', basis: 'gross' }] },
    history: { hasPriorTenancy: 'yes', referee: 'Former landlord (fictional)' },
    declarations: { truthful: true, sharingNotice: true },
  };
  for (const k of Object.keys(me.sections)) {
    const r = await c.post(`/api/lettings/participants/${pid}/sections/${k}`, { values: values[k], submit: true, rev: me.sections[k].rev });
    if (r.status !== 200) throw new Error(`section ${k}: ${r.status} ${JSON.stringify(r.data)}`);
  }
}
// A property the landlord can let (a fresh house, nothing active on it).
export async function newProperty(o, address = '9 Fictional Grove, Leeds') {
  const r = await o.post('/api/properties', { address, postcode: 'LS6 9ZZ', kind: 'house', authority: 'Leeds City Council', licensing: 'none' });
  if (r.status !== 200) throw new Error('property ' + JSON.stringify(r.data));
  return r.data.id;
}
