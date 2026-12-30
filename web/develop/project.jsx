// One project: Summary (a stepper for site, planning, team, units, dates and evidence), Budget, Forecast, Timeline,
// Milestones and Proposal. Every save carries the revision it started from; a conflict keeps the draft.
import { useEffect, useState } from 'react';
import { Checkbox } from '@nokgridcore/ui/checkbox';
import { Tab } from '@nokgridcore/ui/tab';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Select } from '@nokgridcore/ui/select';
import { Option } from '@nokgridcore/ui/option';
import { api, when, date, Err, Ok, Tag, ReasonForm, More, Loading, Failed, AdSkTable, AdSkSection, Text, Bone, Pending } from '../admin/shared.jsx';
import { money, ProjectStatus, Section, Table } from './Develop.jsx';

const param = k => new URLSearchParams(location.hash.split('?')[1] || '').get(k);
const pounds = p => (p ? String(p / 100) : '');
const toPence = v => { const n = Math.round(parseFloat(String(v).replace(/[£,\s]/g, '')) * 100); return Number.isFinite(n) ? n : 0; };
const list = v => String(v || '').split(',').map(x => x.trim()).filter(Boolean).map(toPence);
const fromList = a => (a || []).map(p => p / 100).join(', ');
const TABS = [['summary', 'Summary'], ['budget', 'Budget'], ['forecast', 'Forecast'], ['timeline', 'Timeline'], ['milestones', 'Milestones'], ['proposal', 'Proposal']];
const FILE_KINDS = [['planning', 'Planning decision'], ['site_control', 'Site control'], ['appraisal', 'Appraisal'], ['programme', 'Programme'], ['credentials', 'Team credentials'], ['funding', 'Funding evidence'], ['evidence', 'Milestone evidence'], ['other', 'Other']];

export function ProjectView({ me }) {
  const id = param('id');
  const [p, setP] = useState(null), [err, setErr] = useState(''), [tab, setTab] = useState(param('tab') || 'summary'), [conflict, setConflict] = useState(null), [saved, setSaved] = useState('');
  const load = () => { setErr(''); return api('GET', `/api/v1/dev/projects/${id}`).then(x => { setP(x); return x; }).catch(e => setErr(e.message)); };
  useEffect(() => { load(); }, [id]);
  // Saves one or more sections. On a conflict the draft stays on screen so it can be reapplied after review.
  const save = async (changes, base = p) => {
    setConflict(null); setSaved('');
    try { const x = await api('POST', `/api/v1/dev/projects/${id}/save`, { rev: base.rev, changes }); setP(x); setSaved(`Saved at ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} (revision ${x.rev})`); return true; }
    catch (e) {
      if (e.status === 409) { const r = await fetch(`/api/v1/dev/projects/${id}/save`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify({ rev: base.rev, changes }) }).then(r => r.json()).catch(() => ({})); setConflict({ changes, message: e.message, sections: r.changedSections || [] }); }
      else throw e;
      return false;
    }
  };
  // While the project loads: its heading, tabs and first section at their size (Founder, 30 Dec 2026: loading states).
  if (!p) return err ? <><Err>{err}</Err><Failed onRetry={load} /></> : (
    <Loading label="the project">
      <div className="dv-head" aria-hidden="true"><div style={{ flex: 1 }}><a className="ad-muted">← Projects</a><h1><Text w="min(360px, 70%)" /></h1><p className="ad-muted"><Text w="min(320px, 70%)" /></p></div></div>
      <div className="ad-tabs sk-inert" aria-hidden="true" inert=""><TabGroup activeIndex={Math.max(0, TABS.findIndex(([k]) => k === tab))} onActiveIndexChange={() => {}} role="tablist">{TABS.map(([k, l]) => <Tab key={k} label={l} role="tab" tabIndex={-1} />)}</TabGroup></div>
      <AdSkSection intro><AdSkTable cols={['', '']} rows={5} widths={['50%', '70%']} /></AdSkSection>
    </Loading>
  );
  const elig = p.eligibility;
  return (<>
    <div className="dv-head">
      <div><a href="#projects" className="ad-muted">← Projects</a><h1>{p.name}</h1><p className="ad-muted"><ProjectStatus s={p.status} /> · revision {p.rev} · last saved {when(p.updatedAt)}</p></div>
      {elig.blockers.length > 0 && <a href="#" onClick={e => { e.preventDefault(); setTab('proposal'); }} className="dv-pill">{elig.blockers.length} item{elig.blockers.length > 1 ? 's' : ''} before review</a>}
    </div>
    {p.duplicateSite && <div className="dv-banner">{p.duplicateSite.note} (<a href={`#project?id=${p.duplicateSite.id}`}>{p.duplicateSite.name}</a>)</div>}
    <div className="ad-tabs"><TabGroup activeIndex={Math.max(0, TABS.findIndex(([k]) => k === tab))} onActiveIndexChange={i => setTab(TABS[i][0])} role="tablist" aria-label="Project sections">{TABS.map(([k, l]) => <Tab key={k} label={l} role="tab" aria-selected={tab === k} />)}</TabGroup></div>
    {conflict && <div className="dv-banner dv-bad" role="alert"><b>Not saved.</b> {conflict.message} {conflict.sections.length > 0 && `Changed since you opened it: ${conflict.sections.join(', ')}.`}
      <div className="ad-actions"><Button size="sm" onClick={async () => { const fresh = await load(); if (fresh && await save(conflict.changes, fresh)) setConflict(null); }}>I've reviewed: apply my changes on the latest</Button><Button size="sm" variant="tertiary" onClick={async () => { await load(); setConflict(null); }}>Discard my draft</Button></div></div>}
    <p className="ad-muted" aria-live="polite">{saved}</p>
    {tab === 'summary' && <Summary p={p} me={me} save={save} reload={load} />}
    {tab === 'budget' && <Budget p={p} me={me} save={save} />}
    {tab === 'forecast' && <Forecast p={p} me={me} save={save} />}
    {tab === 'timeline' && <Timeline p={p} />}
    {tab === 'milestones' && <Milestones p={p} me={me} save={save} reload={load} />}
    {tab === 'proposal' && <Proposal p={p} me={me} reload={load} go={setTab} />}
  </>);
}

