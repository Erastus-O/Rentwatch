// The global search box (docs/admin/PLAN.md, section 2.1): one query, results grouped as Landlords, Tenants,
// Tenancies, Conversations, Developers and Investors, each group only for the roles that may open it. The masking rules
// of console.search stay: an email is shown in full only when the search was that exact email; otherwise masked.
// Names and addresses match by "contains"; emails, references and postcodes match exactly. One audit row per search.
import { bad } from '../repo.js';
import { need, can } from './policy.js';
import { mask } from './privacy.js';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, '');
const J = s => { try { return JSON.parse(s); } catch { return {}; } };

export function makeSearch(db, { ops, data, support }) {
  function find(s, raw) {
    need(ops, s, 'search.global');
    const q = String(raw || '').trim().slice(0, 120);
    if (q.length < 3) throw bad('Search with at least 3 characters: a name, an exact email, a reference or a postcode.');
    const lc = q.toLowerCase(), email = EMAIL.test(q), pc = norm(q), out = {};
    const show = e => (email && String(e || '').toLowerCase() === lc ? e : mask(e));
    const tens = db.all('SELECT id, org_id, status, doc FROM tenancies').map(r => ({ id: r.id, orgId: r.org_id, status: r.status, ...J(r.doc) }));
    const orgs = Object.fromEntries(db.all('SELECT id, name FROM orgs').map(o => [o.id, o.name]));
    if (can(s, 'landlords.detail')) {
      const owners = db.all(`SELECT org_id, name, email FROM users WHERE role = 'owner' AND revoked_at IS NULL`);
      const hit = new Map();
      for (const [id, name] of Object.entries(orgs)) if (String(name).toLowerCase().includes(lc)) hit.set(id, 'name');
      for (const u of owners) if (email && String(u.email).toLowerCase() === lc) hit.set(u.org_id, 'email');
      for (const t of tens) if (String(t.ref || '').toLowerCase() === lc || (pc.length >= 5 && norm(t.postcode) === pc)) if (!hit.has(t.orgId)) hit.set(t.orgId, 'tenancy');
      out.landlords = [...hit].slice(0, 10).map(([id, why]) => { const o = owners.find(u => u.org_id === id); return { id, title: orgs[id], detail: o ? show(o.email) : 'No owner account', why, href: `#landlords/${encodeURIComponent(id)}/overview` }; });
    }
    if (can(s, 'tenants.detail')) {
      const users = Object.fromEntries(db.all(`SELECT tenancy_id, email FROM users WHERE role = 'tenant' AND tenancy_id IS NOT NULL`).map(u => [u.tenancy_id, u.email]));
      out.tenants = tens.filter(t => t.tenant && (t.tenant.name || t.tenant.email)).filter(t => String(t.tenant.name || '').toLowerCase().includes(lc)
        || (email && [users[t.id], t.tenant.email].some(e => String(e || '').toLowerCase() === lc)) || String(t.ref || '').toLowerCase() === lc)
        .slice(0, 10).map(t => ({ id: t.id, title: t.tenant.name || 'Name not given', detail: `${String(t.address || '').split(',')[0]} · ${orgs[t.orgId] || ''}`, email: show(users[t.id] || t.tenant.email), href: `#tenants/${encodeURIComponent(t.id)}/overview` }));
    }
    if (can(s, 'tenancies.list')) {
      out.tenancies = tens.filter(t => String(t.address || '').toLowerCase().includes(lc) || String(t.ref || '').toLowerCase() === lc || (pc.length >= 5 && norm(t.postcode) === pc))
        .slice(0, 10).map(t => ({ id: t.id, title: String(t.address || '').split(',')[0], detail: `${t.postcode || ''} · ${orgs[t.orgId] || ''}${t.ref ? ` · ref ${t.ref}` : ''}`, status: t.status,
          href: t.tenant && (t.tenant.name || t.tenant.email) && can(s, 'tenants.detail') ? `#tenants/${encodeURIComponent(t.id)}/overview` : `#landlords/${encodeURIComponent(t.orgId)}/tenancies` }));
    }
    if (can(s, 'support.read')) {
      out.conversations = db.all('SELECT id, ref, subject, status, team, user_id, contact_name FROM support_conversations WHERE spam = 0 ORDER BY created_at DESC LIMIT 500')
        .filter(c => ops.canSeeTeam(s, c.team) && (c.ref.toLowerCase() === lc || String(c.subject).toLowerCase().includes(lc)))
        .slice(0, 10).map(c => ({ id: c.id, title: `${c.ref}: ${c.subject}`, detail: c.status, href: `#support/inbox/${encodeURIComponent(c.id)}` }));
    }
    if (ops.has(s, 'verification', 'reviewer')) {
      out.developers = db.all('SELECT id, name, company, email, status FROM developer_requests').filter(d => String(d.company).toLowerCase().includes(lc) || (email && String(d.email).toLowerCase() === lc))
        .slice(0, 10).map(d => ({ id: d.id, title: d.company, detail: `${d.name} · ${show(d.email)} · ${d.status}`, href: '#developers' }));
    }
    if (ops.has(s, 'compliance', 'support')) {
      const inv = [];
      if (email) {
        const u = db.get('SELECT status FROM investor_updates WHERE lower(email) = ?', lc);
        if (u) inv.push({ id: 'updates:' + lc, title: 'Investor updates subscriber', detail: `${q} · ${u.status}`, href: '#investors' });
        let a = null; try { a = db.get('SELECT id, created_at FROM inv_users WHERE lower(email) = ?', lc); } catch { /* investor area not set up here */ }
        if (a) inv.push({ id: a.id, title: 'Investor account (illustration mode)', detail: q, href: '#investors' });
      }
      out.investors = inv;
    }
    const total = Object.values(out).reduce((a, g) => a + g.length, 0);
    ops.audit(s.id, 'console.search', null, `${email ? 'email' : 'text'} search (global), ${total} result(s)`);
    return { q, exact: email, groups: out, total };
  }
  return { find };
}
