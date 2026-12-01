// The plain-file vault: each note is a Markdown file with YAML frontmatter on
// disk, in a folder the user picks via the native dialog. Reads and writes go
// through @tauri-apps/plugin-fs; the chosen path persists so the vault reopens
// on every launch. The note's stable id lives in frontmatter, so a rename/move
// never breaks a link.

// ---------- note <-> markdown file ----------

// Windows reserved device names (CON, NUL, COM1…) can't be real files, with any extension
const devName = (s) => (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s) ? s + '-note' : s);
export function slug(title) {
  // keep Unicode letters/numbers so non-Latin titles (e.g. Turkish) don't collapse to "untitled". NFC first, so a
  // decomposed title (macOS: e + U+0301) keeps its accented letter; lowercasing Turkish İ yields i + U+0307
  // (combining dot above), folded back to i. Any other combining mark stays with its letter.
  const s = (title || 'untitled').normalize('NFC').toLowerCase().replace(/i̇/g, 'i').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^[-\p{M}]+|-+$/gu, '').slice(0, 80) || 'untitled';
  return devName(s);
}
// the slug of Arf before 3.0 (no NFC, İ split into 'i-'): a file named by it is not renamed while its title is unchanged
export function legacySlug(title) {
  return devName((title || 'untitled').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'untitled');
}

function yamlStr(s) { return '"' + String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }

// strip CR/LF from any scalar so a crafted title/id/tag can't inject extra
// frontmatter lines (a newline in the value would parse as a new YAML key)
const clean = (v) => String(v == null ? '' : v).replace(/[\r\n]+/g, ' ');
// The canonical created/updated stay UTC ISO (…Z) so the lexicographic sync-merge
// comparisons in sync.js keep sorting chronologically. These _local companions record
// the same instant as system-local wall-clock with its offset (e.g. …+03:00 in Istanbul),
// so a note's metadata carries both local time and the GMT+0 standard. Derived
// deterministically from the UTC field, so a self-flush round-trips byte-for-byte.
export function localISO(utc) {
  const d = new Date(utc);
  if (isNaN(d.getTime())) return '';
  const off = -d.getTimezoneOffset();               // minutes east of UTC, from the system tz
  const sign = off >= 0 ? '+' : '-', a = Math.abs(off), p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' +
    p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + sign + p(Math.floor(a / 60)) + ':' + p(a % 60);
}
export function serialize(note) {
  const created = clean(note.created || new Date().toISOString());
  const updated = clean(note.updated || new Date().toISOString());
  const lines = [
    '---',
    'id: ' + clean(note.id),
    'title: ' + yamlStr(clean(note.title || 'Untitled')),
    'tags: [' + (note.tags || []).map((t) => clean(t).replace(/[,\]]/g, ' ').trim()).filter(Boolean).join(', ') + ']',
    'created: ' + created,
    'updated: ' + updated,
  ];
  const cl = localISO(created), ul = localISO(updated);
  if (cl) lines.push('created_local: ' + cl);
  if (ul) lines.push('updated_local: ' + ul);
  lines.push('---', '');
  return lines.join('\n') + '\n' + (note.body || '').replace(/\s+$/, '') + '\n';
}

export function parse(text, opts = {}) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  let body = text, meta = {};
  if (m) {
    body = text.slice(m[0].length);
    for (const line of m[1].split(/\r?\n/)) {
      const kv = /^([a-zA-Z0-9_]+)\s*:\s*(.*)$/.exec(line);
      if (kv) meta[kv[1]] = kv[2];
    }
  }
  let title = (meta.title || '').trim();
  if (/^".*"$/.test(title)) title = title.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  let tags = [];
  if (meta.tags) { const t = meta.tags.trim().replace(/^\[|\]$/g, ''); tags = t.split(',').map((x) => x.trim()).filter(Boolean); }
  // opts.stamp stands in for a missing created/updated so a frontmatter-less file keeps one value across loads
  const now = opts.stamp || new Date().toISOString();
  const note = {
    id: (meta.id || '').trim() || opts.fallbackId || 'n' + Math.abs(hash(text)),
    title: title || opts.fallbackTitle || 'Untitled',
    folder: opts.folder || '',
    tags,
    created: (meta.created || '').trim() || now,
    updated: (meta.updated || '').trim() || now,
    body: body.replace(/^\r?\n+/, ''),
  };
  // _stamped: `updated` is the stand-in, not a stored value (see adoptDiskStamps in sync.js). Local load
  // state like _flushed: never written to a file, the cache or a bundle.
  if (opts.stamp && !(meta.updated || '').trim()) note._stamped = true;
  return note;
}

