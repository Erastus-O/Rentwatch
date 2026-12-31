// The Dashboard (docs/admin/PLAN.md 2.3): business figures, service figures and one "Needs attention" list, from
// /api/v1/ops/dashboard. The server shapes it by role (money tiles only for money roles) and says why each item is
// listed. A figure with no source data is a grey dash with "No data", never 0.
import { useState } from 'react';
import { Button } from '@nokgridcore/ui/button';
import { Icon } from '@nokgridcore/ui/icon';
import { StaffTable } from '../table.jsx';
import { api, when, gbp, num, label, Tag, Pri, Err, Ok, Wait, Loading, Text, Bone, AdSkTiles, AdSkTable, AdSkSection, useLoad, CaseView, STATUS, More } from '../shared.jsx';

const WORD = { healthy: ['Healthy', 'ok'], attention: ['Needs attention', 'warn'], down: ['Down', 'late'], no_data: ['No data', 'none'] };
const TONE_LABEL = { error: 'error', warning: 'warning', info: 'info' };
const ATT_COLS = [{ label: 'Why', grow: 1.3 }, { label: 'Item', grow: 2.6 }, { label: 'When', grow: 1.1 }, { label: '', grow: 0.5 }];
const ATT_WIDTHS = ['8em', ['70%', '45%'], '60%', '3em'];
const CASE_COLS = [{ label: '', grow: 0.35 }, { label: 'Case', grow: 3 }, 'Team', 'Status', 'Due'];

// One figure tile: the number (or a word), its label, and small print (the previous period, or why it's empty).
function Tile({ t }) {
  if (t.word) {
    const [w, cls] = WORD[t.value] || WORD.no_data;
    return <div className={'ad-tile-word is-' + cls}><b>{w}</b><span>{t.label}</span><small><a href="#system/health">System → Health</a></small></div>;
  }
  const none = t.value == null;
  const v = none ? '—' : t.money ? gbp(t.value) : num(t.value);
  const sub = t.error || (none ? 'No data' : t.previous != null ? `${t.money ? gbp(t.previous) : num(t.previous)} in the ${t.previousLabel}` : t.note || null);
  return <div className={none ? 'ad-nodata' : undefined}><b className={!none && t.bad && t.value > 0 ? 'ad-late' : ''}>{v}</b><span>{t.label}</span>{sub && <small>{sub}</small>}</div>;
}
const Row = ({ tiles }) => <div className="ad-kpis">{tiles.map(t => <Tile key={t.key} t={t} />)}</div>;
const Definitions = ({ tiles }) => <More label="Definitions"><span className="ad-defs">{tiles.map(t => <span key={t.key}><b>{t.label}:</b> {t.definition}</span>)}</span></More>;

export const DashboardSkeleton = () => (<>
  <div className="ad-actions ad-gap" aria-hidden="true"><Bone className="sk-btn" w={168} /></div>
  <AdSkSection title="Business"><AdSkTiles n={4} sub /></AdSkSection>
  <AdSkSection title="Service"><AdSkTiles n={4} sub /></AdSkSection>
  <AdSkSection title="Needs attention"><AdSkTable cols={ATT_COLS} rows={3} widths={ATT_WIDTHS} /></AdSkSection>
</>);

export function Dashboard({ me }) {
  const [includeTest, setIncludeTest] = useState(false);
  const q = useLoad('/api/v1/ops/dashboard' + (includeTest ? '?test=include' : '')), { data: d, err, load } = q;
  const [open, setOpen] = useState(null), [msg, setMsg] = useState(''), [e2, setE2] = useState(''), [all, setAll] = useState(false);
  const claimNext = async () => { setMsg(''); setE2(''); try { const c = await api('POST', '/api/v1/ops/claim-next'); setMsg(`Claimed: ${c.title}`); setOpen(c.id); load(); } catch (x) { setE2(x.message); } };
  const items = d ? (all ? d.attention : d.attention.slice(0, 10)) : [];
  return (<>
    <Err>{err}</Err>
    <Wait q={q} label="the dashboard"><DashboardSkeleton /></Wait>
    {d && <>
      {d.queue && <div className="ad-actions ad-gap"><Button onClick={claimNext}><Icon name="Inbox" size="sm" aria-hidden="true" /> Claim next case</Button></div>}
      <Ok>{msg}</Ok><Err>{e2}</Err>
      {d.business && <section className="ad-section">
        <div className="ad-section-head"><div><h2>Business</h2>
          <p className="ad-muted">{includeTest ? 'Test accounts included. ' : d.business.testAccounts ? `${num(d.business.testAccounts)} test account${d.business.testAccounts === 1 ? '' : 's'} left out. ` : ''}Rent is client money, never RentWatch revenue.</p></div>
          {d.business.testAccounts > 0 && <Button size="sm" variant="tertiary" onClick={() => setIncludeTest(x => !x)}>{includeTest ? 'Leave test accounts out' : 'Include test accounts'}</Button>}</div>
        <Row tiles={d.business.tiles} />
        <Definitions tiles={d.business.tiles} />
      </section>}
      <section className="ad-section">
        <div className="ad-section-head"><div><h2>Service</h2></div></div>
        <Row tiles={d.service.tiles} />
        <Definitions tiles={d.service.tiles} />
      </section>
      <section className="ad-section">
        <div className="ad-section-head"><div><h2>Needs attention</h2><p className="ad-muted">Each item once, the most urgent first, with why it's here.</p></div></div>
        <div className="ad-attn"><StaffTable label="Needs attention" cols={ATT_COLS} empty="Nothing needs attention. Good."
          rows={items.map(i => (
            <tr key={i.key} onClick={() => (i.kind === 'case' ? setOpen(i.caseId) : (location.hash = i.href))} tabIndex={0} onKeyDown={e => e.key === 'Enter' && (i.kind === 'case' ? setOpen(i.caseId) : (location.hash = i.href))}>
              <td><Tag tone={TONE_LABEL[i.tone]}>{i.why}</Tag></td>
              <td><b className="ad-wrap">{i.title}</b>{i.detail && <div className="ad-muted ad-clip">{i.detail}</div>}</td>
              <td>{i.at ? <>{i.atKind === 'due' ? 'Due' : 'Since'} {when(i.at)}</> : <span className="ad-muted">—</span>}</td>
              <td>{i.kind === 'case' ? <span className="ad-link">Open</span> : <a href={i.href} onClick={e => e.stopPropagation()}>Open</a>}</td>
            </tr>))} /></div>
        {d.attention.length > 10 && <div className="ad-gap"><Button size="sm" variant="tertiary" onClick={() => setAll(x => !x)}>{all ? 'Show the first 10' : `Show all ${d.attention.length}`}</Button></div>}
      </section>
      {d.queue && <section className="ad-section">
        <div className="ad-section-head"><div><h2>My cases</h2></div></div>
        <StaffTable cols={CASE_COLS} empty="No cases assigned to you."
          rows={d.mine.map(c => <tr key={c.id} onClick={() => setOpen(c.id)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && setOpen(c.id)}><td><Pri p={c.priority} /></td><td><b>{c.title}</b><div className="ad-muted ad-clip">{c.reason}</div></td><td>{label('team', c.team)}</td><td>{STATUS[c.status]}</td><td className={c.breached ? 'ad-late' : ''}>{when(c.dueAt)}</td></tr>)} />
      </section>}
    </>}
    {open && <CaseView id={open} me={me} onClose={() => setOpen(null)} onChanged={load} />}
  </>);
}
