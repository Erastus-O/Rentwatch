// Documents attached to a tenancy: inventory reports, the tenancy's evidence and insurance papers. The landlord
// uploads; the tenant opens the current version of everything except the insurance papers.
import { useState } from 'react';
import { Icon } from '@nokgridcore/ui/icon';
import { fT, EVID } from '../src/shared/domain.js';
import { Tag, KeyVals, DataTable } from './ui.jsx';
import { api, tPath, saveFile } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Pending } from './ui.jsx';

export const EVID_DOC_KINDS = { terms: 'Written terms or information sheet', deposit: 'Deposit protection certificate and prescribed information', gas: 'Gas safety record', eicr: 'Electrical safety report (EICR)', epc: 'Energy performance certificate', alarms: 'Smoke and CO alarm test record', licence: 'Property licence' };
export const DOC_KINDS = { checkin: 'Check-in report', midterm: 'Mid-tenancy check report', checkout: 'Check-out report', ...EVID_DOC_KINDS, policy: 'Policy schedule', insurer: 'Insurer acknowledgement' };
export const docName = kind => DOC_KINDS[kind] || (String(kind).startsWith('repairphoto-') ? 'Repair photo' : String(kind).startsWith('repair-') ? 'Repair report' : 'Document');
const PRIVATE = ['policy', 'insurer'];
export const MAX_DOC = 5 * 1024 * 1024;
const MAX = MAX_DOC;
export const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp';
const kb = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const typeLabel = m => (m === 'application/pdf' ? 'PDF' : m.replace('image/', '').toUpperCase());

