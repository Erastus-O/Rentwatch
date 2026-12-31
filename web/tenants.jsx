// Landlord: every tenant in one table, with search and a filter panel (property, status, rent this
// month, things needing attention, and sort order). The choices are remembered while moving around.
import { useEffect, useRef, useState } from 'react';
import { Popover } from '@nokgridcore/ui/popover';
import { SearchInput } from '@nokgridcore/ui/search-input';
import { Chip } from '@nokgridcore/ui/chip';
import { gbp, bal, urgency, tags, nextAction, evBad, curPlan, legalStage, portfolioAnalytics } from '../src/shared/domain.js';
import { useApp } from './App.jsx';
import { held as verifyHeld, STAGES as VERIFY_STAGES } from '../src/shared/verification.js';
// Next step for a tenancy waiting on verification (Founder, 29 Dec 2026: not "Resume setup").
const VERIFY_NEXT = {
  awaiting_tenant: 'Waiting for the tenant to accept the invitation.',
  in_progress: 'Your tenant is completing their checks.',
  submitted: 'Review the report and decide.',
  evidence_requested: 'Waiting for the evidence you asked for.',
  conditional: 'Waiting for the tenant to meet the condition.',
  declined: 'No further steps.',
  lapsed: 'No further steps.',
  approved: 'Waiting for the deposit and first rent.',
  agreed: 'Waiting for the deposit and first rent.',
  signed: 'Record the initial rent.',
};
import { Btn, Row, Tag, Note, Panel, DataTable, Field, RowMenu } from './ui.jsx';
import { startAddTenant, deleteTenancyDialog, completeSeatPayment } from './owner.jsx';

const STATUS = [['active', 'Active'], ['setup', 'Being set up'], ['ended', 'Ended or referred']];
const MONTH = [['paid', 'Paid'], ['part', 'Part paid'], ['unpaid', 'Not paid']];
const FLAGS = [['owes', 'Owes rent'], ['hold', 'Contact paused'], ['evidence', 'Evidence overdue or missing'], ['plan', 'Has a repayment plan'], ['account', 'Not yet joined RentWatch'], ['legal', 'Possession under way']];
const SORTS = [['urgency', 'Most urgent first'], ['name', 'Tenant name, A to Z'], ['balance', 'Highest balance first'], ['property', 'Property, then flat']];
const MONTH_TAG = { paid: ['Paid', 't-ok'], part: ['Part paid', 't-warn'], unpaid: ['Not paid', 't-red'] };
const EMPTY = { props: [], status: [], month: [], flags: [], sort: 'urgency' };

const statusOf = t => (t.status === 'active' ? 'active' : t.status === 'draft' ? 'setup' : 'ended');
const flagOf = {
  owes: t => t.status === 'active' && bal(t) > 0,
  hold: t => !!t.pause,
  evidence: t => t.status === 'active' && evBad(t).length > 0,
  plan: t => !!curPlan(t),
  account: t => t.status === 'active' && t.inviteStatus?.state !== 'joined',
  legal: t => !['Not cleared', 'Cleared for review', 'Closed'].includes(legalStage(t)),
};
const ACCOUNT = { joined: ['Joined', 't-ok'], invited: ['Invited', 't-info'], expired: ['Invite expired', 't-warn'], none: ['Not invited', 't-mute'] };
const toggle = (list, k) => (list.includes(k) ? list.filter(x => x !== k) : [...list, k]);

function FilterPanel({ f, set, props, onClose, id }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector('input,button')?.focus();
    const onKey = e => { if (e.key === 'Escape') onClose(true); };
    const onDown = e => { if (!ref.current?.contains(e.target) && !e.target.closest?.('.tf-trigger') && !e.target.closest?.('[role=listbox]')) onClose(false); };
    document.addEventListener('keydown', onKey); document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, []);
  const group = (title, key, items) => (
    <fieldset className="tf-group">
      <legend>{title}</legend>
      {items.map(([k, l]) => <Field key={k} f={{ name: key + k, label: l, type: 'checkbox' }} value={f[key].includes(k)} onChange={() => set({ ...f, [key]: toggle(f[key], k) })} />)}
    </fieldset>
  );
  return (
    <div className="tf-pop" ref={ref} id={id} role="dialog" aria-label="Filter tenants">
      <Popover trigger="click" width="large" content={
        <div className="tf-body">
          <div className="tf-cols">
            {group('Property', 'props', props.map(p => [p.id, p.name || p.address]))}
            <div>
              {group('Tenancy', 'status', STATUS)}
              {group('Rent this month', 'month', MONTH)}
            </div>
            {group('Needs attention', 'flags', FLAGS)}
          </div>
          <div className="tf-foot">
            <div className="tf-sort"><Field f={{ name: 'sort', label: 'Sort by', type: 'select', options: SORTS }} value={f.sort} onChange={v => set({ ...f, sort: v })} /></div>
            <Row>
              <Btn kind="tertiary" size="sm" onClick={() => set({ ...EMPTY, sort: f.sort })}>Clear filters</Btn>
              <Btn kind="primary" size="sm" onClick={() => onClose(true)}>Done</Btn>
            </Row>
          </div>
        </div>
      } />
    </div>
  );
}

