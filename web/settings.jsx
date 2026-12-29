// Landlord settings: profile, business details, rent payments, notifications, security and subscription.
import { useState, useEffect } from 'react';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Tab } from '@nokgridcore/ui/tab';
import { fT, gbp, PAY_FEES, T0, fD } from '../src/shared/domain.js';
import { api } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Tag, Gate, Panel, Note, Fields, Field, useValues, trim, KeyVals, DataTable } from './ui.jsx';
import { WEEKDAYS as VIEW_DAYS, VIEW_LENGTHS, NOTICE_HOURS, HORIZON_DAYS, normaliseAvailability, hasAvailability, availabilityText } from '../src/shared/availability.js';
import { Billing, Guide, CompleteDetails } from './owner.jsx';
import { REG_NOTICE } from './site/registration.js';
import { RegNotice } from './site/RegNotice.jsx';

const TABS = [['profile', 'Profile'], ['business', 'Business'], ['payments', 'Rent payments'], ['notifications', 'Notifications'], ['viewings', 'Viewing availability'], ['security', 'Security'], ['subscription', 'Subscription'], ['activity', 'Activity log'], ['guide', 'Landlord guide']];

// A settings form: fields, a save button, an error line. Saving refreshes the app's state.
function SettingsForm({ fields, save, label = 'Save changes', done = 'Saved', cols = 1, after, resetOnSave = false }) {
  const { run } = useApp();
  const [v, set, setAll] = useValues(fields);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async e => {
    e.preventDefault(); setBusy(true); setErr('');
    const r = await run(() => save(trim(v), v), done);
    setBusy(false);
    if (r) setErr(r);
    else if (resetOnSave) setAll(Object.fromEntries(fields.map(f => [f.name, f.value ?? ''])));
  };
  return (
    <form onSubmit={submit} noValidate className="set-form">
      <Fields fields={fields} values={v} set={name => x => { setErr(''); set(name)(x); }} cols={cols} />
      {after}
      <p className="err" role="alert">{err}</p>
      <Row><Btn kind="primary" type="submit" disabled={busy}>{label}</Btn></Row>
    </form>
  );
}

function Profile() {
  const { S, me } = useApp();
  const s = S.settings;
  return (
    <Panel title="Your profile">
      <SettingsForm key={S.settings && me.name}
        fields={[
          { name: 'name', label: 'Your name', required: true, value: me.name, attrs: { autoComplete: 'name' } },
          { name: 'phone', label: 'Phone (optional)', type: 'tel', value: s.profile.phone, attrs: { autoComplete: 'tel' }, help: 'Only you and RentWatch support see this.' },
        ]}
        save={v => api('PUT', '/api/settings/profile', v)} done="Profile saved" />
      <KeyVals label="Account" items={[['Email', me.email], ['Email verified', me.verified ? 'Yes' : 'Not yet']]} />
      <Note>To change your sign-in email, contact RentWatch support so we can verify both addresses.</Note>
    </Panel>
  );
}

function Business() {
  const { S, org } = useApp();
  const b = S.settings.business;
  return (
    <Panel title="Business details" intro="Used on statements, agreements and notices. Tenants see your trading name and address for notices.">
      <SettingsForm cols={2} key={org.name + b.noticeAddress + b.prsRegistration + !!b.noRegistration}
        fields={[
          { name: 'orgName', label: 'Trading name', required: true, value: org.name, help: 'Your own name if you let as an individual.' },
          { name: 'companyNumber', label: 'Company number (optional)', value: b.companyNumber, help: 'If you let through a limited company.' },
          { name: 'noticeAddress', label: 'Address for notices', type: 'textarea', required: true, height: 80, value: b.noticeAddress, full: true,
            help: 'An address in England or Wales where tenants can send you notices. You must give tenants one.' },
          { name: 'prsRegistration', label: REG_NOTICE.label, value: b.noRegistration ? '' : b.prsRegistration, help: REG_NOTICE.hint, when: v => !v.noRegistration },
          // "I don't have a registration number yet" opens the same notice as the set-up page (Founder, 29 Dec 2026).
          { name: 'noRegistration', type: 'checkbox', label: REG_NOTICE.notYet, value: !!b.noRegistration },
          { node: <RegNotice />, when: v => !!v.noRegistration },
          { name: 'redressScheme', label: 'Landlord redress scheme (optional)', value: b.redressScheme, help: 'Your membership of the landlord ombudsman scheme, once you have one.' },
          { name: 'icoNumber', label: 'ICO registration number (optional)', value: b.icoNumber, help: 'Most landlords who keep tenant details on a computer pay the data protection fee to the ICO.' },
        ]}
        save={v => api('PUT', '/api/settings/business', v)} done="Business details saved" />
    </Panel>
  );
}

