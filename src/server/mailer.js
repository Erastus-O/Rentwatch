// Email delivery through Brevo's transactional API (POST /v3/smtp/email). Fails closed:
//   no API key            → mode 'off': nothing is sent, the message is held with the reason.
//   EMAIL_MODE=allowlist  → only addresses in EMAIL_ALLOWLIST receive email (the default whenever a key is set).
//   EMAIL_MODE=live       → everyone. Only for after the Founder approves launch.
// Demo mode without a key uses a recorder: messages count as sent in the fictional demo, nothing leaves the server.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

export class MailError extends Error {
  constructor(message, { temporary = false } = {}) { super(message); this.temporary = temporary; }
}

export function makeMailer({ apiKey, from = 'noreply@rentwatch.org.uk', fromName = 'RentWatch', replyTo, mode, allowlist = '', demo = false, fetchImpl = globalThis.fetch } = {}) {
  const allowed = new Set(String(allowlist).split(/[,\s]+/).map(s => s.trim().toLowerCase()).filter(Boolean));
  const effective = !apiKey ? (demo ? 'demo' : 'off') : (['off', 'allowlist', 'live'].includes(mode) ? mode : 'allowlist');
  const recorded = [];

  async function send({ to, subject, text, html, tag, key }) {
    const addr = String(to || '').trim().toLowerCase();
    if (!addr.includes('@')) return { status: 'held', reason: 'No email address for this person.' };
    if (effective === 'off') return { status: 'held', reason: 'Email sending is off (no Brevo API key).' };
    if (effective === 'demo') { recorded.push({ to: addr, subject, text, tag }); return { status: 'sent', providerId: 'demo-' + recorded.length, demo: true }; }
    if (effective === 'allowlist' && !allowed.has(addr)) return { status: 'held', reason: 'Recipient is not on the email allow-list (the app is not open yet).' };
    let res;
    try {
      res = await fetchImpl(BREVO_URL, {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { email: from, name: fromName }, to: [{ email: addr }], ...(replyTo ? { replyTo: { email: replyTo } } : {}),
          subject, textContent: text, htmlContent: html, tags: tag ? [tag] : undefined,
          headers: key ? { 'X-RentWatch-Message': key } : undefined,
        }),
        signal: AbortSignal.timeout(10e3),
      });
    } catch (e) { throw new MailError('Brevo could not be reached: ' + e.message, { temporary: true }); }
    const data = await res.json().catch(() => ({}));
    if (res.ok) return { status: 'sent', providerId: data.messageId || null };
    // Never include the request (it holds the key); Brevo's message names the problem.
    const why = `Brevo refused the email (${res.status}${data.code ? ' ' + data.code : ''}${data.message ? ': ' + String(data.message).slice(0, 200) : ''}).`;
    throw new MailError(why, { temporary: res.status === 429 || res.status >= 500 });
  }

  return { send, mode: effective, recorded };
}

// Codes and links in queued messages are sealed at rest (AES-256-GCM) and opened only to send.
export function makeSealer(secret) {
  const key = createHash('sha256').update('rentwatch-outbox:' + (secret || 'local-development-only')).digest();
  const seal = text => {
    if (text == null) return text;
    const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
    return 'enc:v1:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
  };
  const open = stored => {
    if (typeof stored !== 'string' || !stored.startsWith('enc:v1:')) return stored;
    const b = Buffer.from(stored.slice(7), 'base64');
    const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  };
  return { seal, open };
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// One plain, accessible template for every message: the subject as a heading, the text, and a footer.
export function renderEmail({ subject, body }) {
  const text = `${body}\n\n—\nRentWatch · rentwatch.org.uk\nThis is an automatic message about your RentWatch account.`;
  const paras = String(body).split(/\n{2,}/).map(p => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, '<br>').replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" style="color:#b0125b">$1</a>')}</p>`).join('');
  const html = `<!doctype html><html lang="en"><body style="margin:0;background:#f6f6f7;font-family:Arial,Helvetica,sans-serif;color:#1d1d1f">
<div style="max-width:560px;margin:0 auto;padding:24px"><div style="background:#fff;border-radius:12px;padding:24px;font-size:16px;line-height:1.5">
<p style="margin:0 0 16px;font-weight:bold;color:#b0125b">RentWatch</p><h1 style="font-size:20px;margin:0 0 16px">${esc(subject || 'RentWatch')}</h1>${paras}</div>
<p style="font-size:12px;color:#6e6e73;margin:16px 0 0">RentWatch · rentwatch.org.uk. This is an automatic message about your RentWatch account.</p></div></body></html>`;
  return { text, html };
}