export function Tenants() {
  const ctx = useApp();
  const { S, ui, setUI, go, blocked } = ctx;
  const props = S.properties || [];
  const f = { ...EMPTY, ...(ui.tf || {}) };
  f.props = f.props.filter(id => props.some(p => p.id === id));
  const set = next => setUI({ tf: next });
  const q = (ui.tq || '').trim().toLowerCase();
  const [open, setOpen] = useState(false);
  const btn = useRef(null);
  const month = Object.fromEntries(portfolioAnalytics(S.tenancies).rows.map(r => [r.id, r.status]));
  const propOf = t => props.find(p => p.id === t.propertyId);
  const all = S.tenancies.filter(t => t.status !== 'archived');

  const shown = all.filter(t =>
    (!f.props.length || f.props.includes(t.propertyId)) &&
    (!f.status.length || f.status.includes(statusOf(t))) &&
    (!f.month.length || f.month.includes(month[t.id])) &&
    f.flags.every(k => flagOf[k](t)) &&
    (!q || [t.tenant.name, t.tenant.email, t.tenant.phone, t.address, t.postcode, t.unit, t.ref].join(' ').toLowerCase().includes(q)),
  ).sort({
    urgency: (a, b) => urgency(a) - urgency(b) || bal(b) - bal(a),
    name: (a, b) => (a.tenant.name || '~').localeCompare(b.tenant.name || '~'),
    balance: (a, b) => (b.status === 'active' ? bal(b) : -1e12) - (a.status === 'active' ? bal(a) : -1e12),
    property: (a, b) => (propOf(a)?.address || '~').localeCompare(propOf(b)?.address || '~') || String(a.unit).localeCompare(String(b.unit), 'en', { numeric: true }),
  }[f.sort] || (() => 0));

  const chips = [
    ...f.props.map(id => [`Property: ${(props.find(p => p.id === id) || {}).name || (props.find(p => p.id === id) || {}).address}`, () => set({ ...f, props: f.props.filter(x => x !== id) })]),
    ...f.status.map(k => [STATUS.find(x => x[0] === k)[1], () => set({ ...f, status: f.status.filter(x => x !== k) })]),
    ...f.month.map(k => [`This month: ${MONTH.find(x => x[0] === k)[1]}`, () => set({ ...f, month: f.month.filter(x => x !== k) })]),
    ...f.flags.map(k => [FLAGS.find(x => x[0] === k)[1], () => set({ ...f, flags: f.flags.filter(x => x !== k) })]),
  ];
  const count = chips.length;
  const openTenant = t => t.status === 'draft' && !verifyHeld(t) ? go('setup', { tid: t.id, step: null }) : go('tenancy', { tid: t.id, tab: 'details', preview: false, step: null });
  const close = refocus => { setOpen(false); if (refocus) btn.current?.querySelector('button')?.focus(); };
  const active = all.filter(t => t.status === 'active').length;

  return (
    <>
      <div className="top">
        <div><h1>Tenants</h1><Note>Every tenant across your properties.</Note></div>
      </div>

      <div className="tf-bar tf-bar-add">
        <div className="tf-search">
          <SearchInput size="md" value={ui.tq || ''} placeholder="Search by name, email, address or reference" aria-label="Search tenants"
            onChange={e => setUI({ tq: e.target.value })} showClear={!!ui.tq} onClear={() => setUI({ tq: '' })} />
        </div>
        <div className="tf-wrap" ref={btn}>
          <span className="tf-trigger">
            <Btn kind={count ? 'secondary' : 'tertiary'} size="md" icon="SlidersHorizontal" iconPosition="left" aria-expanded={open} aria-controls="tenant-filter"
              onClick={() => setOpen(o => !o)}>{count ? `Filter (${count})` : 'Filter'}</Btn>
          </span>
          {open && <FilterPanel id="tenant-filter" f={f} set={set} props={props} onClose={close} />}
        </div>
        <Btn kind="primary" size="md" icon="Plus" iconPosition="left" className="tf-add" onClick={() => startAddTenant(ctx)} disabled={blocked || (!!ctx.org.limit && active >= ctx.org.limit)}>Add tenant</Btn>
      </div>

      {chips.length > 0 && (
        <div className="chips" role="group" aria-label="Active filters">
          {chips.map(([label, remove]) => <Chip key={label} label={label} appearance="selected" removable onRemove={remove} onClick={remove} aria-label={`Remove filter: ${label}`} />)}
          <Btn kind="link" onClick={() => set({ ...EMPTY, sort: f.sort })}>Clear all</Btn>
        </div>
      )}

      <Panel>
        <DataTable label="Tenants" empty={all.length ? 'No tenants match. Clear a filter or change the search.' : 'No tenants yet. Add a property, then add your first tenant.'}
          cols={[{ label: 'Tenant', grow: 1.2, min: 100 }, { label: 'Home', grow: 1.5, min: 130 }, { label: 'Rent', num: true, grow: 0.7 }, { label: 'Balance', num: true, grow: 0.8 },
            { label: 'This month', grow: 0.9, min: 96 }, { label: 'Status', grow: 1.6, min: 190 }, { label: 'Account', grow: 1, min: 96 }, { label: 'Next step', grow: 1.8, min: 130 }, { label: 'Action', grow: 0.5, min: 72, sticky: true }]}
          rows={shown.map(t => {
            const draft = t.status === 'draft', ended = statusOf(t) === 'ended', b = t.status === 'active' ? bal(t) : 0, p = propOf(t), m = month[t.id];
            const awaiting = t.seat?.state === 'awaiting'; // charge on activation: the bank asked the landlord to confirm
            const st = verifyHeld(t) ? [VERIFY_STAGES[t.verify.stage]] : awaiting ? [['Awaiting payment', 't-warn']] : draft ? [['Step ' + (t.setupStep + 1) + ' of 7', 't-warn']] : tags(t).filter(([x]) => x !== 'Paid up and compliant');
            const acc = ACCOUNT[t.inviteStatus?.state || 'none'];
            return {
              key: t.id, cls: draft ? 'row-draft' : '',
              cells: [
                <span className="cell2"><button type="button" className="an-link" onClick={() => openTenant(t)}>{t.tenant.name || 'Name not added'}</button></span>,
                <span className="cell2">{t.unit || (p ? 'Whole house' : t.address || 'Not linked')}<small>{p ? (p.name || p.address) : t.unit ? t.address : ''}</small></span>,
                t.rent ? gbp(t.rent) : '—',
                draft || ended ? '—' : <span className={b > 0 ? 'owed' : ''}>{b < 0 ? gbp(-b) + ' credit' : gbp(b)}</span>,
                draft ? <Tag c="t-warn">Setup</Tag> : m ? <Tag c={MONTH_TAG[m][1]}>{MONTH_TAG[m][0]}</Tag> : '—',
                st.length ? <span className="an-stack"><Tag c={st[0][1]}>{st[0][0]}</Tag>{st.length > 1 && <span className="note-i">+{st.length - 1} more</span>}</span> : <span className="note-i">Nothing to flag</span>,
                draft ? '—' : <Tag c={acc[1]}>{acc[0]}</Tag>,
                verifyHeld(t) && t.verify.stage !== 'setup' ? (VERIFY_NEXT[t.verify.stage] || '—') : awaiting ? 'Complete the payment to start this tenancy.' : draft ? 'Resume setup to finish the details.' : nextAction(t) || '—',
                // Action: a ⋯ menu with View or Resume, and Delete (greyed with the reason on hover where it isn't allowed).
                (() => {
                  const resume = draft && !(verifyHeld(t) && t.verify.stage !== 'setup'), d = t.deletable;
                  const items = awaiting ? [{ label: 'Complete payment', icon: 'CreditCard', onSelect: () => completeSeatPayment(ctx, t) }, { label: 'View', icon: 'Eye', onSelect: () => openTenant(t) }]
                    : [{ label: resume ? 'Resume setup' : 'View', icon: resume ? 'Play' : 'Eye', onSelect: () => openTenant(t) }];
                  if (d) items.push({ label: 'Delete', icon: 'Trash2', danger: true, disabled: !!d.locked, hint: d.locked ? d.reason : undefined, onSelect: () => deleteTenancyDialog(ctx, t) });
                  return <RowMenu label={`Actions for ${t.tenant.name || t.address || 'this tenancy'}`} items={items} />;
                })(),
              ],
            };
          })} />
        <p className="note tbl-count" aria-live="polite">Showing {shown.length} of {all.length} tenant{all.length === 1 ? '' : 's'}{f.sort !== 'urgency' ? ` · ${SORTS.find(x => x[0] === f.sort)[1].toLowerCase()}` : ''}</p>
      </Panel>
    </>
  );
}
