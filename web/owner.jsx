// Landlord screens: portfolio, setup wizard, evidence overview, billing and guide.
import { useEffect, useState } from 'react';
import { Chip } from '@nokgridcore/ui/chip';
import { Tooltip } from '@nokgridcore/ui/tooltip';
import {
  EVID, PLANS, PLAN_FEATURES, planOf, planCost, TRIAL_DAYS, TRIAL_LIMIT, T0, gbp, fD, fT, bal, evStatus, evTag, urgency, tags, nextAction,
  PROPERTY_KINDS, kindLabel, multiUnit, portfolioAnalytics,
} from '../src/shared/domain.js';
import { api, tPath, newKey } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Figs, Tag, Gate, Banner, Log, DataTable, KeyVals, Details, Fields, Field, useValues, trim, StepProgress } from './ui.jsx';
import { DocumentBlock, DocSlot } from './documents.jsx';
import { held as verifyHeld, STAGES as VERIFY_STAGES, IDENTITY_LANDLORD_SWITCH } from '../src/shared/verification.js';

// "Complete your details" (Founder, 29 Dec 2026): a landlord who signed up with Google gave only their name and email,
// so Settings and the portfolio ask for the phone and registration number until both are filled (or "not yet" is
// ticked) or the landlord dismisses it.
export function CompleteDetails() {
  const { S, ui, setUI, act } = useApp();
  if (!S.settings?.completeDetails) return null;
  const target = S.settings.profile?.phone ? 'business' : 'profile';
  return (
    <div className="complete-details" role="note">
      <div>
        <b>Complete your details</b>
        <p>You signed up with Google, so we only have your name and email. Add your phone number in Profile, and your business name and landlord registration number in Business.</p>
      </div>
      <Row>
        {!(ui.view === 'settings' && (ui.stab || 'profile') === target) && <Btn kind="primary" size="sm" onClick={() => setUI({ view: 'settings', stab: target })}>Add details</Btn>}
        <Btn kind="tertiary" size="sm" onClick={() => act(() => api('POST', '/api/settings/complete-details/dismiss'))}>Dismiss</Btn>
      </Row>
    </div>
  );
}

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

/* ---------- portfolio: properties and the homes in them ---------- */
export function propertyDialog(ctx, p) {
  ctx.openDialog({
    title: p ? 'Edit property' : 'Add a property', ok: p ? 'Save' : 'Add property',
    intro: p ? <Note>Changes to the address also update the homes in this property that are active or being set up.</Note>
      : <Note>A property is a building or house. Add the flats, rooms or the whole house as tenancies inside it.</Note>,
    fields: [
      { name: 'address', label: 'Address (without the flat number)', required: true, value: p?.address || '', full: true, help: 'For example "88 Kirkstall Road, Leeds".' },
      { name: 'postcode', label: 'Postcode', required: true, value: p?.postcode || '', attrs: { autoComplete: 'postal-code' } },
      { name: 'kind', label: 'Type of property', type: 'select', value: p?.kind || 'house', options: PROPERTY_KINDS },
      { name: 'authority', label: 'Local council', value: p?.authority || '' },
      { name: 'licensing', label: 'Licensing scheme', type: 'select', value: p?.licensing || 'none', options: LICENSING },
      { name: 'name', label: 'Name (optional)', value: p?.name || '', help: 'For example "Kirkstall Mill". Shown instead of the address.' },
      { name: 'notes', label: 'Notes (optional)', type: 'textarea', height: 72, value: p?.notes || '', help: 'Private to you.' },
    ],
    submit: v => ctx.run(() => p ? api('PUT', `/api/properties/${p.id}`, v) : api('POST', '/api/properties', v), p ? 'Property updated' : 'Property added'),
  });
}

