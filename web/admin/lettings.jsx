// Staff Lettings workspace (docs/lettings/PLAN.md). In 'applications' mode (release batch 2) only cases, challenges,
// aggregate counts and the retention settings are shown. In 'full' (demo) mode, everything below. Exceptions first: cases, statutory dates, checks to
// review, challenges for an independent reviewer, holding deposit resolutions, deposit protection and move-in problems.
// Statutory dates are shown as they are; waiting on a case never moves them. Nothing here decides for a landlord.
import { useState } from 'react';
import { StaffTable } from './table.jsx';
import { Button } from '@nokgridcore/ui/button';
import { api, when, date, gbp, useLoad, Err, Ok, Tag, ReasonForm, CaseList, Tiles, Wait, AdSkTiles, AdSkSection, CASE_COLS, CASE_WIDTHS, AdSkTable } from './shared.jsx';

const Section = ({ title, intro, children, actions }) => (
  <section className="ad-section">
    <div className="ad-section-head"><div><h2>{title}</h2>{intro && <p className="ad-muted">{intro}</p>}</div>{actions}</div>
    {children}
  </section>
);
const Table = ({ cols, rows, empty = 'Nothing to show.' }) => <StaffTable cols={cols} rows={rows} empty={empty} />;
const CAT = { identity: 'Identity', right_to_rent: 'Right to rent', income: 'Income', credit: 'Credit', rental_history: 'Rental history' };
const days = d => (d ? Math.round((Date.parse(d) - Date.parse(new Date().toISOString().slice(0, 10))) / 864e5) : null);
const Due = ({ d }) => { const n = days(d); return d ? <span className={n !== null && n <= 2 ? 'ad-late' : ''}>{date(d)}{n !== null ? ` (${n < 0 ? `${-n} days ago` : n === 0 ? 'today' : `in ${n} days`})` : ''}</span> : '—'; };

