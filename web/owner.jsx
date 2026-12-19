// Landlord screens: portfolio, setup wizard, evidence overview, billing and guide.
import { useState } from 'react';
import { Card } from '@nokgridcore/ui/card';
import { Chip } from '@nokgridcore/ui/chip';
import { ProgressStepped } from '@nokgridcore/ui/progress-stepped';
import {
  EVID, LIMIT, T0, gbp, fD, fT, bal, activeHolds, evStatus, evTag, urgency, tags, nextAction,
} from '../src/shared/domain.js';
import { api, tPath } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Figs, Tag, Gate, Banner, Log, DataTable, KeyVals, Details, Fields, useValues, trim } from './ui.jsx';

/* ---------- shared dialogs ---------- */
export function inviteDialog({ openDialog, S }, code, expires) {
  openDialog({
    title: 'Invitation sent', ok: 'Done', cancel: false,
    intro: <><p>Your tenant has been sent a single-use code. It expires {fT(expires)}.</p>
      {S?.demo && code && <Note>Demo: no message is really sent. The code is <b>{code}</b>. Sign out and choose “I have a tenant invite” to try it.</Note>}</>,
    submit: async () => undefined,
  });
}
const YESNO = [['1', 'Yes'], ['0', 'No']];
export function evidenceDialog({ openDialog, run, me }, t, k) {
  const [, l, kind, why] = EVID.find(x => x[0] === k), e = t.evidence[k] || {};
  openDialog({
    title: 'Update: ' + l, k: t.id + k,
    intro: <Note>{why} ({kind})</Note>,
    fields: [
      { name: 'applies', label: 'Applies to this tenancy', type: 'select', options: YESNO, value: e.applies === false ? '0' : '1' },
      { name: 'basis', label: 'If not applicable, why', value: e.basis || '' },
      { name: 'ref', label: 'Certificate or reference', value: e.ref || '' },
      { name: 'delivered', label: 'Given to tenant on', type: 'date', value: e.delivered || '' },
      { name: 'review', label: 'Next review or expiry', type: 'date', value: e.review || '' },
      { name: 'verifier', label: 'Independently checked by', value: e.verifier || '' },
      { name: 'owner', label: 'Responsible person', value: e.owner || me.name },
    ],
    extra: () => <Note>Never backdate evidence. The previous proof is kept.</Note>,
    submit: v => run(() => api('PUT', tPath(t, `/evidence/${k}`), { ...v, applies: v.applies === '1' }), 'Evidence updated'),
  });
}