// Adding a tenant always starts from a property that already exists: choose it, or add one first.
export function startAddTenant(ctx, preselect) {
  const { S, act, refresh, go, setUI } = ctx;
  const props = S.properties || [];
  const add = pid => act(async () => { const r = await api('POST', '/api/tenancies', { propertyId: pid }); await refresh(); setUI({ step: 0 }); go('setup', { tid: r.id }); });
  if (!props.length) return ctx.openDialog({
    title: 'Add a property first', ok: 'Add property',
    intro: <p>Tenants are added to a property. Add the building or house first, then add the tenant to it.</p>,
    submit: async () => { setTimeout(() => propertyDialog(ctx), 0); },
  });
  ctx.openDialog({
    title: 'Add a tenant', ok: 'Continue',
    intro: <p>Choose the property the new tenant is joining. You'll add the flat or room next.</p>,
    fields: [{ name: 'propertyId', label: 'Property', type: 'select', required: true, value: props.some(p => p.id === preselect) ? preselect : props[0].id,
      options: props.map(p => [p.id, `${p.name || p.address}, ${p.postcode}`]) }],
    extra: () => <Note>Not listed? Cancel, choose <b>Add property</b> on the Portfolio page, then add the tenant to it.</Note>,
    submit: async v => { setTimeout(() => add(v.propertyId), 0); },
  });
}

// Delete a tenancy (the server decides: t.deletable, and checks again on the request). Only a tenancy that isn't active
// and has no payment record; the landlord says why (kept in the Activity log in Settings). A refusal shows the reason.
// after(): where to go once it is gone (pages of the deleted tenancy leave it).
const DELETE_REASONS = [['mistake', 'Set up by mistake'], ['not_ahead', 'Tenant didn\u2019t go ahead'], ['duplicate', 'Duplicate'], ['other', 'Other']];
export function deleteTenancyDialog(ctx, t, after) {
  const d = t.deletable;
  if (!d || d.locked) return;
  if (!d.ok) return ctx.openDialog({ title: 'This tenancy can\u2019t be deleted yet', ok: 'Close', cancel: false, k: 'nodel' + t.id, intro: <p>{d.reason}</p>, submit: async () => {} });
  const started = t.status !== 'draft' && t.status !== 'referred';
  ctx.openDialog({
    title: 'Delete this tenancy?', ok: 'Delete tenancy', danger: true, k: 'del' + t.id,
    intro: <p>{t.address || 'This new tenancy'} {started ? 'and its records (rent charges, documents and activity) will be removed' : 'and its set-up will be removed'}.{d.joined ? ` ${t.tenant?.name || 'Your tenant'} has joined RentWatch: their account will be closed and they\u2019ll be told.` : ''} This can{'\u2019'}t be undone.</p>,
    fields: [
      { name: 'reason', type: 'select', label: 'Why are you deleting this tenancy?', required: true, options: DELETE_REASONS },
      { name: 'detail', type: 'textarea', label: 'Explain why', required: true, height: 72, when: v => v.reason === 'other', help: 'Up to 500 characters. This goes in your Activity log in Settings.', attrs: { maxLength: 500 } },
    ],
    okDisabled: v => !v.reason || (v.reason === 'other' && !String(v.detail || '').trim()),
    submit: v => ctx.run(async () => { await api('DELETE', tPath(t), { rev: t.rev, reason: v.reason, detail: v.reason === 'other' ? v.detail : '' }, { 'Idempotency-Key': newKey() }); after?.(); }, 'Tenancy deleted'),
  });
}

// The Delete button for a tenancy. Disabled (greyed out) for an active tenancy or one with payment records, with the
// reason only as a tooltip: on hover, keyboard focus, or a tap on phones (the wrapper takes the events a disabled
// button can't). Otherwise enabled: it opens the confirmation, or the reason it can't be deleted yet.
export function DeleteTenancyButton({ t, after, size = 'xs', label = 'Delete', tip = 'left' }) {
  const ctx = useApp(), d = t.deletable, tipId = 'deltip-' + t.id;
  const [shown, setShown] = useState(false);
  if (!d) return null;
  if (d.locked) return (
    <span className={'del-off tip-' + tip + (shown ? ' show' : '')} tabIndex={0} aria-describedby={tipId}
      onClick={() => setShown(x => !x)} onBlur={() => setShown(false)} onKeyDown={e => { if (e.key === 'Escape') setShown(false); }}>
      <Btn kind="tertiary" size={size} className="btn-danger" icon="Trash2" iconPosition="left" disabled tabIndex={-1} aria-label={`Delete the tenancy at ${t.address} (not available)`} aria-describedby={tipId}>{label}</Btn>
      <Tooltip className="del-tip" placement={tip} title={d.reason} role="tooltip" id={tipId} />
    </span>
  );
  return <Btn kind="tertiary" size={size} className="btn-danger" icon="Trash2" iconPosition="left" onClick={() => deleteTenancyDialog(ctx, t, after)} aria-label={`Delete the tenancy at ${t.address || 'a new home'}`}>{label}</Btn>;
}