/* ---------- Summary: a stepper with draft saves ---------- */
const STEPS = [['details', 'Site'], ['planning', 'Planning'], ['team', 'Team'], ['units', 'Units'], ['dates', 'Dates'], ['evidence', 'Evidence'], ['risks', 'Risks and notes']];
const FIELDS = {
  details: [['name', 'Project name'], ['legalEntity', 'Legal entity'], ['site', 'Site address'], ['postcode', 'Postcode'], ['tenure', 'Tenure'], ['phase', 'Phase']],
  planning: [['authority', 'Planning authority'], ['reference', 'Decision reference'], ['decisionDate', 'Decision date', 'date'], ['status', 'Status (for example Granted)'], ['conditions', "Unresolved conditions (write 'None' if none)"]],
  team: [['deliveryLead', 'Delivery lead (responsible)'], ['architect', 'Architect'], ['contractor', 'Contractor'], ['otherMembers', 'Other team members']],
  dates: [['start', 'Target start', 'date'], ['completion', 'Target completion', 'date']],
};
function Summary({ p, me, save, reload }) {
  const [step, setStep] = useState('details');
  const blockerFor = s => p.eligibility.blockers.filter(b => b.field.startsWith(s + '.') || (s === 'evidence' && b.field.startsWith('files.')));
  return (<div className="dv-stepper">
    <ol className="dv-steps">{STEPS.map(([k, l], i) => <li key={k}><button className={step === k ? 'on' : ''} onClick={() => setStep(k)} aria-current={step === k ? 'step' : undefined}><span>{i + 1}</span>{l}{blockerFor(k).length > 0 && <em aria-label="incomplete"> •</em>}</button></li>)}</ol>
    <div className="dv-step">
      {blockerFor(step).map(b => <p key={b.text} className="dv-missing" id={'f-' + b.field}>Missing: {b.text}</p>)}
      {FIELDS[step] && <SectionForm key={step + p.rev} fields={FIELDS[step]} value={p.doc[step]} disabled={!me.can.details} onSave={v => save({ [step]: v })} />}
      {step === 'units' && <Units key={p.rev} p={p} me={me} save={save} />}
      {step === 'evidence' && <Files p={p} me={me} reload={reload} />}
      {step === 'risks' && <Risks key={p.rev} p={p} me={me} save={save} />}
    </div>
  </div>);
}
function SectionForm({ fields, value, onSave, disabled }) {
  const [v, setV] = useState(value || {}), [err, setErr] = useState('');
  return (<form className="dv-grid" onSubmit={async e => { e.preventDefault(); setErr(''); try { await onSave(v); } catch (x) { setErr(x.message); } }}>
    {fields.map(([k, l, type]) => <Input key={k} label={l} type={type || 'text'} value={v[k] || ''} disabled={disabled} onChange={e => setV(x => ({ ...x, [k]: e.target.value }))} />)}
    <Err>{err}</Err>
    {!disabled && <div><Button type="submit" size="sm">Save draft</Button></div>}
  </form>);
}
function Units({ p, me, save }) {
  const [rows, setRows] = useState(p.doc.units.map(u => ({ ...u, rent: pounds(u.rent) }))), [err, setErr] = useState('');
  const set = (i, k, val) => setRows(r => r.map((x, j) => (j === i ? { ...x, [k]: val } : x)));
  const can = me.can.details;
  return (<>
    <p className="ad-muted">One row per home, each with its own key (for example A-101). Rents are forecast assumptions, never tenancy charges.</p>
    <Table cols={['Unit key', 'Type', 'Bedrooms', 'Rent assumption (£ a month)', '']} empty="No units yet." rows={rows.map((u, i) => <tr key={i}>
      <td><Input label="" aria-label="Unit key" value={u.key} disabled={!can} onChange={e => set(i, 'key', e.target.value)} /></td><td><Input label="" aria-label="Type" value={u.type} disabled={!can} onChange={e => set(i, 'type', e.target.value)} /></td>
      <td><Input label="" aria-label="Bedrooms" type="number" value={u.beds} disabled={!can} onChange={e => set(i, 'beds', e.target.value)} /></td><td><Input label="" aria-label="Rent" value={u.rent} disabled={!can} onChange={e => set(i, 'rent', e.target.value)} /></td>
      <td>{can && <Button size="sm" variant="tertiary" onClick={() => setRows(r => r.filter((_, j) => j !== i))}>Remove</Button>}</td></tr>)} />
    <Err>{err}</Err>
    {can && <div className="ad-actions ad-gap"><Button size="sm" variant="tertiary" onClick={() => setRows(r => [...r, { key: '', type: 'Apartment', beds: 1, rent: '' }])}>Add unit</Button>
      <Button size="sm" onClick={async () => { setErr(''); try { await save({ units: rows.map(u => ({ ...u, beds: Number(u.beds) || 0, rent: toPence(u.rent) })) }); } catch (x) { setErr(x.message); } }}>Save units</Button></div>}
  </>);
}
function Risks({ p, me, save }) {
  const [rows, setRows] = useState(p.doc.risks), [notes, setNotes] = useState(p.doc.notes || ''), [err, setErr] = useState('');
  const can = me.can.details;
  return (<>
    <p className="ad-muted">Unresolved risks are included in the proposal. Internal notes are never shared in a pack.</p>
    <Table cols={['Risk', 'Owner', 'Status', '']} empty="No risks recorded." rows={rows.map((r, i) => <tr key={r.id || i}>
      <td><Input label="" aria-label="Risk" value={r.text} disabled={!can} onChange={e => setRows(x => x.map((y, j) => (j === i ? { ...y, text: e.target.value } : y)))} /></td>
      <td><Input label="" aria-label="Owner" value={r.owner} disabled={!can} onChange={e => setRows(x => x.map((y, j) => (j === i ? { ...y, owner: e.target.value } : y)))} /></td>
      <td><Select label="" aria-label="Status" value={r.status} disabled={!can} onValueChange={v => setRows(x => x.map((y, j) => (j === i ? { ...y, status: v } : y)))}>{['open', 'mitigated', 'closed'].map(s => <Option key={s} value={s} label={s}>{s}</Option>)}</Select></td>
      <td>{can && <Button size="sm" variant="tertiary" onClick={() => setRows(x => x.filter((_, j) => j !== i))}>Remove</Button>}</td></tr>)} />
    {p.doc.notes !== undefined && <label className="dv-notes">Internal notes (team only)<textarea value={notes} disabled={!can} onChange={e => setNotes(e.target.value)} rows={4} /></label>}
    <Err>{err}</Err>
    {can && <div className="ad-actions ad-gap"><Button size="sm" variant="tertiary" onClick={() => setRows(x => [...x, { text: '', owner: '', status: 'open' }])}>Add risk</Button><Button size="sm" onClick={async () => { setErr(''); try { await save({ risks: rows, notes }); } catch (x) { setErr(x.message); } }}>Save</Button></div>}
  </>);
}
function Files({ p, me, reload }) {
  const [files, setFiles] = useState(null), [v, setV] = useState({ kind: 'planning' }), [err, setErr] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const load = () => api('GET', `/api/v1/dev/files?project=${p.id}`).then(setFiles).catch(e => setErr(e.message));
  useEffect(() => { load(); }, [p.rev]);
  const upload = async e => {
    e.preventDefault(); setErr(''); setMsg('');
    const f = e.target.elements.file.files[0];
    if (!f) return setErr('Choose a file.');
    if (f.size > 3 * 1024 * 1024) return setErr('Files can be up to 3 MB for now.');
    setBusy(true);
    try {
      const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });
      const x = await api('POST', `/api/v1/dev/projects/${p.id}/files`, { kind: v.kind, name: f.name, data, expiresOn: v.expiresOn || null, replaces: v.replaces || null });
      setMsg(`Uploaded (version ${x.version}).`); e.target.reset(); setV({ kind: v.kind }); load(); reload();
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const current = (files || []).filter(f => f.status === 'current');
  return (<>
    <p className="ad-muted">PDF, XLSX, JPEG or PNG, up to 3 MB. Replacing a file keeps the old version. Expired proof blocks review.</p>
    {me.can.files && <form className="dv-grid" onSubmit={upload}>
      <Select label="What is it?" value={v.kind} onValueChange={k => setV(x => ({ ...x, kind: k }))}>{FILE_KINDS.map(([k, l]) => <Option key={k} value={k} label={l}>{l}</Option>)}</Select>
      <Input label="Expires on (if it does)" type="date" value={v.expiresOn || ''} onChange={e => setV(x => ({ ...x, expiresOn: e.target.value }))} />
      <Select label="Replaces (optional)" placeholder="Nothing: a new document" value={v.replaces || ''} onValueChange={r => setV(x => ({ ...x, replaces: r }))}>{[['', 'Nothing: a new document'], ...current.map(f => [f.id, `${f.kindLabel}: ${f.name} (v${f.version})`])].map(([k, l]) => <Option key={k || 'none'} value={k} label={l}>{l}</Option>)}</Select>
      <label className="dv-file">File<input type="file" name="file" accept=".pdf,.xlsx,.jpg,.jpeg,.png" /></label>
      <div><Button type="submit" size="sm" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Uploading…">Upload</Pending></Button></div>
    </form>}
    <Err>{err}</Err><Ok>{msg}</Ok>
    {!files && !err && <Loading label="the project's documents"><AdSkTable cols={['Document', 'Type', 'Version', 'Expires', 'Uploaded', '']} rows={2} /></Loading>}
    {files && <Table cols={['Document', 'Type', 'Version', 'Expires', 'Uploaded', '']} empty="No documents yet." rows={files.map(f => <tr key={f.id} className={f.status === 'superseded' ? 'ad-rev' : ''}>
      <td><b>{f.name}</b><div className="ad-muted">{f.scan === 'type_checked' ? 'Type checked' : f.scan}</div></td><td>{f.kindLabel}</td><td>v{f.version}</td><td className={f.expired ? 'ad-late' : ''}>{f.expiresOn ? date(f.expiresOn) + (f.expired ? ' · expired' : '') : '—'}</td><td>{when(f.at)}</td><td><a href={`/api/v1/dev/files/${f.id}/download`}>Download</a></td></tr>)} />}
  </>);
}