/* ---------- portfolio ---------- */
export function Portfolio() {
  const { S, org, blocked, act, refresh, go, setUI } = useApp();
  const list = S.tenancies.slice().sort((a, b) => urgency(a) - urgency(b));
  const active = list.filter(t => t.status === 'active');
  const owed = active.reduce((a, t) => a + Math.max(0, bal(t)), 0);
  const invited = list.filter(t => t.inviteStatus?.state === 'invited');
  const add = () => act(async () => { const r = await api('POST', '/api/tenancies'); await refresh(); setUI({ step: 0 }); go('setup', { tid: r.id }); });
  const open = t => go('tenancy', { tid: t.id, tab: 'account', preview: false, step: null });
  return (
    <>
      <div className="top">
        <div><h1>Portfolio</h1><Note>Sorted by urgent holds, then reviews due, unmatched money and overdue evidence.</Note></div>
        <Btn kind="primary" size="md" icon="Plus" iconPosition="left" onClick={add} disabled={blocked || active.length >= LIMIT}>Add tenancy</Btn>
      </div>
      <Figs items={[
        [`${active.length}/${LIMIT}`, 'Active tenancies on your plan'],
        [gbp(owed), 'Rent outstanding across all homes', owed > 0],
        [list.reduce((a, t) => a + activeHolds(t).length, 0), 'Active holds'],
      ]} />
      {invited.map(t => <Banner key={t.id} tone="info">Invitation pending for {t.tenant.name}, sent by {t.inviteStatus.channel}, expires {fT(t.inviteStatus.expires)}.</Banner>)}
      {list.length ? (
        <div className="cards">
          {list.map(t => {
            const b = bal(t);
            const tone = t.status === 'draft' ? 'draft' : t.status !== 'active' ? 'quiet' : activeHolds(t).length ? 'hold' : b > 0 ? 'owed' : 'ok';
            return (
              <Card key={t.id} size="md" showMedia={false} className={'tcard tone-' + tone} style={{ width: 'auto' }}
                title={t.address || 'New tenancy'}
                description={<span className="tcard-body">
                  <span>{t.tenant.name || 'Tenant not added'}{t.rent ? ' · ' + gbp(t.rent) + ' a month' : ''}</span>
                  {t.status === 'active' && <span className={'bal' + (b > 0 ? ' owed' : '')}>{b < 0 ? gbp(-b) + ' credit' : gbp(b) + ' owed'}</span>}
                  <span className="tags">{tags(t).map(([s, c]) => <Tag key={s} c={c}>{s}</Tag>)}</span>
                  <span className="next">{t.status === 'draft' ? `Step ${t.setupStep + 1} of 7. Open to resume.` : nextAction(t)}</span>
                </span>}
                actions={<Btn kind={t.status === 'draft' ? 'secondary' : 'tertiary'} icon="ArrowRight" iconPosition="right" onClick={() => open(t)} aria-label={`Open ${t.address || 'new tenancy'}`}>{t.status === 'draft' ? 'Resume setup' : 'Open'}</Btn>} />
            );
          })}
        </div>
      ) : (
        <Panel title="Add your first tenancy">
          <p>It takes about ten minutes: scope, property, agreement, rent, evidence and an invitation for your tenant.</p>
          <Btn kind="primary" onClick={add} disabled={blocked}>Add tenancy</Btn>
        </Panel>
      )}
      {S.demo && org.name === 'Patel Homes, Leeds' && <Note className="note foot-note">Fictional Leeds account for the demo. Names, addresses and references are made up.</Note>}
    </>
  );
}

/* ---------- setup wizard ---------- */
const STEPS = ['Scope', 'Property', 'Agreement', 'Rent', 'Evidence', 'Invitation', 'Confirm'];
const LICENSING = [['none', 'None'], ['selective', 'Selective licensing'], ['additional', 'Additional HMO licensing'], ['mandatory', 'Mandatory HMO licence']];
const CHANNELS = [['email', 'Email'], ['text', 'Text message'], ['post', 'Post (paper onboarding)']];
const FORMATS = [['standard', 'Standard'], ['large print', 'Large print'], ['easy read', 'Easy read'], ['translated', 'Translated']];
const money = p => (p ? String(p / 100) : '');