function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }
// Win32 silently strips a trailing dot/space from a directory name, and reserved
// device names can't be folders — mirror that here so the in-memory folder path
// always equals what the filesystem actually stores (else the note hops folders
// on every sync tick). Kept in sync with canonFolder() in folders.js.
function sanSeg(s) {
  s = s.replace(/[. ]+$/, '');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) s += '-';
  return s;
}
function relPath(note, suffix, slugFn = slug) {
  // drop empty / "." / ".." segments so a folder name can never escape the vault root
  const dir = (note.folder || '').split(/[\\/]/).filter((seg) => seg && seg !== '.' && seg !== '..').map(sanSeg).filter(Boolean).join('/');
  return (dir ? dir + '/' : '') + slugFn(note.title) + (suffix ? '-' + suffix : '') + '.md';
}
// The file a save should write. An existing _path stays when it is what the current or the pre-3.0 slug gives
// for this title and folder (with or without the id suffix), so a slug-rule change alone never renames a file
// (and two devices on different versions never rename it back and forth). Only a real title/folder change moves it.
export function keepPath(note) {
  const p = note._path; if (!p) return null;
  const sfx = String(note.id || '').slice(-5).toLowerCase();
  for (const f of [slug, legacySlug]) if (p === relPath(note, '', f) || p === relPath(note, sfx, f)) return p;
  return null;
}
// dedupe loaded notes by id (a stale duplicate file must not shadow the real note)
function dedupeById(notes) {
  const m = new Map();
  for (const n of notes) { const ex = m.get(n.id); if (!ex || (n.updated || '') > (ex.updated || '')) m.set(n.id, n); }
  return [...m.values()];
}

// ---------- environment ----------

export const isTauri = typeof window !== 'undefined' && !!(window.__TAURI_INTERNALS__ || window.__TAURI__);

// The vault path lives in a real config file ($APPCONFIG/config.json) because webview
// localStorage can be wiped independently of the app; localStorage is kept as a
// fast fallback and for pre-0.5 installs.
const PATH_KEY = 'arf-vault-path';
function storedVaultPath() { try { return localStorage.getItem(PATH_KEY); } catch (e) { return null; } }
export async function lastKnownVaultPath() {
  const cfg = await readVaultConfig();
  return (cfg && cfg.vaultPath) || storedVaultPath();
}
async function readVaultConfig() {
  try {
    const { readTextFile, BaseDirectory } = await import('@tauri-apps/plugin-fs');
    return JSON.parse(await readTextFile('config.json', { baseDir: BaseDirectory.AppConfig }));
  } catch (e) { return null; }
}
async function writeVaultConfig(cfg) {
  try {
    const fs = await import('@tauri-apps/plugin-fs');
    const { appConfigDir } = await import('@tauri-apps/api/path');
    const dir = await appConfigDir();
    if (!(await fs.exists(dir))) await fs.mkdir(dir, { recursive: true });
    await fs.writeTextFile('config.json', JSON.stringify(cfg), { baseDir: fs.BaseDirectory.AppConfig });
  } catch (e) {}
}

// ---------- Tauri filesystem backend ----------

const READ_POOL = 12;          // files read in flight at once
const FULL_REREAD_EVERY = 15;  // every Nth loadAll ignores the scan cache
const RECENT_MS = 3000;        // a file modified this close to now is always re-read: a same-size edit within one
                               // mtime tick (the scan reports ms; FAT/exFAT store 2 s) keeps both mtime and size

// run fn over items with at most n in flight
async function pool(items, n, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; await fn(items[i], i); }
  }));
}

