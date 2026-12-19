// Landlord settings: profile, business details, rent payments, notifications, security and subscription.
import { useState } from 'react';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Tab } from '@nokgridcore/ui/tab';
import { fT } from '../src/shared/domain.js';
import { api } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Tag, Gate, Panel, Note, Fields, useValues, trim, KeyVals } from './ui.jsx';
import { Billing, Guide } from './owner.jsx';

const TABS = [['profile', 'Profile'], ['business', 'Business'], ['payments', 'Rent payments'], ['notifications', 'Notifications'], ['security', 'Security'], ['subscription', 'Subscription'], ['guide', 'Landlord guide']];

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
      <SettingsForm cols={2} key={org.name + b.noticeAddress}
        fields={[
          { name: 'orgName', label: 'Trading name', required: true, value: org.name, help: 'Your own name if you let as an individual.' },
          { name: 'companyNumber', label: 'Company number (optional)', value: b.companyNumber, help: 'If you let through a limited company.' },
          { name: 'noticeAddress', label: 'Address for notices', type: 'textarea', required: true, height: 80, value: b.noticeAddress, full: true,
            help: 'An address in England or Wales where tenants can send you notices. You must give tenants one.' },
          { name: 'prsRegistration', label: 'Landlord database registration (optional)', value: b.prsRegistration, help: 'Your registration number on the private rented sector database, once you have one.' },
          { name: 'redressScheme', label: 'Landlord redress scheme (optional)', value: b.redressScheme, help: 'Your membership of the landlord ombudsman scheme, once you have one.' },
          { name: 'icoNumber', label: 'ICO registration number (optional)', value: b.icoNumber, help: 'Most landlords who keep tenant details on a computer pay the data protection fee to the ICO.' },
        ]}
        save={v => api('PUT', '/api/settings/business', v)} done="Business details saved" />
    </Panel>
  );
}

function Payments() {
  const ctx = useApp();
  const { S, act, openDialog, run } = ctx;
  const p = S.settings.payments, payout = p.payout;
  const connect = () => openDialog({
    title: 'Connect your payout account', ok: 'Connect account',
    intro: <>
      <p>Rent your tenants pay in RentWatch goes straight to this account through our payment provider. RentWatch never holds the money.</p>
      <Note>Demo: in the live service you enter these details on the payment provider's own secure page, and RentWatch only keeps the last four digits. Use made-up numbers here.</Note>
    </>,
    fields: [
      { name: 'holder', label: 'Name on the account', required: true },
      { name: 'sortCode', label: 'Sort code', required: true, attrs: { inputMode: 'numeric', placeholder: '00-00-00' } },
      { name: 'account', label: 'Account number', required: true, attrs: { inputMode: 'numeric', maxLength: 8 } },
    ],
    submit: v => run(() => api('POST', '/api/settings/payments/connect', v), 'Payout account connected. Tenants can now pay in RentWatch.'),
  });
  const disconnect = () => openDialog({
    title: 'Disconnect your payout account?', ok: 'Disconnect',
    intro: <p>Tenants will no longer be able to pay in RentWatch. Payments already made are not affected, and tenants can still tell you when they've paid another way.</p>,
    submit: () => run(() => api('POST', '/api/settings/payments/disconnect'), 'Payout account disconnected'),
  });
  return (
    <>
      <Panel title="Payout account">
        {payout ? (
          <>
            <Gate tone="ok" title="Connected">Tenants can pay their rent in RentWatch. Payments go straight to this account.</Gate>
            <KeyVals label="Payout account" items={[['Account name', payout.holder], ['Account', `Sort code ending ${payout.sortEnd}, account ending ${payout.last4}`], ['Connected', fT(payout.connectedAt)]]} />
            <Row><Btn kind="secondary" onClick={connect}>Change account</Btn><Btn kind="tertiary" onClick={disconnect}>Disconnect</Btn></Row>
          </>
        ) : (
          <>
            <Gate tone="wait" title="Not connected">Tenants can't pay in RentWatch until you connect the account rent should be paid into.</Gate>
            <Row><Btn kind="primary" icon="Link" iconPosition="left" onClick={connect}>Connect payout account</Btn></Row>
          </>
        )}
      </Panel>
      <Panel title="Payment options">
        <SettingsForm key={JSON.stringify(p.methods) + JSON.stringify(p.reminders) + p.receipts}
          fields={[
            { name: 'bank', label: 'Pay by bank: tenants approve the payment in their banking app', type: 'checkbox', value: p.methods.bank },
            { name: 'card', label: 'Debit card', type: 'checkbox', value: p.methods.card },
            { name: 'reminders', label: 'Send tenants a reminder before rent is due', type: 'checkbox', value: p.reminders.enabled },
            { name: 'reminderDays', label: 'Send the reminder', type: 'select', value: String(p.reminders.days), options: [['1', '1 day before'], ['3', '3 days before'], ['5', '5 days before'], ['7', '7 days before']], when: v => v.reminders },
            { name: 'receipts', label: 'Email tenants a receipt for each payment', type: 'checkbox', value: p.receipts },
          ]}
          after={<Note>Reminders respect each tenant's contact choices: none are sent while a hold is active, outside 8am to 8pm, or where contact is restricted. Provider fees are charged to you, never the tenant: the law doesn't allow charging tenants for paying rent.</Note>}
          save={v => api('PUT', '/api/settings/payments', v)} done="Payment options saved" />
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
          { name: 'inventory', label: 'A tenant responds to an inventory booking or report', type: 'checkbox', value: n.inventory },
        ]}
        save={v => api('PUT', '/api/settings/notifications', v)} done="Notification choices saved" />
    </Panel>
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

export function Settings() {
  const { ui, setUI } = useApp();
  const tab = ui.view === 'billing' ? 'subscription' : ui.view === 'guide' ? 'guide' : (ui.stab || 'profile');
  const i = Math.max(0, TABS.findIndex(([k]) => k === tab));
  const Body = { profile: Profile, business: Business, payments: Payments, notifications: Notifications, security: Security, subscription: () => <Billing embedded />, guide: Guide }[TABS[i][0]];
  return (
    <>
      <div className="top"><div><h1>Settings</h1><Note>Your profile, business details, how tenants pay rent, your account, and the landlord guide.</Note></div></div>
      <div className="tabs">
        <TabGroup activeIndex={i} onActiveIndexChange={n => setUI({ view: 'settings', stab: TABS[n][0] })} role="tablist" aria-label="Settings sections">
          {TABS.map(([k, l], n) => <Tab key={k} label={l} role="tab" aria-selected={n === i} />)}
        </TabGroup>
      </div>
      <div role="tabpanel" aria-label={TABS[i][1]}><Body /></div>
    </>
  );
}