function stepFields(s, t, u) {
  if (s === 0) return [
    { name: 'eng', type: 'checkbox', label: 'The property is in England.', value: !!t.scope.eng },
    { name: 'type', type: 'checkbox', label: 'It is a private assured periodic tenancy (not social housing, a lodger or a company let).', value: !!t.scope.type },
    { name: 'single', type: 'checkbox', label: 'There is one named adult tenant.', value: !!t.scope.single },
    { name: 'monthly', type: 'checkbox', label: 'Rent is a fixed monthly amount, and no court proceedings are already under way.', value: !!t.scope.monthly },
    { name: 'auth', type: 'checkbox', label: 'I am the landlord, or authorised to act for the landlord.', value: !!t.scope.auth },
  ];
  if (s === 1) return [
    { name: 'address', label: 'Address', required: true, value: t.address },
    { name: 'postcode', label: 'Postcode', required: true, value: t.postcode, attrs: { autoComplete: 'postal-code' } },
    { name: 'authority', label: 'Local council', value: t.authority || '' },
    { name: 'licensing', label: 'Licensing scheme for this property', type: 'select', options: LICENSING, value: t.licensing },
  ];
  if (s === 2) return [
    { name: 'name', label: 'Tenant full name', required: true, value: t.tenant.name },
    { name: 'start', label: 'Tenancy start date', type: 'date', required: true, value: t.start },
    { name: 'email', label: 'Tenant email', type: 'email', value: t.tenant.email },
    { name: 'phone', label: 'Tenant mobile', type: 'tel', value: t.tenant.phone },
    { name: 'termsGiven', type: 'checkbox', label: 'I have given, or will give before move-in, the written statement of terms.', value: !!t.termsGiven },
  ];
  if (s === 3) return [
    { name: 'rent', label: 'Monthly rent (£)', type: 'number', required: true, value: money(t.rent), attrs: { min: 1, step: '0.01' } },
    { name: 'firstDue', label: 'First rent due date', type: 'date', required: true, value: t.firstDue || t.start },
    { name: 'ref', label: 'Payment reference', required: true, value: t.ref || '' },
    { name: 'deposit', label: 'Deposit (£)', type: 'number', value: money(t.deposit), attrs: { min: 0, step: '0.01' } },
    { name: 'shortMonth', label: 'If the due day is the 29th to 31st, in shorter months rent is due on', type: 'select', full: true, options: [['last', 'the last day of that month'], ['next', 'the 1st of the next month']], value: t.shortMonth },
  ];
  if (s === 4) return EVID.flatMap(([k]) => {
    const e = t.evidence[k] || {};
    return [
      ...(k === 'licence' ? [{ name: `${k}.applies`, label: 'Applies', type: 'select', options: YESNO, value: (e.applies ?? t.licensing !== 'none') ? '1' : '0' }] : []),
      { name: `${k}.ref`, label: 'Certificate or reference', value: e.ref || '' },
      { name: `${k}.delivered`, label: 'Given to tenant on', type: 'date', value: e.delivered || '' },
      { name: `${k}.review`, label: 'Next review or expiry', type: 'date', value: e.review || '' },
      { name: `${k}.verifier`, label: 'Checked by', value: e.verifier || '' },
    ];
  });
  if (s === 5) return [
    { name: 'channel', label: 'Safe contact channel', type: 'select', options: CHANNELS, value: t.tenant.channel },
    { name: 'format', label: 'Preferred format', type: 'select', options: FORMATS, value: t.tenant.format },
    { name: 'safe', label: 'Contact restrictions or safety notes (internal)', type: 'textarea', value: t.tenant.safe || '' },
    { name: 'sendInvite', type: 'checkbox', label: 'Send the invitation when I confirm.', value: !!u.verified, disabled: !u.verified },
  ];
  return [{ name: 'confirm', type: 'checkbox', label: 'I confirm these details are correct. Rent charges start from the first due date.', value: false }];
}
function stepData(s, v) {
  if (s === 3) return { rent: v.rent, firstDue: v.firstDue, ref: v.ref, deposit: v.deposit, shortMonth: v.shortMonth, openingAmount: v.openingAmount, openingSource: v.openingSource };
  if (s === 4) return Object.fromEntries(EVID.map(([k]) => [k, { applies: k === 'licence' ? v[`${k}.applies`] === '1' : true, ref: v[`${k}.ref`], delivered: v[`${k}.delivered`], review: v[`${k}.review`], verifier: v[`${k}.verifier`] }]));
  return v;
}

export function Setup() {
  const { S, ui } = useApp();
  const t = S.tenancies.find(x => x.id === ui.tid);
  if (!t) return <Portfolio />;
  const s = Math.min(ui.step ?? t.setupStep ?? 0, t.setupStep ?? 0);
  return <SetupStep key={t.id + ':' + s + ':' + t.rev} t={t} s={s} />;
}