const MONTH = { paid: ['Paid', 't-ok'], part: ['Part paid', 't-warn'], unpaid: ['Not paid', 't-red'] };

function HomesTable({ list, label, multi, monthStatus, open }) {
  return (
    <DataTable label={label} empty="No tenancies yet."
      cols={[{ label: multi ? 'Flat or room' : 'Home', grow: 1.1 }, { label: 'Tenant', grow: 1.3 }, { label: 'Rent', num: true, grow: 0.8 }, { label: 'Balance', num: true, grow: 0.9 },
        { label: 'This month', grow: 0.9 }, { label: 'Status', grow: 1.6 }, { label: 'Next step', grow: 2 }, { label: '', grow: 1 }]}
      rows={list.map(t => {
        const b = t.status === 'active' ? bal(t) : 0, draft = t.status === 'draft', m = monthStatus[t.id];
        return {
          key: t.id, cls: draft ? 'row-draft' : '',
          cells: [
            <button type="button" className="an-link" onClick={() => open(t)}>{t.unit || (draft && !t.address ? 'New home' : 'Whole house')}</button>,
            t.tenant.name || 'Not added yet',
            t.rent ? gbp(t.rent) : '—',
            draft ? '—' : <span className={b > 0 ? 'owed' : ''}>{b < 0 ? gbp(-b) + ' credit' : gbp(b)}</span>,
            draft ? <Tag c="t-warn">Setup</Tag> : m ? <Tag c={MONTH[m][1]}>{MONTH[m][0]}</Tag> : '—',
            // "This month" already shows paid status, so the all-clear tag is left out here.
            (st => st.length ? <span className="tagrow">{st.map(([x, c]) => <Tag key={x} c={c}>{x}</Tag>)}</span> : <span className="note-i">Nothing to flag</span>)((verifyHeld(t) ? [reportReady(t) ? ['Report ready', 't-warn'] : VERIFY_STAGES[t.verify.stage]] : draft ? [['Step ' + (t.setupStep + 1) + ' of 7', 't-warn']] : [...(t.inventoryDue ? [['Add inventory', 't-warn']] : []), ...tags(t).filter(([x]) => x !== 'Paid up and compliant')]).slice(0, 2)),
            verifyHeld(t) ? (reportReady(t) ? 'Your tenant\u2019s report is ready: review it and approve.' : 'Tenant verification before the tenancy starts.') : draft ? 'Resume setup to finish the details.' : t.inventoryDue ? 'Add the inventory report so your tenant can see the condition of the home.' : nextAction(t),
            <Btn kind={draft ? 'secondary' : 'tertiary'} size="xs" onClick={() => open(t)} aria-label={`${draft ? 'Resume setup for' : 'View'} ${t.address || 'new tenancy'}`}>{draft ? 'Resume' : 'View'}</Btn>,
          ],
        };
      })} />
  );
}

// The full tenant journey: everything is in and the landlord has been told "Your tenant's report is ready".
const reportReady = t => !!(t.verify?.reportReadyAt && t.verify.stage === 'submitted');

