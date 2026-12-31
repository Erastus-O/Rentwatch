// The scheduled steps, in one place (docs/admin/PLAN.md, section 3.6). The Vercel cron (api/cron.js, daily) runs
// cronSteps; the local server (src/server/index.js, hourly) runs localSteps. Each step writes a job_runs row through
// jobs.run (src/server/admin/health.js): start, finish, ok or failed, and a short detail.
export function cronSteps(d) {
  return [
    ['sync', () => d.repo.syncAll()],
    ['reminders', () => d.payments.sendReminders()],
    ['insurance', () => d.insurance.sendReminders()],
    ['alerts', () => d.alerts.run()],
    ['outbox', () => d.outbox.process()],
    ['stripe inbox', () => d.collections.processInbox()],
    ['reconcile', () => d.collections.reconcile()],
    // Safety net for charge on activation: each live subscription's quantity follows the seats held (active tenancies
    // plus seats paid for tenancies still being confirmed). Decreases are a credit on the next invoice (billing.js).
    ['subscription quantity', () => d.billing.syncAllQuantities()],
    // Set-up records (Get started): deleted 30 days after last use (privacy notice v0.5, s.8).
    ['set-up retention', () => d.onboarding.sweep()],
    // Support reply targets missed since the last read (marked once), and the support retention sweep, which does
    // nothing until the period is approved (SUPPORT_RETENTION, decision D5).
    ['support reply targets', () => ({ marked: d.admin.support.markBreaches() })],
    ['support retention', () => d.admin.support.retentionSweep()],
    // job_runs themselves: kept 90 days (no personal data).
    ['job runs retention', () => d.jobs.sweep()],
    // Lettings applicant-data retention (CLO DPIA section 7): does nothing until the periods are approved (R.APPLICANT_RETENTION).
    ...(d.lettings ? [['lettings retention', () => d.lettings.retentionSweep()]] : []),
    // Tenant verification (only where released and VERIFY_DOC_KEY is set): Right to Rent follow-up reminders to the
    // landlord, and the deletion job, which does nothing until the periods are approved (TV_RETENTION).
    ...(d.verification ? [['verification follow-ups', () => d.verification.remindFollowUps()], ['verification retention', () => d.verification.retentionSweep()]] : []),
    // Stripe Identity (test mode only, where the adapter runs): ask Stripe to redact sessions per IDENTITY_SETTINGS.redaction.
    ...(d.verification?.identityOn ? [['identity redaction', () => d.verification.redactionSweep()]] : []),
  ];
}
// The local hourly runner: what it always ran (the outbox has its own 3-second loop), now recorded step by step.
export function localSteps(d) {
  return [
    ['sync', () => d.repo.syncAll()],
    ['reminders', () => d.payments.sendReminders()],
    ['insurance', () => d.insurance.sendReminders()],
    ['alerts', () => d.alerts.run()],
    ['fee covers', () => d.payments.retryFeeCovers()],
    ['subscription quantity', () => d.billing.syncAllQuantities()],
    ['support reply targets', () => ({ marked: d.admin.support.markBreaches() })],
  ];
}
export const runCron = d => d.jobs.run('cron', cronSteps(d));
export const runLocal = d => d.jobs.run('local', localSteps(d));