function SetupStep({ t, s }) {
  const ctx = useApp();
  const { me, refresh, go, setUI, toast } = ctx;
  const fields = stepFields(s, t, me);
  const extra = s === 3 ? [
    { name: 'openingAmount', label: 'Opening arrears (£)', type: 'number', value: money(t.opening?.amt), attrs: { min: 0, step: '0.01' } },
    { name: 'openingSource', label: 'Where this figure comes from', value: t.opening?.prov || '', attrs: { placeholder: 'For example, previous agent statement 30 Nov' } },
  ] : [];
  const [v, set] = useValues([...fields, ...extra]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async e => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const r = await api('PUT', tPath(t, '/setup'), { step: s, data: stepData(s, trim(v)) });
      const res = r.result || {};
      if (res.referred) { await refresh(); go('portfolio', { step: null }); toast('Referred for specialist handling'); return; }
      if (res.activated) {
        await refresh(); go('tenancy', { tid: t.id, tab: 'account', step: null });
        if (res.invite) inviteDialog(ctx, res.invite.code, res.invite.expires); else toast('Tenancy active');
        return;
      }
      setUI({ step: res.step }); await refresh(); scrollTo(0, 0);
    } catch (x) { setErr(x.message); setBusy(false); }
  };

  let body;
  if (s === 0) body = <><h2>Is this tenancy in scope?</h2><p>The first release supports one type of tenancy. Anything else goes to specialist handling without legal calculations.</p><Fields fields={fields} values={v} set={set} /></>;
  if (s === 1) body = <><h2>Property</h2><Fields fields={fields} values={v} set={set} cols={2} /></>;
  if (s === 2) body = <><h2>Agreement and tenant</h2><Fields fields={fields} values={v} set={set} cols={2} /></>;
  if (s === 3) body = <><h2>Rent</h2><Fields fields={fields} values={v} set={set} cols={2} />
    <Details summary="Opening arrears carried over (optional)"><Fields fields={extra} values={v} set={set} cols={2} /></Details>
    <Note>Rent in advance can no longer be demanded. The deposit cap is 5 weeks' rent. Rent is never charged while setup is incomplete.</Note></>;
  if (s === 4) body = <><h2>Compliance evidence</h2>
    <p>Record what you already hold. Anything missing becomes a task with a named person, and you are reminded 30, 7 and 1 day before each review date. You can finish this later on the Evidence tab.</p>
    {EVID.map(([k, l, kind, why]) => (
      <Details key={k} open={k === 'deposit'} summary={<><b>{l}</b> <Tag c={kind === 'Statutory bar' ? 't-red' : 't-mute'}>{kind}</Tag></>}>
        <Note>{why}</Note>
        <Fields fields={fields.filter(f => f.name.startsWith(k + '.'))} values={v} set={set} cols={2} />
      </Details>
    ))}</>;
  if (s === 5) body = <><h2>Invite the tenant</h2>
    <p>Your tenant gets free access to their statement and can report a payment, ask for help or propose a plan. The invitation is single-use and expires after 48 hours.</p>
    {!me.verified && <Gate tone="wait">Verify your email before you can invite a tenant. You can still finish setup.</Gate>}
    <Fields fields={fields} values={v} set={set} cols={2} /></>;
  if (s === 6) body = <><h2>Check and confirm</h2>
    <KeyVals label="Tenancy summary" items={[
      ['Property', t.address + ', ' + t.postcode], ['Council and licensing', (t.authority || 'not set') + ', ' + t.licensing],
      ['Tenant', t.tenant.name + ' (' + (t.tenant.email || t.tenant.phone || 'no contact') + ')'], ['Start', fD(t.start)],
      ['Rent', gbp(t.rent) + ' a month, first due ' + fD(t.firstDue) + ', then day ' + t.dueDay + (t.dueDay > 28 ? ' (short months: ' + (t.shortMonth === 'next' ? '1st of next month' : 'last day') + ')' : '')],
      ['Payment reference', t.ref], ['Deposit', gbp(t.deposit)],
      ['Opening arrears', t.opening?.amt ? gbp(t.opening.amt) + ' from ' + t.opening.prov : 'none'],
      ['Evidence', EVID.filter(([k]) => ['verified', 'upcoming', 'n/a'].includes(evStatus(t, k))).length + ' of ' + EVID.length + ' complete'],
      ['Invitation', t.sendInvite ? 'Send by ' + t.tenant.channel : 'Not sending yet'],
    ]} />
    <Fields fields={fields} values={v} set={set} /></>;

  return (
    <>
      <div className="top">
        <div><h1>{t.address || 'New tenancy'}</h1><Note>Your progress is saved after each step.</Note></div>
        <Btn kind="tertiary" onClick={() => go('portfolio', { step: null })}>Save and exit</Btn>
      </div>
      <ProgressStepped className="progress" totalSteps={STEPS.length} currentStep={s + 1} showLabel label={`Step ${s + 1} of ${STEPS.length}: ${STEPS[s]}`} showPercentage={false} aria-label="Setup progress" />
      <ol className="stepnames" aria-hidden="true">{STEPS.map((n, i) => <li key={n} className={i < s ? 'done' : i === s ? 'now' : ''}>{n}</li>)}</ol>
      <form className="panel" onSubmit={submit} noValidate>
        {body}
        <p className="err" role="alert">{err}</p>
        <Row>
          {s > 0 && <Btn kind="tertiary" onClick={() => setUI({ step: s - 1 })}>Back</Btn>}
          <Btn kind="primary" size="md" type="submit" disabled={busy}>{s === 6 ? 'Confirm tenancy' : 'Save and continue'}</Btn>
        </Row>
      </form>
    </>
  );
}

