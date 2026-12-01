// The portable .arf workspace bundle: one JSON file holding every note, folder,
// and reference. Extracted from App.svelte so the build/read/normalize/merge steps
// can be unit tested. Import is deliberately forgiving — a hand-edited or partial
// bundle should merge what it can without losing anything already in the vault.

// Build the bundle object written to disk. `exported` is passed in so callers control
// the timestamp (and tests stay deterministic). `readerHls` is the reader highlight map
// (source key → snippet list) so highlights travel with the workspace and can be re-synced.
// _flushed (the `updated` last confirmed on this machine's disk) and _stamped (the loaded timestamps are
// stand-ins for a frontmatter-less file) are local sync state and never travel.
export function buildBundle(notes, folders, refs, version, exported, libFolders = [], readerHls = {}, attachments = []) {
  const bundle = { arf: 1, app: 'Arf', version, exported, notes: notes.map(stripLocal), folders, refs, libFolders, readerHls };
  if (attachments.length) bundle.attachments = attachments;
  return bundle;
}
function stripLocal(n) {
  if (!n || typeof n !== 'object' || !('_flushed' in n || '_stamped' in n)) return n;
  const { _flushed, _stamped, ...rest } = n;
  return rest;
}

function attachmentPath(path) {
  if (typeof path !== 'string') return '';
  const rel = path.replace(/\\/g, '/');
  const valid = rel.startsWith('attachments/') && rel.split('/').every((part) => part && !/[. ]$/.test(part) && !/[\u0000-\u001f<>:"|?*]/.test(part));
  return valid ? rel : '';
}

export function u8ToBase64(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let encoded = '';
  const chunk = 0x6000; // A multiple of three keeps base64 padding at the end of the file.
  for (let i = 0; i < bytes.length; i += chunk) encoded += btoa(String.fromCharCode(...bytes.subarray(i, i + chunk)));
  return encoded;
}

export async function collectWorkspaceAttachments(refs, backend) {
  const attachments = [], paths = new Set(refs.map((r) => r.attachment?.path).filter(Boolean));
  let skipped = 0;
  for (const raw of paths) {
    const path = attachmentPath(raw);
    try {
      const bytes = path && backend ? await backend.readBinary(path) : null;
      if (bytes) attachments.push({ path, base64: u8ToBase64(bytes) });
      else skipped++;
    } catch (error) { skipped++; }
  }
  return { attachments, skipped };
}

function sameBytes(a, b) {
  return a?.length === b.length && a.every((byte, index) => byte === b[index]);
}

async function saveWorkspaceAttachment(backend, path, bytes, localPath, claimed) {
  if (localPath && !claimed(localPath) && sameBytes(await backend.readBinary(localPath), bytes)) return localPath;
  const dot = path.lastIndexOf('.');
  const stem = dot > path.lastIndexOf('/') + 1 ? path.slice(0, dot) : path;
  const ext = path.slice(stem.length);
  for (let i = 1; ; i++) {
    const target = i === 1 ? path : `${stem}-${i}${ext}`;
    if (claimed(target)) continue;
    if (await backend.pathExists(target)) {
      if (target !== localPath && sameBytes(await backend.readBinary(target), bytes)) return target;
      continue;
    }
    await backend.saveBinary(target, bytes, { createNew: true });
    return target;
  }
}

export async function restoreWorkspaceRefs(existing, incoming, files, backend) {
  const byPath = new Map(), owners = new Map();
  const local = new Map(existing.map((r) => [r.id, r.attachment]));
  const claim = (path, id) => {
    const key = path.toLowerCase();
    if (!owners.has(key)) owners.set(key, new Set());
    owners.get(key).add(id);
  };
  for (const r of existing) {
    const path = attachmentPath(r.attachment?.path);
    if (path) claim(path, r.id);
  }
  if (Array.isArray(files)) for (const file of files) {
    const path = attachmentPath(file?.path);
    if (path && typeof file.base64 === 'string' && !byPath.has(path)) byPath.set(path, file.base64);
  }
  const refs = [];
  let restored = 0, skipped = 0;
  for (const r of incoming) {
    if (r?.id == null || typeof r !== 'object') continue;
    const localAttachment = local.get(r.id);
    if (!r.attachment?.path) { refs.push(localAttachment ? { ...r, attachment: localAttachment } : r); continue; }
    const path = attachmentPath(r.attachment.path);
    const encoded = byPath.get(path);
    try {
      if (backend && encoded !== undefined) {
        const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(encoded) : Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
        const claimed = (p) => {
          const ids = owners.get(p.toLowerCase());
          return ids && (ids.size > 1 || !ids.has(r.id));
        };
        const target = await saveWorkspaceAttachment(backend, path, bytes, attachmentPath(localAttachment?.path), claimed);
        claim(target, r.id);
        refs.push({ ...r, attachment: { ...r.attachment, path: target } });
        restored++;
        continue;
      }
    } catch (error) { /* keep the destination reference usable if a file could not be restored */ }
    refs.push({ ...r, attachment: localAttachment });
    skipped++;
  }
  return { refs, restored, skipped };
}

// Parse + validate a bundle's text. Throws a user-facing message if it isn't one.
export function readBundle(text) {
  const data = JSON.parse(text);
  if (!data || !Array.isArray(data.notes)) throw new Error('Not an Arf workspace (.arf) file');
  return data;
}

// Normalize imported notes before merging. Critically, drop each imported note's _path:
// it points at a file in the *source* vault, and flushing it here would overwrite/delete
// the unrelated file that occupies that path in THIS vault. Keep only a same-id note's own
// local path. `newId` backfills a missing id (else id-less notes collapse into one on merge).
export function normalizeNotes(rawNotes, localPathById, newId) {
  // also drop a foreign _flushed: kept, it would mark the note as already on THIS disk
  return rawNotes.filter((n) => n && typeof n === 'object').map((n) => ({
    ...stripLocal(n),
    id: (typeof n.id === 'string' && n.id.trim()) ? n.id : newId(),
    title: typeof n.title === 'string' ? n.title : 'Untitled',
    tags: Array.isArray(n.tags) ? n.tags.filter((t) => typeof t === 'string') : [],
    body: typeof n.body === 'string' ? n.body : '',
    folder: typeof n.folder === 'string' ? n.folder : '',
    _path: localPathById.get(n.id),
  }));
}

// Union of existing + imported folder paths (deduped, non-empty strings only).
export function mergeFolders(existing, incoming) {
  return [...new Set([...existing, ...(incoming || []).filter((f) => typeof f === 'string' && f)])];
}

// Merge two reader-highlight maps (source key → highlight list). Each highlight is { text, color };
// legacy bundles/sidecars hold bare strings, coerced here to the default colour. Union by `text` so a
// highlight made on either device survives (nothing is ever dropped); on a colour clash, incoming wins
// (matching mergeRefs) so a re-colour on one device propagates deterministically.
function hlText(h) { return typeof h === 'string' ? h : (h && typeof h.text === 'string' ? h.text : ''); }
function hlColor(h) { return typeof h === 'string' ? 'yellow' : (h && typeof h.color === 'string' ? h.color : 'yellow'); }
export function mergeHls(existing, incoming) {
  const out = {};
  for (const src of [existing, incoming]) {
    if (!src || typeof src !== 'object') continue;
    for (const k of Object.keys(src)) {
      if (!Array.isArray(src[k])) continue;
      const byText = new Map((out[k] || []).map((h) => [h.text, h]));
      for (const raw of src[k]) {
        const text = hlText(raw).trim(); if (!text) continue;
        byText.set(text, { text, color: hlColor(raw) });   // incoming (later in the loop) wins on a clash
      }
      out[k] = [...byText.values()];
    }
  }
  for (const k of Object.keys(out)) if (!out[k].length) delete out[k];
  return out;
}

// Merge imported references into the existing library by id, incoming wins on a clash;
// a ref that lost its authors array is repaired so a later detail view can't crash.
export function mergeRefs(existing, incoming) {
  const m = new Map(existing.map((r) => [r.id, r]));
  for (const r of (incoming || [])) {
    if (!r || typeof r !== 'object' || r.id == null) continue;
    if (!Array.isArray(r.authors)) r.authors = [];
    m.set(r.id, r);
  }
  return [...m.values()];
}
