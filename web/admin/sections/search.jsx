// The global search box (docs/admin/PLAN.md 2.1) and its results page (#search?q=…): results grouped as Landlords,
// Tenants, Tenancies, Conversations, Developers and Investors, each group only for roles that may open it. Emails are
// shown in full only when the search was that exact email (server rule, /api/v1/ops/find).
import { useState } from 'react';
import { Input } from '@nokgridcore/ui/input';
import { Button } from '@nokgridcore/ui/button';
import { Icon } from '@nokgridcore/ui/icon';
import { StaffTable } from '../table.jsx';
import { label, Err, Wait, AdSkTable, AdSkSection, useLoad, route, href } from '../shared.jsx';

const GROUPS = [['landlords', 'Landlords'], ['tenants', 'Tenants'], ['tenancies', 'Tenancies'], ['conversations', 'Conversations'], ['developers', 'Developers'], ['investors', 'Investors']];

// The box in the page header. Enter opens the results page.
export function SearchBox() {
  const [q, setQ] = useState(route().page === 'search' ? route().query.get('q') || '' : '');
  return (
    <form className="ad-find" role="search" onSubmit={e => { e.preventDefault(); if (q.trim()) location.hash = href('search', null, null, new URLSearchParams({ q: q.trim() })); }}>
      <Input label="Search" aria-label="Search landlords, tenants, tenancies and conversations" placeholder="Name, exact email, reference or postcode" value={q} onChange={e => setQ(e.target.value)} />
      <Button type="submit" variant="tertiary" icon="Search" iconPosition="only" aria-label="Search" />
    </form>
  );
}

export function SearchPage() {
  const q = route().query.get('q') || '';
  const res = useLoad(q ? `/api/v1/ops/find?q=${encodeURIComponent(q)}` : null), { data, err } = res;
  if (!q) return <p className="ad-muted ad-empty">Search with a name, an exact email, a tenancy reference, a postcode or a conversation reference (S-2027-00042).</p>;
  return (<>
    <p className="ad-muted">Results for “{q}”{data ? ` · ${data.total} found` : ''}. {data?.exact ? 'Exact email: shown in full.' : 'Emails are masked unless you search for the exact address.'}</p>
    <Err>{err}</Err>
    <Wait q={res} label="search results">{GROUPS.slice(0, 3).map(([, l]) => <AdSkSection key={l} title={l}><AdSkTable cols={['', '']} rows={2} widths={[['60%', '40%'], '3em']} /></AdSkSection>)}</Wait>
    {data && (data.total === 0 ? <p className="ad-muted ad-empty">Nothing found. Emails, references and postcodes match exactly; names and addresses match part of the text.</p>
      : GROUPS.filter(([k]) => data.groups[k]?.length).map(([k, l]) => (
        <section key={k} className="ad-section">
          <div className="ad-section-head"><div><h2>{l} <span className="ad-muted">{data.groups[k].length}</span></h2></div></div>
          <StaffTable label={l} cols={[{ label: 'Result', grow: 3 }, { label: '', grow: 0.6 }]}
            rows={data.groups[k].map(r => <tr key={r.id} onClick={() => { location.hash = r.href; }} tabIndex={0} onKeyDown={e => e.key === 'Enter' && (location.hash = r.href)}>
              <td><a href={r.href} onClick={e => e.stopPropagation()}><b className="ad-wrap">{r.title}</b></a><div className="ad-muted ad-clip">{[r.detail, r.email, r.status && label('tenancy', r.status)].filter(Boolean).join(' · ')}</div></td>
              <td><a href={r.href} onClick={e => e.stopPropagation()} aria-label={`Open ${r.title}`}><Icon name="ArrowRight" size="sm" aria-hidden="true" /></a></td></tr>)} />
        </section>)))}
  </>);
}