/* ---------- evidence overview ---------- */
const FILTERS = [['all', 'All'], ['missing', 'Missing'], ['overdue', 'Overdue'], ['upcoming', 'Upcoming'], ['verified', 'Verified']];
export function Evidence() {
  const ctx = useApp();
  const { S, ui, setUI } = ctx;
  const f = ui.evf || 'all', rows = [];
  S.tenancies.filter(t => t.status === 'active').forEach(t => EVID.forEach(([k, l, kind]) => {
    const st = evStatus(t, k);
    if (f === 'all' || f === st) rows.push({ t, k, l, kind, st, e: t.evidence[k] || {} });
  }));
  const ord = { overdue: 0, missing: 1, upcoming: 2, verified: 3, 'n/a': 4 };
  rows.sort((a, b) => ord[a.st] - ord[b.st]);
  return (
    <>
      <div className="top"><div><h1>Evidence</h1><Note>Every compliance item across your active tenancies, with who is responsible and who checks it.</Note></div></div>
      <div className="chips" role="group" aria-label="Filter">
        {FILTERS.map(([k, l]) => <Chip key={k} label={l} appearance={f === k ? 'selected' : 'outline'} aria-pressed={f === k} onClick={() => setUI({ evf: k })} />)}
      </div>
      <DataTable label="Evidence items" empty="Nothing matches this filter."
        cols={[{ label: 'Property', grow: 1.4 }, { label: 'Item', grow: 1.6 }, { label: 'Status' }, { label: 'Review' }, { label: 'Responsible', grow: 1.2 }, { label: 'Actions', grow: 0.7 }]}
        rows={rows.map(r => ({
          key: r.t.id + r.k,
          cells: [
            r.t.address,
            <span className="cell2">{r.l}<small>{r.kind}</small></span>,
            <Tag c={evTag[r.st][1]}>{evTag[r.st][0]}</Tag>,
            r.e.applies === false ? '' : fD(r.e.review),
            <span className="cell2">{r.e.owner || 'Owner'}{r.e.verifier && <small>Checked by {r.e.verifier}</small>}</span>,
            <Btn kind="link" onClick={() => evidenceDialog(ctx, r.t, r.k)} aria-label={`Update ${r.l} for ${r.t.address}`}>Update</Btn>,
          ],
        }))} />
    </>
  );
}

