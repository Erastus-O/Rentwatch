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

// One accessible template for every message, in the RentWatch email style: a white header with the logo and soft pink
// shapes, the subject and text on white, and a pale pink footer band. Tables and inline styles, because email clients
// ignore stylesheets. Images load from the public website (EMAIL_ASSET_URL); with images off, the logo's alt text reads
// "RentWatch" and the message still makes sense.
const ASSETS = () => (process.env.EMAIL_ASSET_URL || 'https://rentwatch.org.uk/images/email').replace(/\/$/, '');
const INK = '#131313', MUTED = '#6e6e73', PLUM = '#960061', PINK_BAND = '#fff6fb';
export function renderEmail({ subject, body }) {
  const text = `${body}\n\n—\nRentWatch · rentwatch.org.uk\nThis is an automatic message about your RentWatch account.`;
  const paras = String(body).split(/\n{2,}/).map(p => `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:${INK}">${esc(p).replace(/\n/g, '<br>').replace(/(https:\/\/[^\s<]+)/g, `<a href="$1" style="color:${PLUM};text-decoration:underline;word-break:break-all">$1</a>`)}</p>`).join('');
  const a = ASSETS();
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject || 'RentWatch')}</title></head>
<body style="margin:0;padding:0;background:#ffffff;-webkit-text-size-adjust:100%">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;font-family:Arial,Helvetica,sans-serif">
<tr>
<td style="padding:22px 28px 18px;vertical-align:middle"><img src="${a}/rentwatch-logo.png" width="96" height="50" alt="RentWatch" style="display:block;border:0;width:96px;height:auto;color:${PLUM};font-size:22px;font-weight:bold"></td>
<td align="right" style="vertical-align:top;line-height:0;padding:0"><img src="${a}/header-art.png" width="300" height="84" alt="" style="display:block;border:0;width:300px;max-width:100%;height:auto"></td>
</tr>
<tr><td colspan="2" style="padding:28px 28px 24px">
<h1 style="margin:0 0 18px;font-size:22px;line-height:1.3;font-weight:bold;color:${INK}">${esc(subject || 'RentWatch')}</h1>
${paras}
</td></tr>
<tr><td colspan="2" style="background:${PINK_BAND};padding:28px 28px 36px">
<p style="margin:0 0 6px;font-size:14px;line-height:1.5;color:${PLUM};font-weight:bold">RentWatch</p>
<p style="margin:0;font-size:12px;line-height:1.6;color:${MUTED}">rentwatch.org.uk · This is an automatic message about your RentWatch account. If you weren't expecting it, you can ignore it.</p>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
  return { text, html };
}
