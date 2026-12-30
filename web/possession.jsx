// Possession: Ground 8 review through to return of the property. Every step is recorded, never performed.
import { Chip } from '@nokgridcore/ui/chip';
import { Checkbox } from '@nokgridcore/ui/checkbox';
import {
  T0, gbp, fD, fT, bal, g8, legalBlocks, curDraft, approvedNow, expiry, enfReady, legalStage, canFile,
  enfSteps, enfLive, enfChecksOK, noticeText, claimText, enfText, finalStatement,
  insuranceView,
} from '../src/shared/domain.js';
import { api, tPath } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Gate, Banner, Log, Details, Draft, KeyVals } from './ui.jsx';

const SERVICE = [['hand delivery', 'Hand delivery'], ['first class post', 'First class post'], ['email (agreed in writing)', 'Email (agreed in writing)']];
const OUTCOMES = [['outright', 'Outright possession order'], ['suspended', 'Suspended possession order'], ['adjourned', 'Adjourned'], ['dismissed', 'Dismissed'], ['withdrawn', 'Withdrawn or settled']];
const CHECKS = [['ck_enf', 'Order is enforceable and the deadline has passed'], ['ck_occ', 'Tenant is still in occupation'], ['ck_nostay', 'No stay or appeal affects enforcement']];
const Bad = ({ children }) => <span className="bad">{children}</span>;
// A stage that can't be used yet starts folded to its title; its legal text stays inside, one click away, and it opens
// as a normal panel once it is reached (Founder, 30 Dec 2026: only what the landlord needs to act now).
const Stage = ({ off, ...p }) => <Panel {...p} off={off} collapsible={!!off} closed={!!off} />;

