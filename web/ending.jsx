// Ending a tenancy: the tenant gave notice, it was agreed, or the landlord needs the home back.
// Possession for rent arrears runs on the Possession tab instead.
import { T0, fD, gbp, bal, addMonths, END_ROUTES, END_GROUNDS, END_RULES, earliestEnd, endingNow, currentInventory } from '../src/shared/domain.js';
import { api, tPath } from './core.js';
import { Btn, Row, Note, Gate, Banner } from './ui.jsx';

const max = (a, b) => (a && b ? (a > b ? a : b) : a || b);

export function endTenancyDialog(ctx, t) {
  const today = T0();
  ctx.openDialog({
    title: 'End this tenancy', ok: 'Record the end date',
    intro: <Note>Rent stays due until the end date and stops after it. {t.tenant.name} is told now, and again when you record the keys back. For rent arrears, use the Possession tab instead.</Note>,
    fields: [
      { name: 'route', label: 'How is it ending?', type: 'select', options: Object.entries(END_ROUTES), value: 'tenant' },
      { name: 'ground', label: 'Why you need it back', type: 'select', options: Object.entries(END_GROUNDS), value: 'sale', when: v => v.route === 'landlord' },
      { name: 'notice', label: 'Date the tenant gave notice', type: 'date', value: today, required: true, when: v => v.route === 'tenant' },
      { name: 'notice', label: 'Date the Form 3A notice was served', type: 'date', value: today, required: true, when: v => v.route === 'landlord', key: 'notice-l' },
      { name: 'method', label: 'How it was served', value: '', when: v => v.route === 'landlord', help: 'For example by hand, first class post, or email if the tenant agreed to email in writing.' },
      { name: 'end', label: 'End date', type: 'date', required: true, value: addMonths(today, END_RULES.tenantMonths) },
      { name: 'evidence', label: 'Evidence', value: '', help: 'The tenant\'s notice, the signed agreement, or proof of service of the Form 3A notice.', when: v => v.route !== 'tenant' },
    ],
    extra: v => {
      const min = earliestEnd(t, v.route, v.notice || today);
      return <>
        {v.route === 'tenant' && <Note>A tenant must give at least {END_RULES.tenantMonths} months' notice{min ? `: with this notice, the earliest end date is ${fD(min)}` : ''}.</Note>}
        {v.route === 'agreed' && <Note>An agreed ending (a surrender) can be any date you both sign up to. Keep the written agreement.</Note>}
        {v.route === 'landlord' && <Gate tone="wait"><b>A Section 8 notice on Form 3A is needed.</b> These grounds need at least {END_RULES.landlordMonths} months' notice and can't take effect in the first {END_RULES.protectedMonths} months of the tenancy{min ? `: the earliest date here is ${fD(min)}` : ''}. If {t.tenant.name} doesn't leave, only a court can end the tenancy. Check current GOV.UK guidance and take advice before serving.</Gate>}
      </>;
    },
    submit: v => ctx.run(() => api('POST', tPath(t, '/ending'), v), 'End date recorded. The tenant has been told.'),
  });
}

function completeDialog(ctx, t) {
  const e = t.ending;
  ctx.openDialog({
    title: 'Record the keys back', ok: 'End the tenancy',
    intro: <Note>This ends the tenancy: rent stops, the final statement is issued and {t.tenant.name} is told. Their access is then limited to the final statement.</Note>,
    fields: [
      { name: 'date', label: 'Date the keys came back', type: 'date', value: e.end <= T0() ? e.end : T0(), required: true },
      { name: 'early', label: `${t.tenant.name} chose to leave before ${fD(e.end)}`, type: 'checkbox', when: v => e.route === 'landlord' && v.date < e.end },
      { name: 'keys', label: 'Keys returned', value: '', required: true, help: 'For example "4 keys, 2 fobs".' },
      { name: 'meters', label: 'Meter readings', value: '' },
      { name: 'inventory', label: 'Check-out inventory', value: currentInventory(t, 'checkout')?.status === 'completed' ? 'completed' : '' },
      { name: 'deposit', label: 'Deposit', value: '', help: 'For example "returned in full" or "deductions proposed through the scheme".' },
      { name: 'forwarding', label: "Tenant's forwarding address", value: '' },
    ],
    submit: v => ctx.run(() => api('POST', tPath(t, '/ending/complete'), v), 'Tenancy ended. The final statement has been issued.'),
  });
}

function cancelDialog(ctx, t) {
  ctx.openDialog({
    title: 'Cancel the end date', ok: 'Cancel the end date',
    fields: [{ name: 'reason', label: 'Why', required: true, help: 'For example "The tenant withdrew their notice and I agreed."' }],
    submit: v => ctx.run(() => api('POST', tPath(t, '/ending/cancel'), v), 'End date cancelled. The tenant has been told.'),
  });
}

// The banner on a tenancy that is due to end: when, how, the check-out inventory, and the next step.
export function EndingBanner({ ctx, t }) {
  const e = endingNow(t);
  if (!e) return null;
  const co = currentInventory(t, 'checkout'), due = e.end <= T0();
  const how = e.route === 'tenant' ? `${t.tenant.name} gave notice on ${fD(e.notice)}` : e.route === 'agreed' ? 'Agreed with the tenant' : `${END_GROUNDS[e.ground]}; Form 3A served ${fD(e.notice)}`;
  return (
    <Banner tone={due ? 'wait' : 'info'} title={due ? `Tenancy end date reached: ${fD(e.end)}` : `Tenancy ends ${fD(e.end)}`}>
      {how}. No rent falls due on or after the end date. {bal(t) > 0 ? `${gbp(bal(t))} is owed now.` : ''}
      {!co || co.status === 'cancelled' ? ' The check-out inventory is not booked yet.' : co.status === 'booked' ? ` Check-out inventory booked for ${fD(co.date)}.` : ' Check-out inventory done.'}
      <Row>
        {(!co || co.status === 'cancelled') && <Btn size="sm" onClick={() => ctx.go('inventories', { invBook: true, invPre: { type: 'checkout', tid: t.id } })}>Book check-out inventory</Btn>}
        <Btn size="sm" kind={due ? 'primary' : 'secondary'} onClick={() => completeDialog(ctx, t)}>Record keys back</Btn>
        <Btn size="sm" kind="tertiary" onClick={() => cancelDialog(ctx, t)}>Cancel end date</Btn>
      </Row>
    </Banner>
  );
}