/* ---------- billing ---------- */
export function Billing() {
  const { S, org, me, act, openDialog, run } = useApp();
  const b = org.billing, active = S.tenancies.filter(t => t.status === 'active').length, sim = S.demo;
  const label = { trial: b.trialEnds < T0() ? 'Trial ended' : 'Free trial', pending: 'Payment pending', active: 'Active', past_due: 'Payment failed', grace_over: 'Inactive', cancelling: 'Cancels at period end', cancelled: 'Cancelled' }[b.state];
  const provider = e => act(() => api('POST', '/api/demo/billing-event', { type: e }), r => r.duplicate ? 'Duplicate provider event ignored' : 'Provider event received');
  const checkout = () => openDialog({
    title: 'Start your subscription', ok: 'Continue to checkout',
    intro: <p><b>£15 a month</b> for up to 5 active tenancies. Renews monthly. Cancel any time, effective at the end of the paid month. You will continue to a secure checkout run by our payment provider.</p>,
    submit: () => run(async () => { const r = await api('POST', '/api/billing/checkout'); if (r.url) location.href = r.url; }, 'Checkout started. Waiting for the payment provider.'),
  });
  return (
    <>
      <div className="top"><div><h1>Billing</h1><Note>Your subscription is separate from rent. Tenants never pay. Ending a subscription never ends a tenancy or erases an order.</Note></div></div>
      <Figs items={[
        ['£15', `a month, up to ${LIMIT} active tenancies`],
        [`${active}/${LIMIT}`, 'Active tenancies'],
        [label, b.state === 'trial' ? 'Trial ends ' + fD(b.trialEnds) : b.state === 'past_due' ? 'Grace period ends ' + fD(b.graceEnds) : b.periodEnd ? 'Period ends ' + fD(b.periodEnd) : 'Subscription', ['past_due', 'grace_over'].includes(b.state)],
      ]} />
      <Panel title="Plan">
        <p>14-day free trial, then £15 a month. Renews monthly until you cancel. Cancel any time, effective at the end of the paid month. No percentage of arrears, late fees or eviction referral fees. Legal and court costs are quoted separately.</p>
        <Row>
          {['trial', 'cancelled', 'grace_over'].includes(b.state) && <Btn kind="primary" onClick={checkout}>Start subscription</Btn>}
          {b.state === 'pending' && <><Tag c="t-warn">Pending: waiting for confirmation from the payment provider</Tag>{sim && <Btn onClick={() => provider('paid')}>Simulate provider confirmation</Btn>}</>}
          {b.state === 'active' && <><Btn onClick={() => act(() => api('POST', '/api/billing/cancel'), () => 'Cancellation scheduled for the end of the paid month')}>Cancel at period end</Btn>{sim && <Btn kind="tertiary" onClick={() => provider('failed')}>Simulate failed renewal</Btn>}</>}
          {b.state === 'cancelling' && <Btn kind="primary" onClick={() => act(() => api('POST', '/api/billing/reactivate'), 'Reactivated')}>Reactivate</Btn>}
          {b.state === 'past_due' && sim && <><Btn kind="primary" onClick={() => provider('paid')}>Update payment and retry</Btn><Btn kind="tertiary" onClick={() => provider('graceover')}>Simulate grace period ending</Btn></>}
        </Row>
        <Note>{sim ? 'Demo server: checkout and payment provider events are simulated, signed and checked like real ones. ' : ''}RentWatch never stores card details.</Note>
      </Panel>
      <Panel title="Invoices">
        <Log empty="No invoices yet." items={b.invoices.slice().reverse().map(i => <li key={i.id}><time>{fD(i.d)}</time>{gbp(i.amt)} · {i.status} · {i.id}</li>)} />
      </Panel>
      <Panel title="Account security">
        <p>Signed in as {me.email}. Two-step sign-in is on.</p>
        <SignOutAll />
      </Panel>
    </>
  );
}
function SignOutAll() {
  const { act, refresh } = useApp();
  return <Btn onClick={() => act(async () => { await api('POST', '/api/auth/signout-all'); await refresh(); }, 'Signed out on all devices')}>Sign out on all devices</Btn>;
}