// Reads a file as base64 (a data: URL, which the app's security policy allows).
export const readFile = file => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('That file could not be read.')); r.readAsDataURL(file); });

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
    if (file.size > MAX) { toast('The file is larger than 5 MB. Save it as a smaller PDF, or upload the key pages.'); return; }
    setBusy(true);
    try {
      const data = await readFile(file);
      await run(() => api('POST', tPath(t, '/documents'), { kind, name: file.name, data }), `${docName(kind)} uploaded`);
    } catch (e) { toast(e.message); }
    setBusy(false);
  };
  const picker = label => (
    <label className={'file-btn' + (busy ? ' busy' : '')}>
      <input type="file" accept={ACCEPT} disabled={busy} onChange={e => { upload(e.target.files[0]); e.target.value = ''; }} aria-label={`${label}: ${docName(kind).toLowerCase()}`} />
      <span><Pending busy={busy} pending="Uploading…">{label}</Pending></span>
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
          {picker(`Upload ${docName(kind).toLowerCase()}`)}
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

// A file picker that uploads straight away, as a new document or a new version of one.
export function UploadButton({ t, kind, label, size = 'sm' }) {
  const { run, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const upload = async file => {
    if (!file) return;
    if (file.size > MAX) { toast('The file is larger than 5 MB. Save it as a smaller PDF, or upload the key pages.'); return; }
    setBusy(true);
    try {
      const data = await readFile(file);
      await run(() => api('POST', tPath(t, '/documents'), { kind, name: file.name, data }),
        PRIVATE.includes(kind) || t.status !== 'active' ? `${docName(kind)} uploaded` : `${docName(kind)} uploaded. The tenant has been told.`);
    } catch (e) { toast(e.message); }
    setBusy(false);
  };
  return (
    <label className={'file-btn file-btn-' + size + (busy ? ' busy' : '')}>
      <input type="file" accept={ACCEPT} disabled={busy} onChange={e => { upload(e.target.files[0]); e.target.value = ''; }} aria-label={`${label}: ${docName(kind).toLowerCase()}`} />
      <span><Pending busy={busy} pending="Uploading…">{label}</Pending></span>
    </label>
  );
}

// Opens a document: its details, a preview for photos, a download, and (for the landlord) earlier versions.
export async function viewDocument(ctx, t, d, { landlord = true } = {}) {
  const { openDialog, toast } = ctx;
  let preview = null;
  if (d.mime.startsWith('image/')) {
    try { const r = await api('GET', tPath(t, `/documents/${d.id}`)); preview = `data:${r.mime};base64,${r.data}`; } catch { /* the details still show */ }
  }
  const old = landlord ? (t.documents || []).filter(x => x.kind === d.kind && x.status === 'superseded') : [];
  const shared = !PRIVATE.includes(d.kind);
  openDialog({
    title: docName(d.kind), k: 'doc' + d.id, ok: 'Done', cancel: false, submit: () => {},
    intro: <>
      {preview && <img className="doc-preview" src={preview} alt={`${docName(d.kind)}: ${d.name}`} />}
      <KeyVals label="Document details" items={[
        ['File', d.name], ['Type', `${typeLabel(d.mime)} · ${kb(d.size)}`], ['Added', `${fT(d.t)}${d.by ? ` by ${d.by}` : ''}`],
        ...(landlord ? [['Tenant', !shared ? 'Not shared: only you can see it' : d.notified ? `Told ${fT(d.notified)}, and can open it` : 'Can open it']] : []),
      ]} />
      <Row><Btn icon="Download" iconPosition="left" onClick={() => downloadDocument(t, d).catch(e => toast(e.message))}>Download {d.mime === 'application/pdf' ? 'PDF' : 'file'}</Btn></Row>
      {old.length > 0 && <>
        <h3>Earlier versions</h3>
        {old.map(x => <FileRow key={x.id} t={t} d={x} />)}
        <Note>Earlier versions stay with the tenancy and are only visible to you.</Note>
      </>}
    </>,
  });
}

// Every document on the tenancy in one table. The landlord can view, upload and replace; the tenant is told
// about each new or replaced document they can see.
export function DocumentsTable({ t, canEdit = false }) {
  const ctx = useApp();
  const docs = t.documents || [];
  const cur = k => docs.find(d => d.kind === k && d.status === 'current');
  const kinds = ['checkin', 'checkout', ...EVID.filter(([k]) => t.evidence?.[k]?.applies !== false).map(([k]) => k), ...PRIVATE.filter(k => cur(k))];
  return (
    <DataTable label="Documents" empty="No documents."
      cols={[{ label: 'Document', grow: 1.8 }, { label: 'File', grow: 1.5 }, { label: 'Updated', grow: 1 }, { label: 'Tenant', grow: 1.1 }, { label: 'Actions', grow: 1.2 }]}
      rows={kinds.map(k => {
        const d = cur(k), versions = docs.filter(x => x.kind === k).length;
        return { key: k, cells: [
          <span className="an-stack"><b>{DOC_KINDS[k]}</b>{versions > 1 && <span className="note-i">{versions} versions</span>}</span>,
          d ? d.name : <span className="note-i">Not uploaded</span>,
          d ? <span className="an-stack"><span>{fT(d.t)}</span>{d.by && <span className="note-i">by {d.by}</span>}</span> : '—',
          PRIVATE.includes(k) ? <Tag c="t-mute">Only you</Tag> : !d ? '—' : d.notified ? <span className="an-stack"><Tag c="t-ok">Told</Tag><span className="note-i">{fT(d.notified)}</span></span> : <Tag c="t-info">Can open it</Tag>,
          <Row className="tight">
            {d && <Btn kind="link" onClick={() => viewDocument(ctx, t, d).catch(e => ctx.toast(e.message))} aria-label={`View ${DOC_KINDS[k].toLowerCase()}`}>View</Btn>}
            {canEdit && <UploadButton t={t} kind={k} label={d ? 'Replace' : 'Upload'} />}
          </Row>,
        ] };
      })} />
  );
}

// One document slot, shown inside the item it belongs to (an evidence item or an inventory report): the current
// file with View and Replace, or Upload; whether the tenant has been told; and how many earlier versions there are.
export function DocSlot({ t, kind, canEdit = false }) {
  const ctx = useApp();
  const docs = (t.documents || []).filter(d => d.kind === kind);
  const cur = docs.find(d => d.status === 'current'), old = docs.filter(d => d.status === 'superseded').length;
  if (!cur) return (
    <div className="docslot docslot-empty">
      <span className="doc-ic" aria-hidden="true"><Icon name="FileText" size="md" /></span>
      <span className="doc-meta"><b>No document yet</b><small>PDF, JPEG, PNG or WebP, up to 5 MB.{!PRIVATE.includes(kind) ? ' The tenant is told when you add it.' : ''}</small></span>
      {canEdit && <UploadButton t={t} kind={kind} label="Upload" />}
    </div>
  );
  return (
    <div className="docslot">
      <span className="doc-ic" aria-hidden="true"><Icon name={cur.mime === 'application/pdf' ? 'FileText' : 'Image'} size="md" /></span>
      <span className="doc-meta"><b>{cur.name}</b>
        <small>{typeLabel(cur.mime)} · {kb(cur.size)} · added {fT(cur.t)}{cur.by ? ` by ${cur.by}` : ''}{old ? ` · ${old} earlier version${old > 1 ? 's' : ''}` : ''}</small>
        <small>{PRIVATE.includes(kind) ? 'Only you can see it.' : cur.notified ? `Tenant told ${fT(cur.notified)}.` : 'The tenant can open it.'}</small>
      </span>
      <Row className="tight">
        <Btn kind="secondary" size="sm" onClick={() => viewDocument(ctx, t, cur).catch(e => ctx.toast(e.message))} aria-label={`View ${docName(kind).toLowerCase()}`}>View</Btn>
        {canEdit && <UploadButton t={t} kind={kind} label="Replace" />}
      </Row>
    </div>
  );
}

// A file chooser inside a form: it only remembers the file; the caller uploads it after saving.
export function FilePick({ label, onPick }) {
  const [name, setName] = useState('');
  return (
    <div className="filepick">
      <span className="filepick-l">{label}</span>
      <label className="file-btn">
        <input type="file" accept={ACCEPT} aria-label={label} onChange={e => { const f = e.target.files[0] || null; setName(f ? f.name : ''); onPick(f); }} />
        <span>{name ? 'Choose another file' : 'Choose file'}</span>
      </label>
      <small>{name || 'PDF, JPEG, PNG or WebP, up to 5 MB. Optional: you can add it later.'}</small>
    </div>
  );
}