// Rent payments: the landlord's Stripe account and their payment configuration.
const WEEKDAYS = [['monday', 'Monday'], ['tuesday', 'Tuesday'], ['wednesday', 'Wednesday'], ['thursday', 'Thursday'], ['friday', 'Friday']];
const PAYOUTS = [['daily', 'Every working day'], ['weekly', 'Once a week'], ['monthly', 'Once a month'], ['manual', 'Only when I withdraw']];
function Payments() {
  const ctx = useApp();
  const { S, act, openDialog, run } = ctx;
  const p = S.settings.payments, payout = p.payout, st = p.stripe, live = !!S.stripe;
  // Live: Stripe's own pages handle identity checks and bank details; RentWatch only learns the result.
  const openStripe = () => act(async () => { const r = await api('POST', '/api/settings/payments/stripe'); location.href = r.url; });
  const connect = () => openDialog({
    title: 'Connect with Stripe', ok: 'Connect account',
    intro: <>
      <p>Rent your tenants pay in RentWatch goes into your own Stripe account and is paid out to your bank. RentWatch never holds the money.</p>
      <Note>Demo: in the live service you set up your Stripe account on Stripe's own secure pages (identity checks and bank details), and RentWatch only keeps the last four digits. Use made-up numbers here.</Note>
    </>,
    fields: [
      { name: 'holder', label: 'Name on the account', required: true },
      { name: 'sortCode', label: 'Sort code', required: true, attrs: { inputMode: 'numeric', placeholder: '00-00-00' } },
      { name: 'account', label: 'Account number', required: true, attrs: { inputMode: 'numeric', maxLength: 8 } },
    ],
    submit: v => run(() => api('POST', '/api/settings/payments/connect', v), 'Stripe connected. Tenants can now pay in RentWatch.'),
  });
  const disconnect = () => openDialog({
    title: 'Stop taking payments?', ok: 'Disconnect',
    intro: <p>Tenants will no longer be able to pay in RentWatch. Payments already made are not affected, and your Stripe account stays yours.</p>,
    submit: () => run(() => api('POST', '/api/settings/payments/disconnect'), 'Payments switched off'),
  });
  const ready = live ? !!st?.chargesEnabled : !!payout;
  return (
    <>
      <Panel title="Stripe account" intro="Every payment in RentWatch is processed by Stripe. Rent goes into your own Stripe account, so Stripe's fees are yours and RentWatch never holds the money.">
        {ready ? (
          <>
            <Gate tone="ok" title="Connected to Stripe">Tenants can pay their rent in RentWatch.{st?.payoutsEnabled === false ? ' Stripe needs more details before it can pay out to your bank.' : ''}</Gate>
            <KeyVals label="Stripe account" items={[
              ...(st?.account ? [['Stripe account', st.demo ? `${st.account} (demo)` : st.account]] : []),
              ...(payout ? [['Paid out to', `${payout.bankName ? payout.bankName + ', ' : ''}account ending ${payout.last4}${payout.holder ? ` (${payout.holder})` : ''}`]] : []),
              ['Payments', st?.chargesEnabled === false ? 'Not yet enabled' : 'Enabled'],
              ['Payouts', PAYOUTS.find(x => x[0] === p.payoutSchedule.interval)?.[1] + (p.payoutSchedule.interval === 'weekly' ? `, on ${WEEKDAYS.find(d => d[0] === p.payoutSchedule.weekday)?.[1] || 'Monday'}` : p.payoutSchedule.interval === 'monthly' ? `, on day ${p.payoutSchedule.monthDay}` : '')],
            ]} />
            <Row>{live ? <Btn kind="secondary" icon="ExternalLink" iconPosition="left" onClick={openStripe}>Open Stripe dashboard</Btn> : <Btn kind="secondary" onClick={connect}>Change bank account</Btn>}<Btn kind="tertiary" onClick={disconnect}>Disconnect</Btn></Row>
          </>
        ) : st?.account && live ? (
          <>
            <Gate tone="wait" title="Stripe setup not finished">{st.requirements?.length ? `Stripe still needs ${st.requirements.length} detail${st.requirements.length > 1 ? 's' : ''} from you.` : 'Finish setting up your account on Stripe.'} Tenants can pay once Stripe has enabled payments.</Gate>
            <Row><Btn kind="primary" icon="ExternalLink" iconPosition="left" onClick={openStripe}>Continue on Stripe</Btn></Row>
          </>
        ) : (
          <>
            <Gate tone="wait" title="Not connected">Tenants can't pay in RentWatch until you connect a Stripe account. It takes a few minutes: Stripe checks your identity and asks for the bank account rent should be paid into.</Gate>
            <Row><Btn kind="primary" icon="Link" iconPosition="left" onClick={live ? openStripe : connect}>Connect with Stripe</Btn></Row>
          </>
        )}
      </Panel>
      <Panel title="Payment configuration" intro="Choose how tenants can pay you, how often Stripe pays out to your bank, and what tenants see on their bank statement. Saved straight to your Stripe account.">
        <SettingsForm key={JSON.stringify([p.methods, p.reminders, p.payoutSchedule, p.descriptor])}
          fields={[
            { node: <h4 className="doc-h4">Payment methods tenants can use</h4> },
            { name: 'bank', label: 'Pay by bank: tenants approve the payment in their banking app. Arrives fastest, lowest fee.', type: 'checkbox', value: p.methods.bank },
            { name: 'card', label: 'Debit or credit card, including Apple Pay and Google Pay', type: 'checkbox', value: p.methods.card },
            { name: 'bacs', label: 'Direct Debit (Bacs): tenants set up a mandate once. Takes about 3 working days to confirm.', type: 'checkbox', value: p.methods.bacs },
            { node: <h4 className="doc-h4">Payouts to your bank</h4> },
            { name: 'payoutInterval', label: 'Stripe pays out', type: 'select', value: p.payoutSchedule.interval, options: PAYOUTS },
            { name: 'payoutWeekday', label: 'On', type: 'select', value: p.payoutSchedule.weekday, options: WEEKDAYS, when: v => v.payoutInterval === 'weekly' },
            { name: 'payoutMonthDay', label: 'On day of the month', type: 'select', value: String(p.payoutSchedule.monthDay), options: Array.from({ length: 28 }, (_, i) => [String(i + 1), String(i + 1)]), when: v => v.payoutInterval === 'monthly' },
            { name: 'descriptor', label: "Text on the tenant's bank statement", value: p.descriptor, help: '5 to 22 letters or numbers, for example PATEL HOMES RENT. Leave empty to use your Stripe account name.', attrs: { maxLength: 22 } },
            { node: <h4 className="doc-h4">Reminders</h4> },
            { name: 'reminders', label: 'Send tenants a reminder before rent is due', type: 'checkbox', value: p.reminders.enabled },
            { name: 'reminderDays', label: 'Send the reminder', type: 'select', value: String(p.reminders.days), options: [['1', '1 day before'], ['3', '3 days before'], ['5', '5 days before'], ['7', '7 days before']], when: v => v.reminders },
          ]}
          after={<Note>Stripe's fees are charged to you, never the tenant: the law doesn't allow charging tenants for paying rent. Estimated UK rates: pay by bank {gbp(PAY_FEES.bank.fixed)}; cards {PAY_FEES.card.pct}% + {gbp(PAY_FEES.card.fixed)}; Direct Debit {PAY_FEES.bacs.pct}% + {gbp(PAY_FEES.bacs.fixed)}, capped at {gbp(PAY_FEES.bacs.cap)}. RentWatch shows the actual fee Stripe charged on each payment. With "Only when I withdraw", you move money to your bank from the Payments page. Tenants always get a numbered receipt for every payment. Reminders respect each tenant's contact choices.</Note>}
          save={v => api('PUT', '/api/settings/payments', v)} done="Payment configuration saved" />
      </Panel>
    </>
  );
}

function Notifications() {
  const { S, me } = useApp();
  const n = S.settings.notifications;
  return (
    <Panel title="Email me when" intro={`Sent to ${me.email}.`}>
      <SettingsForm key={JSON.stringify(n)}
        fields={[
          { name: 'paymentReceived', label: 'A tenant pays rent in RentWatch', type: 'checkbox', value: n.paymentReceived },
          { name: 'paymentFailed', label: "A tenant's payment fails", type: 'checkbox', value: n.paymentFailed },
          { name: 'shortfall', label: 'Rent falls short after the due date', type: 'checkbox', value: n.shortfall },
          { name: 'enquiry', label: 'Someone enquires about a home you advertise', type: 'checkbox', value: n.enquiry },
          { name: 'viewing', label: 'A renter books a viewing', type: 'checkbox', value: n.viewing },
          { name: 'inventory', label: 'A tenant responds to an inventory booking or report', type: 'checkbox', value: n.inventory },
          { name: 'invitations', label: 'A tenant accepts your invitation', type: 'checkbox', value: n.invitations },
        ]}
        save={v => api('PUT', '/api/settings/notifications', v)} done="Notification choices saved" />
    </Panel>
  );
}

// Viewing availability (Founder, 29 Dec 2026): the days and times renters can book a viewing, the length of each viewing,
// the notice needed and the dates the landlord is away. Adverts with viewing times of their own keep those.
function Viewings() {
  const { S, run, openDialog } = useApp();
  const a = normaliseAvailability(S.settings.viewings);
  const [v, setV] = useState(() => ({ days: a.days, length: String(a.length), notice: String(a.notice) }));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const setDay = (k, patch) => { setErr(''); setV(o => ({ ...o, days: { ...o.days, [k]: { ...o.days[k], ...patch } } })); };
  const save = (away = a.away) => run(() => api('PUT', '/api/settings/viewings', { days: v.days, length: Number(v.length), notice: Number(v.notice), away }), 'Viewing availability saved');
  const submit = async e => { e.preventDefault(); setBusy(true); setErr(''); const r = await save(); setBusy(false); if (r) setErr(r); };
  const addAway = () => openDialog({
    title: 'Add unavailable days', ok: 'Add days',
    intro: <Note>Renters can't book a viewing on these dates. Viewings already booked stay booked: cancel them from the advert's Bookings if you need to.</Note>,
    fields: [
      { name: 'from', label: 'From', type: 'date', required: true, value: T0(), attrs: { min: T0() } },
      { name: 'to', label: 'To (the last unavailable day)', type: 'date', required: true, value: T0(), attrs: { min: T0() } },
      { name: 'note', label: 'Note (optional, only you see it)', value: '', attrs: { maxLength: 80 } },
    ],
    submit: x => save([...a.away, { from: x.from, to: x.to || x.from, note: x.note }]),
  });
  const removeAway = i => save(a.away.filter((_, j) => j !== i));
  const set = hasAvailability(a);
  return (
    <>
      <Panel title="When you can show homes" intro={`Choose the days and times you're free for viewings. Renters booking from the RentWatch website or the tenant app pick from these, up to ${HORIZON_DAYS / 7} weeks ahead. An advert with viewing times of its own (on its Bookings tab) uses those instead.`}>
        <Gate tone={set ? 'ok' : 'info'} title={set ? 'Renters can book these times' : 'No availability set yet'}>{set ? availabilityText(a) + '.' : 'Until you switch on at least one day, renters can only book times you open on each advert, as now.'}</Gate>
        <form onSubmit={submit} noValidate className="set-form">
          <div className="avail-days" role="group" aria-label="Days and times">
            {VIEW_DAYS.map(([k, label]) => {
              const d = v.days[k];
              return (
                <div key={k} className={'avail-day' + (d.on ? ' on' : '')}>
                  <div className="avail-check"><Field f={{ type: 'checkbox', label }} value={d.on} onChange={on => setDay(k, { on })} /></div>
                  <Field f={{ type: 'time', label: 'From', disabled: !d.on, attrs: { step: 900, min: '07:00', max: '21:00', 'aria-label': `${label} from` } }} value={d.from} onChange={from => setDay(k, { from })} />
                  <Field f={{ type: 'time', label: 'To', disabled: !d.on, attrs: { step: 900, min: '07:00', max: '21:00', 'aria-label': `${label} to` } }} value={d.to} onChange={to => setDay(k, { to })} />
                </div>
              );
            })}
          </div>
          <div className="grid2">
            <div><Field f={{ type: 'select', label: 'Each viewing lasts', options: VIEW_LENGTHS.map(m => [String(m), `${m} minutes`]) }} value={v.length} onChange={length => { setErr(''); setV(o => ({ ...o, length })); }} /></div>
            <div><Field f={{ type: 'select', label: 'Minimum notice before a viewing', options: NOTICE_HOURS.map(([h, l]) => [String(h), l]) }} value={v.notice} onChange={notice => { setErr(''); setV(o => ({ ...o, notice })); }} /></div>
          </div>
          <Note>Times are between 07:00 and 21:00, London time. Each window is split into back-to-back viewings; a time already booked on any of your adverts isn't offered again.</Note>
          <p className="err" role="alert">{err}</p>
          <Row><Btn kind="primary" type="submit" disabled={busy}>Save availability</Btn></Row>
        </form>
      </Panel>
      <Panel title="Unavailable days" intro="No viewings are offered on these dates, whatever the day.">
        <DataTable label="Unavailable days" empty="No unavailable days added."
          cols={[{ label: 'From', grow: 1 }, { label: 'To', grow: 1 }, { label: 'Note', grow: 1.6 }, { label: '', grow: 0.8 }]}
          rows={a.away.map((x, i) => ({ key: x.from + i, cells: [fD(x.from), fD(x.to || x.from), x.note || <span className="note-i">—</span>,
            <Btn kind="tertiary" size="xs" onClick={() => removeAway(i)} aria-label={`Remove unavailable days from ${fD(x.from)}`}>Remove</Btn>] }))} />
        <Row><Btn kind="secondary" size="sm" icon="Plus" iconPosition="left" onClick={addAway}>Add unavailable days</Btn></Row>
      </Panel>
    </>
  );
}

function Security() {
  const { act } = useApp();
  return (
    <>
      <Panel title="Change password" intro="Changing your password signs you out on every other device.">
        <SettingsForm resetOnSave label="Change password" done="Password changed. Other devices have been signed out."
          fields={[
            { name: 'current', label: 'Current password', type: 'password', required: true, value: '', attrs: { autoComplete: 'current-password' } },
            { name: 'password', label: 'New password (at least 10 characters)', type: 'password', required: true, value: '', attrs: { autoComplete: 'new-password' } },
            { name: 'confirm', label: 'Confirm new password', type: 'password', required: true, value: '', attrs: { autoComplete: 'new-password' } },
          ]}
          save={(v, raw) => {
            if (raw.password !== raw.confirm) throw new Error('The new passwords do not match.');
            return api('POST', '/api/account/password', { current: raw.current, password: raw.password, confirm: raw.confirm });
          }} />
      </Panel>
      <Panel title="Sessions">
        <p>Signed in somewhere you don't recognise? Sign out everywhere, then change your password.</p>
        <Btn kind="secondary" icon="LogOut" iconPosition="left" onClick={() => act(() => api('POST', '/api/auth/signout-all').then(() => location.reload()))}>Sign out of all devices</Btn>
      </Panel>
    </>
  );
}

// Activity log (read-only): everything recorded across the landlord's tenancies, newest first, including deleted
// tenancies with the reason given. The last 100, then "Show more".
function ActivityLog() {
  const { toast } = useApp();
  const [st, setSt] = useState({ entries: [], more: false, loading: true });
  const load = async (offset = 0) => {
    setSt(x => ({ ...x, loading: true }));
    try {
      const r = await api('GET', `/api/activity?offset=${offset}&limit=100`);
      setSt(x => ({ entries: offset ? [...x.entries, ...r.entries] : r.entries, more: r.more, loading: false }));
    } catch (e) { setSt(x => ({ ...x, loading: false })); toast(e.message); }
  };
  useEffect(() => { load(0); }, []);
  return (
    <Panel title="Activity log" intro="What has happened across your tenancies, newest first: tenancies set up, ended and deleted (with the reason given), invitations, payments, documents and more. It can't be changed.">
      <DataTable label="Activity log" empty={st.loading ? 'Loading\u2026' : 'Nothing recorded yet.'}
        cols={[{ label: 'When', grow: 0.9, min: 150 }, { label: 'Who', grow: 0.8, min: 120 }, { label: 'Tenancy', grow: 1.2, min: 160 }, { label: 'What happened', grow: 3, min: 260 }]}
        rows={st.entries.map(e => ({ key: e.id, cells: [fT(e.at), e.actor, e.address || (e.deleted ? <Tag c="t-mute">Deleted</Tag> : '\u2014'), e.text] }))} />
      {st.more && <Row><Btn kind="secondary" onClick={() => load(st.entries.length)} disabled={st.loading}>Show more</Btn></Row>}
    </Panel>
  );
}

export function Settings() {
  const { ui, setUI } = useApp();
  const tab = ui.view === 'billing' ? 'subscription' : ui.view === 'guide' ? 'guide' : (ui.stab || 'profile');
  const i = Math.max(0, TABS.findIndex(([k]) => k === tab));
  const Body = { profile: Profile, business: Business, payments: Payments, notifications: Notifications, viewings: Viewings, security: Security, subscription: () => <Billing embedded />, activity: ActivityLog, guide: Guide }[TABS[i][0]];
  return (
    <>
      <div className="top"><div><h1>Settings</h1><Note>Your profile, business details, how tenants pay rent, when renters can book viewings, your account, the activity log and the landlord guide.</Note></div></div>
      <CompleteDetails />
      <div className="tabs">
        <TabGroup activeIndex={i} onActiveIndexChange={n => setUI({ view: 'settings', stab: TABS[n][0] })} role="tablist" aria-label="Settings sections">
          {TABS.map(([k, l], n) => <Tab key={k} label={l} role="tab" aria-selected={n === i} />)}
        </TabGroup>
      </div>
      <div role="tabpanel" aria-label={TABS[i][1]}><Body /></div>
    </>
  );
}