export class TauriBackend {
  // opts.invoke replaces the Tauri IPC call (tests, web build); opts.now the clock (tests)
  constructor(root, fs, opts = {}) {
    this.root = root; this.fs = fs; this._invoke = opts.invoke || null; this._now = opts.now || Date.now;
    this._scanWarned = false;  // a failing vault_scan is logged once per backend, not every tick
    this._cache = new Map();   // rel -> { mtime, size, note } from the last vault_scan load
    this._stamps = new Map();  // rel -> { h, t } fallback timestamps when the scan gives no mtime
    this._loads = 0;
  }
  get name() { return (this.root && this.root.split(/[\\/]/).filter(Boolean).pop()) || 'your folder'; }
  static async pick() {
    const { open } = await import('@tauri-apps/plugin-dialog');
    // recursive so the runtime scope grant covers the vault's subfolders too
    const root = await open({ directory: true, multiple: false, recursive: true, title: 'Choose an Arf vault folder' });
    if (!root) return null;
    const fs = await import('@tauri-apps/plugin-fs');
    await writeVaultConfig({ vaultPath: root });
    try { localStorage.setItem(PATH_KEY, root); } catch (e) {}
    return new TauriBackend(root, fs);
  }
  static async reconnect() {
    const cfg = await readVaultConfig();
    let root = (cfg && cfg.vaultPath) || null;
    if (!root) {
      root = storedVaultPath(); // pre-0.5 installs kept the path in localStorage only
      if (root) await writeVaultConfig({ vaultPath: root });
    }
    if (!root) return null;
    const fs = await import('@tauri-apps/plugin-fs');
    try { if (!(await fs.exists(root))) return null; } catch (e) { return null; }
    try { localStorage.setItem(PATH_KEY, root); } catch (e) {}
    return new TauriBackend(root, fs);
  }
  join(...p) { return p.filter(Boolean).join('/'); }
  // Walks the vault and returns every note. One vault_scan IPC lists the .md files with
  // (mtime, size); only files that differ from the cached pair are read and parsed. The
  // fallback JS walk (no scan command, scope rejection, web build) behaves as before.
  // opts.full re-reads everything; so does every 15th call, as a safety net for edits that
  // keep both mtime and size.
  async loadAll(opts = {}) {
    const full = opts.full === true || ++this._loads % FULL_REREAD_EVERY === 0;
    let list = null;
    try { list = await this._scan(); } catch (e) {
      list = null;
      if (!this._scanWarned) { this._scanWarned = true; console.warn('Arf: vault_scan unavailable, reading the folder with the plugin-fs walk instead:', e); }
    }
    const cached = !!list;
    if (!list) list = await this._walk();
    const cache = new Map(), results = new Array(list.length), now = this._now();
    await pool(list, READ_POOL, async (f, i) => {
      const hit = cached && !full && f.mtime > 0 && Math.abs(now - f.mtime) >= RECENT_MS && this._cache.get(f.rel);
      if (hit && hit.mtime === f.mtime && hit.size === f.size) { results[i] = hit.note; cache.set(f.rel, hit); return; }
      try {
        const text = await this.fs.readTextFile(this.join(this.root, f.rel));
        const name = f.rel.slice(f.rel.lastIndexOf('/') + 1);
        const folder = f.rel.includes('/') ? f.rel.slice(0, f.rel.lastIndexOf('/')) : '';
        const note = parse(text, { folder, fallbackId: f.rel, fallbackTitle: name.replace(/\.md$/, ''), stamp: this._stamp(f.rel, text, f.mtime) });
        note._path = f.rel; results[i] = note;
        if (cached && f.mtime > 0) cache.set(f.rel, { mtime: f.mtime, size: f.size, note });
      } catch (err) { /* skip one locked/unreadable file instead of aborting the whole vault load */ }
    });
    this._cache = cache;
    if (this._stamps.size) { const live = new Set(list.map((f) => f.rel)); for (const rel of this._stamps.keys()) if (!live.has(rel)) this._stamps.delete(rel); }
    // hand out copies so in-place edits of an adopted note never reach the cache
    return dedupeById(results.filter(Boolean).map((n) => ({ ...n, tags: n.tags.slice() })));
  }
  async _scan() {
    this._invoke = this._invoke || (await import('@tauri-apps/api/core')).invoke;
    const list = await this._invoke('vault_scan', { root: this.root });
    if (!Array.isArray(list)) throw new Error('vault_scan returned no list');
    return list;
  }
  // the original recursive readDir walk, only collecting paths so the reads can run in a pool
  async _walk() {
    const list = [];
    const walk = async (dir, prefix) => {
      let entries = []; try { entries = await this.fs.readDir(dir); } catch (e) { return; }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        // the root attachments/ folder holds reference reader files (PDF/EPUB and also .md/.txt/.html);
        // never parse them as notes, or a Markdown attachment would appear as a phantom note and get
        // overwritten with Arf frontmatter on the next save
        if (!prefix && e.isDirectory && e.name === 'attachments') continue;
        const rel = prefix ? prefix + '/' + e.name : e.name;
        if (e.isDirectory) await walk(this.join(dir, e.name), rel);
        else if (e.name.endsWith('.md')) list.push({ rel, mtime: 0, size: 0 });
      }
    };
    await walk(this.root, '');
    return list;
  }
  // created/updated for a file without frontmatter timestamps: the file's mtime when known,
  // else the first time this content was seen (stable while unchanged, newer once it changes)
  _stamp(rel, text, mtime) {
    if (mtime > 0) return new Date(mtime).toISOString();
    const h = hash(text) + ':' + text.length, prev = this._stamps.get(rel);
    if (prev && prev.h === h) return prev.t;
    let t = new Date().toISOString();
    if (prev && t <= prev.t) t = new Date(Date.parse(prev.t) + 1).toISOString();
    this._stamps.set(rel, { h, t });
    return t;
  }
  async pathExists(path) { try { return await this.fs.exists(this.join(this.root, path)); } catch (e) { return false; } }
  async saveNote(note) {
    let path = keepPath(note) || relPath(note);
    if (note._path !== path && (await this.pathExists(path))) path = relPath(note, note.id.slice(-5).toLowerCase());
    const abs = this.join(this.root, path);
    const dir = abs.slice(0, abs.lastIndexOf('/'));
    try { await this.fs.mkdir(dir, { recursive: true }); } catch (e) {}
    // write the new file FIRST; only remove the old path once the write succeeds, so a failed
    // write (sync-client lock, reserved name, MAX_PATH) can never leave the note on neither path
    await this.fs.writeTextFile(abs, serialize(note));
    if (note._path && note._path !== path) await this.removeByPath(note._path);
    note._path = path;
  }
  // return whether the file is actually gone, so a failed delete (locked by a sync client) can be retried
  async removeByPath(path) { try { await this.fs.remove(this.join(this.root, path)); return true; } catch (e) { return !(await this.pathExists(path)); } }
  async removeNote(note) { return note._path ? await this.removeByPath(note._path) : true; }
  // non-note files at the vault root (references.json)
  async readAux(name) {
    try { const p = this.join(this.root, name); if (!(await this.fs.exists(p))) return null; return await this.fs.readTextFile(p); } catch (e) { return null; }
  }
  async writeAux(name, text) {
    try { await this.fs.writeTextFile(this.join(this.root, name), text); return true; } catch (e) { return false; }
  }
  // binary attachments (reference PDFs/EPUBs) live under attachments/ in the vault. The note
  // loader only reads .md, so these travel with the folder without ever being parsed as notes.
  async saveBinary(relPath, data, options) {
    const abs = this.join(this.root, relPath);
    const dir = abs.slice(0, abs.lastIndexOf('/'));
    try { await this.fs.mkdir(dir, { recursive: true }); } catch (e) {}
    await this.fs.writeFile(abs, data, options);
    return relPath;
  }
  async readBinary(relPath) {
    try { return await this.fs.readFile(this.join(this.root, relPath)); } catch (e) { return null; }
  }
  async removeBinary(relPath) { return this.removeByPath(relPath); }
}

// ---------- entry ----------

export async function connectVault() { return isTauri ? TauriBackend.pick() : null; }
export async function reconnectVault() {
  try { return isTauri ? await TauriBackend.reconnect() : null; } catch (e) { return null; }
}