export function Possession({ t }) {
  const { act, run, openDialog, toast, S } = useApp();
  const L = t.legal, g = g8(t), blocks = legalBlocks(t), nd = curDraft(t, 'notice'), cd = curDraft(t, 'claim'), exp = expiry(t), o = L.outcome, E = L.enf || {};
  const held = !!t.pause;

  // Legal milestones carry the stage the user was looking at, so a stale screen cannot move the case.
  const legal = (type, data = {}) => api('POST', tPath(t, '/events'), { type, prior: legalStage(t), ...data });
  const event = (title, fields, type, map = v => v, ok, okLabel) => openDialog({ title, fields, ok: okLabel, submit: v => run(() => legal(type, map(v)), ok) });
  const quick = (type, data, ok) => act(() => legal(type, data), ok);

  // If the landlord's legal expenses cover needs the insurer to approve a solicitor first, say so here.
  const iv = t.insurance ? insuranceView(t) : null;
  const needsCover = !!(iv?.legalPolicy?.legalApproval && !iv.claim?.approvals?.legal);
  const reviewer = () => openDialog({
    title: 'Assign a qualified reviewer',
    intro: needsCover ? <Gate tone="wait" title="Insurer approval needed">{iv.legalPolicy.provider} must approve a solicitor before legal costs are covered. Record their approval on the Insurance tab, or go ahead without cover.</Gate> : null,
    fields: [{ name: 'name', label: 'Name', value: L.reviewer?.name || '', required: true }, { name: 'role', label: 'Role', value: L.reviewer?.role || 'Housing solicitor', required: true },
      ...(needsCover ? [{ name: 'withoutCover', label: 'Go ahead without the insurer’s approval. Legal costs may not be covered.', type: 'checkbox' }] : [])],
    extra: () => <Note>Only a qualified reviewer can clear drafts for external use. Access is time-limited to this case.</Note>,
    submit: v => run(() => api('PUT', tPath(t, '/legal/reviewer'), v)),
  });
  const exclusion = () => openDialog({
    title: 'Benefit delay exclusion',
    intro: <p>Rent unpaid only because of a qualifying delay in a benefit payment does not count towards Ground 8.</p>,
    fields: [{ name: 'amount', label: 'Amount confirmed as attributable (£)', type: 'number', value: L.excl?.amt ? String(L.excl.amt / 100) : '', attrs: { min: 0, step: '0.01' } }, { name: 'evidence', label: 'Evidence', value: L.excl?.ev || '' }],
    submit: v => run(() => api('PUT', tPath(t, '/legal/exclusion'), v)),
  });
  const draft = kind => act(() => api('POST', tPath(t, '/drafts'), { kind }));

  const fileOK = canFile(t);
  const route = E.route || 'county', steps = enfSteps(route), stepsDone = steps.every(([k]) => E[k]), ckOK = enfChecksOK(E), live = enfLive(t);
  const nextStep = steps.findIndex(([k]) => !E[k]);

  return (
    <>
      <Banner tone="info">Possession is a last resort and runs only through authorised people. RentWatch prepares working notes and records dated external evidence. It never serves notices, files claims or carries out evictions, and there is no bulk action. A tenant can settle or surrender at any stage.</Banner>

      <Panel title="1. Ground 8 review" intro="Ground 8 needs at least 3 months' rent unpaid both when the notice is served and at the hearing. Rent unpaid only because of a qualifying delay in a benefit payment is excluded. Fees never count.">
        <KeyVals label="Ground 8 calculation" items={[
          ['Contractual balance', gbp(g.b)],
          ['Less confirmed benefit-delay exclusion' + (L.excl?.ev ? ' (' + L.excl.ev + ')' : ''), '−' + gbp(g.ex)],
          [<b>Qualifying unpaid rent</b>, <b>{gbp(g.q)}</b>],
          ["Three months' rent", gbp(g.thr)],
        ]} />
        <p>Reviewer: <b>{L.reviewer ? L.reviewer.name + ', ' + L.reviewer.role : 'not assigned'}</b>{L.reviewer?.accessUntil && <span className="note-i"> (case access until {fT(L.reviewer.accessUntil)})</span>}</p>
        <Row>
          <Btn onClick={reviewer}>{L.reviewer ? 'Change reviewer' : 'Assign reviewer'}</Btn>
          <Btn kind="tertiary" onClick={exclusion}>Record benefit exclusion</Btn>
          <Checkbox label="Benefit or allocation status unknown" checked={!!L.benefitUnknown} onChange={e => act(() => api('PUT', tPath(t, '/legal/benefit-unknown'), { unknown: e.target.checked }))} />
        </Row>
        {blocks.length ? <Gate title="Not cleared. Blocking reasons"><ul>{blocks.map(([r, w]) => <li key={r}>{r} <span className="note-i">Responsible: {w}</span></li>)}</ul></Gate>
          : <Gate tone="ok">Cleared for a notice worksheet. This is reassessed on every change.</Gate>}
      </Panel>

      <Stage title="2. Notice worksheet (Form 3A)" off={!(!blocks.length || nd)} intro="Each version is bound to the ledger revision. Approval is for one version only and lapses if the account changes.">
        {nd && <>
          <p>Version {nd.v}, created {fT(nd.t)}, ledger revision {nd.rev}{nd.rev !== t.rev && <> <Bad>(stale: the account has changed)</Bad></>}. {nd.approved ? <>Approved by {nd.approved.by} {fT(nd.approved.t)}{nd.rev !== t.rev && <> <Bad>(approval revoked)</Bad></>}.</> : 'Not approved.'}</p>
          <Draft label="Notice worksheet" text={noticeText(t, nd)} toast={toast} />
        </>}
        <Row>
          <Btn kind="primary" onClick={() => draft('notice')} disabled={blocks.length > 0 || !!L.service}>{nd ? 'Create new version' : 'Create worksheet'}</Btn>
          {nd && !approvedNow(t, 'notice') && nd.rev === t.rev && !L.service && <Btn onClick={() => act(() => api('POST', tPath(t, `/drafts/notice/${nd.v}/approve`)), 'Approved')} disabled={!L.reviewer || blocks.length > 0}>Reviewer approves version {nd.v}</Btn>}
        </Row>
      </Stage>

      <Stage title="3. Service" off={!(approvedNow(t, 'notice') || L.service)} intro="Record how the authorised person served the notice. Creating a draft is never service.">
        {L.service && <Gate tone="ok">Served {fD(L.service.d)} by {L.service.method} on {L.service.recipient}. Evidence: {L.service.ev}. Four-week period ends <b>{fD(exp)}</b>.</Gate>}
        <Row><Btn onClick={() => event('Record service', [
          { name: 'date', label: 'Date served', type: 'date', value: T0(), required: true },
          { name: 'method', label: 'Method', type: 'select', options: SERVICE, value: SERVICE[0][0] },
          { name: 'recipient', label: 'Served on', value: t.tenant.name, required: true },
          { name: 'evidence', label: 'Evidence (for example N215 reference, photo)', required: true },
        ], 'service')} disabled={!approvedNow(t, 'notice') || !!L.service || held}>Record service</Btn></Row>
      </Stage>

      <Stage title="4. Claim pack and filing" off={!L.service} intro="Standard possession claim: form N5 with N119 particulars, or Possession Claim Online if suitable. Ask for a money judgment and, for speed, permission to transfer enforcement to the High Court. An authorised person files and signs the statement of truth.">
        {L.service && exp > T0() && <Gate tone="wait">Too early: the notice period ends {fD(exp)}.</Gate>}
        {L.service && !g.ok && !L.filing && <Gate>Qualifying arrears are below 3 months. Clearance withdrawn: refer to your reviewer. Grounds are never switched automatically.</Gate>}
        {cd && <>
          <p>Claim pack version {cd.v}, ledger revision {cd.rev}{cd.rev !== t.rev && <> <Bad>(stale: rebuild)</Bad></>}.</p>
          <Draft label="Claim pack" text={claimText(t, t.audit)} toast={toast} />
        </>}
        {L.filing && <Gate tone="ok">Filed {fD(L.filing.d)} at {L.filing.court}, claim {L.filing.ref} ({L.filing.route}). Transfer to the High Court requested: {L.filing.hc ? 'yes' : 'no'}.</Gate>}
        <Row>
          <Btn onClick={() => draft('claim')} disabled={!fileOK && !L.filing}>{cd ? 'Rebuild claim pack' : 'Build claim pack'}</Btn>
          <Btn kind="primary" onClick={() => event('Record filing', [
            { name: 'court', label: 'Court', value: 'Leeds County Court', required: true },
            { name: 'ref', label: 'Claim reference', required: true },
            { name: 'date', label: 'Date issued', type: 'date', value: T0(), required: true },
            { name: 'route', label: 'Route', type: 'select', options: [['PCOL', 'Possession Claim Online'], ['N5/N119', 'Paper N5 and N119']], value: 'PCOL' },
            { name: 'hc', label: 'Transfer to the High Court for enforcement requested in the claim', type: 'checkbox', value: true },
          ], 'filing')} disabled={!fileOK || !cd || cd.rev !== t.rev}>Record filing</Btn>
        </Row>
      </Stage>

      <Stage title="5. Hearing and order" off={!L.filing}>
        {L.filing && <p>Hearing: <b>{fD(L.hearing?.d)}</b>{L.hearing?.recheck && <> · retested {fT(L.hearing.recheck.t)}: {gbp(L.hearing.recheck.q)} qualifying, {L.hearing.recheck.ok ? <span className="ok">threshold met</span> : <Bad>below threshold</Bad>}{L.hearing.recheck.rev !== t.rev && <> <Bad>(account changed since: retest)</Bad></>}</>}</p>}
        {o && <Gate tone={o.type === 'outright' ? 'ok' : 'wait'}>Outcome: <b>{o.type}</b> on {fD(o.d)}{o.leaveBy && ', tenant to leave by ' + fD(o.leaveBy)}{o.terms && '. Terms: ' + o.terms}{o.type === 'suspended' && (o.breachConfirmed ? '. Breach confirmed by reviewer.' : '. Terms maintained, so enforcement is not available.')}</Gate>}
        <Row>
          <Btn onClick={() => event('Hearing date', [{ name: 'date', label: 'Hearing date', type: 'date', value: L.hearing?.d || '', required: true }], 'hearing')} disabled={!L.filing || !!o}>Set hearing date</Btn>
          <Btn onClick={() => quick('retest', {}, 'Arrears retested')} disabled={!L.filing || !!o}>Retest arrears before hearing</Btn>
          <Btn kind="primary" onClick={() => openDialog({
            title: 'Record the court outcome',
            fields: [
              { name: 'outcome', label: 'Outcome', type: 'select', options: OUTCOMES, value: 'outright' },
              { name: 'date', label: 'Date', type: 'date', value: T0(), required: true },
              { name: 'leaveBy', label: 'Tenant to leave by (outright order)', type: 'date' },
              { name: 'terms', label: 'Terms or directions' },
            ],
            extra: () => S.demo && <Note>Demo: to try enforcement today, give a leave-by date in the past.</Note>,
            submit: v => run(() => legal('outcome', v)),
          })} disabled={!L.filing || !!o}>Record outcome</Btn>
          {o?.type === 'suspended' && !o.breachConfirmed && <Btn kind="tertiary" onClick={() => event('Breach of suspended order', [
            { name: 'evidence', label: 'Breach details and evidence', required: true },
            { name: 'reviewer', label: 'Reviewer confirming the fresh review', value: L.reviewer?.name || '', required: true },
          ], 'breach')}>Record breach after fresh review</Btn>}
          {o && ['dismissed', 'withdrawn'].includes(o.type) && <Btn kind="tertiary" onClick={() => quick('close-claim')}>Close claim and start fresh review</Btn>}
        </Row>
      </Stage>

      <Stage title="6. Enforcement" off={!(enfReady(t) || E.confirmed)} intro="Before enforcement, confirm the order is enforceable, the deadline has passed, the tenant is still in occupation, and nothing stays or appeals it. The County Court bailiff is the default route. A High Court Enforcement Officer is usually faster, but needs a documented transfer, permission and a writ.">
        {o?.type === 'suspended' && !o.breachConfirmed && <Gate>A suspended order with maintained terms cannot reach enforcement.</Gate>}
        {o?.type === 'outright' && o.leaveBy >= T0() && <Gate tone="wait">The tenant has until {fD(o.leaveBy)} to leave.</Gate>}
        {E.stay && <Gate title="Stay recorded">Everything is frozen until the stay is lifted.</Gate>}
        <div className="chips" role="group" aria-label="Enforcement route">
          <Chip label="County Court bailiff" appearance={route === 'county' ? 'selected' : 'outline'} aria-pressed={route === 'county'} state={live ? 'default' : 'disabled'} onClick={() => live && quick('route', { route: 'county' })} />
          <Chip label="High Court officer (faster)" appearance={route === 'high' ? 'selected' : 'outline'} aria-pressed={route === 'high'} state={live ? 'default' : 'disabled'} onClick={() => live && quick('route', { route: 'high' })} />
        </div>
        <div className="stackf">
          {CHECKS.map(([k, l]) => <Checkbox key={k} label={l} checked={!!E[k]} state={live ? 'default' : 'disabled'} onChange={e => quick('check', { key: k, value: e.target.checked })} />)}
        </div>
        <Log items={steps.map(([k, l, f], i) => (
          <li key={k}>{E[k] ? <span className="ok">Done</span> : <span className="mute">To do</span>} · {l}{E[k] ? ' · ' + E[k] : ''}{' '}
            {!E[k] && <Btn kind="link" disabled={!live || !ckOK || i !== nextStep} onClick={() => event(l, [{ name: 'evidence', label: f, required: true }], 'step', v => ({ key: k, evidence: v.evidence }))}>Record</Btn>}
          </li>
        ))} />
        {E.appt && <p>{route === 'high' ? 'Officer' : 'Bailiff'}: <b>{E.officer}</b> · appointment <b>{fD(E.appt)}</b> · notice evidence {E.apptNotice}</p>}
        <Row>
          <Btn onClick={() => event('Officer and appointment', [
            { name: 'officer', label: route !== 'high' ? 'Bailiff or court' : 'High Court Enforcement Officer and firm', required: true },
            { name: 'date', label: 'Appointment date', type: 'date', required: true },
            { name: 'evidence', label: 'Evidence that the required notice was given', required: true },
          ], 'appointment')} disabled={!live || !stepsDone || !ckOK || !!E.appt}>Record officer and appointment</Btn>
          <Btn kind="primary" onClick={() => openDialog({
            title: "Officer's confirmation",
            intro: <p>Last-minute checks: no stay, no appeal, contact not paused.</p>,
            fields: [
              { name: 'lastChecks', label: 'Last-minute checks done', type: 'checkbox' },
              { name: 'date', label: 'Date possession taken', type: 'date', value: E.appt && E.appt <= T0() ? E.appt : T0(), required: true },
              { name: 'evidence', label: "Officer's confirmation reference", required: true },
            ],
            submit: v => run(() => legal('confirm-possession', v)),
          })} disabled={!E.appt || !!E.stay || !!E.confirmed}>Record officer's confirmation of possession</Btn>
          <Btn kind="tertiary" onClick={() => quick('stay', { value: !E.stay })} disabled={!enfReady(t) || !!E.confirmed}>{E.stay ? 'Lift stay' : 'Record a stay'}</Btn>
        </Row>
        {E.confirmed && <Gate tone="ok">Possession confirmed by {E.officer} on {fD(E.confirmed.d)}. Evidence {E.confirmed.ev}.</Gate>}
        {(E.officer || E.transfer || E.warrant) && <Details summary="Enforcement record"><Draft label="Enforcement record" text={enfText(t)} toast={toast} /></Details>}
      </Stage>

      <Panel title="7. Return and closure" intro="A tenant can surrender voluntarily at any time. An order alone never closes a tenancy: only a verified return does.">
        {L.surrender && <Gate tone="ok">Voluntary surrender recorded {fD(L.surrender.d)} ({L.surrender.ev}).</Gate>}
        {t.ret ? <>
          <Gate tone="ok">Return verified {fD(t.ret.d)}. Charges stopped. Final balance {gbp(bal(t))}.</Gate>
          <Draft label="Final statement" text={finalStatement(t)} toast={toast} />
          {t.status !== 'archived' && <Row><Btn onClick={() => quick('archive', {}, 'Archived')}>Archive tenancy</Btn></Row>}
        </> : (
          <Row>
            <Btn kind="tertiary" onClick={() => event('Voluntary surrender', [
              { name: 'date', label: 'Date keys returned', type: 'date', value: T0(), required: true },
              { name: 'evidence', label: 'Evidence (signed surrender, key receipt)', required: true },
            ], 'surrender')} disabled={!!L.surrender || !!E.confirmed || t.status !== 'active'}>Record voluntary surrender</Btn>
            <Btn kind="primary" onClick={() => event('Verify return of the property', [
              { name: 'date', label: 'Possession date', type: 'date', value: E.confirmed?.d || L.surrender?.d || T0(), required: true },
              { name: 'keys', label: 'Keys', value: 'All keys returned' },
              { name: 'inventory', label: 'Inventory', value: 'Check-out inventory completed' },
              { name: 'belongings', label: 'Belongings', value: 'None left' },
              { name: 'meters', label: 'Meter readings' },
              { name: 'deposit', label: 'Deposit scheme process', value: 'Claim raised with the scheme' },
              { name: 'forwarding', label: 'Forwarding preference', value: 'Email' },
            ], 'return', v => v, 'Return verified')} disabled={!(E.confirmed || L.surrender)}>Verify return</Btn>
          </Row>
        )}
      </Panel>
    </>
  );
}