/* ---------- guide ---------- */
export function Guide() {
  const { S } = useApp();
  const bars = [['Arrears reach 3 months', 13, '3 months', 1], ['Section 8 notice period', 4.3, '4 weeks'], ['Claim to possession order', 11, '2 to 3 months'], ['County Court bailiff wait', 26, '4 to 8 months', 1], ['High Court officer instead', 4, 'about 1 month']];
  const risks = [['Wrong balance or harassment', 'Reconciliation, contact limits, immediate suppression and human review', 'Operations'], ['Outdated forms or unlawful eviction', 'Versioned legal rules, professional sign-off, no automatic service', 'Legal'], ['Tenant exclusion or coercion', 'Accessible alternatives, independent advice, no benefit-based scoring', 'Product'], ['Sensitive data exposure', 'Minimal collection, scoped permissions, deletion schedule and incident drill', 'Security'], ['Low retention or high support costs', 'Measure second-cycle usage and support minutes by cohort', 'Founder'], ['Regulated activity', 'Advice on debt collection, repayment arrangements, litigation, data protection and billing before launch', 'Founder and counsel']];
  const src = [['Housing Act 1988, Schedule 2, Ground 8', 'https://www.legislation.gov.uk/ukpga/1988/50/schedule/2'], ['Form 3A legal wording for possession grounds', 'https://assets.publishing.service.gov.uk/media/69eb2006606c20d412163365/Form_3A_Legal_wording_for_possession_grounds.pdf'], ['Form 3A guidance for landlords', 'https://assets.publishing.service.gov.uk/media/69eb1f6b606c20d412163363/Form_3A_Guidance_for_landlords.pdf'], ['Rent arrears guidance', 'https://www.gov.uk/private-renting/rent-arrears'], ['DWP: Universal Credit and rented housing, guide for landlords', 'https://www.gov.uk/government/publications/universal-credit-and-landlords/universal-credit-and-rented-housing-guide-for-landlords'], ['DWP: landlord request for a managed payment or arrears deduction', 'https://www.gov.uk/government/publications/universal-credit-landlord-request-for-a-managed-payment-or-rent-arrears-deduction'], ['Written information for your tenant', 'https://www.gov.uk/guidance/tenancy-agreements-written-information-for-your-tenant'], ['The Renters’ Rights Act information sheet 2026', 'https://www.gov.uk/government/publications/the-renters-rights-act-information-sheet-2026'], ['Tenancy deposit protection', 'https://www.gov.uk/tenancy-deposit-protection'], ['Standard possession orders', 'https://www.gov.uk/evicting-tenants/standard-possession-orders'], ['If tenants do not follow a possession order', 'https://www.gov.uk/evicting-tenants/if-tenants-do-not-follow-a-possession-order']];
  return (
    <div className="guide">
      <Panel title={null}>
        <h1>Steps a landlord can take today</h1>
        <div className="bars">{bars.map(b => (
          <div key={b[0]} className={'bar' + (b[3] ? ' red' : '')}><span>{b[0]}</span><div><span style={{ width: (b[1] / 30 * 100).toFixed(1) + '%' }}>{b[2]}</span></div></div>
        ))}</div>
        <Note>Indicative times when every step is done right. Check current court and enforcement timings with your adviser.</Note>
        <ol className="numbered">
          <li><b>Assemble the record.</b> The agreement, rent schedule, statements, credits and payment references. Reconcile every disputed entry and separate fees from rent.</li>
          <li><b>Check safety first.</b> Check safe contact arrangements and any debt protections. If contact is permitted, send one private balance enquiry with a statement and free independent advice.</li>
          <li><b>Agree what is affordable.</b> Ask what the tenant can sustain alongside rent. Write down dates, amounts, review points and how either side can ask for changes. Give both parties a copy.</li>
          <li><b>Universal Credit.</b> If relevant, review the official managed payment criteria with the tenant. Track applications and actual receipts separately.</li>
          <li><b>Fix the paperwork.</b> Written information, deposit records, certificates, licensing and delivery proofs. Arrange missing checks with competent professionals. Never backdate evidence.</li>
          <li><b>For serious arrears, get housing advice</b> on the current ground, benefit delays, notice and court route. Keep proof of service, keep the account up to date, and never change the locks to force someone out.</li>
        </ol>
      </Panel>
      <Panel title="Main risks and who owns them">
        <DataTable label="Risks" cols={[{ label: 'Risk' }, { label: 'Control', grow: 2 }, { label: 'Owner', grow: 0.8 }]} rows={risks.map(r => ({ key: r[0], cells: r }))} />
        <p>The weakest assumption is that landlords reconcile promptly. A missing bank entry alone can produce a damaging false accusation, which is why RentWatch never contacts a tenant before the landlord confirms the shortfall.</p>
      </Panel>
      {S.demo && <Panel title="Try the possession example"><p>Open 12 Hawthorn Grove (£950 a month, £2,850 owed). On its Evidence tab, record future review dates for the six overdue checks. Then open Possession, assign a reviewer, and walk through worksheet, approval, service, filing, order, enforcement and return using fictional references. To get past the notice period today, record a service date at least 28 days ago.</p></Panel>}
      <Panel title="Sources">
        <ul className="links">{src.map(([l, u]) => <li key={u}><a href={u} rel="noopener noreferrer">{l}</a></li>)}</ul>
        <Note>Sources reviewed for the December 2026 design. Check current versions before use. Safeguards and prices are product proposals.</Note>
      </Panel>
    </div>
  );
}
