// Check-in and check-out reports attached to a tenancy. The landlord uploads; the tenant downloads.
import { useState } from 'react';
import { Icon } from '@nokgridcore/ui/icon';
import { fT } from '../src/shared/domain.js';
import { api, tPath, saveFile } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note } from './ui.jsx';

export const DOC_KINDS = { checkin: 'Check-in report', checkout: 'Check-out report', policy: 'Policy schedule', insurer: 'Insurer acknowledgement' };
const MAX = 5 * 1024 * 1024;
const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp';
const kb = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const typeLabel = m => (m === 'application/pdf' ? 'PDF' : m.replace('image/', '').toUpperCase());

// Reads a file as base64 (a data: URL, which the app's security policy allows).
const readFile = file => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('That file could not be read.')); r.readAsDataURL(file); });

// Downloads the document with its own name. Works in the in-browser demo too, because it goes through the API.
export async function downloadDocument(t, d) {
  const r = await api('GET', tPath(t, `/documents/${d.id}`));
  const bin = atob(r.data), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return saveFile(r.name, new Blob([bytes], { type: r.mime }));
}

// Downloads a payment receipt as a PDF. Also works in the in-browser demo, because it goes through the API.
export async function downloadReceipt(rc) {
  const r = await api('GET', `/api/receipts/${rc.id}`);
  const bin = atob(r.data), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return saveFile(r.name, new Blob([bytes], { type: r.mime }));
}

function FileRow({ t, d, children }) {
  const { toast } = useApp();
  return (
    <div className="docrow">
      <span className="doc-ic" aria-hidden="true"><Icon name={d.mime === 'application/pdf' ? 'FileText' : 'Image'} size="md" /></span>
      <span className="doc-meta"><b>{d.name}</b><small>{typeLabel(d.mime)} · {kb(d.size)} · added {fT(d.t)}{d.by ? ` by ${d.by}` : ''}</small></span>
      <Row>
        <Btn kind="secondary" size="sm" icon="Download" iconPosition="left" onClick={() => downloadDocument(t, d).catch(e => toast(e.message))} aria-label={`Download ${d.name}`}>Download</Btn>
        {children}
      </Row>
    </div>
  );
}

// canEdit: the landlord can upload, replace and (during setup) remove. Otherwise read-only, as for tenants.
export function DocumentBlock({ t, kind, canEdit = false, intro }) {
  const { run, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const docs = (t.documents || []).filter(d => d.kind === kind);
  const cur = docs.find(d => d.status === 'current'), old = docs.filter(d => d.status === 'superseded');
  const upload = async file => {
    if (!file) return;
    if (file.size > MAX) { toast('The file is larger than 5 MB. Save the report as a smaller PDF, or upload the key pages.'); return; }
    setBusy(true);
    try {
      const data = await readFile(file);
      await run(() => api('POST', tPath(t, '/documents'), { kind, name: file.name, data }), `${DOC_KINDS[kind]} uploaded`);
    } catch (e) { toast(e.message); }
    setBusy(false);
  };
  const picker = label => (
    <label className={'file-btn' + (busy ? ' busy' : '')}>
      <input type="file" accept={ACCEPT} disabled={busy} onChange={e => { upload(e.target.files[0]); e.target.value = ''; }} aria-label={`${label}: ${DOC_KINDS[kind].toLowerCase()}`} />
      <span>{busy ? 'Uploading…' : label}</span>
    </label>
  );
  return (
    <div className="docblock">
      {intro}
      {cur ? (
        <FileRow t={t} d={cur}>
          {canEdit && picker('Replace')}
          {canEdit && t.status === 'draft' && <Btn kind="tertiary" size="sm" onClick={() => run(() => api('POST', tPath(t, `/documents/${cur.id}/remove`)), 'File removed')}>Remove</Btn>}
        </FileRow>
      ) : canEdit ? (
        <div className="docempty">
          {picker(`Upload ${DOC_KINDS[kind].toLowerCase()}`)}
          <Note>PDF, JPEG, PNG or WebP, up to 5 MB.</Note>
        </div>
      ) : <Note>Not uploaded yet.</Note>}
      {canEdit && old.length > 0 && (
        <details className="docold"><summary>Earlier versions ({old.length})</summary>
          {old.map(d => <FileRow key={d.id} t={t} d={d} />)}
          <Note>Earlier versions stay with the tenancy and are only visible to you.</Note>
        </details>
      )}
    </div>
  );
}