export function Portfolio() {
  const ctx = useApp();
  const { S, ui, org, blocked, act, refresh, go, setUI } = ctx;
  const props = S.properties || [];
  // Property filter: 'all' or one property's id. Falls back to all if that property is gone.
  const pf = props.some(p => p.id === ui.pf) ? ui.pf : 'all';
  const label = p => p.name || p.address;
  const all = S.tenancies.filter(t => t.status !== 'archived');
  const active = all.filter(t => t.status === 'active');
  const owed = active.reduce((a, t) => a + Math.max(0, bal(t)), 0);
  const monthStatus = Object.fromEntries(portfolioAnalytics(S.tenancies).rows.map(r => [r.id, r.status]));
  const homesOf = pid => all.filter(t => t.propertyId === pid).sort((a, b) => urgency(a) - urgency(b) || String(a.unit).localeCompare(String(b.unit), 'en', { numeric: true }));
  const unlinked = all.filter(t => !t.propertyId || !props.some(p => p.id === t.propertyId));
  const sorted = props.filter(p => pf === 'all' || p.id === pf).sort((a, b) => Math.min(...homesOf(a.id).map(urgency), 99) - Math.min(...homesOf(b.id).map(urgency), 99));
  const inView = pf === 'all' ? all : all.filter(t => t.propertyId === pf);
  const viewOwed = inView.filter(t => t.status === 'active').reduce((a, t) => a + Math.max(0, bal(t)), 0);
  const chooseProperty = () => startAddTenant(ctx, pf !== 'all' ? pf : sorted[0]?.id);

  const open = t => t.status === 'draft' && !verifyHeld(t) ? go('setup', { tid: t.id, step: null }) : go('tenancy', { tid: t.id, tab: 'details', preview: false, step: null });
  const lim = org.limit, full = blocked || (!!lim && active.length >= lim);

  return (
    <>
      {/* No "Invitation pending" banners (Founder, 29 Dec 2026): the landlord is emailed when a tenant accepts. */}
      <CompleteDetails />
      <div className="top">
        <div><h1>Portfolio</h1><Note>Your properties, those needing attention first. Select View to see the tenants in a property.</Note></div>
        <Row>
          <Btn kind="secondary" size="md" icon="Building2" iconPosition="left" onClick={() => propertyDialog(ctx)}>Add property</Btn>
          <Btn kind="primary" size="md" icon="Plus" iconPosition="left" onClick={chooseProperty} disabled={full}>Add tenant</Btn>
        </Row>
      </div>
      <Figs items={pf === 'all' ? [
        [props.length, 'Properties'],
        [lim ? `${active.length}/${lim}` : active.length, lim ? 'Active tenancies on the free trial' : 'Active tenancies'],
        [gbp(owed), 'Rent outstanding across all homes', owed > 0],
        [all.filter(t => t.pause).length, 'Contact paused'],
      ] : [
        [inView.length, 'Homes in this property'],
        [lim ? `${active.length}/${lim}` : active.length, lim ? 'Active tenancies on the free trial' : 'Active tenancies'],
        [gbp(viewOwed), 'Rent outstanding in this property', viewOwed > 0],
        [inView.filter(t => t.pause).length, 'Contact paused'],
      ]} />
      {props.length > 1 && (
        <div className="pfilter" role="search" aria-label="Filter properties">
          <Field f={{ name: 'pf', label: 'Show', type: 'select', options: [['all', `All properties (${props.length})`], ...props.map(p => [p.id, `${label(p)} (${homesOf(p.id).length} home${homesOf(p.id).length === 1 ? '' : 's'})`])] }}
            value={pf} onChange={v => setUI({ pf: v })} />
        </div>
      )}
      {sorted.map(p => {
        const homes = homesOf(p.id);
        const due = homes.filter(t => t.status === 'active').reduce((a, t) => a + Math.max(0, bal(t)), 0);
        return (
          <section key={p.id} className="panel prop" aria-labelledby={'prop-' + p.id}>
            <div className="prop-head">
              <div>
                <h2 id={'prop-' + p.id}>{p.name || p.address}</h2>
                <p className="note">{[p.name ? p.address : '', p.postcode, kindLabel(p.kind), `${homes.length} home${homes.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}{due > 0 && <> · <span className="owed">{gbp(due)} owed</span></>}</p>
              </div>
              <Row>
                <Btn kind="tertiary" size="sm" icon="Pencil" iconPosition="left" onClick={() => propertyDialog(ctx, p)} aria-label={`Edit ${p.address}`}>Edit</Btn>
                <Btn kind="secondary" size="sm" icon="Users" iconPosition="left" onClick={() => go('tenants', { tf: { props: [p.id], status: [], month: [], flags: [], sort: 'urgency' }, tq: '' })} aria-label={`View tenants at ${p.name || p.address}`}>View</Btn>
              </Row>
            </div>
          </section>
        );
      })}
      {pf === 'all' && unlinked.length > 0 && (
        <section className="panel prop">
          <div className="prop-head"><div><h2>Not linked to a property yet</h2><p className="note">Resume setup to choose the property.</p></div></div>
          <HomesTable list={unlinked} label="Tenancies without a property" multi monthStatus={monthStatus} open={open} />
        </section>
      )}
      {!props.length && !unlinked.length && (
        <Panel title="Add your first property">
          <p>Start with the building or house, then add each flat, room or the whole house as a tenancy.</p>
          <Btn kind="primary" onClick={() => propertyDialog(ctx)}>Add property</Btn>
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

function stepFields(s, t, u, props = [], verification = false, stripeIdentity = false) {
  if (s === 0) return [
    { name: 'eng', type: 'checkbox', label: 'The property is in England.', value: !!t.scope.eng },
    { name: 'type', type: 'checkbox', label: 'It is a private assured periodic tenancy (not social housing, a lodger or a company let).', value: !!t.scope.type },
    { name: 'single', type: 'checkbox', label: 'There is one named adult tenant.', value: !!t.scope.single },
    { name: 'monthly', type: 'checkbox', label: 'Rent is a fixed monthly amount, and no court proceedings are already under way.', value: !!t.scope.monthly },
    { name: 'auth', type: 'checkbox', label: 'I am the landlord, or authorised to act for the landlord.', value: !!t.scope.auth },
  ];
  if (s === 1) return [
    { name: 'propertyId', label: 'Property', type: 'select', required: true, value: t.propertyId || props[0]?.id || '', full: true,
      options: props.map(p => [p.id, (p.name ? p.name + ' · ' : '') + p.address + ', ' + p.postcode]), help: 'Not listed? Save and exit, add the property on the Portfolio page, then come back.' },
    { name: 'unit', label: 'Flat or room', value: t.unit || '', help: 'For example "Flat 2" or "Room 3". Leave blank if the tenant rents the whole house.' },
  ];  if (s === 2) return [
    { name: 'name', label: 'Tenant full name', required: true, value: t.tenant.name },
    { name: 'start', label: 'Tenancy start date', type: 'date', required: true, value: t.start },
    { name: 'email', label: 'Tenant email', type: 'email', value: t.tenant.email },
    { name: 'phone', label: 'Tenant mobile', type: 'tel', value: t.tenant.phone },
    { name: 'termsGiven', type: 'checkbox', label: 'I have given, or will give before move-in, the written statement of terms.', value: !!t.termsGiven },
  ];
  if (s === 3) return [
    { name: 'rent', label: 'Monthly rent (£)', type: 'number', required: true, value: money(t.rent), attrs: { min: 1, step: '0.01' } },
    { name: 'firstDue', label: 'First rent due date', type: 'date', required: true, value: t.firstDue || t.start },
    { name: 'ref', label: 'Payment reference (optional)', value: t.ref || '', help: 'The reference your tenant uses for bank transfers, so you can match them on your statement. Leave it blank and RentWatch makes one, such as SMITH-3FA2C1.' },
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
    // Tenant verification (release area 'verification'): only for a tenancy that hasn't started.
    ...(verification && t.start > T0() ? [{ name: 'verifyTenant', type: 'checkbox', label: 'Verify this tenant before letting', value: !!t.verify?.required,
      help: 'The tenant completes checks after creating their account; you review the evidence and decide. The tenancy starts once you approve, record the signed agreement and record the initial rent. Right to Rent applies to every adult who will live here, whether or not you verify.' },
    // Stripe Identity (test mode only, where it runs): on by default, per letting. The tenant still chooses.
    ...(stripeIdentity ? [{ name: 'stripeIdentity', type: 'checkbox', label: 'Ask the tenant to verify their identity with Stripe', value: t.verify ? t.verify.stripeIdentity !== false : true, when: v => !!v.verifyTenant, help: IDENTITY_LANDLORD_SWITCH }] : [])] : []),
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
  const fields = stepFields(s, t, me, ctx.S.properties || [], !!ctx.S.verification, ctx.S.verifyIdentity === 'stripe');
  const extra = s === 3 ? [
    { name: 'openingAmount', label: 'Opening arrears (£)', type: 'number', value: money(t.opening?.amt), attrs: { min: 0, step: '0.01' } },
    { name: 'openingSource', label: 'Where this figure comes from', value: t.opening?.prov || '', attrs: { placeholder: 'For example, previous agent statement 30 Nov' } },
  ] : [];
  const [v, set] = useValues([...fields, ...extra]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const exitSetup = () => go(ctx.ui.back || 'portfolio', { step: null });
  // Save and exit (Founder, 29 Dec 2026: beside Save and continue): saves this step, then leaves. If the step isn't
  // complete yet it leaves anyway and says this step's changes weren't kept. On the last step there's nothing to save:
  // saving it would confirm the tenancy.
  const saveAndExit = async () => {
    if (s === 6) return exitSetup();
    setBusy(true); setErr('');
    try { await api('PUT', tPath(t, '/setup'), { step: s, data: stepData(s, trim(v)) }); await refresh(); exitSetup(); toast('Saved. You can carry on where you left off.'); }
    catch (x) { await refresh(); exitSetup(); toast(`This step wasn't saved: ${x.message} Earlier steps are kept.`); }
  };
  const submit = async e => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const r = await api('PUT', tPath(t, '/setup'), { step: s, data: stepData(s, trim(v)) });
      const res = r.result || {};
      if (res.referred) { await refresh(); go('portfolio', { step: null }); toast('Referred for specialist handling'); return; }
      if (res.held) {
        await refresh(); go('tenancy', { tid: t.id, step: null });
        if (res.invite) inviteDialog(ctx, res.invite.code, res.invite.expires); else toast('Waiting for tenant verification');
        return;
      }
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
        {/* The document for this item (Founder, 29 Dec 2026): the same one shown on the Evidence tab. It uploads straight away. */}
        <h4 className="doc-h4">Document</h4>
        <DocSlot t={t} kind={k} canEdit />
      </Details>
    ))}
    <section className="setup-doc" aria-labelledby="ci-h">
      <h3 id="ci-h">Check-in report</h3>
      <DocumentBlock t={t} kind="checkin" canEdit intro={<p className="note">Upload the inventory report from move-in, with its photos. Your tenant can open it once they join RentWatch, and agree with it or add comments. It uploads straight away; you can skip this and add it later on the Evidence tab.</p>} />
    </section></>;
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
      ...(t.verify?.required ? [['Verification', 'The tenant is verified before the tenancy starts; no rent is charged until then']] : []),
    ]} />
    <Fields fields={fields} values={v} set={set} /></>;

  return (
    <>
      <div className="top">
        <div><h1>{t.address || 'New tenancy'}</h1><Note>Your progress is saved after each step.</Note></div>
        <Row className="tight">
          {t.deletable?.ok && <Btn kind="tertiary" className="btn-danger" icon="Trash2" iconPosition="left" onClick={() => deleteTenancyDialog(ctx, t, () => go(ctx.ui.back || 'portfolio', { step: null, tid: null }))}>Delete tenancy</Btn>}
        </Row>
      </div>
      <StepProgress steps={STEPS} at={s} label="Setup progress" />
      {/* Back sits above the step, Save and exit beside Save and continue (Founder, 29 Dec 2026). */}
      {s > 0 && <Btn kind="link" icon="ArrowLeft" iconPosition="left" className="setup-back" onClick={() => { setUI({ step: s - 1 }); scrollTo(0, 0); }}>Back</Btn>}
      <form className="panel" onSubmit={submit} noValidate>
        {body}
        <p className="err" role="alert">{err}</p>
        <Row>
          <Btn kind="primary" size="md" type="submit" disabled={busy}>{s === 6 ? 'Confirm tenancy' : 'Save and continue'}</Btn>
          <Btn kind="tertiary" size="md" onClick={saveAndExit} disabled={busy}>{s === 6 ? 'Exit' : 'Save and exit'}</Btn>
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
export function Billing({ embedded = false }) {
  const { S, org, me, act, openDialog, run } = useApp();
  const b = org.billing, active = S.tenancies.filter(t => t.status === 'active').length, sim = S.demo;
  const cur = planOf(b), subscribed = ['active', 'cancelling', 'past_due'].includes(b.state);
  const label = { trial: b.trialEnds < T0() ? 'Trial ended' : 'Free trial', pending: 'Payment pending', active: 'Active', past_due: 'Payment failed', grace_over: 'Inactive', cancelling: 'Cancels at period end', cancelled: 'Cancelled' }[b.state];
  const provider = e => act(() => api('POST', '/api/demo/billing-event', { type: e }), r => r.duplicate ? 'Duplicate provider event ignored' : 'Provider event received');
  const n = Math.max(1, active);
  const checkout = plan => openDialog({
    title: `Start ${PLANS[plan].name}`, ok: 'Continue to checkout',
    intro: <><p><b>{gbp(PLANS[plan].price)} per tenancy a month</b>: {gbp(planCost(plan, active))} a month for your {n} active tenanc{n === 1 ? 'y' : 'ies'}. The amount follows the number of active tenancies. Renews monthly; cancel any time, effective at the end of the paid month.</p>
      <Note>You'll continue to a secure checkout run by our payment provider.</Note></>,
    submit: () => run(async () => { const r = await api('POST', '/api/billing/checkout', { plan }); if (r.url) location.href = r.url; }, 'Checkout started. Waiting for the payment provider.'),
  });
  const switchTo = plan => openDialog({
    title: `Switch to ${PLANS[plan].name}?`, ok: `Switch to ${PLANS[plan].name}`,
    intro: <p>From now: {gbp(planCost(plan, active))} a month for {n} active tenanc{n === 1 ? 'y' : 'ies'} ({gbp(PLANS[plan].price)} each). The difference for the rest of this month is worked out by our payment provider. {plan === 'basic' ? 'On Basic the processing fee comes off each rent payment, and listing homes and booking inventories and repairs stop. Existing adverts and bookings stay.' : 'Premium covers the processing fee on rent from now on, and adds listing homes and booking inventories and repairs.'}</p>,
    submit: () => run(() => api('POST', '/api/billing/plan', { plan }), `You're on ${PLANS[plan].name}`),
  });
  // Arrived from a plan's payment button on the website: open that plan's checkout once.
  useEffect(() => {
    let p = null; try { p = sessionStorage.getItem('rw_plan'); sessionStorage.removeItem('rw_plan'); } catch { /* private mode */ }
    if (!p || !PLANS[p] || p === 'trial') return;
    if (['trial', 'cancelled', 'grace_over'].includes(b.state)) checkout(p);
    else if (subscribed && cur !== p) switchTo(p);
  }, []);
  const card = plan => {
    const p = PLANS[plan], mine = cur === plan && (plan === 'trial' || subscribed);
    return (
      <div key={plan} className={'plan-card' + (plan === 'premium' ? ' rec' : '') + (mine ? ' mine' : '')}>
        <div className="plan-card-h"><b>{p.name}</b>{plan === 'premium' && <Tag c="t-info">Recommended</Tag>}{mine && <Tag c="t-ok">Your plan</Tag>}</div>
        <p className="plan-card-p">{plan === 'trial' ? <><b>£0</b> for {TRIAL_DAYS} days</> : <><b>{gbp(p.price)}</b> per tenancy a month</>}</p>
        <ul className="plan-card-l">{PLAN_FEATURES[plan].map(x => <li key={x}>{x}</li>)}</ul>
        {plan !== 'trial' && !mine && (subscribed
          ? <Btn kind={plan === 'premium' ? 'primary' : 'secondary'} size="sm" onClick={() => switchTo(plan)}>Switch to {p.name}</Btn>
          : ['trial', 'cancelled', 'grace_over'].includes(b.state) && <Btn kind={plan === 'premium' ? 'primary' : 'secondary'} size="sm" onClick={() => checkout(plan)}>Choose {p.name}</Btn>)}
      </div>
    );
  };
  return (
    <>
      {embedded ? <Note>Your RentWatch subscription is separate from rent. Tenants never pay for RentWatch. Ending a subscription never ends a tenancy or erases an order.</Note>
        : <div className="top"><div><h1>Billing</h1><Note>Your subscription is separate from rent. Tenants never pay. Ending a subscription never ends a tenancy or erases an order.</Note></div></div>}
      <Figs items={[
        [PLANS[cur].name, cur === 'trial' ? `Up to ${TRIAL_LIMIT} active tenancies` : `${gbp(PLANS[cur].price)} per tenancy a month`],
        [cur === 'trial' ? '£0' : gbp(b.monthly), cur === 'trial' ? 'During the trial' : `A month for ${n} active tenanc${n === 1 ? 'y' : 'ies'}`],
        [label, b.state === 'trial' ? 'Trial ends ' + fD(b.trialEnds) : b.state === 'past_due' ? 'Grace period ends ' + fD(b.graceEnds) : b.periodEnd ? 'Period ends ' + fD(b.periodEnd) : 'Subscription', ['past_due', 'grace_over'].includes(b.state)],
      ]} />
      <Panel title="Plans">
        <div className="plan-cards">{(cur === 'trial' ? ['trial', 'basic', 'premium'] : ['basic', 'premium']).map(card)}</div>
        <Note>Prices are per active tenancy a month. On the free trial and Basic, the payment provider's processing fee comes off each rent payment; on Premium, RentWatch covers it. All legal and court costs are quoted separately by your solicitor. Service costs for inventories and repairs may apply.</Note>
        <Row>
          {b.state === 'pending' && <><Tag c="t-warn">Pending{b.pendingPlan ? ` (${PLANS[b.pendingPlan].name})` : ''}: waiting for confirmation from the payment provider</Tag>{sim && <Btn onClick={() => provider('paid')}>Simulate provider confirmation</Btn>}</>}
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
  const risks = [['Wrong balance or harassment', 'Provider-confirmed payments, contact limits, immediate suppression and human review', 'Operations'], ['Outdated forms or unlawful eviction', 'Versioned legal rules, professional sign-off, no automatic service', 'Legal'], ['Tenant exclusion or coercion', 'Accessible alternatives, independent advice, no benefit-based scoring', 'Product'], ['Sensitive data exposure', 'Minimal collection, scoped permissions, deletion schedule and incident drill', 'Security'], ['Low retention or high support costs', 'Measure second-cycle usage and support minutes by cohort', 'Founder'], ['Regulated activity', 'Advice on debt collection, repayment arrangements, litigation, data protection and billing before launch', 'Founder and counsel']];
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
          <li><b>Assemble the record.</b> The agreement, rent schedule, statements, credits and payment references. Review every disputed entry and separate fees from rent.</li>
          <li><b>Check safety first.</b> Check safe contact arrangements and any debt protections. If contact is permitted, send one private balance enquiry with a statement and free independent advice.</li>
          <li><b>Agree what is affordable.</b> Ask what the tenant can sustain alongside rent. Write down dates, amounts, review points and how either side can ask for changes. Give both parties a copy.</li>
          <li><b>Universal Credit.</b> Only if the tenant gets it and gives you access from their RentWatch account. Review the official managed payment criteria, and record each request: the tenant is told about every one. DWP payments arrive on their own through your connected account.</li>
          <li><b>Fix the paperwork.</b> Written information, deposit records, certificates, licensing and delivery proofs. Arrange missing checks with competent professionals. Never backdate evidence.</li>
          <li><b>For serious arrears, get housing advice</b> on the current ground, benefit delays, notice and court route. Keep proof of service, keep the account up to date, and never change the locks to force someone out.</li>
        </ol>
      </Panel>
      <Panel title="Main risks and who owns them">
        <DataTable label="Risks" cols={[{ label: 'Risk' }, { label: 'Control', grow: 2 }, { label: 'Owner', grow: 0.8 }]} rows={risks.map(r => ({ key: r[0], cells: r }))} />
        <p>Rent is paid in RentWatch and confirmed by the payment provider, so a shortfall is never a guess from a missing bank entry. Even so, the first message to the tenant is neutral and offers ways to say they've paid or dispute it.</p>
      </Panel>
      {S.demo && <Panel title="Try the possession example"><p>Open 12 Hawthorn Grove (£950 a month, £2,850 owed). On its Evidence tab, record future review dates for the six overdue checks. Then open Possession, assign a reviewer, and walk through worksheet, approval, service, filing, order, enforcement and return using fictional references. To get past the notice period today, record a service date at least 28 days ago.</p></Panel>}
      <Panel title="Sources">
        <ul className="links">{src.map(([l, u]) => <li key={u}><a href={u} rel="noopener noreferrer">{l}</a></li>)}</ul>
        <Note>Sources reviewed for the December 2026 design. Check current versions before use. Safeguards and prices are product proposals.</Note>
      </Panel>
    </div>
  );
}