export function Lettings({ me }) {
  const q = useLoad('/api/v1/ops/lettings'), { data: d, err, load } = q;
  const [form, setForm] = useState(null), [msg, setMsg] = useState(''), [e2, setE2] = useState(''), [k, setK] = useState(0);
  const done = async (fn, text) => { setE2(''); setMsg(''); try { await fn(); setForm(null); setMsg(text); load(); setK(x => x + 1); } catch (x) { setE2(x.message); } };
  // Release batch 2 (viewings and applications only): cases, challenges, aggregate counts and the retention settings.
  // No applicant list.
  if (d?.mode === 'applications') return (<>
    <p className="ad-test" role="note"><b>Viewings and applications only.</b> {d.notice}</p>
    <Err>{err || e2}</Err><Ok>{msg}</Ok>
    <Tiles items={[[d.cases.length, 'Open Lettings cases', d.cases.some(c => c.priority === 'P0')], [d.challenges.length, 'Challenges open', d.challenges.length > 0]]} />
    <Section title="Lettings cases" intro="Claim a case before working it.">
      <CaseList key={k} me={me} filters={{ team: 'lettings' }} empty="No open Lettings cases." />
    </Section>
    <Section title="Challenges" intro="Independent review of a landlord's decision. Upheld sends the application back to the landlord to decide again. Never decide for the landlord.">
      <Table cols={['Opened', 'What the applicant says', '']} empty="No challenges open."
        rows={d.challenges.map(c => <tr key={c.id}><td>{when(c.createdAt)}</td><td>{c.text}</td>
          <td>{form === 'chl' + c.id
            ? <ReasonForm label="Outcome explained for the applicant" submitLabel="Record outcome" onCancel={() => setForm(null)} fields={[{ name: 'outcome', label: 'Outcome', value: 'upheld', options: [['upheld', 'Upheld: landlord reviews again'], ['not_upheld', 'Not upheld']] }]}
              onSubmit={v => done(() => api('POST', `/api/v1/ops/lettings/challenges/${c.id}/review`, { outcome: v.outcome || 'upheld', note: v.reason }), 'Challenge outcome recorded.')} />
            : <Button size="sm" variant="secondary" onClick={() => setForm('chl' + c.id)}>Review</Button>}</td></tr>)} />
    </Section>
    <Section title="Funnel (aggregate, groups under 10 suppressed)">
      <Table cols={['Stage', 'Count']} rows={Object.entries(d.funnel).map(([k2, v]) => <tr key={k2}><td>{k2.replace(/([A-Z])/g, ' $1').toLowerCase()}</td><td>{v}</td></tr>)} />
    </Section>
    <Section title="Applicant data retention" intro={d.retention?.note}>
      <p className="ad-muted">{d.retention?.approved ? 'Approved: the daily job applies these periods.' : 'Proposed, waiting for the Founder’s approval: nothing is deleted automatically yet.'}</p>
      <Table cols={['Rule', 'Period']} rows={Object.entries(d.retention?.periods || {}).map(([k2, v]) => <tr key={k2}><td>{k2.replace(/([A-Z])/g, ' $1').toLowerCase()}</td><td>{v}</td></tr>)} />
    </Section>
  </>);
  return (<>
    <p className="ad-test" role="note"><b>Test mode.</b> {(d?.testMode || 'Fictional data only.').replace(/^Test mode: /, '')} Statutory dates are calendar dates in London time; staff targets and waiting never move them.</p>
    <Err>{err || e2}</Err><Ok>{msg}</Ok>
    <Wait q={q} label="lettings"><AdSkTiles n={4} /><AdSkSection title="Lettings cases" intro><AdSkTable cols={CASE_COLS} rows={2} widths={CASE_WIDTHS} /></AdSkSection></Wait>
    {d && <>
      <Tiles items={[
        [d.cases.length, 'Open Lettings cases', d.cases.some(c => c.priority === 'P0')],
        [d.checks.length, 'Checks to review'],
        [d.challenges.length, 'Challenges open', d.challenges.length > 0],
        [d.resolutions.length, 'Holding deposits to resolve', d.resolutions.some(r => days(r.due) <= 2)],
        [d.payments.unknown + d.payments.quarantined + d.payments.isolated + d.payments.failedRefunds + (d.payments.unknownRefunds || 0) + (d.payments.overCapRefunds || 0), 'Payment exceptions', d.payments.quarantined + d.payments.isolated + d.payments.failedRefunds + (d.payments.unknownRefunds || 0) + (d.payments.overCapRefunds || 0) > 0],
        [gbp(d.journalBalanced.total), 'Lettings journal difference', d.journalBalanced.total !== 0, d.journalBalanced.total === 0 ? 'Balanced: debits equal credits' : 'Out of balance: check the journal'],
      ]} />
      <Section title="Lettings cases" intro="Claim a case before working it. Deadlines shown on the related record are statutory and are never paused."
        actions={<Button size="sm" variant="secondary" onClick={() => done(() => api('POST', '/api/v1/ops/lettings/sweep'), 'Deadlines checked and provider events reconciled.')}>Check deadlines now</Button>}>
        <CaseList key={k} me={me} filters={{ team: 'lettings' }} empty="No open Lettings cases." />
      </Section>
      <Section title="Holding deposits: statutory dates" intro="Agreement deadline: 15th day from receipt unless both sides agreed another date in writing.">
        <Table cols={['Amount', 'Received', 'Agreement deadline', 'Reservation', 'Application']} empty="No holding deposits held."
          rows={d.deadlines.map(r => <tr key={r.id}><td>{gbp(r.amountPence)}</td><td>{date(r.receivedDate)}</td><td><Due d={r.deadline} /></td><td>{r.status.replace('_', ' ')}</td><td>{r.applicationStatus?.replace('_', ' ')}</td></tr>)} />
      </Section>
      <Section title="Holding deposit resolutions" intro="Refund is the default. Keeping a deposit needs a lawful ground, written reasons, and a second authorised person (Approvals) before the refund date.">
        <Table cols={['Type', 'Amount', 'Trigger', 'Refund due', 'State', '']} empty="Nothing to resolve."
          rows={d.resolutions.map(r => <tr key={r.id}><td>{r.type}{r.retention && <div className="ad-muted">Retention asked: {r.retention.ground.replace(/_/g, ' ')}. “{r.retention.reasons}”</div>}</td><td>{gbp(r.amountPence)}</td><td>{r.trigger.replace(/_/g, ' ')} · {date(r.triggerDate)}</td><td><Due d={r.due} /></td><td>{r.status}</td>
            <td className="ad-row-actions">
              {['due', 'failed'].includes(r.status) && <Button size="sm" onClick={() => done(() => api('POST', `/api/v1/ops/lettings/resolutions/${r.id}/refund`), r.status === 'failed' ? 'Replacement requested. A different finance team member approves it under Approvals.' : 'Refund started (sandbox). It shows as returned only when confirmed.')}>{r.status === 'failed' ? 'Request replacement' : 'Refund'}</Button>}
              {r.status === 'proposed' && (form === 'ret' + r.id
                ? <ReasonForm label="Legal review note (ground, evidence, written reasons checked)" submitLabel="Ask a second person to approve" onCancel={() => setForm(null)} onSubmit={v => done(() => api('POST', `/api/v1/ops/lettings/resolutions/${r.id}/retention-approval`, { reason: v.reason }), 'Approval requested. A different authorised person approves it under Approvals.')} />
                : <><Button size="sm" variant="secondary" onClick={() => setForm('ret' + r.id)}>Review retention</Button><Button size="sm" variant="tertiary" onClick={() => done(() => api('POST', `/api/v1/ops/lettings/resolutions/${r.id}/retention-refuse`), 'Retention refused: refund stands.')}>Refuse: refund</Button></>)}
            </td></tr>)} />
      </Section>
      <Section title="Refund controls (D-0007, D-0008)" intro="A replacement refund after a failure, and a bank transfer to the tenant, each need a second finance team member (Approvals). Bank transfers go only to a UK account in the tenant's own name, confirmed on contact details held before the failure, and show as returned only after a statement match. Bank details are shown as the last four digits only.">
        <Table cols={['Waiting for approval', 'Refund due', 'Requested by', '']} empty="No refund approvals waiting."
          rows={(d.refundApprovals || []).map(a => <tr key={a.actionId}><td>{a.kind === 'lettings_refund_replacement' ? 'Replacement on the original payment' : 'Bank transfer to the tenant'}</td><td><Due d={a.due} /></td><td>{a.requestedBy}</td><td className="ad-muted">Decide under Approvals</td></tr>)} />
        <Table cols={['Tenant bank details', 'Checks', 'State', '']} empty="No bank details to verify."
          rows={(d.payees || []).map(p => <tr key={p.id}><td>Account ending {p.accountEnding}{p.contactChanged && <div className="ad-late">Contact details changed since the failure: two channels needed</div>}</td><td>{p.checks}</td><td>{p.status}</td>
            <td className="ad-row-actions">{p.status === 'submitted' && <><Button size="sm" variant="secondary" onClick={() => done(() => api('POST', `/api/v1/ops/lettings/payees/${p.id}/verify`, { channel: 'email' }), 'Checked by email on record (sandbox).')}>Confirmed by email on record</Button><Button size="sm" variant="secondary" onClick={() => done(() => api('POST', `/api/v1/ops/lettings/payees/${p.id}/verify`, { channel: 'phone' }), 'Checked by phone on record (sandbox).')}>Confirmed by phone on record</Button><Button size="sm" variant="tertiary" onClick={() => done(() => api('POST', `/api/v1/ops/lettings/payees/${p.id}/verify`, { channel: 'email', scenario: 'not_confirmed' }), 'Not confirmed: nothing will be sent.')}>Tenant did not confirm</Button></>}
              {p.status === 'verified' && p.verifiedByYou && <Button size="sm" onClick={() => done(() => api('POST', `/api/v1/ops/lettings/resolutions/${p.resolutionId}/bank-transfer`, {}), 'Transfer prepared. A second finance team member approves it under Approvals.')}>Prepare transfer</Button>}</td></tr>)} />
        <Table cols={['Bank transfers sent', 'Amount', '']} empty="No transfers waiting for a statement match."
          rows={(d.transfers || []).map(t => <tr key={t.id}><td>Account ending {t.accountEnding}</td><td>{gbp(t.amountPence)}</td>
            <td className="ad-row-actions">{form === 'stm' + t.id
              ? <ReasonForm label="" fields={[{ name: 'statementRef', label: 'Bank statement line reference' }]} submitLabel="Match statement" onCancel={() => setForm(null)} onSubmit={v => done(() => api('POST', `/api/v1/ops/lettings/refunds/${t.id}/statement-match`, { statementRef: v.statementRef }), 'Statement matched.')} />
              : <>{['paid', 'returned'].map(o2 => <Button key={o2} size="sm" variant={o2 === 'paid' ? 'secondary' : 'tertiary'} onClick={async () => { setE2(''); try { const r = await api('POST', `/api/v1/ops/lettings/sandbox/transfers/${t.id}`, { outcome: o2 }); setMsg(`Sandbox: the bank ${o2} it. Statement line ${r.statementRef}.`); } catch (x) { setE2(x.message); } }}>Sandbox: {o2}</Button>)}<Button size="sm" onClick={() => setForm('stm' + t.id)}>Match statement</Button></>}</td></tr>)} />
      </Section>
      <Section title="Checks to review" intro="Record a result only from permitted evidence. Unavailable is never adverse. Income: verified gross amounts in pence with a dedupe group, so the same salary is counted once.">
        <Table cols={['Check', 'Who', 'Status', 'Waiting', '']} empty="No checks waiting."
          rows={d.checks.map(c => <tr key={c.id}><td>{CAT[c.category] || c.category}</td><td>{c.role.replace('_', ' ')}</td><td><Tag tone={c.status === 'disputed' ? 'warning' : 'info'}>{c.status.replace('_', ' ')}</Tag></td><td>{Math.round(c.age / 36e5)} h</td>
            <td>{form === 'chk' + c.id
              ? <ReasonForm label="Evidence reviewed and reason" submitLabel="Record result" onCancel={() => setForm(null)}
                fields={[{ name: 'status', label: 'Result', value: 'verified', options: [['verified', 'Verified'], ['action_required', 'Action needed from the applicant'], ['unavailable', 'Unavailable (not adverse)'], ['not_applicable', 'Not applicable']] },
                  ...(c.category === 'income' ? [{ name: 'amount', label: 'Verified gross annual income (£)', type: 'number' }, { name: 'group', label: 'Dedupe group (e.g. salary)' }] : []),
                  ...(c.category === 'credit' ? [{ name: 'finding', label: 'Finding', value: 'none', options: [['none', 'No material findings'], ['material', 'A verified, material finding']] }] : [])]}
                onSubmit={v => done(() => api('POST', `/api/v1/ops/lettings/checks/${c.id}/review`, { status: v.status || 'verified', reason: v.reason, finding: v.finding, facts: c.category === 'income' && v.amount ? [{ amount: Math.round(Number(v.amount) * 100), period: 'annual', dedupeGroup: v.group || 'salary' }] : undefined }), 'Result recorded; the report was rebuilt.')} />
              : <Button size="sm" variant="secondary" onClick={() => setForm('chk' + c.id)}>Review</Button>}</td></tr>)} />
      </Section>
      <Section title="Challenges" intro="Independent review: you can't decide a challenge on an application whose checks you reviewed. Upheld sends it back to the landlord on a fresh report.">
        <Table cols={['Opened', 'What the applicant says', '']} empty="No challenges open."
          rows={d.challenges.map(c => <tr key={c.id}><td>{when(c.createdAt)}</td><td>{c.text}</td>
            <td>{form === 'chl' + c.id
              ? <ReasonForm label="Outcome explained for the applicant" submitLabel="Record outcome" onCancel={() => setForm(null)} fields={[{ name: 'outcome', label: 'Outcome', value: 'upheld', options: [['upheld', 'Upheld: landlord reviews again'], ['not_upheld', 'Not upheld']] }]}
                onSubmit={v => done(() => api('POST', `/api/v1/ops/lettings/challenges/${c.id}/review`, { outcome: v.outcome || 'upheld', note: v.reason }), 'Challenge outcome recorded.')} />
              : <Button size="sm" variant="secondary" onClick={() => setForm('chl' + c.id)}>Review</Button>}</td></tr>)} />
      </Section>
      <Section title="Deposit protection" intro="Due 30 days from receipt (shown conservatively as receipt + 29 days). The task stays open until scheme proof and prescribed information are recorded.">
        <Table cols={['Amount', 'Received', 'Due', 'Status']} empty="Nothing outstanding."
          rows={d.protection.map(p => <tr key={p.tenancyId}><td>{gbp(p.amountPence)}</td><td>{date(p.receiptDate)}</td><td><Due d={p.due} /></td><td>{p.status.replace('_', ' ')}</td></tr>)} />
      </Section>
      <Section title="Move-in and handover" intro="Legal start and key handover are separate. A problem is an urgent case for a person; nothing locks anyone out.">
        <Table cols={['Legal start', 'Appointment', 'Status', 'Problems']} empty="No move-ins in progress."
          rows={d.moveIns.map(m => <tr key={m.tenancyId}><td>{date(m.legalStart)}</td><td>{m.scheduledAt ? m.scheduledAt.replace('T', ' ') : '—'}</td><td>{m.status.replace('_', ' ')}</td><td>{m.problems ? <span className="ad-late">{m.problems}</span> : 0}</td></tr>)} />
      </Section>
      <Section title="Payments (sandbox) and advisory AI">
        <Tiles items={[[d.payments.unknown, 'Outcome unknown'], [d.payments.quarantined, 'Quarantined events', d.payments.quarantined > 0], [d.payments.isolated, 'Late money kept apart', d.payments.isolated > 0], [d.payments.failedRefunds, 'Failed refunds', d.payments.failedRefunds > 0], [d.payments.unknownRefunds || 0, 'Refunds outcome unknown', d.payments.unknownRefunds > 0], [d.payments.overCapRefunds || 0, 'Refunds over the cap', d.payments.overCapRefunds > 0],
          [d.ai.invalid, 'Advice hidden (failed checks)']]} />
        <p className="ad-muted">Advisory AI is {d.ai.switchOn ? 'on (stub)' : 'off'}. Prompt {d.ai.promptVersion}, model {d.ai.modelVersion}. Switch it under Controls (two people to switch on). Advice never decides and is hidden if it fails validation.</p>
      </Section>
      <Section title="Funnel (aggregate, groups under 10 suppressed)">
        <Table cols={['Stage', 'Count']} rows={Object.entries(d.funnel).map(([k2, v]) => <tr key={k2}><td>{k2.replace(/([A-Z])/g, ' $1').toLowerCase()}</td><td>{v}</td></tr>)} />
      </Section>
    </>}
  </>);
}