/* ---------- Budget ---------- */
function Budget({ p, me, save }) {
  const b = p.doc.budget, can = me.can.budget;
  const [costs, setCosts] = useState(b.costs.map(c => ({ ...c, net: pounds(c.net), tax: pounds(c.tax), phasing: fromList(c.phasing) })));
  const [sources, setSources] = useState(b.sources.map(s => ({ ...s, amount: pounds(s.amount), draws: fromList(s.draws), facilityLimit: pounds(s.facilityLimit) })));
  const [cont, setCont] = useState(String(b.contingencyBp / 100)), [contPh, setContPh] = useState(fromList(b.contingencyPhasing)), [err, setErr] = useState(''), [files, setFiles] = useState([]);
  useEffect(() => { api('GET', `/api/v1/dev/files?project=${p.id}`).then(f => setFiles(f.filter(x => x.status === 'current' && x.kind === 'funding'))).catch(() => {}); }, [p.id]);
  const sc = (i, k, v) => setCosts(r => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const ss = (i, k, v) => setSources(r => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const submit = async () => { setErr(''); try { await save({ budget: { contingencyBp: Math.round(parseFloat(cont || '0') * 100), contingencyPhasing: list(contPh), costs: costs.map(c => ({ ...c, net: toPence(c.net), tax: toPence(c.tax), phasing: list(c.phasing) })), sources: sources.map(s => ({ ...s, amount: toPence(s.amount), draws: list(s.draws), facilityLimit: s.facilityLimit ? toPence(s.facilityLimit) : null })) } }); } catch (x) { setErr(x.message); } };
  const base = p.forecast.scenarios.base;
  return (<>
    {base && <div className="ad-kpis"><div><b>{money(base.total)}</b><span>Total cost</span></div><div><b>{money(base.committed)}</b><span>Committed capital</span></div><div><b className={base.gap ? 'ad-late' : ''}>{money(base.gap)}</b><span>Unfunded requirement</span></div><div><b>{money(base.cash.peakNeed)}</b><span>Peak cash need{base.cash.peakPeriod ? ` (month ${base.cash.peakPeriod})` : ''}</span></div></div>}
    <Section title="Costs" intro="Phase each line by month (£, comma-separated)." more="Gross cost is net plus non-recoverable tax, counted once per line. Phase each line across months (£, separated by commas) so the monthly totals balance. 'Unknown' is excluded from totals and is not the same as zero.">
      <div className="dv-rows">{costs.map((c, i) => <fieldset key={c.id || i} className="dv-row" disabled={!can}>
        <Select label="Category" value={c.category} onValueChange={v => sc(i, 'category', v)}>{['land', 'works', 'fees', 'finance', 'other'].map(k => <Option key={k} value={k} label={k}>{k}</Option>)}</Select>
        <Input label="Item" value={c.label} onChange={e => sc(i, 'label', e.target.value)} />
        <Input label="Net (£)" value={c.net} onChange={e => sc(i, 'net', e.target.value)} />
        <Input label="Non-recoverable tax (£)" value={c.tax} onChange={e => sc(i, 'tax', e.target.value)} />
        <Select label="Basis" value={c.status} onValueChange={v => sc(i, 'status', v)}>{[['firm', 'Firm'], ['estimate', 'Indicative estimate'], ['unknown', 'Unknown']].map(([k, l]) => <Option key={k} value={k} label={l}>{l}</Option>)}</Select>
        <div className="dv-check"><Checkbox label="Contingency applies" checked={!!c.eligible} onChange={e => sc(i, 'eligible', e.target.checked)} /></div>
        <Input label="Monthly phasing (£, comma-separated)" value={c.phasing} onChange={e => sc(i, 'phasing', e.target.value)} />
        {can && <Button size="sm" variant="tertiary" onClick={() => setCosts(r => r.filter((_, j) => j !== i))}>Remove</Button>}
      </fieldset>)}</div>
      {can && <Button size="sm" variant="tertiary" onClick={() => setCosts(r => [...r, { category: 'works', label: '', net: '', tax: '', eligible: false, status: 'estimate', phasing: '' }])}>Add cost line</Button>}
      <div className="dv-grid dv-gap"><Input label="Contingency (% of eligible lines)" value={cont} disabled={!can} onChange={e => setCont(e.target.value)} /><Input label="Contingency phasing (£, comma-separated, optional)" value={contPh} disabled={!can} onChange={e => setContPh(e.target.value)} /></div>
    </Section>
    <Section title="Funding sources" intro="Only committed sources with attached evidence reduce the gap." more="Indicative, expired or withdrawn funding is shown but excluded. Schedule draws by month for the cash forecast. Attach funding evidence under Summary → Evidence (type: Funding evidence) first.">
      <div className="dv-rows">{sources.map((s, i) => <fieldset key={s.id || i} className="dv-row" disabled={!can}>
        <Select label="Type" value={s.type} onValueChange={v => ss(i, 'type', v)}>{['equity', 'debt', 'grant', 'other'].map(k => <Option key={k} value={k} label={k}>{k}</Option>)}</Select>
        <Input label="Source" value={s.label} onChange={e => ss(i, 'label', e.target.value)} />
        <Input label="Amount (£)" value={s.amount} onChange={e => ss(i, 'amount', e.target.value)} />
        <Select label="Status" value={s.status} onValueChange={v => ss(i, 'status', v)}>{['committed', 'indicative', 'expired', 'withdrawn'].map(k => <Option key={k} value={k} label={k}>{k}</Option>)}</Select>
        <Select label="Evidence" placeholder="None attached" value={s.evidenceFile || ''} onValueChange={v => ss(i, 'evidenceFile', v || null)}>{[['', 'None attached'], ...files.map(f => [f.id, `${f.name} (v${f.version})`])].map(([k, l]) => <Option key={k || 'none'} value={k} label={l}>{l}</Option>)}</Select>
        <Input label="Expires on" type="date" value={s.expiresOn || ''} onChange={e => ss(i, 'expiresOn', e.target.value)} />
        <Input label="Scheduled draws (£ by month)" value={s.draws} onChange={e => ss(i, 'draws', e.target.value)} />
        <Input label="Facility limit (£, debt)" value={s.facilityLimit || ''} onChange={e => ss(i, 'facilityLimit', e.target.value)} />
        {can && <Button size="sm" variant="tertiary" onClick={() => setSources(r => r.filter((_, j) => j !== i))}>Remove</Button>}
      </fieldset>)}</div>
      {can && <Button size="sm" variant="tertiary" onClick={() => setSources(r => [...r, { type: 'equity', label: '', amount: '', status: 'indicative', evidenceFile: null, expiresOn: '', draws: '' }])}>Add funding source</Button>}
    </Section>
    <Err>{err}</Err>
    {can ? <Button onClick={submit}>Save budget</Button> : <p className="ad-muted">Your role can read the budget. Finance editors and administrators change it.</p>}
    {p.forecast.warnings.length > 0 && <Section title="Check these"><ul className="dv-warn">{p.forecast.warnings.map(w => <li key={w}>{w}</li>)}</ul></Section>}
  </>);
}

/* ---------- Forecast ---------- */
function Forecast({ p, me, save }) {
  const can = me.can.budget, scen = p.doc.scenarios;
  const [pick, setPick] = useState('base'), [edit, setEdit] = useState(null), [err, setErr] = useState('');
  const results = p.forecast.scenarios;
  const r = results[pick] || results.base;
  const toForm = s => ({ label: s.label, worksUplift: String((s.worksUpliftBp || 0) / 100), homes: String(s.homes || ''), monthlyRent: pounds(s.monthlyRent), occupancy: String((s.occupancyBp || 0) / 100), operatingCosts: pounds(s.operatingCosts) });
  const fromForm = f => ({ label: f.label, worksUpliftBp: Math.round(parseFloat(f.worksUplift || '0') * 100), homes: Number(f.homes) || 0, monthlyRent: toPence(f.monthlyRent), occupancyBp: Math.round(parseFloat(f.occupancy || '0') * 100), operatingCosts: toPence(f.operatingCosts) });
  const csv = () => {
    const lines = [['Revision', p.rev], ['Contingency %', p.doc.budget.contingencyBp / 100], [], ['Cost line', 'Category', 'Net £', 'Tax £', 'Contingency applies', 'Basis'], ...p.doc.budget.costs.map(c => [c.label, c.category, c.net / 100, c.tax / 100, c.eligible ? 'yes' : 'no', c.status]), [], ['Source', 'Type', 'Amount £', 'Status', 'Evidence'], ...p.doc.budget.sources.map(s => [s.label, s.type, s.amount / 100, s.status, s.evidenceFile ? 'attached' : 'none']), [], ['Scenario', 'Works uplift %', 'Homes', 'Monthly rent £', 'Occupancy %', 'Operating costs £'], ...Object.values(scen).filter(Boolean).map(s => [s.label, (s.worksUpliftBp || 0) / 100, s.homes, s.monthlyRent / 100, s.occupancyBp / 100, s.operatingCosts / 100])];
    const blob = new Blob([lines.map(l => l.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `assumptions-r${p.rev}.csv` }); a.click();
  };
  return (<>
    <div className="dv-cards">{Object.entries(results).map(([k, s]) => <button key={k} className={'dv-card' + (pick === k ? ' on' : '')} onClick={() => setPick(k)}>
      <b>{s.label}</b><span>Total cost {money(s.total)}</span><span>Gap {money(s.gap)}{s.surplus ? ` · surplus ${money(s.surplus)}` : ''}</span><span>Peak need {money(s.cash.peakNeed)}</span>{s.operations && <span>NOI {money(s.operations.noi)} a year</span>}</button>)}</div>
    <div className="ad-actions ad-gap">
      {can && !scen.downside && <Button size="sm" variant="secondary" onClick={() => save({ scenarios: { base: scen.base, downside: { ...scen.base, label: 'Downside', worksUpliftBp: 1000 } } })}>Copy base to a downside case (works +10%)</Button>}
      {can && <Button size="sm" variant="tertiary" onClick={() => setEdit({ key: pick, ...toForm(scen[pick] || scen.base) })}>Edit {r.label} assumptions</Button>}
      <Button size="sm" variant="tertiary" onClick={csv}>Download assumptions (CSV)</Button>
    </div>
    {edit && <form className="ad-form" onSubmit={async e => { e.preventDefault(); setErr(''); try { await save({ scenarios: { ...scen, [edit.key]: fromForm(edit) } }); setEdit(null); } catch (x) { setErr(x.message); } }}>
      <div className="dv-grid">{[['label', 'Name'], ['worksUplift', 'Works cost change (%)'], ['homes', 'Homes at stabilisation'], ['monthlyRent', 'Average rent (£ a month)'], ['occupancy', 'Occupancy (%)'], ['operatingCosts', 'Operating costs (£ a year)']].map(([k, l]) => <Input key={k} label={l} value={edit[k]} onChange={e => setEdit(x => ({ ...x, [k]: e.target.value }))} />)}</div>
      <Err>{err}</Err><div className="ad-actions"><Button size="sm" type="submit">Save scenario</Button><Button size="sm" variant="tertiary" type="button" onClick={() => setEdit(null)}>Cancel</Button></div>
    </form>}
    <Section title={`${r.label}: what the figures mean`}><ul className="dv-explain">{r.explain.map(t => <li key={t}>{t}</li>)}</ul></Section>
    {r.cash.periods.length > 0 && <Section title="Monthly cash" intro="Negative months are a timing need even if total sources cover cost." more="Closing cash = previous closing + scheduled inflows − scheduled costs.">
      <Table cols={['Month', 'Costs', 'Inflows', 'Closing balance', '']} rows={r.cash.periods.map(x => <tr key={x.period}><td>{x.period}</td><td>{money(x.cost)}</td><td>{money(x.inflow)}</td><td className={x.closing < 0 ? 'ad-late' : ''}>{x.closing < 0 ? '−' + money(-x.closing) : money(x.closing)}</td><td>{x.overFacility ? <Tag tone="warning">Above facility limit</Tag> : x.period === r.cash.peakPeriod ? <Tag tone="warning">Peak need</Tag> : ''}</td></tr>)} />
    </Section>}
    {r.operations && <Section title="Stabilised operation" intro="Before debt, tax and distributions. Not an investor payout.">
      <Table cols={['Measure', 'Value']} rows={[['Gross potential rent', money(r.operations.gross)], ['Expected rent after occupancy', money(r.operations.expected)], ['Operating costs', money(r.operations.operatingCosts)], ['Net operating income', money(r.operations.noi)]].map(([a, b]) => <tr key={a}><td>{a}</td><td>{b}</td></tr>)} />
    </Section>}
    {p.forecast.warnings.length > 0 && <Section title="Check these"><ul className="dv-warn">{p.forecast.warnings.map(w => <li key={w}>{w}</li>)}</ul></Section>}
  </>);
}

/* ---------- Timeline (list or calendar) ---------- */
function Timeline({ p }) {
  const [view, setView] = useState('list'), [owner, setOwner] = useState(''), [state, setState] = useState('');
  const ms = p.doc.milestones.filter(m => (!owner || m.owner === owner) && (!state || m.status === state));
  const today = new Date().toISOString().slice(0, 10);
  const byName = Object.fromEntries(p.doc.milestones.map(m => [m.id, m]));
  const blocked = m => m.predecessors.map(x => byName[x]).filter(x => x && x.status !== 'accepted');
  const months = [...new Set(ms.map(m => (m.start || m.end || '').slice(0, 7)).filter(Boolean))].sort();
  return (<>
    <div className="ad-filters">
      <Select label="Show as" value={view} onValueChange={setView}><Option value="list" label="List">List</Option><Option value="calendar" label="Calendar">Calendar</Option></Select>
      <Select label="Owner" placeholder="Anyone" value={owner} onValueChange={setOwner}>{[['', 'Anyone'], ...[...new Set(p.doc.milestones.map(m => m.owner).filter(Boolean))].map(o => [o, o])].map(([k, l]) => <Option key={k || 'any'} value={k} label={l}>{l}</Option>)}</Select>
      <Select label="Evidence state" placeholder="Any" value={state} onValueChange={setState}>{[['', 'Any'], ['planned', 'Planned'], ['submitted', 'Submitted'], ['accepted', 'Accepted'], ['returned', 'Returned'], ['reopened', 'Reopened']].map(([k, l]) => <Option key={k || 'any'} value={k} label={l}>{l}</Option>)}</Select>
    </div>
    <p className="ad-muted">Target start {date(p.doc.dates.start)} · target completion {date(p.doc.dates.completion)}</p>
    {view === 'list' ? <Table cols={['Milestone', 'Owner', 'Planned', 'Baseline', 'Evidence', 'Notes']} empty="No milestones yet." rows={ms.map(m => <tr key={m.id}>
      <td><b>{m.name}</b></td><td>{m.owner || '—'}</td><td className={m.end && m.end < today && m.status !== 'accepted' ? 'ad-late' : ''}>{m.start || '—'} → {m.end || '—'}{m.end && m.end < today && m.status !== 'accepted' ? ' · overdue' : ''}</td>
      <td className="ad-muted">{m.baseline ? `${m.baseline.start} → ${m.baseline.end}` : '—'}</td><td>{m.status}</td>
      <td>{blocked(m).length > 0 && <span className="ad-why">Blocked by {blocked(m).map(x => x.name).join(', ')}</span>}{m.flagged && <div className="ad-late">{m.flagged}</div>}</td></tr>)} />
      : <div className="dv-cal">{months.length ? months.map(mo => <div key={mo} className="dv-month"><h3>{new Date(mo + '-01').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h3>{ms.filter(m => (m.start || m.end || '').startsWith(mo)).map(m => <div key={m.id} className="dv-cal-item"><b>{m.name}</b> <span className="ad-muted">{m.start} → {m.end} · {m.status}</span></div>)}</div>) : <p className="ad-muted">No dated milestones yet.</p>}</div>}
  </>);
}

/* ---------- Milestones ---------- */
function Milestones({ p, me, save, reload }) {
  const can = me.can.programme;
  const [rows, setRows] = useState(p.doc.milestones.map(m => ({ ...m, budget: pounds(m.budget) }))), [err, setErr] = useState(''), [act, setAct] = useState(null), [files, setFiles] = useState([]), [msg, setMsg] = useState('');
  useEffect(() => { api('GET', `/api/v1/dev/files?project=${p.id}`).then(f => setFiles(f.filter(x => x.status === 'current'))).catch(() => {}); }, [p.rev]);
  const set = (i, k, v) => setRows(r => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const call = async (path, body, text) => { setErr(''); setMsg(''); try { await api('POST', `/api/v1/dev/projects/${p.id}/milestones/${path}`, body); setAct(null); setMsg(text); reload(); } catch (x) { setErr(x.message); } };
  return (<>
    <p className="ad-muted">Completion needs an independent reviewer and never releases money.</p>
    <More>Each milestone has an accountable person, dates, budget and evidence criteria. Dependencies cannot loop. Moving dates keeps the original baseline.</More>
    <div className="dv-rows">{rows.map((m, i) => <fieldset key={m.id || i} className="dv-row" disabled={!can}>
      <Input label="Milestone" value={m.name} onChange={e => set(i, 'name', e.target.value)} />
      <Input label="Accountable person" value={m.owner} onChange={e => set(i, 'owner', e.target.value)} />
      <Input label="Start" type="date" value={m.start} onChange={e => set(i, 'start', e.target.value)} />
      <Input label="End" type="date" value={m.end} onChange={e => set(i, 'end', e.target.value)} />
      <Input label="Budget allocation (£)" value={m.budget} onChange={e => set(i, 'budget', e.target.value)} />
      <Input label="Evidence criteria" value={m.criteria} onChange={e => set(i, 'criteria', e.target.value)} />
      <fieldset className="ad-roles"><legend>Depends on</legend>{rows.filter((_, j) => j !== i && rows[j].id).map(o => <Checkbox key={o.id} label={o.name || 'Unnamed'} checked={(m.predecessors || []).includes(o.id)} onChange={e => set(i, 'predecessors', e.target.checked ? [...(m.predecessors || []), o.id] : (m.predecessors || []).filter(x => x !== o.id))} />)}</fieldset>
      <div className="dv-ms-state"><Tag tone={m.status === 'accepted' ? 'success' : m.status === 'returned' || m.status === 'reopened' ? 'warning' : m.status === 'submitted' ? 'info' : 'neutral'}>{m.status || 'new'}</Tag>{m.flagged && <span className="ad-late"> {m.flagged}</span>}</div>
    </fieldset>)}</div>
    <Err>{err}</Err><Ok>{msg}</Ok>
    {can && <div className="ad-actions ad-gap"><Button size="sm" variant="tertiary" onClick={() => setRows(r => [...r, { name: '', owner: '', start: '', end: '', budget: '', criteria: '', predecessors: [] }])}>Add milestone</Button>
      <Button size="sm" onClick={async () => { setErr(''); try { await save({ milestones: rows.map(m => ({ ...m, budget: toPence(m.budget) })) }); } catch (x) { setErr(x.message); } }}>Save programme</Button></div>}
    <Section title="Progress and review">
      <Table cols={['Milestone', 'State', 'Latest evidence', 'Reviews', '']} empty="Save milestones first." rows={p.doc.milestones.map(m => <tr key={m.id}>
        <td><b>{m.name}</b><div className="ad-muted">{m.criteria}</div></td><td>{m.status}</td><td>{m.evidence.length ? `${when(m.evidence[m.evidence.length - 1].at)}${m.evidence[m.evidence.length - 1].note ? ': ' + m.evidence[m.evidence.length - 1].note : ''}` : '—'}</td>
        <td className="ad-muted">{m.reviews.map((r, i) => <div key={i}>{r.decision}: {r.reason}</div>)}</td>
        <td>{act?.id === m.id ? (act.kind === 'evidence'
          ? <ReasonForm label="Note (what this shows)" fields={[{ name: 'fileId', label: 'Evidence file', options: files.map(f => [f.id, `${f.name} (v${f.version})`]) }]} submitLabel="Submit evidence" onCancel={() => setAct(null)} onSubmit={v => call(`${m.id}/evidence`, { fileId: v.fileId || files[0]?.id, note: v.reason }, 'Evidence submitted for independent review.')} />
          : <ReasonForm label="Reason" submitLabel={act.kind === 'reopen' ? 'Reopen' : act.kind === 'accepted' ? 'Accept' : 'Return'} onCancel={() => setAct(null)} onSubmit={v => call(`${m.id}/${act.kind === 'reopen' ? 'reopen' : 'review'}`, { decision: act.kind, reason: v.reason }, 'Recorded.')} />)
          : <div className="ad-row-actions">
            {me.can.evidence && ['planned', 'returned', 'reopened'].includes(m.status) && <Button size="sm" variant="tertiary" onClick={() => setAct({ id: m.id, kind: 'evidence' })}>Submit evidence</Button>}
            {me.can.review && m.status === 'submitted' && <><Button size="sm" variant="secondary" onClick={() => setAct({ id: m.id, kind: 'accepted' })}>Accept</Button><Button size="sm" variant="tertiary" onClick={() => setAct({ id: m.id, kind: 'returned' })}>Return</Button></>}
            {me.can.review && m.status === 'accepted' && <Button size="sm" variant="tertiary" onClick={() => setAct({ id: m.id, kind: 'reopen' })}>Reopen</Button>}
          </div>}</td></tr>)} />
    </Section>
  </>);
}

/* ---------- Proposal ---------- */
function Proposal({ p, me, reload, go }) {
  const [packs, setPacks] = useState(null), [team, setTeam] = useState([]), [err, setErr] = useState(''), [msg, setMsg] = useState(''), [form, setForm] = useState(null), [preview, setPreview] = useState(null);
  const load = () => api('GET', `/api/v1/dev/packs?project=${p.id}`).then(setPacks).catch(e => setErr(e.message));
  useEffect(() => { load(); if (me.can.grants) api('GET', '/api/v1/dev/team').then(t => setTeam(t.members.filter(m => m.status === 'active'))).catch(() => {}); }, [p.rev]);
  const call = async (fn, text) => { setErr(''); setMsg(''); try { await fn(); setMsg(text); setForm(null); load(); reload(); } catch (x) { setErr(x.message); } };
  const tabOf = f => (f.startsWith('budget') ? 'budget' : 'summary');
  return (<>
    <Section title="Review readiness" intro="Readiness means the pack is complete for review. It conveys no investment endorsement.">
      {p.eligibility.blockers.length ? <ul className="dv-blockers">{p.eligibility.blockers.map(b => <li key={b.text}><a href="#" onClick={e => { e.preventDefault(); go(tabOf(b.field)); }}>{b.text}</a></li>)}</ul> : <p className="ad-ok">Everything required for review is in place.</p>}
      <div className="ad-actions">
        {me.can.details && ['draft', 'changes'].includes(p.status) && <Button size="sm" disabled={!p.eligibility.ready} onClick={() => call(() => api('POST', `/api/v1/dev/projects/${p.id}/submit`), 'Submitted for review.')}>Submit for review</Button>}
        {!p.eligibility.ready && ['draft', 'changes'].includes(p.status) && <span className="ad-why">Complete the items above to submit.</span>}
        {me.can.review && p.status === 'review' && (form === 'review' ? <ReasonForm label="Reason or questions" fields={[{ name: 'decision', label: 'Decision', value: 'reviewed', options: [['reviewed', 'Reviewed: complete'], ['changes', 'Return with changes']] }]} submitLabel="Record review" onCancel={() => setForm(null)} onSubmit={v => call(() => api('POST', `/api/v1/dev/projects/${p.id}/review`, { decision: v.decision || 'reviewed', reason: v.reason }), 'Review recorded.')} />
          : <Button size="sm" variant="secondary" onClick={() => setForm('review')}>Review this project</Button>)}
        {me.can.programme && p.status === 'reviewed' && <Button size="sm" variant="tertiary" onClick={() => call(() => api('POST', `/api/v1/dev/projects/${p.id}/construction`), 'Construction started.')}>Start construction</Button>}
      </div>
    </Section>
    <Section title="Snapshots" intro="A snapshot freezes this revision. Internal notes are left out." more="It holds the scope, site, team, evidence index, costs, sources, gap, risks, scenarios, dates and assumptions. Incomplete snapshots are marked Draft."
      actions={me.can.packs && <Button size="sm" onClick={() => call(() => api('POST', `/api/v1/dev/projects/${p.id}/packs`), 'Snapshot prepared.')}>Prepare snapshot of revision {p.rev}</Button>}>
      <Err>{err}</Err><Ok>{msg}</Ok>
      {!packs && !err && <Loading label="snapshots"><AdSkTable cols={['Snapshot', 'Status', 'Prepared', 'Review', 'Sharing', '']} rows={2} /></Loading>}
      {packs && <Table cols={['Snapshot', 'Status', 'Prepared', 'Review', 'Sharing', '']} empty="No snapshots yet." rows={packs.map(k => <tr key={k.id}>
        <td>r{k.rev} · {k.digest}{k.draft && <Tag tone="warning">Draft</Tag>}</td>
        <td><Tag tone={k.status === 'approved' ? 'success' : k.status === 'superseded' ? 'neutral' : k.status === 'returned' ? 'warning' : 'info'}>{k.status}</Tag>{k.supersededReason && <div className="ad-why">{k.supersededReason}</div>}</td>
        <td>{when(k.at)} · {k.by}</td><td>{k.reviewer ? <>{k.reviewer}<div className="ad-muted">{k.note}</div></> : '—'}</td>
        <td>{k.grants.map(g => <div key={g.id} className={g.live ? '' : 'ad-muted'}>{g.to}: {g.action} {g.live ? `until ${when(g.expires)}` : g.revoked || 'expired'} {g.live && me.can.grants && <a href="#" onClick={e => { e.preventDefault(); call(() => api('POST', `/api/v1/dev/grants/${g.id}/revoke`), 'Access revoked.'); }}>Revoke</a>}</div>)}</td>
        <td className="ad-row-actions">
          <Button size="sm" variant="tertiary" onClick={() => api('GET', `/api/v1/dev/packs/${k.id}`).then(setPreview).catch(x => setErr(x.message))}>Preview</Button>
          {k.status === 'approved' && <a className="ad-link" href={`/api/v1/dev/packs/${k.id}/export`}>Export</a>}
          {me.can.review && k.status === 'prepared' && (form === 'pack:' + k.id ? <ReasonForm label="Your questions or reason" fields={[{ name: 'decision', label: 'Decision', value: 'approved', options: [['approved', 'Approve this snapshot'], ['returned', 'Return with questions']] }]} submitLabel="Record" onCancel={() => setForm(null)} onSubmit={v => call(() => api('POST', `/api/v1/dev/packs/${k.id}/review`, { decision: v.decision || 'approved', note: v.reason }), 'Review recorded.')} />
            : <Button size="sm" variant="secondary" onClick={() => setForm('pack:' + k.id)}>Review</Button>)}
          {me.can.grants && k.status === 'approved' && (form === 'grant:' + k.id ? <ReasonForm label="" fields={[{ name: 'userId', label: 'Named recipient', options: team.map(m => [m.userId, `${m.name} (${m.roleLabel})`]) }, { name: 'action', label: 'Access', value: 'view', options: [['view', 'View'], ['export', 'View and export']] }, { name: 'days', label: 'Days', value: '7', options: [['1', '1 day'], ['7', '7 days'], ['30', '30 days']] }]} submitLabel="Share" onCancel={() => setForm(null)} onSubmit={v => call(() => api('POST', `/api/v1/dev/packs/${k.id}/grants`, { userId: v.userId || team[0]?.userId, action: v.action || 'view', days: Number(v.days || 7) }), 'Shared. Access is checked on every open and ends automatically.')} />
            : <Button size="sm" variant="tertiary" onClick={() => setForm('grant:' + k.id)}>Share</Button>)}
        </td></tr>)} />}
    </Section>
    {preview && <Section title={`Preview: snapshot r${preview.rev}`} intro={`Exactly what the pack contains. ${preview.payload.disclaimer}`} actions={<Button size="sm" variant="tertiary" onClick={() => setPreview(null)}>Close preview</Button>}>
      {preview.draft && <p className="ad-err">Draft: {preview.payload.openItems.join(' ')}</p>}
      <Table cols={['Scenario', 'Total cost', 'Committed', 'Gap', 'Peak need', 'NOI']} rows={Object.values(preview.payload.results).map(r => <tr key={r.label}><td>{r.label}</td><td>{money(r.total)}</td><td>{money(r.committed)}</td><td>{money(r.gap)}</td><td>{money(r.cash.peakNeed)}</td><td>{r.operations ? money(r.operations.noi) : '—'}</td></tr>)} />
      <h3>Evidence index</h3>
      <Table cols={['Document', 'Name', 'Version', 'Expires']} rows={preview.payload.evidenceIndex.map((f, i) => <tr key={i}><td>{f.kind}</td><td>{f.name}</td><td>v{f.version}</td><td>{f.expiresOn || '—'}</td></tr>)} />
    </Section>}
  </>);
}
